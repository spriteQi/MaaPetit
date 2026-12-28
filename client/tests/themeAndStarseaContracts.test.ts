import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isValidHexColor,
  onAccentColor,
  readableText,
  resolveCtaColors,
  sanitizeHexColor,
  type AccentTheme,
  type ModeTheme,
} from '../src/themes/index';
import { islets } from '../src/utils/handbookStarsea';
import { getStarseaPinSrc, STARSEA_OPTION_B_REGIONS } from '../src/components/handbook/starseaMapAssets';

const THEMES_DIR = resolve(import.meta.dirname, '../src/themes/presets');

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(resolve(THEMES_DIR, relativePath), 'utf8')) as T;
}

function relativeLuminance(hex: string): number {
  const channel = (offset: number) => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Light 3-tier and Dark Preset D theme token contracts', () => {
  const light = readJson<ModeTheme>('light.json');
  const dark = readJson<ModeTheme>('dark.json');

  it('locks exact 3-tier surfaces for Cozy Tactile Islands Light and Dark', () => {
    expect(light.bg.primary).toBe('#f1f2f5');
    expect(light.bg.panel).toBe('#f5f6f9');
    expect(light.bg.chrome).toBe('#ffffff');
    expect(light.bg.log).toBe('#fafafb');
    expect(light.bg.elevated).toBe('#ffffff');

    expect(dark.bg.primary).toBe('#131417');
    expect(dark.bg.panel).toBe('#242730');
    expect(dark.bg.chrome).toBe('#1b1d23');
    expect(dark.bg.log).toBe('#17191e');
    expect(dark.bg.elevated).toBe('#1e2026');
  });

  it('maintains WCAG AA >= 4.5:1 contrast for primary & secondary text across all 3 surfaces in both modes', () => {
    for (const [name, mode] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const surfaces = [mode.bg.chrome!, mode.bg.primary, mode.bg.panel!, mode.bg.elevated!];
      for (const surface of surfaces) {
        expect(contrastRatio(mode.text.primary, surface), `${name} primary on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(mode.text.secondary, surface), `${name} secondary on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('preserves dual-blue split for quece dark mode and readable normal/hover CTA foregrounds across 8 built-in + custom accents', () => {
    const builtInNames = [
      'quece',
      'petit',
      'starlight',
      'sakura',
      'terracotta',
      'violet',
      'twilight',
      'crimson',
    ];
    const quece = readJson<AccentTheme>('accents/quece.json');
    expect(quece.dark?.default).toBe('#58b2fa');
    expect(quece.dark?.cta).toBe('#2f6feb');
    expect(quece.dark?.ctaHover).toBe('#2660d6');

    const customExtremes: AccentTheme[] = [
      {
        name: 'custom-bright',
        label: { 'zh-CN': 'Bright', 'en-US': 'Bright' },
        default: '#fef08a',
        hover: '#fde047',
        light: '#fef9c3',
        lightDark: '#3f3615',
      },
      {
        name: 'custom-deep',
        label: { 'zh-CN': 'Deep', 'en-US': 'Deep' },
        default: '#1e3a8a',
        hover: '#172554',
        light: '#dbeafe',
        lightDark: '#172554',
      },
      {
        name: 'custom-invalid',
        label: { 'zh-CN': 'Invalid', 'en-US': 'Invalid' },
        default: 'not-a-hex',
        hover: '#123',
        light: '',
        lightDark: '',
      },
    ];

    const allAccents = [
      ...builtInNames.map((n) => readJson<AccentTheme>(`accents/${n}.json`)),
      ...customExtremes,
    ];

    for (const accent of allAccents) {
      for (const isDark of [false, true]) {
        const mode = isDark ? dark : light;
        for (const key of ['default', 'hover'] as const) {
          const fill = (isDark && accent.dark?.[key]) || accent[key];
          if (isValidHexColor(fill)) expect(contrastRatio(fill, onAccentColor(fill))).toBeGreaterThanOrEqual(4.5);
          const text = readableText(fill, mode);
          for (const bg of [mode.bg.chrome!, mode.bg.primary, mode.bg.secondary, mode.bg.tertiary, mode.bg.elevated!]) {
            expect(contrastRatio(text, bg)).toBeGreaterThanOrEqual(4.5);
          }
        }
        const cta = resolveCtaColors(accent, isDark);
        expect(isValidHexColor(cta.bg)).toBe(true);
        expect(isValidHexColor(cta.hover)).toBe(true);
        expect(cta.text).toBe(onAccentColor(cta.bg));
        expect(cta.hoverText).toBe(onAccentColor(cta.hover));
        if (builtInNames.includes(accent.name)) {
          expect(cta.text).toBe('#ffffff');
          expect(cta.hoverText).toBe('#ffffff');
        }
        expect(contrastRatio(cta.text, cta.bg), `${accent.name} dark=${isDark} bg`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(cta.hoverText, cta.hover), `${accent.name} dark=${isDark} hover`).toBeGreaterThanOrEqual(4.5);
      }
    }

    expect(sanitizeHexColor('#a1b2c3', '#2563eb')).toBe('#a1b2c3');
    expect(sanitizeHexColor('bad', '#2563eb')).toBe('#2563eb');
  });
});

describe('Starsea Option B bundled map & coordinate coverage', () => {
  it('maps all 36 regular islets across H83, H84, and T31 with valid percentage coordinates and pins', () => {
    const regularIslets = islets.filter((item) => item.region !== null);
    const encounterIslets = islets.filter((item) => item.region === null);

    expect(regularIslets).toHaveLength(36);
    expect(encounterIslets).toHaveLength(9);

    for (const islet of regularIslets) {
      const regionCfg = STARSEA_OPTION_B_REGIONS[islet.region!];
      expect(regionCfg, `region ${islet.region}`).toBeDefined();
      const coord = regionCfg.points[islet.id];
      expect(coord, `missing Option B coordinate for ${islet.region}/${islet.id}`).toBeDefined();
      expect(coord.xPct).toBeGreaterThan(0);
      expect(coord.xPct).toBeLessThan(100);
      expect(coord.yPct).toBeGreaterThan(0);
      expect(coord.yPct).toBeLessThan(100);
      expect(getStarseaPinSrc(islet.type)).toBeTruthy();
    }
  });
});
