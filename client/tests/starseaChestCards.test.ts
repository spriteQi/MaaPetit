import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import enUS from '@/i18n/locales/en-US';
import zhCN from '@/i18n/locales/zh-CN';
import { IsletChestCardLabel, IsletChestRow } from '@/components/handbook/IsletChest';
import {
  chestCardByIsletId,
  chestIsletIds,
  filterIslets,
  getIsletChestCard,
  getLocalizedIsletChestCard,
  isletById,
} from '@/utils/handbookStarsea';

const mockLocale = vi.hoisted(() => ({ current: 'zh-CN' as 'zh-CN' | 'en-US' }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: mockLocale.current, resolvedLanguage: mockLocale.current },
    t: (key: string, params?: Record<string, string>) => {
      const parts = key.split('.');
      let cur: unknown = mockLocale.current === 'en-US' ? enUS : zhCN;
      for (const p of parts) {
        if (cur && typeof cur === 'object' && p in cur) {
          cur = (cur as Record<string, unknown>)[p];
        } else {
          return key;
        }
      }
      if (typeof cur !== 'string') return key;
      return cur.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => params?.[k] ?? '');
    },
  }),
}));

describe('starsea bountiful chest creation cards', () => {
  it('maps 32 unique creation cards exclusively to chest-bearing islets', () => {
    const entries = Object.entries(chestCardByIsletId);
    expect(entries).toHaveLength(32);
    expect(getIsletChestCard('dragon-fruit-village')).toBe('向日葵花砖水池');

    const cardNames = new Set<string>();
    for (const [isletId, cardName] of entries) {
      expect(isletById.has(isletId), `unknown islet ${isletId}`).toBe(true);
      expect(chestIsletIds.has(isletId), `${isletId} should have a chest`).toBe(true);
      expect(cardName.trim().length).toBeGreaterThan(0);
      expect(cardNames.has(cardName), `duplicate card ${cardName}`).toBe(false);
      cardNames.add(cardName);
      expect(getIsletChestCard(isletId)).toBe(cardName);
    }
  });

  it('localizes all 32 creation cards across en-US, ja-JP, ko-KR, and zh-TW', () => {
    const han = /[\u4e00-\u9fff]/;
    for (const [isletId, zhName] of Object.entries(chestCardByIsletId)) {
      const en = getLocalizedIsletChestCard(isletId, 'en-US');
      const ja = getLocalizedIsletChestCard(isletId, 'ja-JP');
      const ko = getLocalizedIsletChestCard(isletId, 'ko-KR');
      const tw = getLocalizedIsletChestCard(isletId, 'zh-TW');
      expect(en, `en-US for ${zhName}`).toBeTruthy();
      expect(en, `en-US should not contain Han for ${zhName}`).not.toMatch(han);
      expect(ko, `ko-KR should not contain Han for ${zhName}`).not.toMatch(han);
      expect(ja, `ja-JP for ${zhName}`).not.toBe(zhName);
      expect(tw, `zh-TW for ${zhName}`).toBeTruthy();
    }
  });

  it('returns null for seasonal islets without creation cards and encounter islets', () => {
    for (const id of ['glasswater', 'bamboo-brook', 'dragonfly-night', 'boardwalk-maze-luca', 'insect-chorus']) {
      expect(getIsletChestCard(id)).toBeNull();
      expect(getLocalizedIsletChestCard(id, 'en-US')).toBeNull();
    }
  });

  it('matches islets when searching by creation card name in Chinese and foreign locales', () => {
    expect(filterIslets('hexia-h83', '拾穗黄昏秋千').map((i) => i.id)).toEqual(['heartsea']);
    expect(filterIslets('taffeh-t31', '向日葵花砖水池').map((i) => i.id)).toEqual(['dragon-fruit-village']);
    expect(filterIslets('hexia-h84', '青带凤蝶挂画').map((i) => i.id)).toEqual(['nightmoor']);
    expect(filterIslets('hexia-h84', '挂画')).toHaveLength(8);

    const enWell = getLocalizedIsletChestCard('orevale', 'en-US')!;
    const jaWell = getLocalizedIsletChestCard('orevale', 'ja-JP')!;
    const koWell = getLocalizedIsletChestCard('orevale', 'ko-KR')!;
    expect(filterIslets('taffeh-t31', enWell).map((i) => i.id)).toEqual(['orevale']);
    expect(filterIslets('taffeh-t31', jaWell).map((i) => i.id)).toEqual(['orevale']);
    expect(filterIslets('taffeh-t31', koWell).map((i) => i.id)).toEqual(['orevale']);
  });

  it('renders localized card names without native title attributes to avoid double tooltips', () => {
    mockLocale.current = 'zh-CN';
    const zhRow = renderToStaticMarkup(
      createElement(IsletChestRow, { opened: false, onToggle: () => {}, card: '拾穗阳伞' }),
    );
    expect(zhRow).toContain('data-islet-chest-card="拾穗阳伞"');
    expect(zhRow).toContain('创想卡：拾穗阳伞');
    expect(zhRow).not.toContain('title=');

    const zhEmpty = renderToStaticMarkup(
      createElement(IsletChestRow, { opened: true, onToggle: () => {}, card: null }),
    );
    expect(zhEmpty).toContain('data-islet-chest-card=""');
    expect(zhEmpty).toContain('无创想卡');
    expect(zhEmpty).not.toContain('title=');

    mockLocale.current = 'en-US';
    const enCard = getLocalizedIsletChestCard('lakebend-luca', 'en-US')!.replace(/'/g, '&#x27;');
    const enRow = renderToStaticMarkup(
      createElement(IsletChestRow, { opened: false, onToggle: () => {}, card: '拾穗阳伞' }),
    );
    expect(enRow).toContain(`Idea card: ${enCard}`);
    expect(enRow).not.toContain('title=');

    const enLabel = renderToStaticMarkup(
      createElement(IsletChestCardLabel, { card: '拾穗阳伞' }),
    );
    expect(enLabel).toContain(`Idea card: ${enCard}`);
    expect(enLabel).not.toContain('title=');
  });
});
