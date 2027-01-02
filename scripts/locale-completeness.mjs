import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'yaml';
import {
  DEFAULT_LOCALE,
  DEFAULT_MIN_COVERAGE,
  buildLocaleRoutesManifest,
  evaluateAssetsBudget,
  evaluateToolLocale,
  filterAvailableLocales,
  formatCompletenessSummary,
  parseMinCoverage,
} from './locale-completeness.core.mjs';
import { parseToolIndexSource } from './prerender-tool-meta.core.mjs';

export {
  DEFAULT_LOCALE,
  DEFAULT_MIN_COVERAGE,
  buildLocaleRoutesManifest,
  evaluateAssetsBudget,
  evaluateToolLocale,
  filterAvailableLocales,
  formatCompletenessSummary,
  parseMinCoverage,
};

const quotedValueRegex = (key) => new RegExp(`\\b${key}:[ \\t\\r\\n]+(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`);
const translatedValueRegex = (key) =>
  new RegExp(`\\b${key}:[ \\t\\r\\n]+(?:t|translate)\\([ \\t\\r\\n]*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`);

function extractQuotedKey(content, key) {
  const match = content.match(translatedValueRegex(key));
  return match ? (match[1] ?? match[2] ?? undefined) : undefined;
}

function hasLiteralValue(content, key) {
  if (extractQuotedKey(content, key)) {
    return false;
  }
  return quotedValueRegex(key).test(content);
}

/**
 * Parse a YAML locale file, returning an empty object if missing or empty.
 * @param {string} filePath
 * @returns {Record<string, unknown>}
 */
export function loadLocaleYaml(filePath) {
  if (!fs.existsSync(filePath)) {
    return {};
  }
  return yaml.parse(fs.readFileSync(filePath, 'utf-8')) || {};
}

/**
 * Discover enabled non-English locales from `locales/*.yml`, respecting `VITE_AVAILABLE_LOCALES`.
 * @param {string} rootDir
 * @param {string} [availableEnv]
 * @returns {string[]}
 */
export function discoverSupportedLocales(rootDir, availableEnv = process.env.VITE_AVAILABLE_LOCALES) {
  const localesDir = path.join(rootDir, 'locales');
  if (!fs.existsSync(localesDir)) {
    return [];
  }
  const allLocales = fs
    .readdirSync(localesDir)
    .filter((file) => file.endsWith('.yml'))
    .map((file) => file.replace(/\.yml$/, ''));
  return filterAvailableLocales(allLocales, availableEnv);
}

/**
 * Load optional central locale-route override configuration.
 * @param {string} rootDir
 * @param {string} [overridePath]
 * @returns {{ include: Record<string, boolean | string | string[]>, exclude: Record<string, boolean | string | string[]> }}
 */
export function loadLocaleRouteOverrides(rootDir, overridePath) {
  const targetPath = overridePath ?? path.join(rootDir, 'scripts', 'locale-route-overrides.json');
  if (!fs.existsSync(targetPath)) {
    return { include: {}, exclude: {} };
  }
  const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8')) || {};
  return {
    include: parsed.include && typeof parsed.include === 'object' ? parsed.include : {},
    exclude: parsed.exclude && typeof parsed.exclude === 'object' ? parsed.exclude : {},
  };
}

/**
 * Discover active tools using the exact same rules as `prerender-tool-meta.mjs`.
 * Tracks the source directory name and translation key names alongside parsed metadata.
 * @param {string} rootDir
 * @param {Record<string, unknown>} [enLocale]
 */
export function discoverToolsForCompleteness(rootDir, enLocale) {
  const enGlobal = enLocale ?? loadLocaleYaml(path.join(rootDir, 'locales', 'en.yml'));
  const toolsDir = path.join(rootDir, 'src', 'tools');
  const seenSlugs = new Set();
  const tools = [];

  if (!fs.existsSync(toolsDir)) {
    return tools;
  }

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
    const enLocal = loadLocaleYaml(path.join(toolsDir, entry.name, 'locales', 'en.yml'));
    const parsed = parseToolIndexSource(content, enGlobal, enLocal);
    if (!parsed || seenSlugs.has(parsed.slug)) {
      continue;
    }

    seenSlugs.add(parsed.slug);
    tools.push({
      ...parsed,
      dirName: entry.name,
      i18nKey: parsed.slug.replace(/\//g, ''),
      nameKey: extractQuotedKey(content, 'name'),
      descriptionKey: extractQuotedKey(content, 'description'),
      hasLiteralName: hasLiteralValue(content, 'name'),
      hasLiteralDescription: hasLiteralValue(content, 'description'),
      enLocal,
    });
  }

  return tools;
}

/**
 * Evaluate translation completeness for all active tools across all enabled non-English locales.
 * @param {{
 *   rootDir?: string,
 *   availableLocalesEnv?: string,
 *   minCoverage?: string | number,
 *   overridePath?: string,
 *   enLocale?: Record<string, unknown>,
 * }} [options]
 */
export function analyzeLocaleCompleteness(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const minCoverage = parseMinCoverage(options.minCoverage ?? process.env.SYNTOOLS_LOCALE_MIN_COVERAGE);
  const locales = discoverSupportedLocales(rootDir, options.availableLocalesEnv);
  const overrides = loadLocaleRouteOverrides(rootDir, options.overridePath);
  const enGlobal = options.enLocale ?? loadLocaleYaml(path.join(rootDir, 'locales', 'en.yml'));
  const tools = discoverToolsForCompleteness(rootDir, enGlobal);

  /** @type {Record<string, Record<string, unknown>>} */
  const globalByLocale = {};
  for (const locale of locales) {
    globalByLocale[locale] = loadLocaleYaml(path.join(rootDir, 'locales', `${locale}.yml`));
  }

  /** @type {Record<string, number>} */
  const countsByLocale = Object.fromEntries(locales.map((locale) => [locale, 0]));
  const evaluations = [];
  let qualifyingPairCount = 0;

  for (const tool of tools) {
    const toolLocalesDir = path.join(rootDir, 'src', 'tools', tool.dirName, 'locales');
    const hasLocalLocales = fs.existsSync(toolLocalesDir);
    for (const locale of locales) {
      const localeLocal = hasLocalLocales ? loadLocaleYaml(path.join(toolLocalesDir, `${locale}.yml`)) : {};
      const evaluation = evaluateToolLocale({
        slug: tool.slug,
        locale,
        i18nKey: tool.i18nKey,
        nameKey: tool.nameKey,
        descriptionKey: tool.descriptionKey,
        enGlobal,
        localeGlobal: globalByLocale[locale],
        enLocal: tool.enLocal,
        localeLocal,
        minCoverage,
        overrides,
      });
      evaluations.push(evaluation);
      if (evaluation.qualifies) {
        countsByLocale[locale] += 1;
        qualifyingPairCount += 1;
      }
    }
  }

  const manifest = buildLocaleRoutesManifest(locales, evaluations);

  return {
    locales,
    tools,
    enGlobal,
    globalByLocale,
    evaluations,
    countsByLocale,
    qualifyingPairCount,
    manifest,
    minCoverage,
  };
}

/**
 * Count all files recursively under a directory.
 * @param {string} targetDir
 * @returns {number}
 */
export function countFilesRecursive(targetDir) {
  if (!fs.existsSync(targetDir)) {
    return 0;
  }
  let count = 0;
  for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
    const fullPath = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      count += countFilesRecursive(fullPath);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectExecution) {
  const result = analyzeLocaleCompleteness();
  const totalHtmlFiles = result.tools.length + 2 + result.qualifyingPairCount;
  const totalDistFiles = countFilesRecursive(path.join(process.cwd(), 'dist'));
  const budget = evaluateAssetsBudget(totalDistFiles);
  console.log(
    formatCompletenessSummary({
      countsByLocale: result.countsByLocale,
      qualifyingPairCount: result.qualifyingPairCount,
      totalTools: result.tools.length,
      totalHtmlFiles,
      totalDistFiles,
      minCoverage: result.minCoverage,
      budget,
    }),
  );
}
