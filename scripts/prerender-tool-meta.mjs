import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'yaml';
import {
  analyzeLocaleCompleteness,
  countFilesRecursive,
  evaluateAssetsBudget,
  formatCompletenessSummary,
} from './locale-completeness.mjs';
import {
  DEFAULT_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
  buildAboutJsonLd,
  buildHreflangAlternates,
  buildToolJsonLd,
  escapeHtml,
  escapeXml,
  extractAboutMetadata,
  generateLlmsFullTxt,
  generateSitemapXml,
  getDocumentLocaleAttributesCore,
  lookupLocaleKey,
  normalizeDescription,
  normalizeSlug,
  parseToolIndexSource,
  renderRouteHtml,
  serializeJsonLd,
  toOpenGraphLocale,
  unescapeJsString,
  unescapeVueI18nLiterals,
} from './prerender-tool-meta.core.mjs';

export {
  DEFAULT_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
  buildAboutJsonLd,
  buildHreflangAlternates,
  buildToolJsonLd,
  escapeHtml,
  escapeXml,
  extractAboutMetadata,
  generateLlmsFullTxt,
  generateSitemapXml,
  getDocumentLocaleAttributesCore,
  lookupLocaleKey,
  normalizeDescription,
  normalizeSlug,
  parseToolIndexSource,
  renderRouteHtml,
  serializeJsonLd,
  toOpenGraphLocale,
  unescapeJsString,
  unescapeVueI18nLiterals,
};

/**
 * Load the root English locale file (`locales/en.yml`).
 * @param {string} rootDir
 * @returns {Record<string, unknown>}
 */
export function loadEnglishLocale(rootDir) {
  const enPath = path.join(rootDir, 'locales', 'en.yml');
  if (!fs.existsSync(enPath)) {
    return {};
  }
  return yaml.parse(fs.readFileSync(enPath, 'utf-8')) || {};
}

/**
 * Extract active tool metadata from `src/tools/*\/index.ts` using Node fs/path and YAML locales.
 * Excludes `/`, `/404`, dynamic routes, and `redirectFrom` aliases.
 * @param {string} rootDir
 * @param {Record<string, unknown>} [enLocale]
 */
export function extractToolsMetadata(rootDir, enLocale) {
  const localesData = enLocale ?? loadEnglishLocale(rootDir);
  const toolsDir = path.join(rootDir, 'src', 'tools');
  const seenSlugs = new Set();
  const tools = [];

  const entries = fs.readdirSync(toolsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const indexPath = path.join(toolsDir, entry.name, 'index.ts');
    if (!fs.existsSync(indexPath)) {
      continue;
    }

    const content = fs.readFileSync(indexPath, 'utf-8');
    const localEnPath = path.join(toolsDir, entry.name, 'locales', 'en.yml');
    const localLocale = fs.existsSync(localEnPath) ? yaml.parse(fs.readFileSync(localEnPath, 'utf-8')) || {} : {};

    const tool = parseToolIndexSource(content, localesData, localLocale);
    if (!tool || seenSlugs.has(tool.slug)) {
      continue;
    }
    seenSlugs.add(tool.slug);
    tools.push(tool);
  }

  tools.sort((a, b) => {
    const byCategory = a.categoryLabel.localeCompare(b.categoryLabel);
    if (byCategory !== 0) {
      return byCategory;
    }
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) {
      return byName;
    }
    return a.slug.localeCompare(b.slug);
  });

  return tools;
}

function writeRouteFile(distDir, routePath, html) {
  const resolvedDist = path.resolve(distDir);
  const targetDir = path.resolve(resolvedDist, routePath);
  if (!targetDir.startsWith(`${resolvedDist}${path.sep}`)) {
    throw new Error(`Refusing to write outside dist directory for route: ${routePath}`);
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'index.html'), html, 'utf-8');
}

function sortToolsForOutput(tools) {
  return tools.slice().sort((a, b) => {
    const byCategory = a.categoryLabel.localeCompare(b.categoryLabel);
    if (byCategory !== 0) {
      return byCategory;
    }
    const byName = a.name.localeCompare(b.name);
    if (byName !== 0) {
      return byName;
    }
    return a.slug.localeCompare(b.slug);
  });
}

function buildEvaluationIndex(evaluations) {
  const index = new Map();
  for (const evaluation of evaluations) {
    if (evaluation.qualifies) {
      index.set(`${evaluation.slug}::${evaluation.locale}`, evaluation);
    }
  }
  return index;
}

function renderLocalizedToolHtml(templateHtml, tool, locale, evaluation, globalLocale, alternates, origin) {
  const routePath = `${locale}/${tool.slug}`;
  const localizedName = evaluation.localizedName || tool.name;
  const localizedDescription = evaluation.localizedDescription || tool.description;
  const localizedCategory = normalizeDescription(
    lookupLocaleKey(globalLocale, `tools.categories.${tool.category.toLowerCase()}`),
    tool.categoryLabel,
  );
  const privacyNote = tool.hasExternalAccess
    ? undefined
    : normalizeDescription(
        lookupLocaleKey(globalLocale, 'tools.tool.layout.text.runs-entirely-in-your-browser-no-external-requests'),
        'Privacy-first: runs locally in your browser with no server-side processing.',
      );
  const localizedTool = {
    ...tool,
    name: localizedName,
    description: localizedDescription,
    categoryLabel: localizedCategory,
  };

  const html = renderRouteHtml(
    templateHtml,
    {
      slug: tool.slug,
      routePath,
      locale,
      title: `${localizedName} | ${SITE_NAME}`,
      heading: localizedName,
      description: localizedDescription,
      categoryLabel: localizedCategory,
      privacyNote,
      keywords: tool.keywords,
      hasExternalAccess: tool.hasExternalAccess,
      alternates,
      jsonLd: buildToolJsonLd(localizedTool, origin, { locale, routePath }),
    },
    origin,
  );

  return { routePath, html };
}

/**
 * Prerender `/about`, every English tool route, qualifying `/<lang>/<slug>` routes,
 * `dist/llms-full.txt`, `dist/sitemap.xml`, and `dist/locale-routes-manifest.json`.
 * @param {{
 *   rootDir?: string,
 *   distDir?: string,
 *   origin?: string,
 *   availableLocalesEnv?: string,
 *   minCoverage?: string | number,
 *   overridePath?: string,
 * }} [options]
 */
export function prerenderSite(options = {}) {
  const start = performance.now();
  const rootDir = options.rootDir ?? process.cwd();
  const distDir = options.distDir ?? path.join(rootDir, 'dist');
  const origin = (options.origin ?? SITE_ORIGIN).replace(/\/+$/, '');

  const templatePath = path.join(distDir, 'index.html');
  if (!fs.existsSync(templatePath)) {
    throw new Error(`Missing built SPA shell at ${templatePath}. Run vite build first.`);
  }

  const templateHtml = fs.readFileSync(templatePath, 'utf-8');
  const completeness = analyzeLocaleCompleteness({
    rootDir,
    availableLocalesEnv: options.availableLocalesEnv,
    minCoverage: options.minCoverage,
    overridePath: options.overridePath,
  });
  const tools = sortToolsForOutput(completeness.tools);
  const about = extractAboutMetadata(completeness.enGlobal);
  const evalIndex = buildEvaluationIndex(completeness.evaluations);

  const aboutHtml = renderRouteHtml(
    templateHtml,
    {
      slug: about.slug,
      locale: 'en',
      title: about.title,
      heading: about.heading,
      description: about.description,
      jsonLd: buildAboutJsonLd(about, origin),
    },
    origin,
  );
  writeRouteFile(distDir, about.slug, aboutHtml);
  let routesWritten = 1;
  let localizedRoutesWritten = 0;

  // Emit `<url><loc>` entries without repeating 22 `<xhtml:link>` tags on all 10k+ rows,
  // which would push `dist/sitemap.xml` past Cloudflare Workers Static Assets' 25 MiB
  // per-file limit (~25.3 MB uncompressed). Full reciprocal hreflang links live in every
  // prerendered HTML `<head>`.
  const sitemapEntries = [
    { loc: `${origin}/` },
    { loc: `${origin}/${about.slug}` },
  ];

  for (const tool of tools) {
    const publishedLocales = completeness.manifest.tools[tool.slug] ?? [];
    const alternates = buildHreflangAlternates(tool.slug, publishedLocales, origin);

    const toolHtml = renderRouteHtml(
      templateHtml,
      {
        slug: tool.slug,
        locale: 'en',
        title: `${tool.name} | ${SITE_NAME}`,
        heading: tool.name,
        description: tool.description,
        categoryLabel: tool.categoryLabel,
        keywords: tool.keywords,
        hasExternalAccess: tool.hasExternalAccess,
        alternates,
        jsonLd: buildToolJsonLd(tool, origin, { locale: 'en', routePath: tool.slug }),
      },
      origin,
    );
    writeRouteFile(distDir, tool.slug, toolHtml);
    routesWritten += 1;
    sitemapEntries.push({ loc: `${origin}/${tool.slug}` });

    for (const locale of publishedLocales) {
      const evaluation = evalIndex.get(`${tool.slug}::${locale}`);
      if (!evaluation) {
        continue;
      }
      const globalLocale = completeness.globalByLocale[locale] ?? {};
      const { routePath, html } = renderLocalizedToolHtml(
        templateHtml,
        tool,
        locale,
        evaluation,
        globalLocale,
        alternates,
        origin,
      );
      writeRouteFile(distDir, routePath, html);
      routesWritten += 1;
      localizedRoutesWritten += 1;
      sitemapEntries.push({ loc: `${origin}/${routePath}` });
    }
  }

  const llmsFullContent = generateLlmsFullTxt(tools, { origin });
  fs.writeFileSync(path.join(distDir, 'llms-full.txt'), llmsFullContent, 'utf-8');

  const sitemapXml = generateSitemapXml(sitemapEntries);
  fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf-8');

  const manifestJson = `${JSON.stringify(completeness.manifest, null, 2)}\n`;
  fs.writeFileSync(path.join(distDir, 'locale-routes-manifest.json'), manifestJson, 'utf-8');

  const totalDistFiles = countFilesRecursive(distDir);
  const totalHtmlFiles = routesWritten + 1; // +1 for root dist/index.html
  const budget = evaluateAssetsBudget(totalDistFiles);
  const elapsedMs = Math.round(performance.now() - start);
  const llmsBytes = Buffer.byteLength(llmsFullContent, 'utf-8');

  console.log(
    `[prerender-tool-meta] Generated ${routesWritten} route HTML files (${tools.length} English tools + ${localizedRoutesWritten} localized tools + /about), sitemap.xml (${sitemapEntries.length} URLs), locale-routes-manifest.json, and llms-full.txt (${llmsBytes} bytes) in ${elapsedMs}ms`,
  );
  console.log(
    formatCompletenessSummary({
      countsByLocale: completeness.countsByLocale,
      qualifyingPairCount: completeness.qualifyingPairCount,
      totalTools: tools.length,
      totalHtmlFiles,
      totalDistFiles,
      minCoverage: completeness.minCoverage,
      budget,
    }),
  );

  return {
    toolCount: tools.length,
    routesWritten,
    localizedRoutesWritten,
    sitemapUrlCount: sitemapEntries.length,
    totalHtmlFiles,
    totalDistFiles,
    llmsBytes,
    elapsedMs,
    countsByLocale: completeness.countsByLocale,
    budget,
  };
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectExecution) {
  const origin = /^https?:\/\//.test(process.env.HOSTNAME ?? '') ? process.env.HOSTNAME : SITE_ORIGIN;
  prerenderSite({ origin });
}
