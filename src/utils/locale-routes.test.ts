import { describe, expect, it } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import {
  buildLocaleAlternates,
  buildLocalizedToolRoutePattern,
  getPublishedLocalesForSlug,
  isLocalizedToolRoutePublished,
  matchPublishedLocalizedRoute,
  resolveLanguageSwitchTarget,
  type LocaleRoutesManifest,
} from './locale-routes';

const SAMPLE_MANIFEST: LocaleRoutesManifest = {
  locales: ['ar', 'ru', 'zh', 'zh-TW'],
  tools: {
    'base64-string-converter': ['ar', 'zh', 'zh-TW'],
    'partial-tool': ['ru'],
  },
};

describe('locale-routes', () => {
  it('filters published locales by enabled app locales', () => {
    expect(getPublishedLocalesForSlug('/base64-string-converter', SAMPLE_MANIFEST, ['en', 'zh', 'zh-TW'])).toEqual([
      'zh',
      'zh-TW',
    ]);
    expect(isLocalizedToolRoutePublished('base64-string-converter', 'zh-TW', SAMPLE_MANIFEST)).toBe(true);
    expect(isLocalizedToolRoutePublished('base64-string-converter', 'en', SAMPLE_MANIFEST)).toBe(false);
    expect(isLocalizedToolRoutePublished('partial-tool', 'ar', SAMPLE_MANIFEST)).toBe(false);
    expect(isLocalizedToolRoutePublished('untranslated-tool', 'zh', SAMPLE_MANIFEST)).toBe(false);
  });

  it('builds reciprocal hreflang alternates and omits unqualified tools', () => {
    expect(buildLocaleAlternates('/base64-string-converter', 'https://tools.christran.io', SAMPLE_MANIFEST)).toEqual([
      { hreflang: 'en', href: 'https://tools.christran.io/base64-string-converter' },
      { hreflang: 'x-default', href: 'https://tools.christran.io/base64-string-converter' },
      { hreflang: 'ar', href: 'https://tools.christran.io/ar/base64-string-converter' },
      { hreflang: 'zh', href: 'https://tools.christran.io/zh/base64-string-converter' },
      { hreflang: 'zh-TW', href: 'https://tools.christran.io/zh-TW/base64-string-converter' },
    ]);

    expect(buildLocaleAlternates('/untranslated-tool', 'https://tools.christran.io', SAMPLE_MANIFEST)).toEqual([]);
  });

  it('matches zh-TW, zh, and rejects unknown prefixes and unpublished pairs in vue-router', async () => {
    const pattern = buildLocalizedToolRoutePattern('/base64-string-converter', ['zh', 'zh-TW', 'ar']);
    expect(pattern).toBe('/:locale(zh-TW|ar|zh)/base64-string-converter');
    expect(buildLocalizedToolRoutePattern('/untranslated-tool', [])).toBeNull();

    const Stub = { template: '<div />' };
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/base64-string-converter', name: 'base64', component: Stub },
        { path: pattern!, name: 'localized:base64', component: Stub },
        { path: '/:pathMatch(.*)*', name: 'NotFound', component: Stub },
      ],
    });

    await router.push('/zh-TW/base64-string-converter');
    expect(router.currentRoute.value.name).toBe('localized:base64');
    expect(router.currentRoute.value.params.locale).toBe('zh-TW');

    await router.push('/zh/base64-string-converter');
    expect(router.currentRoute.value.name).toBe('localized:base64');
    expect(router.currentRoute.value.params.locale).toBe('zh');

    await router.push('/ar/base64-string-converter');
    expect(router.currentRoute.value.name).toBe('localized:base64');
    expect(router.currentRoute.value.params.locale).toBe('ar');

    await router.push('/xx/base64-string-converter');
    expect(router.currentRoute.value.name).toBe('NotFound');

    await router.push('/ru/base64-string-converter');
    expect(router.currentRoute.value.name).toBe('NotFound');

    await router.push('/en/base64-string-converter');
    expect(router.currentRoute.value.name).toBe('NotFound');
  });

  it('matches raw pathnames against published localized routes', () => {
    expect(matchPublishedLocalizedRoute('/zh-TW/base64-string-converter', SAMPLE_MANIFEST)).toEqual({
      locale: 'zh-TW',
      slug: 'base64-string-converter',
      canonicalPath: '/base64-string-converter',
    });
    expect(matchPublishedLocalizedRoute('/ru/base64-string-converter', SAMPLE_MANIFEST)).toBeNull();
    expect(matchPublishedLocalizedRoute('/xx/base64-string-converter', SAMPLE_MANIFEST)).toBeNull();
    expect(matchPublishedLocalizedRoute('/base64-string-converter', SAMPLE_MANIFEST)).toBeNull();
  });

  it('resolves language switch navigation targets cleanly', () => {
    expect(
      resolveLanguageSwitchTarget({
        currentPath: '/base64-string-converter',
        canonicalPath: '/base64-string-converter',
        isTool: true,
        targetLocale: 'zh-TW',
        manifest: SAMPLE_MANIFEST,
      }),
    ).toEqual({ locale: 'zh-TW', navigateTo: '/zh-TW/base64-string-converter' });

    expect(
      resolveLanguageSwitchTarget({
        currentPath: '/zh-TW/base64-string-converter',
        canonicalPath: '/base64-string-converter',
        isTool: true,
        targetLocale: 'en',
        manifest: SAMPLE_MANIFEST,
      }),
    ).toEqual({ locale: 'en', navigateTo: '/base64-string-converter' });

    // Switching to an unpublished locale from English stays on canonical URL
    expect(
      resolveLanguageSwitchTarget({
        currentPath: '/base64-string-converter',
        canonicalPath: '/base64-string-converter',
        isTool: true,
        targetLocale: 'ru',
        manifest: SAMPLE_MANIFEST,
      }),
    ).toEqual({ locale: 'ru', navigateTo: null });

    // Switching to an unpublished locale from a localized URL returns to canonical URL
    expect(
      resolveLanguageSwitchTarget({
        currentPath: '/zh/base64-string-converter',
        canonicalPath: '/base64-string-converter',
        isTool: true,
        targetLocale: 'ru',
        manifest: SAMPLE_MANIFEST,
      }),
    ).toEqual({ locale: 'ru', navigateTo: '/base64-string-converter' });

    // Non-tool route performs client-side switch only
    expect(
      resolveLanguageSwitchTarget({
        currentPath: '/about',
        canonicalPath: '/about',
        isTool: false,
        targetLocale: 'zh',
        manifest: SAMPLE_MANIFEST,
      }),
    ).toEqual({ locale: 'zh', navigateTo: null });
  });
});
