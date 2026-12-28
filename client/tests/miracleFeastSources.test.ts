import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CookingWorkbenchModal } from '@/components/CookingWorkbenchModal';
import { CUISINE_RECIPES, isZeroRareRecipe } from '@/utils/cuisineRecipes';
import {
  MIRACLE_FEAST_TOP_COUNT,
  cuisineByName,
  miracleFeastForRecipe,
  miracleFeastSourceRecipes,
} from '@/utils/handbookCooking';
import i18n, { setLanguage } from '@/i18n';
import { makeWorkbenchDom, type WorkbenchElement } from './stubs/workbenchDom';

vi.mock('@/components/handbook/HandbookItemIcon', () => ({ HandbookItemIcon: () => null }));

describe('miracle feast source recipe helpers', () => {
  const expectedCounts: ReadonlyArray<readonly [string, number, string]> = [
    ['奇迹盛宴丰年饭', 38, '天然沙拉'],
    ['奇迹盛宴大烤串', 15, '蔬风烤鱼'],
    ['奇迹盛宴大锅炖', 14, '蒸海鲜'],
    ['奇迹盛宴极火炒', 9, '炒蟹贝'],
    ['奇迹盛宴炸串碗', 6, '番茄烤薯饼'],
    ['奇迹盛宴瓦罐汤', 14, '时鱼汤'],
    ['奇迹盛宴甜点塔', 30, '麦烘蛋糕'],
    ['奇迹盛宴畅饮桶', 27, '和煦花果茶'],
  ];

  it('lists every eligible source recipe for all 8 Miracle Feast dishes with easiest dishes first', () => {
    const feasts = CUISINE_RECIPES.filter((recipe) => recipe.category === 'miracle');
    expect(feasts).toHaveLength(8);

    for (const [feastName, expectedCount, topDishName] of expectedCounts) {
      const feast = cuisineByName.get(feastName);
      expect(feast, feastName).toBeDefined();
      const sources = miracleFeastSourceRecipes(feast!);
      expect(sources, feastName).toHaveLength(expectedCount);
      expect(sources[0]?.name, feastName).toBe(topDishName);
      expect(isZeroRareRecipe(sources[0]!), `${feastName} top dish should be zero-rare`).toBe(true);
      expect(sources.every((item) => item.category !== 'miracle' && item.category !== 'mysterious')).toBe(true);
      expect(new Set(sources.map((item) => item.id)).size).toBe(expectedCount);
    }
  });

  it('maps every cookable non-miracle/non-mysterious recipe bidirectionally to its Miracle Feast', () => {
    const cookable = CUISINE_RECIPES.filter(
      (recipe) => recipe.category !== 'miracle' && recipe.category !== 'mysterious',
    );
    expect(cookable).toHaveLength(153);

    for (const recipe of cookable) {
      const target = miracleFeastForRecipe(recipe);
      expect(target, recipe.name).not.toBeNull();
      expect(target!.category).toBe('miracle');
      expect(miracleFeastSourceRecipes(target!).some((item) => item.id === recipe.id), recipe.name).toBe(true);
    }

    for (const recipe of CUISINE_RECIPES.filter(
      (entry) => entry.category === 'miracle' || entry.category === 'mysterious',
    )) {
      expect(miracleFeastForRecipe(recipe), recipe.name).toBeNull();
      if (recipe.category === 'mysterious') {
        expect(miracleFeastSourceRecipes(recipe), recipe.name).toEqual([]);
      }
    }
  });
});

describe('miracle feast detail UI and bidirectional navigation', () => {
  let dom: ReturnType<typeof makeWorkbenchDom>;
  let root: Root;
  let onClose: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    setLanguage('zh-CN');
    dom = makeWorkbenchDom();
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('document', dom.document);
    vi.stubGlobal('window', dom.document.defaultView);
    vi.stubGlobal('requestAnimationFrame', dom.scheduleFrame);
    vi.stubGlobal('cancelAnimationFrame', dom.cancelFrame);
    onClose = vi.fn();
    const container = dom.document.body.appendChild(dom.document.createElement('div'));
    const { createRoot } = await import('react-dom/client');
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await React.act(async () => root.unmount());
    vi.unstubAllGlobals();
    setLanguage('zh-CN');
  });

  async function render(element: React.ReactElement) {
    await React.act(async () => root.render(element));
    dom.flushFrames();
  }

  const buttons = () => dom.document.body.elements('button');
  const text = (element: WorkbenchElement) => element.textContent.trim();
  const sourceButtons = () =>
    buttons().filter((entry) => entry.getAttribute('data-miracle-source') !== null);
  const expandButton = () =>
    buttons().find((entry) => entry.getAttribute('data-miracle-sources-toggle') !== null);
  const triggerBlock = () =>
    dom.document.body.elements('div').find((entry) => entry.getAttribute('data-miracle-feast-trigger') !== null);

  async function click(target: WorkbenchElement) {
    await React.act(async () => target.click());
    dom.flushFrames();
  }

  async function escape() {
    await React.act(async () => dom.document.escape());
    dom.flushFrames();
  }

  it('shows Top 6 dishes with expand/collapse and navigates bidirectionally in page mode', { timeout: 30_000 }, async () => {
    await render(
      React.createElement(CookingWorkbenchModal, {
        open: true,
        onClose,
        variant: 'page',
        initialRecipeId: '奇迹盛宴丰年饭',
        jumpSeq: 1,
      }),
    );

    expect(sourceButtons()).toHaveLength(MIRACLE_FEAST_TOP_COUNT);
    expect(sourceButtons()[0].getAttribute('data-miracle-source')).toBe('天然沙拉');
    expect(expandButton()).toBeDefined();
    expect(expandButton()!.getAttribute('aria-expanded')).toBe('false');

    await click(expandButton()!);
    expect(sourceButtons()).toHaveLength(38);
    expect(expandButton()!.getAttribute('aria-expanded')).toBe('true');

    await click(expandButton()!);
    expect(sourceButtons()).toHaveLength(MIRACLE_FEAST_TOP_COUNT);

    // Jump to a suggested source dish and verify both back pill and bidirectional trigger link.
    await click(sourceButtons()[0]);
    expect(dom.document.body.elements('h3').some((h) => text(h) === '天然沙拉')).toBe(true);
    const backPill = buttons().find(
      (entry) => text(entry) === i18n.t('handbook.backTo', { label: '奇迹盛宴丰年饭' }),
    );
    expect(backPill).toBeDefined();
    expect(triggerBlock()).toBeDefined();
    const triggerLink = triggerBlock()!.elements('button')[0];
    expect(text(triggerLink)).toContain('奇迹盛宴丰年饭');

    // Clicking the bidirectional link unwinds cleanly back to the Miracle Feast without a stale back pill.
    await click(triggerLink);
    expect(dom.document.body.elements('h3').some((h) => text(h) === '奇迹盛宴丰年饭')).toBe(true);
    expect(
      buttons().find((entry) => text(entry) === i18n.t('handbook.backTo', { label: '天然沙拉' })),
    ).toBeUndefined();

    // Jumping to another dish and clicking the back pill returns to the Miracle Feast.
    await click(sourceButtons()[1]);
    expect(dom.document.body.elements('h3').some((h) => text(h) === '海鲜粥')).toBe(true);
    const pillBack = buttons().find(
      (entry) => text(entry) === i18n.t('handbook.backTo', { label: '奇迹盛宴丰年饭' }),
    );
    expect(pillBack).toBeDefined();
    await click(pillBack!);
    expect(dom.document.body.elements('h3').some((h) => text(h) === '奇迹盛宴丰年饭')).toBe(true);
  });

  it('omits the expand toggle when a Miracle Feast has 6 or fewer eligible dishes', { timeout: 30_000 }, async () => {
    await render(
      React.createElement(CookingWorkbenchModal, {
        open: true,
        onClose,
        variant: 'page',
        initialRecipeId: '奇迹盛宴炸串碗',
        jumpSeq: 1,
      }),
    );

    expect(sourceButtons()).toHaveLength(6);
    expect(expandButton()).toBeUndefined();
  });

  it('preserves single-Escape closing and localized Vietnamese labels in modal mode', { timeout: 30_000 }, async () => {
    setLanguage('vi-VN');
    await render(
      React.createElement(CookingWorkbenchModal, {
        open: true,
        onClose,
        initialRecipeId: '奇迹盛宴丰年饭',
      }),
    );

    expect(dom.document.body.textContent).toContain(i18n.t('handbook.miracleFeastSources'));
    expect(dom.document.body.textContent).toContain('Món chính');
    expect(sourceButtons()).toHaveLength(MIRACLE_FEAST_TOP_COUNT);

    await click(sourceButtons()[0]);
    expect(triggerBlock()?.textContent).toContain(i18n.t('handbook.miracleFeastTrigger'));

    // Single Escape closes detail back to the catalog list, not the whole modal.
    await escape();
    expect(triggerBlock()).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
  });
});
