import { unescapeVueI18nLiterals } from './prerender-tool-meta.core.mjs';

export const DEFAULT_LOCALE = 'en';
export const DEFAULT_MIN_COVERAGE = 0.95;
export const CF_ASSETS_FREE_LIMIT = 20000;
export const CF_ASSETS_PAID_LIMIT = 100000;
export const CF_ASSETS_FREE_WARN_RATIO = 0.8;

/**
 * Normalize text for completeness comparison (decode vue-i18n literals, collapse whitespace, trim).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeComparableText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return unescapeVueI18nLiterals(value).replace(/\s+/g, ' ').trim();
}

/**
 * Parse `SYNTOOLS_LOCALE_MIN_COVERAGE` into a number within `[0, 1]`.
 * @param {string | number | undefined} rawValue
 * @returns {number}
 */
export function parseMinCoverage(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return DEFAULT_MIN_COVERAGE;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(`Invalid SYNTOOLS_LOCALE_MIN_COVERAGE value: ${JSON.stringify(rawValue)}. Expected a number in [0, 1].`);
  }
  return parsed;
}

/**
 * Filter discovered non-English locales using `VITE_AVAILABLE_LOCALES` rules,
 * preserving exact BCP-47 casing (e.g., `zh-TW`, `zh`).
 * @param {string[]} allLocales
 * @param {string | undefined} availableEnv
 * @returns {string[]}
 */
export function filterAvailableLocales(allLocales, availableEnv) {
  const nonEnglish = Array.from(new Set(allLocales.filter((locale) => locale && locale !== DEFAULT_LOCALE))).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const raw = String(availableEnv ?? '*').trim();
  if (raw === '' || raw === '*' || raw === 'all') {
    return nonEnglish;
  }
  const wanted = new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  return nonEnglish.filter((locale) => wanted.has(locale));
}

/**
 * Collect dot-separated leaf paths whose value is a non-empty trimmed string.
 * @param {unknown} obj
 * @param {string} [prefix]
 * @param {Map<string, string>} [out]
 * @returns {Map<string, string>}
 */
export function flattenNonEmptyStrings(obj, prefix = '', out = new Map()) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return out;
  }
  for (const [key, value] of Object.entries(obj)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      if (value.trim().length > 0) {
        out.set(nextPath, value);
      }
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenNonEmptyStrings(value, nextPath, out);
    }
  }
  return out;
}

function getNestedValue(obj, dotPath) {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  let current = /** @type {unknown} */ (obj);
  for (const part of dotPath.split('.')) {
    if (!current || typeof current !== 'object' || !(part in current)) {
      return undefined;
    }
    current = /** @type {Record<string, unknown>} */ (current)[part];
  }
  return current;
}

function lookupString(primary, secondary, key) {
  if (!key) {
    return '';
  }
  const first = getNestedValue(primary, key);
  if (typeof first === 'string' && first.trim().length > 0) {
    return first;
  }
  const second = getNestedValue(secondary, key);
  if (typeof second === 'string' && second.trim().length > 0) {
    return second;
  }
  return '';
}

function matchesOverrideEntry(entry, locale) {
  if (entry === true || entry === '*') {
    return true;
  }
  if (Array.isArray(entry)) {
    return entry.includes('*') || entry.includes(locale);
  }
  return false;
}

/**
 * Resolve explicit central override for a `(slug, locale)` pair.
 * `exclude` takes precedence over `include`.
 * @param {{ include?: Record<string, boolean | string | string[]>, exclude?: Record<string, boolean | string | string[]> } | null | undefined} overrides
 * @param {string} slug
 * @param {string} locale
 * @returns {'exclude' | 'include' | null}
 */
export function resolveOverrideDecision(overrides, slug, locale) {
  if (!overrides || typeof overrides !== 'object') {
    return null;
  }
  if (overrides.exclude && matchesOverrideEntry(overrides.exclude[slug], locale)) {
    return 'exclude';
  }
  if (overrides.include && matchesOverrideEntry(overrides.include[slug], locale)) {
    return 'include';
  }
  return null;
}

function collectToolLeafMap(globalLocale, localLocale, i18nKey) {
  const map = new Map();
  const globalEntry = getNestedValue(globalLocale, `tools.${i18nKey}`);
  if (globalEntry && typeof globalEntry === 'object' && !Array.isArray(globalEntry)) {
    flattenNonEmptyStrings(globalEntry, `tools.${i18nKey}`, map);
  }
  if (localLocale && typeof localLocale === 'object' && !Array.isArray(localLocale)) {
    flattenNonEmptyStrings(localLocale, '', map);
  }
  return map;
}

function resolveToolTextField(keys, primaryGlobal, primaryLocal) {
  for (const key of keys) {
    const value = lookupString(primaryGlobal, primaryLocal, key);
    if (value) {
      return value;
    }
  }
  return '';
}

/**
 * Evaluate whether a single `(tool, locale)` pair qualifies for a localized static route.
 * @param {{
 *   slug: string,
 *   locale: string,
 *   i18nKey?: string,
 *   nameKey?: string,
 *   descriptionKey?: string,
 *   enGlobal?: Record<string, unknown>,
 *   localeGlobal?: Record<string, unknown>,
 *   enLocal?: Record<string, unknown>,
 *   localeLocal?: Record<string, unknown>,
 *   minCoverage?: number,
 *   overrides?: { include?: Record<string, boolean | string | string[]>, exclude?: Record<string, boolean | string | string[]> },
 * }} input
 */
export function evaluateToolLocale(input) {
  const {
    slug,
    locale,
    i18nKey = slug.replace(/\//g, ''),
    nameKey,
    descriptionKey,
    enGlobal = {},
    localeGlobal = {},
    enLocal = {},
    localeLocal = {},
    minCoverage = DEFAULT_MIN_COVERAGE,
    overrides,
  } = input;

  const override = resolveOverrideDecision(overrides, slug, locale);
  const nameKeys = [nameKey, `tools.${i18nKey}.title`].filter(Boolean);
  const descKeys = [descriptionKey, `tools.${i18nKey}.description`].filter(Boolean);

  const enName = normalizeComparableText(resolveToolTextField(nameKeys, enGlobal, enLocal));
  const enDescription = normalizeComparableText(resolveToolTextField(descKeys, enGlobal, enLocal));
  const localizedName = normalizeComparableText(resolveToolTextField(nameKeys, localeGlobal, localeLocal));
  const localizedDescription = normalizeComparableText(resolveToolTextField(descKeys, localeGlobal, localeLocal));

  const enLeaves = collectToolLeafMap(enGlobal, enLocal, i18nKey);
  const localeLeaves = collectToolLeafMap(localeGlobal, localeLocal, i18nKey);
  const totalKeys = enLeaves.size;
  let translatedKeys = 0;
  for (const key of enLeaves.keys()) {
    if (localeLeaves.has(key)) {
      translatedKeys += 1;
    }
  }
  const coverage = totalKeys > 0 ? translatedKeys / totalKeys : 0;

  const baseResult = {
    slug,
    locale,
    enName,
    enDescription,
    localizedName,
    localizedDescription,
    translatedKeys,
    totalKeys,
    coverage,
  };

  if (override === 'exclude') {
    return { ...baseResult, qualifies: false, reason: 'override-exclude' };
  }
  if (override === 'include') {
    return { ...baseResult, qualifies: true, reason: 'override-include' };
  }
  if (!localizedName) {
    return { ...baseResult, qualifies: false, reason: 'missing-name' };
  }
  if (!localizedDescription) {
    return { ...baseResult, qualifies: false, reason: 'missing-description' };
  }
  if (enName && localizedName === enName) {
    return { ...baseResult, qualifies: false, reason: 'name-matches-english' };
  }
  if (enDescription && localizedDescription === enDescription) {
    return { ...baseResult, qualifies: false, reason: 'description-matches-english' };
  }
  if (totalKeys === 0) {
    return { ...baseResult, qualifies: false, reason: 'no-english-keys' };
  }
  if (coverage < minCoverage) {
    return { ...baseResult, qualifies: false, reason: 'below-threshold' };
  }
  return { ...baseResult, qualifies: true, reason: 'qualified' };
}

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Build the deterministic client manifest listing published locales per tool slug.
 * @param {string[]} locales
 * @param {Array<{ slug: string, locale: string, qualifies: boolean }>} evaluations
 * @returns {{ locales: string[], tools: Record<string, string[]> }}
 */
export function buildLocaleRoutesManifest(locales, evaluations) {
  const sortedLocales = Array.from(new Set(locales)).sort(compareAscii);
  const bySlug = new Map();

  for (const evaluation of evaluations) {
    if (!evaluation.qualifies) {
      continue;
    }
    if (!bySlug.has(evaluation.slug)) {
      bySlug.set(evaluation.slug, []);
    }
    bySlug.get(evaluation.slug).push(evaluation.locale);
  }

  /** @type {Record<string, string[]>} */
  const tools = {};
  for (const slug of Array.from(bySlug.keys()).sort(compareAscii)) {
    tools[slug] = Array.from(new Set(bySlug.get(slug))).sort(compareAscii);
  }

  return { locales: sortedLocales, tools };
}

/**
 * Evaluate total `dist/` file count against Cloudflare Workers Static Assets limits.
 * @param {number} totalFiles
 * @returns {{
 *   totalFiles: number,
 *   freeLimit: number,
 *   paidLimit: number,
 *   status: 'ok' | 'warn-free' | 'exceeds-free' | 'exceeds-paid',
 *   warning: string | null,
 * }}
 */
export function evaluateAssetsBudget(totalFiles) {
  const warnThreshold = Math.floor(CF_ASSETS_FREE_LIMIT * CF_ASSETS_FREE_WARN_RATIO);
  if (totalFiles > CF_ASSETS_PAID_LIMIT) {
    return {
      totalFiles,
      freeLimit: CF_ASSETS_FREE_LIMIT,
      paidLimit: CF_ASSETS_PAID_LIMIT,
      status: 'exceeds-paid',
      warning: `Total dist/ files (${totalFiles}) exceed Cloudflare Workers Static Assets Paid limit (${CF_ASSETS_PAID_LIMIT}).`,
    };
  }
  if (totalFiles > CF_ASSETS_FREE_LIMIT) {
    return {
      totalFiles,
      freeLimit: CF_ASSETS_FREE_LIMIT,
      paidLimit: CF_ASSETS_PAID_LIMIT,
      status: 'exceeds-free',
      warning: `Total dist/ files (${totalFiles}) exceed Cloudflare Workers Static Assets Free limit (${CF_ASSETS_FREE_LIMIT}); Paid plan (${CF_ASSETS_PAID_LIMIT}) required.`,
    };
  }
  if (totalFiles >= warnThreshold) {
    return {
      totalFiles,
      freeLimit: CF_ASSETS_FREE_LIMIT,
      paidLimit: CF_ASSETS_PAID_LIMIT,
      status: 'warn-free',
      warning: `Total dist/ files (${totalFiles}) are approaching Cloudflare Workers Static Assets Free limit (${CF_ASSETS_FREE_LIMIT}).`,
    };
  }
  return {
    totalFiles,
    freeLimit: CF_ASSETS_FREE_LIMIT,
    paidLimit: CF_ASSETS_PAID_LIMIT,
    status: 'ok',
    warning: null,
  };
}

/**
 * Format a concise build summary for locale completeness and static asset counts.
 * @param {{
 *   countsByLocale: Record<string, number>,
 *   qualifyingPairCount: number,
 *   totalTools: number,
 *   totalHtmlFiles: number,
 *   totalDistFiles: number,
 *   minCoverage: number,
 *   budget: ReturnType<typeof evaluateAssetsBudget>,
 * }} summary
 * @returns {string}
 */
export function formatCompletenessSummary(summary) {
  const localeStats = Object.keys(summary.countsByLocale)
    .sort(compareAscii)
    .map((locale) => `${locale}=${summary.countsByLocale[locale]}`)
    .join(', ');
  const lines = [
    `[locale-completeness] Threshold=${summary.minCoverage} | Tools=${summary.totalTools} | Qualifying pairs=${summary.qualifyingPairCount} | HTML files=${summary.totalHtmlFiles} | dist files=${summary.totalDistFiles} (CF limits: ${summary.budget.freeLimit} Free / ${summary.budget.paidLimit} Paid)`,
    `[locale-completeness] Per locale: ${localeStats || 'none'}`,
  ];
  if (summary.budget.warning) {
    lines.push(`[locale-completeness] WARNING: ${summary.budget.warning}`);
  }
  return lines.join('\n');
}
