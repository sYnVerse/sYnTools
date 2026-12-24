import { describe, expect, it } from 'vitest';
// the repo aliases `node:fs` to an empty stub, so assets are inlined by vite instead of read from disk
import indexHtml from '../index.html?raw';
import llmsTxt from '../public/llms.txt?raw';
import ogImageDataUrl from '../public/og-image.png?url&inline';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_OG_IMAGE_BYTES = 100 * 1024;

function decodeDataUrl(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Uint8Array.from(Buffer.from(base64, 'base64'));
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

  it('configures Open Graph, Twitter, theme-color, and a single WebApplication JSON-LD block in index.html', () => {
    expect(indexHtml).toContain('<meta name="theme-color" content="#0B1021" />');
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
