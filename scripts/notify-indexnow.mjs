import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  INDEXNOW_ENDPOINT,
  MAX_BATCH_SIZE,
  SITE_HOST,
  SITE_ORIGIN,
  buildIndexNowPayload,
  chunkUrls,
  extractSitemapUrls,
  findKeyCandidates,
  isIndexNowSuccessStatus,
  isValidKeyFileContent,
  parseCliArgs,
} from './notify-indexnow.core.mjs';

export {
  INDEXNOW_ENDPOINT,
  MAX_BATCH_SIZE,
  SITE_HOST,
  SITE_ORIGIN,
  buildIndexNowPayload,
  chunkUrls,
  extractSitemapUrls,
  findKeyCandidates,
  isIndexNowSuccessStatus,
  isValidKeyFileContent,
  parseCliArgs,
};

export const DEFAULT_TIMEOUT_MS = 15_000;
const SAMPLE_URL_LIMIT = 5;

/**
 * Discover and validate the unique `public/<32-hex>.txt` IndexNow key file.
 * @param {string} publicDir
 * @returns {{ key: string, filename: string, filePath: string }}
 */
export function discoverIndexNowKey(publicDir) {
  const entryNames = fs.readdirSync(publicDir);
  const candidates = findKeyCandidates(entryNames);

  if (candidates.length !== 1) {
    throw new Error(`Expected exactly one 32-char hex IndexNow key file in ${publicDir}, found ${candidates.length}`);
  }

  const key = candidates[0];
  const filename = `${key}.txt`;
  const filePath = path.join(publicDir, filename);
  const content = fs.readFileSync(filePath, 'utf-8');

  if (!isValidKeyFileContent(key, content)) {
    throw new Error(`IndexNow key file ${filePath} must contain only "${key}" with no extra characters`);
  }

  return { key, filename, filePath };
}

/**
 * Verify that the built `dist/<key>.txt` file exists and matches the source key.
 * @param {string} distDir
 * @param {string} key
 * @param {string} filename
 */
export function verifyBuiltKeyFile(distDir, key, filename) {
  const builtPath = path.join(distDir, filename);
  if (!fs.existsSync(builtPath)) {
    throw new Error(`Missing built IndexNow key file at ${builtPath}. Run pnpm build first.`);
  }

  const content = fs.readFileSync(builtPath, 'utf-8');
  if (!isValidKeyFileContent(key, content)) {
    throw new Error(`Built IndexNow key file ${builtPath} does not match expected key "${key}"`);
  }
}

/**
 * Submit one IndexNow JSON payload batch.
 * @param {{ host: string, key: string, keyLocation: string, urlList: string[] }} payload
 * @param {{ endpoint?: string, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export async function submitBatch(
  payload,
  { endpoint = INDEXNOW_ENDPOINT, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const body = await response.text();
  return {
    status: response.status,
    ok: isIndexNowSuccessStatus(response.status),
    body,
  };
}

/**
 * Format a dry-run preview log without performing any network calls.
 * @param {string[][]} batches
 * @param {string} keyLocation
 * @returns {string}
 */
function formatDryRunMessage(batches, keyLocation) {
  const allUrls = batches.flat();
  const sampleUrls = allUrls.slice(0, SAMPLE_URL_LIMIT);
  const lines = [
    `[indexnow] Dry run: ${allUrls.length} URL(s) across ${batches.length} batch(es)`,
    `[indexnow] Key location: ${keyLocation}`,
    `[indexnow] Sample URLs (${sampleUrls.length}/${allUrls.length}):`,
    ...sampleUrls.map((url) => `  - ${url}`),
  ];
  return lines.join('\n');
}

/**
 * Submit one numbered batch and log the outcome.
 * @param {{ batch: string[], index: number, total: number, host: string, key: string, keyLocation: string, endpoint: string, timeoutMs: number, fetchImpl: typeof fetch, logger: Pick<Console, 'log' | 'error'> }} params
 */
async function submitAndLogBatch(params) {
  const { batch, index, total, host, key, keyLocation, endpoint, timeoutMs, fetchImpl, logger } = params;
  const payload = buildIndexNowPayload({ host, key, keyLocation, urlList: batch });
  const label = `[indexnow] Batch ${index + 1}/${total} (${batch.length} URLs)`;

  try {
    const result = await submitBatch(payload, { endpoint, fetchImpl, timeoutMs });
    if (result.ok) {
      logger.log(`${label}: HTTP ${result.status} OK`);
      return { index: index + 1, count: batch.length, status: result.status, ok: true };
    }

    const detail = result.body ? ` - ${result.body.slice(0, 200)}` : '';
    logger.error(`${label}: HTTP ${result.status} FAILED${detail}`);
    return { index: index + 1, count: batch.length, status: result.status, ok: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`${label}: request error - ${message}`);
    return { index: index + 1, count: batch.length, status: null, ok: false, error: message };
  }
}

/**
 * Read `dist/sitemap.xml`, verify the key file, and notify IndexNow (or log a dry-run summary).
 * @param {{
 *   rootDir?: string,
 *   publicDir?: string,
 *   distDir?: string,
 *   sitemapPath?: string,
 *   origin?: string,
 *   host?: string,
 *   endpoint?: string,
 *   timeoutMs?: number,
 *   dryRun?: boolean,
 *   fetchImpl?: typeof fetch,
 *   logger?: Pick<Console, 'log' | 'error'>,
 * }} [options]
 */
export async function notifyIndexNow(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const publicDir = options.publicDir ?? path.join(rootDir, 'public');
  const distDir = options.distDir ?? path.join(rootDir, 'dist');
  const sitemapPath = options.sitemapPath ?? path.join(distDir, 'sitemap.xml');
  const origin = options.origin ?? SITE_ORIGIN;
  const host = options.host ?? new URL(origin).host;
  const endpoint = options.endpoint ?? INDEXNOW_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const dryRun = options.dryRun ?? false;
  const fetchImpl = options.fetchImpl ?? fetch;
  const logger = options.logger ?? console;

  const { key, filename } = discoverIndexNowKey(publicDir);
  verifyBuiltKeyFile(distDir, key, filename);

  if (!fs.existsSync(sitemapPath)) {
    throw new Error(`Missing sitemap at ${sitemapPath}. Run pnpm build first.`);
  }

  const xml = fs.readFileSync(sitemapPath, 'utf-8');
  const urls = extractSitemapUrls(xml, origin);
  const keyLocation = `${new URL(origin).origin}/${filename}`;

  if (urls.length === 0) {
    logger.log(`[indexnow] No URLs matching ${origin} found in ${sitemapPath}; nothing to submit.`);
    return { dryRun, key, keyLocation, totalUrls: 0, batchCount: 0, sampleUrls: [], results: [] };
  }

  const batches = chunkUrls(urls, MAX_BATCH_SIZE);
  if (dryRun) {
    logger.log(formatDryRunMessage(batches, keyLocation));
    return {
      dryRun: true,
      key,
      keyLocation,
      totalUrls: urls.length,
      batchCount: batches.length,
      sampleUrls: urls.slice(0, SAMPLE_URL_LIMIT),
      results: [],
    };
  }

  const results = [];
  for (let i = 0; i < batches.length; i += 1) {
    const result = await submitAndLogBatch({
      batch: batches[i],
      index: i,
      total: batches.length,
      host,
      key,
      keyLocation,
      endpoint,
      timeoutMs,
      fetchImpl,
      logger,
    });
    results.push(result);
  }

  const failedCount = results.filter((entry) => !entry.ok).length;
  if (failedCount > 0) {
    throw new Error(`IndexNow submission failed for ${failedCount}/${results.length} batch(es)`);
  }

  logger.log(`[indexnow] Submitted ${urls.length} URL(s) across ${batches.length} batch(es) successfully.`);
  return {
    dryRun: false,
    key,
    keyLocation,
    totalUrls: urls.length,
    batchCount: batches.length,
    sampleUrls: urls.slice(0, SAMPLE_URL_LIMIT),
    results,
  };
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectExecution) {
  const { dryRun } = parseCliArgs(process.argv.slice(2));
  notifyIndexNow({ dryRun }).catch((error) => {
    console.error(`[indexnow] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
