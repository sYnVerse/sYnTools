import { describe, expect, it } from 'vitest';
import { DEFAULT_DESCRIPTION, normalizeCanonicalPath, normalizeDescription, resolveToolI18nKey } from './useRouteHead';

describe('useRouteHead helpers', () => {
  describe('normalizeCanonicalPath', () => {
    it('keeps root path as /', () => {
      expect(normalizeCanonicalPath('/')).toBe('/');
      expect(normalizeCanonicalPath('')).toBe('/');
      expect(normalizeCanonicalPath('///')).toBe('/');
    });

    it('strips trailing slashes on non-root paths', () => {
      expect(normalizeCanonicalPath('/about/')).toBe('/about');
      expect(normalizeCanonicalPath('/whitespace-cleaner///')).toBe('/whitespace-cleaner');
    });

    it('strips query parameters and hash fragments', () => {
      expect(normalizeCanonicalPath('/whitespace-cleaner?foo=bar#section')).toBe('/whitespace-cleaner');
      expect(normalizeCanonicalPath('/about/?ref=nav#top')).toBe('/about');
      expect(normalizeCanonicalPath('/?q=hash#main')).toBe('/');
    });

    it('ensures a leading slash', () => {
      expect(normalizeCanonicalPath('about')).toBe('/about');
      expect(normalizeCanonicalPath('certificate-key-parser/')).toBe('/certificate-key-parser');
    });
  });

  describe('normalizeDescription', () => {
    it('collapses newlines and repeated whitespace', () => {
      expect(normalizeDescription('  First line\n\n   second   line\tthird  ')).toBe('First line second line third');
    });

    it('falls back when missing or blank', () => {
      expect(normalizeDescription('')).toBe(DEFAULT_DESCRIPTION);
      expect(normalizeDescription('   \n\t  ')).toBe(DEFAULT_DESCRIPTION);
      expect(normalizeDescription(undefined)).toBe(DEFAULT_DESCRIPTION);
      expect(normalizeDescription(null, 'Custom fallback')).toBe('Custom fallback');
    });
  });

  describe('resolveToolI18nKey', () => {
    it('strips slashes and surrounding whitespace', () => {
      expect(resolveToolI18nKey('/whitespace-cleaner')).toBe('whitespace-cleaner');
      expect(resolveToolI18nKey(' /certificate-key-parser/ ')).toBe('certificate-key-parser');
    });
  });
});
