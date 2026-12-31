import { describe, expect, it } from 'vitest';
// the repo aliases `node:fs` to an empty stub, so assets are inlined by vite instead of read from disk
import indexHtml from '../index.html?raw';
import llmsTxt from '../public/llms.txt?raw';
import manifestRaw from '../public/manifest.webmanifest?raw';
import faviconSvg from '../public/favicon.svg?raw';
import splashSvg from '../public/syntools-splash.svg?raw';
import pinnedTabSvg from '../public/safari-pinned-tab.svg?raw';
import faviconIcoDataUrl from '../public/favicon.ico?url&inline';
import favicon16DataUrl from '../public/favicon-16x16.png?url&inline';
import favicon32DataUrl from '../public/favicon-32x32.png?url&inline';
import appleTouchIconDataUrl from '../public/apple-touch-icon.png?url&inline';
import icon192DataUrl from '../public/icon-192.png?url&inline';
import icon512DataUrl from '../public/icon-512.png?url&inline';
import icon512MaskableDataUrl from '../public/icon-512-maskable.png?url&inline';
import ogImageDataUrl from '../public/og-image.png?url&inline';
import desktopScreenshotDataUrl from '../public/screenshots/desktop-wide.png?url&inline';
import mobileScreenshotDataUrl from '../public/screenshots/mobile-narrow.png?url&inline';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_OG_IMAGE_BYTES = 100 * 1024;

function decodeDataUrl(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

interface PngNeighbors {
  left: number;
  up: number;
  upLeft: number;
}

interface ScanlineByteContext extends PngNeighbors {
  filter: number;
  val: number;
}

interface ScanlineRowContext {
  filter: number;
  raw: Uint8Array;
  rowStart: number;
  rgba: Uint8Array;
  rowOffset: number;
  stride: number;
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const merged = new Uint8Array(totalLength);
  let cursor = 0;
  for (const chunk of chunks) {
    merged.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return merged;
}

function extractIdatPayload(buf: Uint8Array): Uint8Array {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  let offset = 8;
  while (offset + 8 <= buf.byteLength) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(buf[offset + 4], buf[offset + 5], buf[offset + 6], buf[offset + 7]);
    if (type === 'IDAT') {
      chunks.push(buf.subarray(offset + 8, offset + 8 + length));
      totalLength += length;
    }
    if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  return concatChunks(chunks, totalLength);
}

function paethPredictor({ left, up, upLeft }: PngNeighbors): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) {
    return left;
  }
  return pb <= pc ? up : upLeft;
}

function unfilterScanlineByte(ctx: ScanlineByteContext): number {
  if (ctx.filter === 1) {
    return (ctx.val + ctx.left) & 0xff;
  }
  if (ctx.filter === 2) {
    return (ctx.val + ctx.up) & 0xff;
  }
  if (ctx.filter === 3) {
    return (ctx.val + ((ctx.left + ctx.up) >> 1)) & 0xff;
  }
  if (ctx.filter === 4) {
    return (ctx.val + paethPredictor(ctx)) & 0xff;
  }
  return ctx.val;
}

function unfilterRow(ctx: ScanlineRowContext): void {
  const { filter, raw, rowStart, rgba, rowOffset, stride } = ctx;
  const hasPrevRow = rowOffset > 0;
  for (let x = 0; x < stride; x++) {
    const left = x >= 4 ? rgba[rowOffset + x - 4] : 0;
    const up = hasPrevRow ? rgba[rowOffset - stride + x] : 0;
    const upLeft = hasPrevRow && x >= 4 ? rgba[rowOffset - stride + x - 4] : 0;
    rgba[rowOffset + x] = unfilterScanlineByte({ filter, val: raw[rowStart + x], left, up, upLeft });
  }
}

async function inflateDeflate(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decodePngRgba(buf: Uint8Array): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const raw = await inflateDeflate(extractIdatPayload(buf));
  const stride = width * 4;
  const rgba = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1) + 1;
    unfilterRow({ filter: raw[rowStart - 1], raw, rowStart, rgba, rowOffset: y * stride, stride });
  }
  return { width, height, rgba };
}

async function assertOpaqueFullBleedPng(dataUrl: string, expectedSize: number, label: string): Promise<void> {
  const buf = decodeDataUrl(dataUrl);
  expect([...buf.subarray(0, 8)], `${label} PNG signature`).toEqual(PNG_SIGNATURE);
  const { width, height, rgba } = await decodePngRgba(buf);
  expect(width, `${label} width`).toBe(expectedSize);
  expect(height, `${label} height`).toBe(expectedSize);
  let firstTransparentAlphaIndex = -1;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      firstTransparentAlphaIndex = i;
      break;
    }
  }
  expect(firstTransparentAlphaIndex, `${label} first non-opaque alpha byte index`).toBe(-1);
}

interface PngExpectation {
  dataUrl: string;
  width: number;
  height: number;
  label: string;
}

function assertPngDimensions(expected: PngExpectation): void {
  const bytes = decodeDataUrl(expected.dataUrl);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect([...bytes.subarray(0, 8)], `${expected.label} PNG signature`).toEqual(PNG_SIGNATURE);
  expect(String.fromCharCode(...bytes.subarray(12, 16)), `${expected.label} IHDR chunk`).toBe('IHDR');
  expect(view.getUint32(16), `${expected.label} width`).toBe(expected.width);
  expect(view.getUint32(20), `${expected.label} height`).toBe(expected.height);
}

function assertPngDims(dataUrl: string, expectedSize: number, label: string): void {
  assertPngDimensions({ dataUrl, width: expectedSize, height: expectedSize, label });
}

describe('SEO assets and metadata', () => {
  it('provides a valid 1200x630 public/og-image.png under 100 KB', () => {
    expect(ogImageDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const bytes = decodeDataUrl(ogImageDataUrl);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    expect(bytes.byteLength).toBeLessThan(MAX_OG_IMAGE_BYTES);
    expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);

    const chunkType = String.fromCharCode(...bytes.subarray(12, 16));
    expect(chunkType).toBe('IHDR');
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
  });

  it('provides public/llms.txt with required sections and verified links', () => {
    expect(llmsTxt).toContain('# sYnTools');
    expect(llmsTxt).toContain('https://tools.christran.io/');
    expect(llmsTxt).toContain('/about');
    expect(llmsTxt).toContain('/sitemap.xml');
    expect(llmsTxt).toContain('https://christran.io');
    expect(llmsTxt).toContain('https://github.com/sYnVerse/sYnTools');
    expect(llmsTxt).toContain('Networking & Subnetting');
    expect(llmsTxt).toContain('Security & Cryptography');
    expect(llmsTxt).toContain('Data & Converters');
    expect(llmsTxt).toContain('Development & DevOps');
    expect(llmsTxt).toContain('Text & Web');
  });

  it('ships the canonical 10-file sYnTools brand bundle with opaque full-bleed touch and maskable icons', async () => {
    expect(faviconSvg).toContain('<svg');
    expect(faviconSvg).not.toContain('<text');
    expect(pinnedTabSvg).toContain('fill="#000000"');
    expect(pinnedTabSvg).not.toContain('<text');
    expect(decodeDataUrl(faviconIcoDataUrl).byteLength).toBeGreaterThan(0);

    assertPngDims(favicon16DataUrl, 16, 'favicon-16x16.png');
    assertPngDims(favicon32DataUrl, 32, 'favicon-32x32.png');
    assertPngDims(icon192DataUrl, 192, 'icon-192.png');
    assertPngDims(icon512DataUrl, 512, 'icon-512.png');
    await assertOpaqueFullBleedPng(appleTouchIconDataUrl, 180, 'apple-touch-icon.png');
    await assertOpaqueFullBleedPng(icon512MaskableDataUrl, 512, 'icon-512-maskable.png');

    const manifest = JSON.parse(manifestRaw) as {
      id: string;
      name: string;
      short_name: string;
      start_url: string;
      scope: string;
      theme_color: string;
      background_color: string;
      display: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
      screenshots: Array<{ src: string; sizes: string; type?: string; form_factor?: string; label?: string }>;
    };
    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('sYnTools');
    expect(manifest.short_name).toBe('sYnTools');
    expect(manifest.start_url).toBe('./?utm_source=pwa&utm_medium=pwa');
    expect(manifest.scope).toBe('./');
    expect(manifest.theme_color).toBe('#0B1021');
    expect(manifest.background_color).toBe('#0F172A');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some(icon => icon.src === '/icon-192.png' && icon.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some(icon => icon.src === '/icon-512.png' && icon.sizes === '512x512' && !icon.purpose)).toBe(true);
    expect(manifest.icons.some(icon => icon.src === '/icon-512-maskable.png' && icon.sizes === '512x512' && icon.purpose === 'maskable')).toBe(true);

    const screenshotAssets: Record<string, string> = {
      '/screenshots/desktop-wide.png': desktopScreenshotDataUrl,
      '/screenshots/mobile-narrow.png': mobileScreenshotDataUrl,
    };
    expect(manifest.screenshots.some(shot => shot.form_factor === 'wide')).toBe(true);
    expect(manifest.screenshots.some(shot => shot.form_factor === 'narrow')).toBe(true);
    for (const shot of manifest.screenshots) {
      const asset = screenshotAssets[shot.src];
      expect(asset, `Unexpected screenshot asset ${shot.src}`).toBeDefined();
      expect(shot.type).toBe('image/png');
      const [width, height] = shot.sizes.split('x').map(Number);
      assertPngDimensions({ dataUrl: asset, width, height, label: shot.src });
    }
  }, 15_000);

  it('configures canonical icon tags, Open Graph, Twitter, theme-color, and a single WebApplication JSON-LD block in index.html', () => {
    expect(indexHtml).toContain('<link rel="icon" type="image/svg+xml" href="favicon.svg" />');
    expect(indexHtml).toContain('<link rel="icon" href="favicon.ico" sizes="any" />');
    expect(indexHtml).toContain('<link rel="icon" type="image/png" sizes="32x32" href="favicon-32x32.png" />');
    expect(indexHtml).toContain('<link rel="icon" type="image/png" sizes="16x16" href="favicon-16x16.png" />');
    expect(indexHtml).toContain('<link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png" />');
    expect(indexHtml).toContain('<link rel="mask-icon" href="safari-pinned-tab.svg" color="#EC4899" />');
    expect(indexHtml).toContain('<meta name="theme-color" content="#0B1021" />');
    expect(indexHtml).not.toMatch(/#7b9eff|#4b6edf/i);
    expect(splashSvg).toContain('#EC4899');
    expect(splashSvg).toContain('#F43F5E');
    expect(splashSvg).not.toMatch(/#7b9eff|#4b6edf/i);
    expect(indexHtml).toContain('<meta property="og:site_name" content="sYnTools" />');
    expect(indexHtml).toContain('<meta property="og:image" content="https://tools.christran.io/og-image.png" />');
    expect(indexHtml).toContain('<meta property="og:image:width" content="1200" />');
    expect(indexHtml).toContain('<meta property="og:image:height" content="630" />');
    expect(indexHtml).toMatch(/property="og:image:alt"[\s\S]*?sYnTools/);
    expect(indexHtml).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(indexHtml).toContain('<meta name="twitter:image" content="https://tools.christran.io/og-image.png" />');

    const jsonLdMatches = [...indexHtml.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
    expect(jsonLdMatches).toHaveLength(1);

    const schema = JSON.parse(jsonLdMatches[0][1].trim());
    expect(schema['@context']).toBe('https://schema.org');
    expect(schema['@type']).toBe('WebApplication');
    expect(schema.name).toBe('sYnTools');
    expect(schema.url).toBe('https://tools.christran.io');
    expect(schema.applicationCategory).toBe('DeveloperApplication');
    expect(schema.operatingSystem).toBe('Any');
    expect(schema.isAccessibleForFree).toBe(true);
    expect(schema.image).toBe('https://tools.christran.io/og-image.png');
    expect(schema.author).toMatchObject({
      '@type': 'Person',
      name: 'Chris Tran',
    });
    expect(schema.author.sameAs).toEqual(
      expect.arrayContaining([
        'https://christran.io',
        'https://github.com/sYnVerse',
        'https://linkedin.com/in/synchris',
      ]),
    );
  });
});
