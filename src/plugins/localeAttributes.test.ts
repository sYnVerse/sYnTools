// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyDocumentLocaleAttributes, getDocumentLocaleAttributes } from './localeAttributes';

describe('localeAttributes', () => {
  describe('getDocumentLocaleAttributes', () => {
    it('defaults blank or English locales to en / ltr', () => {
      expect(getDocumentLocaleAttributes('')).toEqual({ lang: 'en', dir: 'ltr' });
      expect(getDocumentLocaleAttributes('   ')).toEqual({ lang: 'en', dir: 'ltr' });
      expect(getDocumentLocaleAttributes('en')).toEqual({ lang: 'en', dir: 'ltr' });
    });

    it('normalizes non-English LTR locales and regional tags to BCP-47 lang with ltr dir', () => {
      expect(getDocumentLocaleAttributes('es')).toEqual({ lang: 'es', dir: 'ltr' });
      expect(getDocumentLocaleAttributes('fr')).toEqual({ lang: 'fr', dir: 'ltr' });
      expect(getDocumentLocaleAttributes('zh-CN')).toEqual({ lang: 'zh-CN', dir: 'ltr' });
      expect(getDocumentLocaleAttributes('pt_BR')).toEqual({ lang: 'pt-BR', dir: 'ltr' });
      expect(getDocumentLocaleAttributes('  de_AT  ')).toEqual({ lang: 'de-AT', dir: 'ltr' });
    });

    it('detects RTL locales and regional tags', () => {
      expect(getDocumentLocaleAttributes('ar')).toEqual({ lang: 'ar', dir: 'rtl' });
      expect(getDocumentLocaleAttributes('fa')).toEqual({ lang: 'fa', dir: 'rtl' });
      expect(getDocumentLocaleAttributes('he')).toEqual({ lang: 'he', dir: 'rtl' });
      expect(getDocumentLocaleAttributes('ur')).toEqual({ lang: 'ur', dir: 'rtl' });
      expect(getDocumentLocaleAttributes('ar-SA')).toEqual({ lang: 'ar-SA', dir: 'rtl' });
      expect(getDocumentLocaleAttributes('FA_IR')).toEqual({ lang: 'FA-IR', dir: 'rtl' });
    });
  });

  describe('applyDocumentLocaleAttributes', () => {
    it('updates document.documentElement lang and dir and resets rtl back to ltr', () => {
      applyDocumentLocaleAttributes('ar-SA');
      expect(document.documentElement.lang).toBe('ar-SA');
      expect(document.documentElement.dir).toBe('rtl');

      applyDocumentLocaleAttributes('en');
      expect(document.documentElement.lang).toBe('en');
      expect(document.documentElement.dir).toBe('ltr');

      applyDocumentLocaleAttributes('pt_BR');
      expect(document.documentElement.lang).toBe('pt-BR');
      expect(document.documentElement.dir).toBe('ltr');

      applyDocumentLocaleAttributes('he');
      expect(document.documentElement.lang).toBe('he');
      expect(document.documentElement.dir).toBe('rtl');

      applyDocumentLocaleAttributes('');
      expect(document.documentElement.lang).toBe('en');
      expect(document.documentElement.dir).toBe('ltr');
    });

    it('is a safe no-op when document is undefined', () => {
      vi.stubGlobal('document', undefined);
      expect(() => applyDocumentLocaleAttributes('ar')).not.toThrow();
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });
});
