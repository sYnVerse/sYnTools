export const SITE_HOST = 'tools.christran.io';
export const SITE_ORIGIN = `https://${SITE_HOST}`;
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const MAX_BATCH_SIZE = 10_000;
export const KEY_PATTERN = /^[a-f0-9]{32}$/;
export const KEY_FILENAME_PATTERN = /^([a-f0-9]{32})\.txt$/;

const LOC_TAG_PATTERN = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
const XML_ENTITY_PATTERN = /&(amp|lt|gt|quot|apos);/g;
const XML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * Decode standard XML character entities in a single pass.
 * @param {string} value
 * @returns {string}
 */
export function decodeXmlEntities(value) {
  return value.replace(XML_ENTITY_PATTERN, (_, name) => XML_ENTITIES[name] ?? `&${name};`);
}

/**
 * Normalize an origin string by stripping trailing slashes.
 * @param {string} origin
 * @returns {string}
 */
function normalizeOrigin(origin) {
  return new URL(origin).origin;
}

/**
 * Parse and validate a candidate URL against an allowed origin.
 * @param {string} rawUrl
 * @param {string} allowedOrigin
 * @returns {string | null}
 */
function parseAllowedUrl(rawUrl, allowedOrigin) {
  const decoded = decodeXmlEntities(rawUrl).trim();
  if (!decoded) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(decoded);
  } catch {
    return null;
  }

  if (parsed.origin !== allowedOrigin) {
    return null;
  }

  return parsed.href;
}

/**
 * Extract unique `<loc>` URLs matching the allowed origin from sitemap XML.
 * @param {string} xml
 * @param {string} [allowedOrigin]
 * @returns {string[]}
 */
export function extractSitemapUrls(xml, allowedOrigin = SITE_ORIGIN) {
  const normalizedOrigin = normalizeOrigin(allowedOrigin);
  const urls = new Set();

  for (const match of xml.matchAll(LOC_TAG_PATTERN)) {
    const validUrl = parseAllowedUrl(match[1], normalizedOrigin);
    if (validUrl) {
      urls.add(validUrl);
    }
  }

  return Array.from(urls);
}

/**
 * Partition URLs into batches of at most `maxBatchSize` entries.
 * @param {string[]} urls
 * @param {number} [maxBatchSize]
 * @returns {string[][]}
 */
export function chunkUrls(urls, maxBatchSize = MAX_BATCH_SIZE) {
  if (!Number.isInteger(maxBatchSize) || maxBatchSize < 1) {
    throw new RangeError(`maxBatchSize must be a positive integer, got ${maxBatchSize}`);
  }

  const batches = [];
  for (let i = 0; i < urls.length; i += maxBatchSize) {
    batches.push(urls.slice(i, i + maxBatchSize));
  }

  return batches;
}

/**
 * Build an IndexNow JSON submission payload.
 * @param {{ host?: string, key: string, keyLocation?: string, urlList: string[] }} options
 * @returns {{ host: string, key: string, keyLocation: string, urlList: string[] }}
 */
export function buildIndexNowPayload({ host = SITE_HOST, key, keyLocation, urlList }) {
  if (!KEY_PATTERN.test(key)) {
    throw new Error(`Invalid IndexNow key format: expected 32 lowercase hex characters, got "${key}"`);
  }

  const resolvedKeyLocation = keyLocation ?? `https://${host}/${key}.txt`;
  return {
    host,
    key,
    keyLocation: resolvedKeyLocation,
    urlList,
  };
}

/**
 * Return matching IndexNow key stems from a list of directory entry names.
 * @param {string[]} entryNames
 * @returns {string[]}
 */
export function findKeyCandidates(entryNames) {
  const keys = [];
  for (const name of entryNames) {
    const match = KEY_FILENAME_PATTERN.exec(name);
    if (match?.[1]) {
      keys.push(match[1]);
    }
  }

  return keys.sort();
}

/**
 * Validate that an IndexNow key file's contents match its filename stem verbatim.
 * @param {string} key
 * @param {string} content
 * @returns {boolean}
 */
export function isValidKeyFileContent(key, content) {
  return KEY_PATTERN.test(key) && content === key;
}

/**
 * Treat HTTP 200 (OK) and 202 (Accepted) as successful IndexNow submissions.
 * @param {number} status
 * @returns {boolean}
 */
export function isIndexNowSuccessStatus(status) {
  return status === 200 || status === 202;
}

/**
 * Parse supported CLI flags for `scripts/notify-indexnow.mjs`.
 * @param {string[]} argv
 * @returns {{ dryRun: boolean }}
 */
export function parseCliArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
  };
}
