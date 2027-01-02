export const SITE_ORIGIN = 'https://tools.christran.io';
export const SITE_NAME = 'sYnTools';
export const DEFAULT_DESCRIPTION =
  'Privacy-first, browser-based collection of developer, networking, security, and IT utilities. Fast, free, and runs locally in your browser.';

const EXCLUDED_ROUTES = new Set(['/', '/404']);

// Single-quoted or double-quoted JS string literal that may contain escaped quotes.
// Matches the non-backtracking pattern used in scripts/extract-tools-desc.mjs.
const quotedValueRegex = (key) => new RegExp(`\\b${key}:[ \\t\\r\\n]+(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`);
const translatedValueRegex = (key) =>
  new RegExp(`\\b${key}:[ \\t\\r\\n]+(?:t|translate)\\([ \\t\\r\\n]*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)")`);
const keywordsBlockRegex = /\bkeywords:\s*\[([\s\S]*?)\]/;
const stringLiteralRegex = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g;

const JS_ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

/**
 * Decode standard JS string escapes the way the JS parser would.
 * @param {string} value
 * @returns {string}
 */
export function unescapeJsString(value) {
  return value.replace(/\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|(.))/g, (_, codePoint, u4, x2, ch) =>
    ch === undefined ? String.fromCodePoint(Number.parseInt(codePoint ?? u4 ?? x2, 16)) : (JS_ESCAPES[ch] ?? ch),
  );
}

/**
 * Decode vue-i18n literal interpolation wrappers such as `{'|'}` or `{'{'}`.
 * @param {string} value
 * @returns {string}
 */
export function unescapeVueI18nLiterals(value) {
  return value.replace(/\{'([^']*)'\}/g, '$1');
}

/**
 * Escape text for safe interpolation into HTML text nodes and double-quoted attributes.
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Collapse newlines and repeated whitespace, falling back when blank.
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizeDescription(value, fallback = DEFAULT_DESCRIPTION) {
  if (typeof value !== 'string') {
    return fallback;
  }
  const normalized = unescapeVueI18nLiterals(value).replace(/\s+/g, ' ').trim();
  return normalized || fallback;
}

/**
 * Normalize a tool route path into a safe relative slug without leading/trailing slashes.
 * Returns null for excluded routes (`/`, `/404`), dynamic routes (`/:id`), or unsafe segments.
 * @param {string} rawPath
 * @returns {string | null}
 */
export function normalizeSlug(rawPath) {
  if (typeof rawPath !== 'string') {
    return null;
  }
  const withoutQuery = rawPath.split(/[?#]/, 1)[0] ?? '';
  const withLeadingSlash = withoutQuery.trim().startsWith('/') ? withoutQuery.trim() : `/${withoutQuery.trim()}`;
  const normalizedPath = withLeadingSlash.replace(/\/+$/, '') || '/';

  if (EXCLUDED_ROUTES.has(normalizedPath) || normalizedPath.includes('/:')) {
    return null;
  }

  const slug = normalizedPath.replace(/^\/+/, '');
  const segments = slug.split('/');
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === '' || segment === '.' || segment === '..' || segment.includes('\0') || !/^[\w.~-]+$/.test(segment),
    )
  ) {
    return null;
  }

  return slug;
}

/**
 * Resolve a dot-separated key from a parsed YAML locale object.
 * @param {Record<string, unknown> | null | undefined} obj
 * @param {string} key
 * @returns {string | undefined}
 */
export function lookupLocaleKey(obj, key) {
  if (!obj || typeof obj !== 'object') {
    return undefined;
  }
  let current = /** @type {unknown} */ (obj);
  for (const part of key.split('.')) {
    if (!current || typeof current !== 'object' || !(part in current)) {
      return undefined;
    }
    current = /** @type {Record<string, unknown>} */ (current)[part];
  }
  return typeof current === 'string' ? current : undefined;
}

function getQuotedMatch(match) {
  if (!match) {
    return undefined;
  }
  const raw = match[1] ?? match[2];
  return raw === undefined ? undefined : unescapeJsString(raw);
}

function humanizeSlug(slug) {
  return slug
    .split('/')
    .pop()
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Parse a tool `index.ts` source file into normalized metadata using the provided locale maps.
 * Returns null for excluded routes (`/`, `/404`, dynamic `/:id` routes) or files without a valid `path`.
 * @param {string} content
 * @param {Record<string, unknown>} localesData
 * @param {Record<string, unknown>} [localLocale]
 * @returns {{
 *   slug: string,
 *   path: string,
 *   name: string,
 *   description: string,
 *   category: string,
 *   categoryLabel: string,
 *   keywords: string[],
 *   hasExternalAccess: boolean,
 * } | null}
 */
export function parseToolIndexSource(content, localesData, localLocale = {}) {
  const rawPath = getQuotedMatch(content.match(quotedValueRegex('path')));
  const slug = normalizeSlug(rawPath ?? '');
  if (!slug) {
    return null;
  }

  const lookup = (key) => lookupLocaleKey(localesData, key) ?? lookupLocaleKey(localLocale, key);
  const i18nKey = slug.replace(/\//g, '');

  const nameKey = getQuotedMatch(content.match(translatedValueRegex('name')));
  const literalName = nameKey ? undefined : getQuotedMatch(content.match(quotedValueRegex('name')));
  const resolvedName =
    (nameKey ? lookup(nameKey) : undefined) ??
    literalName ??
    lookup(`tools.${i18nKey}.title`) ??
    humanizeSlug(slug);
  const name = normalizeDescription(resolvedName, humanizeSlug(slug));

  const descKey = getQuotedMatch(content.match(translatedValueRegex('description')));
  const literalDesc = descKey ? undefined : getQuotedMatch(content.match(quotedValueRegex('description')));
  const resolvedDesc =
    (descKey ? lookup(descKey) : undefined) ??
    (literalDesc && literalDesc.trim() ? literalDesc : undefined) ??
    lookup(`tools.${i18nKey}.description`) ??
    DEFAULT_DESCRIPTION;
  const description = normalizeDescription(resolvedDesc, DEFAULT_DESCRIPTION);

  const category = getQuotedMatch(content.match(quotedValueRegex('category')))?.trim() || 'Development';
  const categoryLabel = normalizeDescription(lookup(`tools.categories.${category.toLowerCase()}`), category);

  const keywords = [];
  const keywordsMatch = content.match(keywordsBlockRegex);
  if (keywordsMatch?.[1]) {
    for (const kwMatch of keywordsMatch[1].matchAll(stringLiteralRegex)) {
      const kw = unescapeJsString(kwMatch[1] ?? kwMatch[2] ?? '').trim();
      if (kw) {
        keywords.push(kw);
      }
    }
  }

  const hasExternalAccess = /\bexternAccessDescription\s*:/.test(content);

  return {
    slug,
    path: `/${slug}`,
    name,
    description,
    category,
    categoryLabel,
    keywords,
    hasExternalAccess,
  };
}

/**
 * Extract `/about` page metadata from a parsed English locale object.
 * @param {Record<string, unknown>} enLocale
 * @returns {{ slug: string, path: string, title: string, heading: string, description: string }}
 */
export function extractAboutMetadata(enLocale) {
  const title = normalizeDescription(lookupLocaleKey(enLocale, 'about.page.document-title'), `About | ${SITE_NAME}`);
  const description = normalizeDescription(lookupLocaleKey(enLocale, 'about.page.meta-description'), DEFAULT_DESCRIPTION);
  return {
    slug: 'about',
    path: '/about',
    title,
    heading: `About ${SITE_NAME}`,
    description,
  };
}

/**
 * Serialize JSON-LD safely for embedding inside a `<script type="application/ld+json">` tag.
 * Escapes `<`, `>`, and `&` so untrusted text can never break out of the script element.
 * @param {unknown} data
 * @returns {string}
 */
export function serializeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/**
 * Build `SoftwareApplication` JSON-LD for a tool route.
 * @param {{ slug: string, name: string, description: string, categoryLabel: string, keywords?: string[] }} tool
 * @param {string} [origin]
 * @returns {Record<string, unknown>}
 */
export function buildToolJsonLd(tool, origin = SITE_ORIGIN) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: tool.name,
    description: tool.description,
    url: `${cleanOrigin}/${tool.slug}`,
    applicationCategory: tool.categoryLabel,
    operatingSystem: 'Web',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    isPartOf: {
      '@type': 'WebApplication',
      name: SITE_NAME,
      url: `${cleanOrigin}/`,
    },
  };

  if (tool.keywords && tool.keywords.length > 0) {
    jsonLd.keywords = tool.keywords.join(', ');
  }

  return jsonLd;
}

/**
 * Build `AboutPage` JSON-LD for `/about`.
 * @param {{ slug: string, title: string, description: string }} about
 * @param {string} [origin]
 * @returns {Record<string, unknown>}
 */
export function buildAboutJsonLd(about, origin = SITE_ORIGIN) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    name: about.title,
    description: about.description,
    url: `${cleanOrigin}/${about.slug}`,
    isPartOf: {
      '@type': 'WebApplication',
      name: SITE_NAME,
      url: `${cleanOrigin}/`,
    },
  };
}

function replaceOrInsertHeadTag(html, regex, replacement) {
  if (regex.test(html)) {
    return html.replace(regex, () => replacement);
  }
  return html.replace(/<\/head>/i, () => `    ${replacement}\n  </head>`);
}

function buildNoscriptHtml(meta, origin) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const lines = [
    '<noscript>',
    '      <main>',
    `        <h1>${escapeHtml(meta.heading)}</h1>`,
    `        <p>${escapeHtml(meta.description)}</p>`,
  ];

  if (meta.categoryLabel) {
    lines.push(`        <p>Category: ${escapeHtml(meta.categoryLabel)}</p>`);
  }

  const privacyNote = meta.hasExternalAccess
    ? 'Runs in your browser; some optional features may make external requests.'
    : 'Privacy-first: runs locally in your browser with no server-side processing.';
  lines.push(`        <p>${escapeHtml(privacyNote)}</p>`);
  lines.push(`        <p><a href="${escapeHtml(`${cleanOrigin}/`)}">Back to ${escapeHtml(SITE_NAME)}</a></p>`);
  lines.push('      </main>', '    </noscript>');
  return lines.join('\n');
}

/**
 * Transform the root SPA `index.html` into a route-specific static HTML document.
 * Uses function replacers so `$` sequences in tool metadata are never interpreted by `String.prototype.replace`.
 * @param {string} templateHtml
 * @param {{
 *   slug: string,
 *   title: string,
 *   heading: string,
 *   description: string,
 *   categoryLabel?: string,
 *   keywords?: string[],
 *   hasExternalAccess?: boolean,
 *   jsonLd: Record<string, unknown>,
 * }} meta
 * @param {string} [origin]
 * @returns {string}
 */
export function renderRouteHtml(templateHtml, meta, origin = SITE_ORIGIN) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const canonicalUrl = `${cleanOrigin}/${meta.slug}`;
  const escapedTitle = escapeHtml(meta.title);
  const escapedDescription = escapeHtml(meta.description);
  const escapedUrl = escapeHtml(canonicalUrl);

  let html = templateHtml;

  html = replaceOrInsertHeadTag(html, /<title>[\s\S]*?<\/title>/i, `<title>${escapedTitle}</title>`);
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="description"[^>]*>/i,
    `<meta name="description" content="${escapedDescription}" />`,
  );
  html = replaceOrInsertHeadTag(
    html,
    /<link\s+rel="canonical"[^>]*>/i,
    `<link rel="canonical" href="${escapedUrl}" />`,
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:title"[^>]*>/i,
    `<meta property="og:title" content="${escapedTitle}" />`,
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${escapedDescription}" />`,
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:url"[^>]*>/i,
    `<meta property="og:url" content="${escapedUrl}" />`,
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:title"[^>]*>/i,
    `<meta name="twitter:title" content="${escapedTitle}" />`,
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:description"[^>]*>/i,
    `<meta name="twitter:description" content="${escapedDescription}" />`,
  );

  if (meta.keywords && meta.keywords.length > 0) {
    const escapedKeywords = escapeHtml(meta.keywords.join(', '));
    html = replaceOrInsertHeadTag(
      html,
      /<meta\s+name="keywords"[^>]*>/i,
      `<meta name="keywords" content="${escapedKeywords}" />`,
    );
  }

  const jsonLdScript = `<script type="application/ld+json">${serializeJsonLd(meta.jsonLd)}</script>`;
  html = replaceOrInsertHeadTag(
    html,
    /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i,
    jsonLdScript,
  );

  const noscriptBlock = buildNoscriptHtml(meta, cleanOrigin);
  if (/<noscript>[\s\S]*?<\/noscript>/i.test(html)) {
    html = html.replace(/<noscript>[\s\S]*?<\/noscript>/i, () => noscriptBlock);
  } else if (/<div\s+id="app"><\/div>/i.test(html)) {
    html = html.replace(/<div\s+id="app"><\/div>/i, (match) => `${match}\n    ${noscriptBlock}`);
  } else {
    html = html.replace(/<\/body>/i, () => `    ${noscriptBlock}\n  </body>`);
  }

  return html;
}

/**
 * Generate the full Markdown tool catalog for `dist/llms-full.txt`.
 * @param {Array<{ slug: string, name: string, description: string, categoryLabel: string }>} tools
 * @param {{ origin?: string }} [options]
 * @returns {string}
 */
export function generateLlmsFullTxt(tools, options = {}) {
  const cleanOrigin = (options.origin ?? SITE_ORIGIN).replace(/\/+$/, '');
  const grouped = new Map();

  for (const tool of tools) {
    const category = tool.categoryLabel || 'Development';
    if (!grouped.has(category)) {
      grouped.set(category, []);
    }
    grouped.get(category).push(tool);
  }

  const lines = [
    `# ${SITE_NAME} — Full Tool Catalog`,
    '',
    '> Privacy-first, browser-based collection of developer, networking, security, and IT utilities built by Chris Tran (`sYnVerse`).',
    '',
    `**Live site:** ${cleanOrigin}/`,
    '**Source code:** https://github.com/sYnVerse/sYnTools',
    '**Portfolio:** https://christran.io',
    `**Summary:** ${cleanOrigin}/llms.txt`,
    `**Sitemap:** ${cleanOrigin}/sitemap.xml`,
    `**Search:** ${cleanOrigin}/.well-known/search?q={query}`,
    '',
    '## Architecture & Privacy',
    '',
    `${SITE_NAME} runs client-side in your browser using JavaScript and WebAssembly (WASM) modules. Inputs, keys, configs, and files are processed locally with zero server-side processing and zero tracking.`,
    '',
    `## Tools (${tools.length})`,
    '',
  ];

  const sortedCategories = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));
  for (const category of sortedCategories) {
    const categoryTools = grouped.get(category).slice().sort((a, b) => a.name.localeCompare(b.name));
    lines.push(`### ${category}`);
    lines.push('');
    for (const tool of categoryTools) {
      const desc = normalizeDescription(tool.description, DEFAULT_DESCRIPTION);
      lines.push(`- [${tool.name}](${cleanOrigin}/${tool.slug}) — ${desc}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
