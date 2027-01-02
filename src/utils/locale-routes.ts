import defaultManifest from 'virtual:locale-routes-manifest';

export interface LocaleRoutesManifest {
  locales: string[];
  tools: Record<string, string[]>;
}

export interface HreflangAlternate {
  hreflang: string;
  href: string;
}

export interface LanguageSwitchTarget {
  locale: string;
  navigateTo: string | null;
}

export interface MatchedLocalizedRoute {
  locale: string;
  slug: string;
  canonicalPath: string;
}

const DEFAULT_LOCALE = 'en';

export const localeRoutesManifest: LocaleRoutesManifest = defaultManifest;

function normalizeSlug(rawPath: string): string {
  return rawPath
    .split(/[?#]/, 1)[0]
    .trim()
    .replace(/^\/+|\/+$/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareByLengthDescThenAscii(a: string, b: string): number {
  return b.length - a.length || compareAscii(a, b);
}

/**
 * Return the enabled non-English locales that have a published localized route for a tool slug.
 */
export function getPublishedLocalesForSlug(
  rawPath: string,
  manifest: LocaleRoutesManifest = localeRoutesManifest,
  enabledLocales?: readonly string[],
): string[] {
  const slug = normalizeSlug(rawPath);
  const published = manifest.tools[slug];
  if (!published || published.length === 0) {
    return [];
  }
  const allowed = enabledLocales ? new Set(enabledLocales) : null;
  return published
    .filter((locale) => locale && locale !== DEFAULT_LOCALE && (!allowed || allowed.has(locale)))
    .slice()
    .sort(compareAscii);
}

/**
 * Return true when a `(slug, locale)` pair has a published localized route.
 */
export function isLocalizedToolRoutePublished(
  rawPath: string,
  locale: string,
  manifest: LocaleRoutesManifest = localeRoutesManifest,
  enabledLocales?: readonly string[],
): boolean {
  if (!locale || locale === DEFAULT_LOCALE) {
    return false;
  }
  return getPublishedLocalesForSlug(rawPath, manifest, enabledLocales).includes(locale);
}

/**
 * Build reciprocal `hreflang` alternate entries for a tool route.
 * Returns an empty array when the tool has no published non-English locales.
 */
export function buildLocaleAlternates(
  rawPath: string,
  origin: string,
  manifest: LocaleRoutesManifest = localeRoutesManifest,
  enabledLocales?: readonly string[],
): HreflangAlternate[] {
  const slug = normalizeSlug(rawPath);
  if (!slug) {
    return [];
  }
  const publishedLocales = getPublishedLocalesForSlug(slug, manifest, enabledLocales);
  if (publishedLocales.length === 0) {
    return [];
  }
  const cleanOrigin = origin.replace(/\/+$/, '');
  const enHref = `${cleanOrigin}/${slug}`;
  return [
    { hreflang: 'en', href: enHref },
    { hreflang: 'x-default', href: enHref },
    ...publishedLocales.map((locale) => ({
      hreflang: locale,
      href: `${cleanOrigin}/${locale}/${slug}`,
    })),
  ];
}

/**
 * Build a vue-router path pattern matching only published locales for a tool path,
 * ordering longer locale tags first (e.g., `zh-TW` before `zh`).
 */
export function buildLocalizedToolRoutePattern(toolPath: string, publishedLocales: readonly string[]): string | null {
  const cleanPath = toolPath.startsWith('/') ? toolPath : `/${toolPath}`;
  const validLocales = Array.from(
    new Set(publishedLocales.filter((locale) => locale && locale !== DEFAULT_LOCALE)),
  ).sort(compareByLengthDescThenAscii);
  if (validLocales.length === 0) {
    return null;
  }
  const alternation = validLocales.map(escapeRegExp).join('|');
  return `/:locale(${alternation})${cleanPath}`;
}

/**
 * Match a raw pathname such as `/zh-TW/base64-string-converter` against the published manifest.
 */
export function matchPublishedLocalizedRoute(
  pathname: string,
  manifest: LocaleRoutesManifest = localeRoutesManifest,
  enabledLocales?: readonly string[],
): MatchedLocalizedRoute | null {
  const cleanPath = pathname.split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '');
  const slashIndex = cleanPath.indexOf('/');
  if (slashIndex <= 0) {
    return null;
  }
  const candidateLocale = cleanPath.slice(0, slashIndex);
  const candidateSlug = cleanPath.slice(slashIndex + 1);
  if (!candidateLocale || !candidateSlug || candidateLocale === DEFAULT_LOCALE) {
    return null;
  }
  if (!isLocalizedToolRoutePublished(candidateSlug, candidateLocale, manifest, enabledLocales)) {
    return null;
  }
  return {
    locale: candidateLocale,
    slug: candidateSlug,
    canonicalPath: `/${candidateSlug}`,
  };
}

/**
 * Determine whether switching languages on the current route should navigate to a
 * published `/<lang>/<slug>` route, return to `/<slug>`, or stay on the current URL
 * with client-side i18n switching only.
 */
export function resolveLanguageSwitchTarget(params: {
  currentPath: string;
  canonicalPath: string;
  isTool: boolean;
  targetLocale: string;
  manifest?: LocaleRoutesManifest;
  enabledLocales?: readonly string[];
}): LanguageSwitchTarget {
  const { currentPath, canonicalPath, isTool, targetLocale, manifest = localeRoutesManifest, enabledLocales } = params;
  if (!isTool) {
    return { locale: targetLocale, navigateTo: null };
  }

  const normalizedCurrent = currentPath.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  const normalizedCanonical = canonicalPath.startsWith('/')
    ? canonicalPath.replace(/\/+$/, '')
    : `/${canonicalPath.replace(/\/+$/, '')}`;
  const slug = normalizeSlug(normalizedCanonical);

  if (targetLocale === DEFAULT_LOCALE) {
    return {
      locale: targetLocale,
      navigateTo: normalizedCurrent !== normalizedCanonical ? normalizedCanonical : null,
    };
  }

  if (isLocalizedToolRoutePublished(slug, targetLocale, manifest, enabledLocales)) {
    const localizedPath = `/${targetLocale}${normalizedCanonical}`;
    return {
      locale: targetLocale,
      navigateTo: normalizedCurrent !== localizedPath ? localizedPath : null,
    };
  }

  return {
    locale: targetLocale,
    navigateTo: normalizedCurrent !== normalizedCanonical ? normalizedCanonical : null,
  };
}
