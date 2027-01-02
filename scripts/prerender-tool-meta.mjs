import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'yaml';
import {
  DEFAULT_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
  buildAboutJsonLd,
  buildToolJsonLd,
  escapeHtml,
  extractAboutMetadata,
  generateLlmsFullTxt,
  lookupLocaleKey,
  normalizeDescription,
  normalizeSlug,
  parseToolIndexSource,
  renderRouteHtml,
  serializeJsonLd,
  unescapeJsString,
  unescapeVueI18nLiterals,
} from './prerender-tool-meta.core.mjs';

export {
  DEFAULT_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
  buildAboutJsonLd,
  buildToolJsonLd,
  escapeHtml,
  extractAboutMetadata,
  generateLlmsFullTxt,
  lookupLocaleKey,
  normalizeDescription,
  normalizeSlug,
  parseToolIndexSource,
  renderRouteHtml,
  serializeJsonLd,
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

function writeRouteFile(distDir, slug, html) {
  const resolvedDist = path.resolve(distDir);
  const targetDir = path.resolve(resolvedDist, slug);
  if (!targetDir.startsWith(`${resolvedDist}${path.sep}`)) {
    throw new Error(`Refusing to write outside dist directory for slug: ${slug}`);
  }
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'index.html'), html, 'utf-8');
}

/**
 * Prerender `/about`, every tool route `dist/<slug>/index.html`, and `dist/llms-full.txt`.
 * @param {{ rootDir?: string, distDir?: string, origin?: string }} [options]
 * @returns {{ toolCount: number, routesWritten: number, llmsBytes: number, elapsedMs: number }}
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
  const enLocale = loadEnglishLocale(rootDir);
  const tools = extractToolsMetadata(rootDir, enLocale);
  const about = extractAboutMetadata(enLocale);

  const aboutHtml = renderRouteHtml(
    templateHtml,
    {
      slug: about.slug,
      title: about.title,
      heading: about.heading,
      description: about.description,
      jsonLd: buildAboutJsonLd(about, origin),
    },
    origin,
  );
  writeRouteFile(distDir, about.slug, aboutHtml);
  let routesWritten = 1;

  for (const tool of tools) {
    const toolHtml = renderRouteHtml(
      templateHtml,
      {
        slug: tool.slug,
        title: `${tool.name} | ${SITE_NAME}`,
        heading: tool.name,
        description: tool.description,
        categoryLabel: tool.categoryLabel,
        keywords: tool.keywords,
        hasExternalAccess: tool.hasExternalAccess,
        jsonLd: buildToolJsonLd(tool, origin),
      },
      origin,
    );
    writeRouteFile(distDir, tool.slug, toolHtml);
    routesWritten += 1;
  }

  const llmsFullContent = generateLlmsFullTxt(tools, { origin });
  const llmsFullPath = path.join(distDir, 'llms-full.txt');
  fs.writeFileSync(llmsFullPath, llmsFullContent, 'utf-8');

  const elapsedMs = Math.round(performance.now() - start);
  const llmsBytes = Buffer.byteLength(llmsFullContent, 'utf-8');

  console.log(
    `[prerender-tool-meta] Generated ${routesWritten} route HTML files (${tools.length} tools + /about) and llms-full.txt (${llmsBytes} bytes) in ${elapsedMs}ms`,
  );

  return { toolCount: tools.length, routesWritten, llmsBytes, elapsedMs };
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectExecution) {
  const origin = /^https?:\/\//.test(process.env.HOSTNAME ?? '') ? process.env.HOSTNAME : SITE_ORIGIN;
  prerenderSite({ origin });
}
