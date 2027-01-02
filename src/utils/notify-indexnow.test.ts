import { afterEach, describe, expect, it } from 'vitest';
import {
  KEY_PATTERN,
  MAX_BATCH_SIZE,
  SITE_HOST,
  SITE_ORIGIN,
  buildIndexNowPayload,
  chunkUrls,
  decodeXmlEntities,
  extractSitemapUrls,
  findKeyCandidates,
  isIndexNowSuccessStatus,
  isValidKeyFileContent,
  parseCliArgs,
} from '../../scripts/notify-indexnow.core.mjs';

const nodeProcess = globalThis.process;
const fs = nodeProcess.getBuiltinModule('node:fs')!;
const os = nodeProcess.getBuiltinModule('node:os')!;
const path = nodeProcess.getBuiltinModule('node:path')!;
const http = nodeProcess.getBuiltinModule('node:http')!;
const { execFile } = nodeProcess.getBuiltinModule('node:child_process')!;

function runNode(args: string[], options: { cwd?: string } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(nodeProcess.execPath, args, { ...options, encoding: 'utf-8' }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`${error.message}\n${stderr}`));
        return;
      }
      resolve(stdout);
    });
  });
}

const tempDirs: string[] = [];

function createTempFixture(key: string, sitemapXml: string, options?: { distKeyContent?: string }) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'syntools-indexnow-'));
  tempDirs.push(rootDir);

  const publicDir = path.join(rootDir, 'public');
  const distDir = path.join(rootDir, 'dist');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.mkdirSync(distDir, { recursive: true });

  fs.writeFileSync(path.join(publicDir, `${key}.txt`), key, 'utf-8');
  fs.writeFileSync(path.join(distDir, `${key}.txt`), options?.distKeyContent ?? key, 'utf-8');
  fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf-8');

  return { rootDir, publicDir, distDir };
}

function runNotifyModule(scriptPath: string, options: Record<string, unknown>) {
  const code = [
    "import { pathToFileURL } from 'node:url';",
    `const mod = await import(pathToFileURL(${JSON.stringify(scriptPath)}).href);`,
    `await mod.notifyIndexNow(${JSON.stringify(options)});`,
  ].join(' ');
  return runNode(['--input-type=module', '-e', code]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('notify-indexnow', () => {
  describe('extractSitemapUrls', () => {
    it('extracts allowed URLs including localized /zh/ and /ru/ routes, filters off-origin URLs, and deduplicates', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://tools.christran.io/</loc></url>
  <url><loc>https://tools.christran.io/zh/base64-string-converter</loc></url>
  <url><loc>https://tools.christran.io/ru/json-prettify</loc></url>
  <url><loc>https://tools.christran.io/zh/base64-string-converter</loc></url>
  <url><loc>  https://tools.christran.io/about  </loc></url>
  <url><loc>https://tools.christran.io/search?a=1&amp;b=2</loc></url>
  <url><loc>http://tools.christran.io/insecure</loc></url>
  <url><loc>https://tools.christran.io.evil.example/phish</loc></url>
  <url><loc>https://other.example/page</loc></url>
  <url><loc>not-a-valid-url</loc></url>
</urlset>`;

      expect(extractSitemapUrls(xml, SITE_ORIGIN)).toEqual([
        'https://tools.christran.io/',
        'https://tools.christran.io/zh/base64-string-converter',
        'https://tools.christran.io/ru/json-prettify',
        'https://tools.christran.io/about',
        'https://tools.christran.io/search?a=1&b=2',
      ]);
    });

    it('decodes XML entities in a single pass without double-unescaping', () => {
      expect(decodeXmlEntities('a&amp;lt;b&gt;&quot;c&quot;&apos;d&apos;')).toBe('a&lt;b>"c"\'d\'');
    });

    it('unwraps CDATA-wrapped <loc> URLs without decoding entities inside CDATA and filters off-origin entries', () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>  <![CDATA[  https://tools.christran.io/search?a=1&b=2&amp;c=3  ]]>  </loc></url>
  <url><loc><![CDATA[https://tools.christran.io/zh/base64-string-converter]]></loc></url>
  <url><loc><![CDATA[http://tools.christran.io/insecure]]></loc></url>
  <url><loc><![CDATA[https://other.example/page]]></loc></url>
  <url><loc>https://tools.christran.io/plain?x=1&amp;y=2</loc></url>
</urlset>`;

      expect(extractSitemapUrls(xml, SITE_ORIGIN)).toEqual([
        'https://tools.christran.io/search?a=1&b=2&amp;c=3',
        'https://tools.christran.io/zh/base64-string-converter',
        'https://tools.christran.io/plain?x=1&y=2',
      ]);
    });
  });

  describe('chunkUrls', () => {
    it('splits URLs into batches of at most 10_000', () => {
      const urls = Array.from({ length: MAX_BATCH_SIZE * 2 + 3 }, (_, idx) => `https://tools.christran.io/t-${idx}`);
      const batches = chunkUrls(urls, MAX_BATCH_SIZE);

      expect(batches).toHaveLength(3);
      expect(batches[0]).toHaveLength(MAX_BATCH_SIZE);
      expect(batches[1]).toHaveLength(MAX_BATCH_SIZE);
      expect(batches[2]).toHaveLength(3);
      expect(batches.flat()).toEqual(urls);
    });

    it('returns an empty array for empty input and rejects invalid batch sizes', () => {
      expect(chunkUrls([], MAX_BATCH_SIZE)).toEqual([]);
      expect(() => chunkUrls(['https://tools.christran.io/'], 0)).toThrow(RangeError);
    });
  });

  describe('buildIndexNowPayload', () => {
    const key = '0123456789abcdef0123456789abcdef';

    it('formats payload with host, key, keyLocation, and urlList', () => {
      const urlList = ['https://tools.christran.io/', 'https://tools.christran.io/about'];
      expect(
        buildIndexNowPayload({
          host: SITE_HOST,
          key,
          keyLocation: `https://${SITE_HOST}/${key}.txt`,
          urlList,
        }),
      ).toEqual({
        host: 'tools.christran.io',
        key,
        keyLocation: `https://tools.christran.io/${key}.txt`,
        urlList,
      });
    });

    it('defaults host and keyLocation when omitted and rejects invalid keys', () => {
      expect(buildIndexNowPayload({ key, urlList: ['https://tools.christran.io/'] })).toEqual({
        host: SITE_HOST,
        key,
        keyLocation: `https://${SITE_HOST}/${key}.txt`,
        urlList: ['https://tools.christran.io/'],
      });
      expect(() => buildIndexNowPayload({ key: 'INVALID', urlList: [] })).toThrow(/Invalid IndexNow key/);
    });
  });

  describe('helpers and key verification file', () => {
    it('recognizes only HTTP 200 and 202 as IndexNow success', () => {
      expect(isIndexNowSuccessStatus(200)).toBe(true);
      expect(isIndexNowSuccessStatus(202)).toBe(true);
      expect(isIndexNowSuccessStatus(400)).toBe(false);
      expect(isIndexNowSuccessStatus(429)).toBe(false);
      expect(isIndexNowSuccessStatus(500)).toBe(false);
    });

    it('parses --dry-run flag and finds only 32-char lowercase hex key filenames', () => {
      expect(parseCliArgs(['--dry-run'])).toEqual({ dryRun: true });
      expect(parseCliArgs([])).toEqual({ dryRun: false });
      expect(
        findKeyCandidates([
          'llms.txt',
          'humans.txt',
          'ABCDEF0123456789ABCDEF0123456789.txt',
          '0123456789abcdef0123456789abcdef.txt',
        ]),
      ).toEqual(['0123456789abcdef0123456789abcdef']);
      expect(isValidKeyFileContent('0123456789abcdef0123456789abcdef', '0123456789abcdef0123456789abcdef')).toBe(true);
      expect(isValidKeyFileContent('0123456789abcdef0123456789abcdef', '0123456789abcdef0123456789abcdef\n')).toBe(
        false,
      );
    });

    it('has a valid public/<key>.txt matching ^[a-f0-9]{32}$ whose contents equal its basename stem', () => {
      const publicDir = path.resolve(nodeProcess.cwd(), 'public');
      const candidates = findKeyCandidates(fs.readdirSync(publicDir));

      expect(candidates).toHaveLength(1);
      const key = candidates[0];
      const filePath = path.join(publicDir, `${key}.txt`);
      const content = fs.readFileSync(filePath, 'utf-8');

      expect(key).toMatch(KEY_PATTERN);
      expect(fs.existsSync(filePath)).toBe(true);
      expect(content).toBe(path.basename(filePath, '.txt'));
      expect(isValidKeyFileContent(key, content)).toBe(true);
    });
  });

  describe('notifyIndexNow (real Node execution)', () => {
    const key = 'abcdef0123456789abcdef0123456789';
    const scriptPath = path.resolve(nodeProcess.cwd(), 'scripts/notify-indexnow.mjs');
    const sampleSitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://tools.christran.io/</loc></url>
  <url><loc>https://tools.christran.io/about</loc></url>
  <url><loc>https://tools.christran.io/zh/base64-string-converter</loc></url>
</urlset>`;

    it('logs batch count and sample URLs in --dry-run mode without making network requests', async () => {
      const { rootDir } = createTempFixture(key, sampleSitemap);
      const stdout = await runNode([scriptPath, '--dry-run'], { cwd: rootDir });

      expect(stdout).toContain('3 URL(s) across 1 batch(es)');
      expect(stdout).toContain(`https://${SITE_HOST}/${key}.txt`);
      expect(stdout).toContain('https://tools.christran.io/zh/base64-string-converter');
    });

    it('POSTs JSON payload to IndexNow, treats HTTP 202 as success, and rejects mismatched dist keys or HTTP 403', async () => {
      const received: Array<{ url: string; contentType: string; body: unknown }> = [];
      let nextStatus = 202;
      const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          received.push({
            url: req.url ?? '',
            contentType: String(req.headers['content-type'] ?? ''),
            body: JSON.parse(Buffer.concat(chunks).toString('utf-8')),
          });
          res.writeHead(nextStatus, { 'content-type': 'text/plain' });
          res.end(nextStatus === 403 ? 'Forbidden' : '');
        });
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const endpoint = `http://127.0.0.1:${port}/indexnow`;

      try {
        const { rootDir } = createTempFixture(key, sampleSitemap);
        const okStdout = await runNotifyModule(scriptPath, { rootDir, endpoint });

        expect(okStdout).toContain('HTTP 202 OK');
        expect(received).toHaveLength(1);
        expect(received[0].url).toBe('/indexnow');
        expect(received[0].contentType).toContain('application/json');
        expect(received[0].body).toEqual({
          host: SITE_HOST,
          key,
          keyLocation: `https://${SITE_HOST}/${key}.txt`,
          urlList: [
            'https://tools.christran.io/',
            'https://tools.christran.io/about',
            'https://tools.christran.io/zh/base64-string-converter',
          ],
        });

        nextStatus = 403;
        await expect(runNotifyModule(scriptPath, { rootDir, endpoint })).rejects.toThrow(/failed for 1\/1 batch/);

        const mismatchFixture = createTempFixture(key, sampleSitemap, { distKeyContent: 'wrong' });
        await expect(runNotifyModule(scriptPath, { rootDir: mismatchFixture.rootDir, dryRun: true })).rejects.toThrow(
          /does not match/,
        );
      } finally {
        await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      }
    });

    it('aborts when the IndexNow endpoint exceeds timeoutMs', async () => {
      const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
      const server = http.createServer((_req, res) => {
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          if (!res.destroyed) {
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end('OK');
          }
        }, 500);
        pendingTimers.add(timer);
        res.on('close', () => {
          clearTimeout(timer);
          pendingTimers.delete(timer);
        });
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const endpoint = `http://127.0.0.1:${port}/indexnow`;

      try {
        const { rootDir } = createTempFixture(key, sampleSitemap);
        await expect(runNotifyModule(scriptPath, { rootDir, endpoint, timeoutMs: 50 })).rejects.toThrow(
          /aborted|timeout/i,
        );
      } finally {
        for (const timer of pendingTimers) {
          clearTimeout(timer);
        }
        await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      }
    });
  });
});
