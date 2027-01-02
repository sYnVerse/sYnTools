import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DESCRIPTION,
  buildAboutJsonLd,
  buildHreflangAlternates,
  buildToolJsonLd,
  escapeHtml,
  extractAboutMetadata,
  generateLlmsFullTxt,
  generateSitemapXml,
  normalizeSlug,
  parseToolIndexSource,
  renderRouteHtml,
  serializeJsonLd,
  toOpenGraphLocale,
  unescapeVueI18nLiterals,
} from '../../scripts/prerender-tool-meta.core.mjs';

const SAMPLE_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
  <head>
    <base href="/">
    <title>sYnTools - Engineering. Security. Automation.</title>
    <meta
      name="description"
      content="Privacy-first, browser-based collection of developer, networking, security, and IT utilities."
    />
    <link rel="canonical" href="https://tools.christran.io/" />
    <meta property="og:url" content="https://tools.christran.io/" />
    <meta property="og:title" content="sYnTools - Engineering. Security. Automation." />
    <meta property="og:description" content="Default OG description." />
    <meta name="twitter:title" content="sYnTools - Engineering. Security. Automation." />
    <meta name="twitter:description" content="Default Twitter description." />
    <script type="application/ld+json">
      {"@context":"https://schema.org","@type":"WebApplication","name":"sYnTools"}
    </script>
  </head>
  <body>
    <div id="app"></div>
    <noscript>
      <main><h1>sYnTools</h1></main>
    </noscript>
  </body>
</html>`;

describe('prerender-tool-meta', () => {
  describe('escapeHtml and unescapeVueI18nLiterals', () => {
    it('escapes HTML special characters', () => {
      expect(escapeHtml(`<script>"a" & 'b'</script>`)).toBe(
        '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;',
      );
    });

    it('decodes vue-i18n literal interpolation tokens', () => {
      expect(unescapeVueI18nLiterals(`About {'|'} sYnTools`)).toBe('About | sYnTools');
      expect(unescapeVueI18nLiterals(`{'{'}a:{'{'}b:1{'}'}{'}'}`)).toBe('{a:{b:1}}');
    });
  });

  describe('normalizeSlug', () => {
    it('normalizes simple and nested slugs', () => {
      expect(normalizeSlug('/whitespace-cleaner')).toBe('whitespace-cleaner');
      expect(normalizeSlug('crop-image/')).toBe('crop-image');
      expect(normalizeSlug('/visualsubnetcalc/calc')).toBe('visualsubnetcalc/calc');
    });

    it('excludes root, /404, dynamic params, and traversal segments', () => {
      expect(normalizeSlug('/')).toBeNull();
      expect(normalizeSlug('')).toBeNull();
      expect(normalizeSlug('/404')).toBeNull();
      expect(normalizeSlug('/tools/:id')).toBeNull();
      expect(normalizeSlug('/../secret')).toBeNull();
      expect(normalizeSlug('/foo/./bar')).toBeNull();
    });
  });

  describe('parseToolIndexSource', () => {
    const localesData = {
      about: {
        page: {
          'document-title': "About {'|'} sYnTools",
          'meta-description': 'About sYnTools description.',
        },
      },
      tools: {
        categories: {
          text: 'Text',
          images: 'Images',
          network: 'Network',
        },
        'whitespace-cleaner': {
          title: 'Whitespace Cleaner',
          description: 'Strip ANSI escapes and clean pasted terminal text.',
        },
        'image-resizer': {
          title: 'Image resizer',
          description: 'Resize images in the browser.',
        },
        'json-flatten-nestify': {
          title: 'JSON flatten / nestify',
          description: `Flatten JSON (ie, {'{'}a:{'{'}b:1{'}'}{'}'} vs {'{'}"a.b":1{'}'}).`,
        },
      },
    };

    it('parses translated tools, ignores redirectFrom aliases, and detects external access', () => {
      const source = `
        export const tool = defineTool({
          name: t('tools.whitespace-cleaner.title'),
          path: '/whitespace-cleaner',
          redirectFrom: ['/old-whitespace'],
          description: t('tools.whitespace-cleaner.description'),
          keywords: ['whitespace', 'ansi'],
          category: 'Text',
          externAccessDescription: 'Optional external lookup',
        });
      `;
      const parsed = parseToolIndexSource(source, localesData);
      expect(parsed).toEqual({
        slug: 'whitespace-cleaner',
        path: '/whitespace-cleaner',
        name: 'Whitespace Cleaner',
        description: 'Strip ANSI escapes and clean pasted terminal text.',
        category: 'Text',
        categoryLabel: 'Text',
        keywords: ['whitespace', 'ansi'],
        hasExternalAccess: true,
      });
    });

    it('falls back to locale description when literal description is empty and decodes vue-i18n tokens', () => {
      const emptyLiteral = parseToolIndexSource(
        `export const tool = { name: t('tools.image-resizer.title'), path: '/image-resizer', description: '', category: 'Images' };`,
        localesData,
      );
      expect(emptyLiteral?.description).toBe('Resize images in the browser.');

      const decoded = parseToolIndexSource(
        `export const tool = { name: t('tools.json-flatten-nestify.title'), path: '/json-flatten-nestify', description: t('tools.json-flatten-nestify.description'), category: 'Text' };`,
        localesData,
      );
      expect(decoded?.description).toBe('Flatten JSON (ie, {a:{b:1}} vs {"a.b":1}).');
    });

    it('supports nested paths and returns null for /404 or missing path', () => {
      const nested = parseToolIndexSource(
        `export const tool = { name: 'Nested Calc', path: '/visualsubnetcalc/calc', description: 'Calc', category: 'Network' };`,
        localesData,
      );
      expect(nested?.slug).toBe('visualsubnetcalc/calc');
      expect(parseToolIndexSource(`export const tool = { path: '/404' };`, localesData)).toBeNull();
      expect(parseToolIndexSource(`export const tool = { path: '/' };`, localesData)).toBeNull();
      expect(parseToolIndexSource(`export const tool = { name: 'No Path' };`, localesData)).toBeNull();
    });

    it('decodes /about metadata cleanly', () => {
      expect(extractAboutMetadata(localesData)).toEqual({
        slug: 'about',
        path: '/about',
        title: 'About | sYnTools',
        heading: 'About sYnTools',
        description: 'About sYnTools description.',
      });
    });
  });

  describe('renderRouteHtml', () => {
    it('injects escaped metadata, canonical, og/twitter tags, valid JSON-LD, and noscript block', () => {
      const tool = {
        slug: 'html-escape',
        name: 'HTML <Escape> & "Quote" Tool',
        description: `Escapes <script>$&</script> & 'quotes' safely.`,
        categoryLabel: 'Web & Text',
        keywords: ['html', 'escape', 'xss'],
        hasExternalAccess: false,
      };
      const jsonLd = buildToolJsonLd(tool);
      const html = renderRouteHtml(SAMPLE_TEMPLATE, {
        slug: tool.slug,
        title: `${tool.name} | sYnTools`,
        heading: tool.name,
        description: tool.description,
        categoryLabel: tool.categoryLabel,
        keywords: tool.keywords,
        hasExternalAccess: tool.hasExternalAccess,
        jsonLd,
      });

      expect(html).toContain('<base href="/">');
      expect(html).toContain('<title>HTML &lt;Escape&gt; &amp; &quot;Quote&quot; Tool | sYnTools</title>');
      expect(html).toContain(
        '<meta name="description" content="Escapes &lt;script&gt;$&amp;&lt;/script&gt; &amp; &#39;quotes&#39; safely." />',
      );
      expect(html).toContain('<link rel="canonical" href="https://tools.christran.io/html-escape" />');
      expect(html).toContain('<meta property="og:url" content="https://tools.christran.io/html-escape" />');
      expect(html).toContain(
        '<meta property="og:title" content="HTML &lt;Escape&gt; &amp; &quot;Quote&quot; Tool | sYnTools" />',
      );
      expect(html).toContain(
        '<meta property="og:description" content="Escapes &lt;script&gt;$&amp;&lt;/script&gt; &amp; &#39;quotes&#39; safely." />',
      );
      expect(html).toContain(
        '<meta name="twitter:title" content="HTML &lt;Escape&gt; &amp; &quot;Quote&quot; Tool | sYnTools" />',
      );
      expect(html).toContain(
        '<meta name="twitter:description" content="Escapes &lt;script&gt;$&amp;&lt;/script&gt; &amp; &#39;quotes&#39; safely." />',
      );
      expect(html).toContain('<meta name="keywords" content="html, escape, xss" />');

      // JSON-LD must not contain raw </script> and must parse cleanly
      const jsonLdMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(jsonLdMatch).not.toBeNull();
      expect(jsonLdMatch?.[1]).not.toContain('</script>');
      const parsed = JSON.parse(jsonLdMatch?.[1] ?? '{}');
      expect(parsed).toMatchObject({
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: tool.name,
        description: tool.description,
        url: 'https://tools.christran.io/html-escape',
        applicationCategory: 'Web & Text',
        operatingSystem: 'Web',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        isPartOf: {
          '@type': 'WebApplication',
          name: 'sYnTools',
          url: 'https://tools.christran.io/',
        },
      });

      // noscript block must be escaped and link back to homepage
      const noscriptMatch = html.match(/<noscript>([\s\S]*?)<\/noscript>/);
      expect(noscriptMatch).not.toBeNull();
      expect(noscriptMatch?.[1]).toContain('<h1>HTML &lt;Escape&gt; &amp; &quot;Quote&quot; Tool</h1>');
      expect(noscriptMatch?.[1]).toContain(
        '<p>Escapes &lt;script&gt;$&amp;&lt;/script&gt; &amp; &#39;quotes&#39; safely.</p>',
      );
      expect(noscriptMatch?.[1]).toContain('Category: Web &amp; Text');
      expect(noscriptMatch?.[1]).toContain('runs locally in your browser');
      expect(noscriptMatch?.[1]).toContain('href="https://tools.christran.io/"');
    });

    it('notes external requests when hasExternalAccess is true', () => {
      const html = renderRouteHtml(SAMPLE_TEMPLATE, {
        slug: 'external-check',
        title: 'External Check | sYnTools',
        heading: 'External Check',
        description: 'Checks something.',
        categoryLabel: 'Network',
        hasExternalAccess: true,
        jsonLd: buildToolJsonLd({
          slug: 'external-check',
          name: 'External Check',
          description: 'Checks something.',
          categoryLabel: 'Network',
        }),
      });
      expect(html).toContain('some optional features may make external requests');
    });

    it('escapes angle brackets and ampersands in serializeJsonLd', () => {
      const raw = serializeJsonLd({ text: '</script>&<b>' });
      expect(raw).not.toContain('</script>');
      expect(JSON.parse(raw)).toEqual({ text: '</script>&<b>' });
    });

    it('builds AboutPage JSON-LD properly', () => {
      const aboutLd = buildAboutJsonLd({
        slug: 'about',
        title: 'About | sYnTools',
        description: 'About sYnTools.',
      });
      expect(aboutLd).toMatchObject({
        '@context': 'https://schema.org',
        '@type': 'AboutPage',
        url: 'https://tools.christran.io/about',
      });
    });

    it('renders localized HTML with RTL dir, self-referencing canonical, og:locale, inLanguage JSON-LD, and reciprocal hreflang', () => {
      const alternates = buildHreflangAlternates('json-prettify', ['ar', 'zh-TW']);
      expect(alternates).toEqual([
        { hreflang: 'en', href: 'https://tools.christran.io/json-prettify' },
        { hreflang: 'x-default', href: 'https://tools.christran.io/json-prettify' },
        { hreflang: 'ar', href: 'https://tools.christran.io/ar/json-prettify' },
        { hreflang: 'zh-TW', href: 'https://tools.christran.io/zh-TW/json-prettify' },
      ]);
      expect(buildHreflangAlternates('untranslated', [])).toEqual([]);
      expect(toOpenGraphLocale('zh-TW')).toBe('zh_TW');
      expect(toOpenGraphLocale('ar')).toBe('ar_AR');

      const arHtml = renderRouteHtml(SAMPLE_TEMPLATE, {
        slug: 'json-prettify',
        routePath: 'ar/json-prettify',
        locale: 'ar',
        title: 'تنسيق JSON | sYnTools',
        heading: 'تنسيق JSON',
        description: 'تنسيق وتحسين JSON في المتصفح.',
        categoryLabel: 'الويب',
        alternates,
        jsonLd: buildToolJsonLd(
          {
            slug: 'json-prettify',
            name: 'تنسيق JSON',
            description: 'تنسيق وتحسين JSON في المتصفح.',
            categoryLabel: 'الويب',
          },
          'https://tools.christran.io',
          { locale: 'ar', routePath: 'ar/json-prettify' },
        ),
      });

      expect(arHtml).toContain('<html lang="ar" dir="rtl">');
      expect(arHtml).toContain('<link rel="canonical" href="https://tools.christran.io/ar/json-prettify" />');
      expect(arHtml).toContain('<meta property="og:url" content="https://tools.christran.io/ar/json-prettify" />');
      expect(arHtml).toContain('<meta property="og:locale" content="ar_AR" />');
      expect(arHtml).toContain(
        '<link rel="alternate" hreflang="en" href="https://tools.christran.io/json-prettify" />',
      );
      expect(arHtml).toContain(
        '<link rel="alternate" hreflang="x-default" href="https://tools.christran.io/json-prettify" />',
      );
      expect(arHtml).toContain(
        '<link rel="alternate" hreflang="ar" href="https://tools.christran.io/ar/json-prettify" />',
      );
      expect(arHtml).toContain(
        '<link rel="alternate" hreflang="zh-TW" href="https://tools.christran.io/zh-TW/json-prettify" />',
      );

      const jsonLdMatch = arHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(JSON.parse(jsonLdMatch?.[1] ?? '{}')).toMatchObject({
        url: 'https://tools.christran.io/ar/json-prettify',
        inLanguage: 'ar',
        name: 'تنسيق JSON',
      });

      const zhTwHtml = renderRouteHtml(SAMPLE_TEMPLATE, {
        slug: 'json-prettify',
        routePath: 'zh-TW/json-prettify',
        locale: 'zh-TW',
        title: 'JSON 美化 | sYnTools',
        heading: 'JSON 美化',
        description: '在瀏覽器中格式化 JSON。',
        alternates,
        jsonLd: buildToolJsonLd(
          {
            slug: 'json-prettify',
            name: 'JSON 美化',
            description: '在瀏覽器中格式化 JSON。',
            categoryLabel: 'Web',
          },
          'https://tools.christran.io',
          { locale: 'zh-TW', routePath: 'zh-TW/json-prettify' },
        ),
      });
      expect(zhTwHtml).toContain('<html lang="zh-TW" dir="ltr">');
      expect(zhTwHtml).toContain('<meta property="og:locale" content="zh_TW" />');
      expect(zhTwHtml).toContain('<link rel="canonical" href="https://tools.christran.io/zh-TW/json-prettify" />');
    });
  });

  describe('generateSitemapXml', () => {
    it('includes qualifying localized URLs with xhtml:link alternates and omits unqualified pairs', () => {
      const alternates = buildHreflangAlternates('json-prettify', ['zh-TW']);
      const xml = generateSitemapXml([
        { loc: 'https://tools.christran.io/' },
        { loc: 'https://tools.christran.io/json-prettify', alternates },
        { loc: 'https://tools.christran.io/zh-TW/json-prettify', alternates },
        { loc: 'https://tools.christran.io/untranslated-tool', alternates: [] },
      ]);

      expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
      expect(xml).toContain('<loc>https://tools.christran.io/json-prettify</loc>');
      expect(xml).toContain('<loc>https://tools.christran.io/zh-TW/json-prettify</loc>');
      expect(xml).toContain(
        '<xhtml:link rel="alternate" hreflang="zh-TW" href="https://tools.christran.io/zh-TW/json-prettify" />',
      );
      expect(xml).toContain(
        '<xhtml:link rel="alternate" hreflang="x-default" href="https://tools.christran.io/json-prettify" />',
      );
      expect(xml).not.toContain('/fr/json-prettify');
      expect(xml).not.toContain('/zh-TW/untranslated-tool');
    });
  });

  describe('generateLlmsFullTxt', () => {
    it('generates llms-full.txt with header, categories, custom tools, and fallback descriptions', () => {
      const tools = [
        {
          slug: 'whitespace-cleaner',
          name: 'Whitespace Cleaner',
          description: 'Clean terminal output and whitespace.',
          categoryLabel: 'Text',
        },
        {
          slug: 'crop-image',
          name: 'Crop image',
          description: '',
          categoryLabel: 'Images',
        },
      ];

      const output = generateLlmsFullTxt(tools);

      expect(output).toContain('# sYnTools — Full Tool Catalog');
      expect(output).toContain('https://tools.christran.io/');
      expect(output).toContain('https://tools.christran.io/.well-known/search?q={query}');
      expect(output).toContain('https://tools.christran.io/llms.txt');
      expect(output).toContain('### Images');
      expect(output).toContain('### Text');
      expect(output).toContain('https://tools.christran.io/whitespace-cleaner');
      expect(output).toContain('https://tools.christran.io/crop-image');
      expect(output).toContain(DEFAULT_DESCRIPTION);
      expect(output).not.toContain('https://tools.christran.io/404');
      expect(output).toContain('## Tools (2)');
    });
  });
});
