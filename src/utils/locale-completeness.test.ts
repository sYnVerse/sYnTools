import { describe, expect, it } from 'vitest';
import {
  buildLocaleRoutesManifest,
  evaluateAssetsBudget,
  evaluateToolLocale,
  filterAvailableLocales,
  formatCompletenessSummary,
  parseMinCoverage,
} from '../../scripts/locale-completeness.core.mjs';

function makeToolLocale(slug: string, title: string, description: string, extras: Record<string, string> = {}) {
  return {
    tools: {
      [slug]: {
        title,
        description,
        texts: extras,
      },
    },
  };
}

function makeNumberedKeys(count: number, prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 1; i <= count; i += 1) {
    out[`k${i}`] = `${prefix} ${i}`;
  }
  return out;
}

describe('locale-completeness', () => {
  describe('parseMinCoverage', () => {
    it('defaults to 0.95 and parses valid thresholds', () => {
      expect(parseMinCoverage(undefined)).toBe(0.95);
      expect(parseMinCoverage('')).toBe(0.95);
      expect(parseMinCoverage('1.0')).toBe(1);
      expect(parseMinCoverage('0.8')).toBe(0.8);
    });

    it('rejects out-of-range or non-numeric thresholds', () => {
      expect(() => parseMinCoverage('1.5')).toThrow();
      expect(() => parseMinCoverage('-0.1')).toThrow();
      expect(() => parseMinCoverage('abc')).toThrow();
    });
  });

  describe('filterAvailableLocales', () => {
    it('preserves exact BCP-47 tags and excludes English', () => {
      expect(filterAvailableLocales(['zh', 'en', 'zh-TW', 'ar'], '*')).toEqual(['ar', 'zh', 'zh-TW']);
      expect(filterAvailableLocales(['zh', 'en', 'zh-TW', 'ar'], 'zh-TW, zh, en')).toEqual(['zh', 'zh-TW']);
      expect(filterAvailableLocales(['zh', 'en', 'zh-TW', 'ar'], 'fr')).toEqual([]);
    });
  });

  describe('evaluateToolLocale', () => {
    it('rejects missing keys, empty values, and English-identical title or description', () => {
      const enGlobal = makeToolLocale('demo-tool', 'Demo Tool', 'Convert demo data easily.', {
        a: 'Alpha',
        b: 'Beta',
      });

      const emptyDesc = evaluateToolLocale({
        slug: 'demo-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal: makeToolLocale('demo-tool', '演示工具', '   ', { a: '阿尔法', b: '贝塔' }),
      });
      expect(emptyDesc.qualifies).toBe(false);
      expect(emptyDesc.reason).toBe('missing-description');

      const sameTitle = evaluateToolLocale({
        slug: 'demo-tool',
        locale: 'fr',
        enGlobal,
        localeGlobal: makeToolLocale('demo-tool', '  Demo   Tool ', 'Convertir les données.', {
          a: 'Alpha FR',
          b: 'Beta FR',
        }),
      });
      expect(sameTitle.qualifies).toBe(false);
      expect(sameTitle.reason).toBe('name-matches-english');

      const sameDesc = evaluateToolLocale({
        slug: 'demo-tool',
        locale: 'de',
        enGlobal,
        localeGlobal: makeToolLocale('demo-tool', 'Demo-Werkzeug', 'Convert demo data easily.', {
          a: 'Alpha DE',
          b: 'Beta DE',
        }),
      });
      expect(sameDesc.qualifies).toBe(false);
      expect(sameDesc.reason).toBe('description-matches-english');
    });

    it('enforces the 95% threshold boundary and strict 100% mode', () => {
      // 2 title/description keys + 18 extra keys = 20 total leaf keys
      const enGlobal = makeToolLocale('boundary-tool', 'Boundary Tool', 'Checks coverage.', makeNumberedKeys(18, 'EN'));
      const nineteenOfTwenty = makeToolLocale('boundary-tool', '边界工具', '检查覆盖率。', {
        ...makeNumberedKeys(17, 'ZH'),
        k18: '   ',
      });
      const eighteenOfTwenty = makeToolLocale('boundary-tool', '边界工具', '检查覆盖率。', makeNumberedKeys(16, 'ZH'));

      const pass95 = evaluateToolLocale({
        slug: 'boundary-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal: nineteenOfTwenty,
      });
      expect(pass95.totalKeys).toBe(20);
      expect(pass95.translatedKeys).toBe(19);
      expect(pass95.coverage).toBe(0.95);
      expect(pass95.qualifies).toBe(true);
      expect(pass95.reason).toBe('qualified');

      const fail90 = evaluateToolLocale({
        slug: 'boundary-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal: eighteenOfTwenty,
      });
      expect(fail90.coverage).toBe(0.9);
      expect(fail90.qualifies).toBe(false);
      expect(fail90.reason).toBe('below-threshold');

      const failStrict = evaluateToolLocale({
        slug: 'boundary-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal: nineteenOfTwenty,
        minCoverage: 1,
      });
      expect(failStrict.qualifies).toBe(false);
      expect(failStrict.reason).toBe('below-threshold');
    });

    it('merges local per-tool locale files with global locale entries', () => {
      const enGlobal = makeToolLocale('local-tool', 'Local Tool', 'Uses local YAML.');
      const enLocal = { tools: { 'local-tool': { options: { a: 'Opt A', b: 'Opt B' } } } };
      const localeGlobal = makeToolLocale('local-tool', '本地工具', '使用本地 YAML。');
      const localeLocalFull = { tools: { 'local-tool': { options: { a: '选项 A', b: '选项 B' } } } };
      const localeLocalMissing = { tools: { 'local-tool': { options: { a: '选项 A' } } } };

      const full = evaluateToolLocale({
        slug: 'local-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal,
        enLocal,
        localeLocal: localeLocalFull,
      });
      expect(full.totalKeys).toBe(4);
      expect(full.translatedKeys).toBe(4);
      expect(full.qualifies).toBe(true);

      const partial = evaluateToolLocale({
        slug: 'local-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal,
        enLocal,
        localeLocal: localeLocalMissing,
      });
      expect(partial.totalKeys).toBe(4);
      expect(partial.translatedKeys).toBe(3);
      expect(partial.coverage).toBe(0.75);
      expect(partial.qualifies).toBe(false);
    });

    it('applies central include/exclude overrides with exclude taking precedence', () => {
      const enGlobal = makeToolLocale('override-tool', 'Override Tool', 'Override test.');
      const untranslated = makeToolLocale('override-tool', 'Override Tool', 'Override test.');

      const included = evaluateToolLocale({
        slug: 'override-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal: untranslated,
        overrides: { include: { 'override-tool': ['zh'] } },
      });
      expect(included.qualifies).toBe(true);
      expect(included.reason).toBe('override-include');

      const excludedWins = evaluateToolLocale({
        slug: 'override-tool',
        locale: 'zh',
        enGlobal,
        localeGlobal: makeToolLocale('override-tool', '覆盖工具', '覆盖测试。'),
        overrides: {
          include: { 'override-tool': ['*'] },
          exclude: { 'override-tool': ['zh'] },
        },
      });
      expect(excludedWins.qualifies).toBe(false);
      expect(excludedWins.reason).toBe('override-exclude');
    });
  });

  describe('buildLocaleRoutesManifest and asset budget', () => {
    it('emits deterministically sorted qualifying pairs and omits unqualified tools', () => {
      const manifest = buildLocaleRoutesManifest(
        ['zh-TW', 'ar', 'zh'],
        [
          { slug: 'z-tool', locale: 'zh-TW', qualifies: true },
          { slug: 'a-tool', locale: 'zh', qualifies: true },
          { slug: 'a-tool', locale: 'ar', qualifies: true },
          { slug: 'unqualified', locale: 'ar', qualifies: false },
        ],
      );
      expect(manifest).toEqual({
        locales: ['ar', 'zh', 'zh-TW'],
        tools: {
          'a-tool': ['ar', 'zh'],
          'z-tool': ['zh-TW'],
        },
      });
    });

    it('evaluates Cloudflare Static Assets limits and formats summary warnings', () => {
      expect(evaluateAssetsBudget(12000).status).toBe('ok');
      expect(evaluateAssetsBudget(16000).status).toBe('warn-free');
      expect(evaluateAssetsBudget(20001).status).toBe('exceeds-free');
      expect(evaluateAssetsBudget(100001).status).toBe('exceeds-paid');

      const summary = formatCompletenessSummary({
        countsByLocale: { zh: 10, ar: 8 },
        qualifyingPairCount: 18,
        totalTools: 12,
        totalHtmlFiles: 32,
        totalDistFiles: 17000,
        minCoverage: 0.95,
        budget: evaluateAssetsBudget(17000),
      });
      expect(summary).toContain('ar=8, zh=10');
      expect(summary).toContain('HTML files=32');
      expect(summary).toContain('WARNING:');
    });
  });
});
