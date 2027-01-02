const DEFAULT_DOCUMENT_LOCALE = 'en';
const RTL_LANGUAGE_SUBTAGS = new Set(['ar', 'fa', 'he', 'ur']);

export interface DocumentLocaleAttributes {
  lang: string;
  dir: 'ltr' | 'rtl';
}

export function getDocumentLocaleAttributes(locale: string): DocumentLocaleAttributes {
  const normalized = locale.trim().replace(/_/g, '-');
  const lang = normalized || DEFAULT_DOCUMENT_LOCALE;
  const primarySubtag = lang.split('-')[0].toLowerCase();
  const dir = RTL_LANGUAGE_SUBTAGS.has(primarySubtag) ? 'rtl' : 'ltr';
  return { lang, dir };
}

export function applyDocumentLocaleAttributes(locale: string): void {
  if (typeof document === 'undefined') {
    return;
  }
  const { lang, dir } = getDocumentLocaleAttributes(locale);
  document.documentElement.lang = lang;
  document.documentElement.dir = dir;
}
