import { useHead } from '@vueuse/head';
import type { HeadObject } from '@vueuse/head';
import type { ComputedRef } from 'vue';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { appLocales, getDocumentLocaleAttributes } from '@/plugins/i18n.plugin';
import { buildLocaleAlternates, localeRoutesManifest } from '@/utils/locale-routes';

export const SITE_ORIGIN = 'https://tools.christran.io';
export const SITE_NAME = 'sYnTools';
export const DEFAULT_TITLE = 'sYnTools - Engineering. Security. Automation.';
export const DEFAULT_DESCRIPTION =
  'Privacy-first, browser-based collection of developer, networking, security, and IT utilities. Fast, free, and runs locally in your browser.';

const OG_LOCALE_MAP: Record<string, string> = {
  ar: 'ar_AR',
  da: 'da_DK',
  de: 'de_DE',
  el: 'el_GR',
  en: 'en_US',
  es: 'es_ES',
  fa: 'fa_IR',
  fr: 'fr_FR',
  ga: 'ga_IE',
  he: 'he_IL',
  hi: 'hi_IN',
  id: 'id_ID',
  it: 'it_IT',
  ko: 'ko_KR',
  nl: 'nl_NL',
  no: 'nb_NO',
  pl: 'pl_PL',
  pt: 'pt_PT',
  ru: 'ru_RU',
  tr: 'tr_TR',
  uk: 'uk_UA',
  ur: 'ur_PK',
  vi: 'vi_VN',
  zh: 'zh_CN',
  'zh-TW': 'zh_TW',
};

export function toOpenGraphLocale(locale: string): string {
  const { lang } = getDocumentLocaleAttributes(locale);
  return OG_LOCALE_MAP[lang] ?? lang.replace(/-/g, '_');
}

export function normalizeCanonicalPath(path: string): string {
  const withoutQueryOrHash = path.split(/[?#]/, 1)[0] ?? '';
  const withLeadingSlash = withoutQueryOrHash.startsWith('/') ? withoutQueryOrHash : `/${withoutQueryOrHash}`;
  const trimmed = withLeadingSlash.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

export function normalizeDescription(value: unknown, fallback: string = DEFAULT_DESCRIPTION): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized || fallback;
}

export function resolveToolI18nKey(path: string): string {
  return path.trim().replace(/\//g, '');
}

export function useRouteHead(): { title: ComputedRef<string> } {
  const route = useRoute();
  const { t } = useI18n();

  const head = computed<HeadObject>(() => {
    const isNotFound = route.name === 'NotFound';
    const isHome = route.name === 'home';
    const isAbout = route.name === 'about';
    const isTool = Boolean(route.meta?.isTool);
    const isLocalizedTool = Boolean(route.meta?.isLocalizedTool && typeof route.params?.locale === 'string');
    const routeLocale = isLocalizedTool ? String(route.params.locale) : 'en';
    const toolCanonicalPath =
      isTool && typeof route.meta?.canonicalPath === 'string' ? route.meta.canonicalPath : route.path;

    const canonicalUrl = isNotFound ? null : `${SITE_ORIGIN}${normalizeCanonicalPath(route.path)}`;
    const alternateLinks = isTool
      ? buildLocaleAlternates(toolCanonicalPath, SITE_ORIGIN, localeRoutesManifest, appLocales).map((alt) => ({
          rel: 'alternate',
          hreflang: alt.hreflang,
          href: alt.href,
        }))
      : [];

    let title = DEFAULT_TITLE;
    let description = DEFAULT_DESCRIPTION;

    if (isHome) {
      title = t('home.page.text.it-tools-handy-online-tools-for-developers', DEFAULT_TITLE);
      description = normalizeDescription(
        t(
          'home.page.text.collection-of-handy-online-tools-for-developers-with-great-ux-it-tools-is-a-free-and-open-source-collection-of-handy-online-tools-for-developers-and-people-working-in-it',
          DEFAULT_DESCRIPTION,
        ),
      );
    } else if (isAbout) {
      title = t('about.page.document-title', `About | ${SITE_NAME}`);
      description = normalizeDescription(t('about.page.meta-description', DEFAULT_DESCRIPTION));
    } else if (isNotFound) {
      title = t('404.page.text.page-not-found-it-tools', `Page Not Found | ${SITE_NAME}`);
      description = normalizeDescription(t('404.sorry', 'Sorry, this page does not seem to exist'));
    } else if (isTool) {
      const i18nKey = resolveToolI18nKey(toolCanonicalPath);
      const fallbackName = typeof route.meta?.name === 'string' ? route.meta.name : '';
      const fallbackDescription = typeof route.meta?.description === 'string' ? route.meta.description : '';
      const toolName = t(`tools.${i18nKey}.title`, fallbackName).trim();
      title = toolName ? `${toolName} | ${SITE_NAME}` : DEFAULT_TITLE;
      description = normalizeDescription(t(`tools.${i18nKey}.description`, fallbackDescription));
    } else {
      const metaName = typeof route.meta?.name === 'string' ? route.meta.name.trim() : '';
      title = metaName ? `${metaName} | ${SITE_NAME}` : DEFAULT_TITLE;
    }

    const meta: NonNullable<HeadObject['meta']> = [
      {
        name: 'description',
        content: description,
      },
      {
        property: 'og:title',
        content: title,
      },
      {
        property: 'og:description',
        content: description,
      },
      {
        name: 'twitter:title',
        content: title,
      },
      {
        name: 'twitter:description',
        content: description,
      },
    ];

    if (canonicalUrl) {
      meta.push({
        property: 'og:url',
        content: canonicalUrl,
      });
      meta.push({
        property: 'og:locale',
        content: toOpenGraphLocale(routeLocale),
      });
    }

    if (isTool) {
      const keywords = ((route.meta?.keywords ?? []) as string[])
        .map((keyword) => keyword.trim())
        .filter(Boolean)
        .join(', ');
      if (keywords) {
        meta.push({
          name: 'keywords',
          content: keywords,
        });
      }
    }

    if (isNotFound) {
      meta.push({
        name: 'robots',
        content: 'noindex, nofollow',
      });
    }

    const link: NonNullable<HeadObject['link']> = [];
    if (canonicalUrl) {
      link.push({
        rel: 'canonical',
        href: canonicalUrl,
      });
    }
    link.push(...alternateLinks);

    return {
      title,
      meta,
      link,
    };
  });

  useHead(head);

  return {
    title: computed(() => {
      const value = head.value.title;
      return typeof value === 'string' && value ? value : DEFAULT_TITLE;
    }),
  };
}
