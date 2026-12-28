import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectDropdownProps } from '@/components/ui/SelectDropdown';
import type { CookingSlotIngredientsProps } from '@/components/CookingSlotIngredients';
import type { CuisineRecord } from '@/services/cuisineRecordService';
import {
  estimateServings,
  planOptionValue,
  plannable,
  sanitizePlan,
  slotCandidates,
  type AutoCookPlanEntry,
} from '@/utils/cookingAutoCookPlan';
import { CUISINE_RECIPES, getCategoryLabel, getRecipeName, getSlotLabel } from '@/utils/cuisineRecipes';
import type { RecipeStatusInfo } from '@/utils/cuisineRecipeStatus';
import { makeWorkbenchDom, WorkbenchEvent, type WorkbenchElement } from './stubs/workbenchDom';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key,
    i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' },
  }),
}));
vi.mock('@/components/handbook/HandbookItemIcon', () => ({ HandbookItemIcon: () => null }));
// Counts the estimates, to see that a render with the same dishes and ranges reuses them.
vi.mock('@/utils/cookingAutoCookPlan', async (actual) => {
  const plan = await actual<typeof import('@/utils/cookingAutoCookPlan')>();
  return { ...plan, estimateServings: vi.fn(plan.estimateServings) };
});
// Each option of a dropdown is a button, so a choice is one click.
vi.mock('@/components/ui/SelectDropdown', () => ({
  useDropdownPosition: ({ open }: { open: boolean }) => ({ position: open ? { top: 0, left: 0 } : null }),
  SelectDropdown: (props: SelectDropdownProps) =>
    React.createElement(
      'div',
      { 'data-select': props.ariaLabel, 'data-value': props.value, 'data-disabled': String(!!props.disabled) },
      props.options.map((option) =>
        React.createElement('button', { key: option.value, type: 'button', 'data-option': option.value, onClick: () => props.onChange(option.value) }, option.label),
      ),
    ),
}));
// The slot picker (tested in cookingSlotIngredients.test.ts) likewise: an option is a toggle.
vi.mock('@/components/CookingSlotIngredients', () => ({
  CookingSlotIngredients: ({ value, options, autoLabel, ariaLabel, onChange, disabled }: CookingSlotIngredientsProps) =>
    React.createElement(
      'div',
      { 'data-select': ariaLabel, 'data-value': value.join(), 'data-disabled': String(!!disabled) },
      React.createElement('button', { type: 'button', 'data-option': '', onClick: () => onChange([]) }, autoLabel),
      options.map(({ id, name, stock }) =>
        React.createElement(
          'button',
          {
            key: id,
            type: 'button',
            'data-option': id,
            onClick: () => onChange(value.includes(id) ? value.filter((other) => other !== id) : [...value, id]),
          },
          stock === undefined ? name : `${name}(${stock})`,
        ),
      ),
    ),
}));
const records = vi.hoisted(() => {
  const state = { view: null as null | { record: unknown }, loading: false, load: () => Promise.resolve() };
  return { state };
});
vi.mock('@/stores/cuisineRecordStore', () => ({
  useCuisineRecordStore: Object.assign((select: (state: typeof records.state) => unknown) => select(records.state), {
    getState: () => records.state,
  }),
}));

import { AutoCookAddRecipe, AutoCookPlanList, AutoCookReserveList } from '@/components/CookingAutoCookPlanEditor';
import { CookingPlanOptionEditor } from '@/components/CookingPlanOptionEditor';

const soup = CUISINE_RECIPES.find((recipe) => recipe.name === '时鱼汤')!;
const [fish, otherFish] = slotCandidates(soup)[0];
const entries: AutoCookPlanEntry[] = sanitizePlan({
  entries: [
    { recipe: '时鱼汤', portions: 5, materials: [fish, null] },
    { recipe: '菌菇汤', portions: 0 },
  ],
}).entries;
const info = (status: RecipeStatusInfo['status'], proficiency: RecipeStatusInfo['proficiency'] = null): RecipeStatusInfo =>
  ({ status, proficiency, basis: 'record', unlockLevel: null });
const statusById = new Map([['时鱼汤', info('unlocked', 2)], ['菌菇汤', info('locked')], ['天然沙拉', info('unlocked', 0)]]);
const record = (items: Record<string, number[]>): CuisineRecord => ({
  schema_version: 1,
  cooking_level: null,
  recipes: {},
  inventory: { items, source: 'manual', updated_at: null },
  updated_at: null,
});

let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;

beforeEach(async () => {
  dom = makeWorkbenchDom();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', dom.document.defaultView);
  records.state.view = null;
  records.state.loading = false;
  records.state.load = vi.fn(() => Promise.resolve());
  const { createRoot } = await import('react-dom/client');
  root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as HTMLElement);
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const render = (element: React.ReactElement) => React.act(async () => root.render(element));
const find = (attribute: string, value?: string) => {
  const found = dom.document.body.elements().find((element) =>
    value === undefined ? element.getAttribute(attribute) !== null : element.getAttribute(attribute) === value);
  expect(found, `${attribute}=${value}`).toBeDefined();
  return found!;
};
const click = (element: WorkbenchElement) => React.act(async () => element.click());
const type = (element: WorkbenchElement, value: string) => React.act(async () => element.input(value));
const html = () => dom.document.body.textContent;
const mouseDown = (element: WorkbenchElement) => React.act(async () => {
  const event = new WorkbenchEvent('mousedown');
  element.dispatchEvent(event);
  return event;
});
const results = () => dom.document.body.elements().filter((element) => element.getAttribute('data-autocook-result') !== null);
const fourSlots = CUISINE_RECIPES.find((recipe) => plannable(recipe) && recipe.ingredients.length > 3)!;
const shape = (list: AutoCookPlanEntry[]) => list.map(({ recipe, portions, materials, target }) => [recipe, portions, materials[0] ?? null, target]);

describe('the plan list as a controlled component', () => {
  it('hands every change back without keeping its own copy', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookPlanList, {
      entries, statusById, inventory: null, limits: {}, onChange, emptyText: 'empty',
    }));
    await click(find('data-autocook-remove', '时鱼汤'));
    await click(find('data-autocook-down', '时鱼汤'));
    await type(find('data-autocook-portions', '时鱼汤'), '12');
    const slot = find('data-autocook-slot', '0');
    await click(slot.elements('button').find((button) => button.getAttribute('data-option') === otherFish)!);
    expect(onChange.mock.calls.map(([next]) => shape(next))).toEqual([
      [['菌菇汤', 0, null, 'cook']],
      [['菌菇汤', 0, null, 'cook'], ['时鱼汤', 5, fish, 'cook']],
      [['时鱼汤', 12, fish, 'cook'], ['菌菇汤', 0, null, 'cook']],
      [['时鱼汤', 5, [fish, otherFish], 'cook'], ['菌菇汤', 0, null, 'cook']],
    ]);
    // Not learned: the agent skips it; the task options have no auto-explore to send it to.
    expect(find('data-autocook-unlearned', '菌菇汤').textContent).toBe('cookingWorkbench.autoCookUnlearnedSkip');
    expect(find('data-autocook-up', '时鱼汤').getAttribute('disabled')).not.toBeNull();
    expect(html()).toContain('cookingWorkbench.autoCookStockUnknown');
  });

  it('says how many rounds a dish takes, and how sure that is', async () => {
    const shown = async (proficiency: RecipeStatusInfo['proficiency'], portions: number) => {
      await render(React.createElement(AutoCookPlanList, {
        entries: [{ ...entries[0], portions }], statusById: new Map([['时鱼汤', info('unlocked', proficiency)]]),
        inventory: null, limits: {}, onChange: vi.fn(), emptyText: 'empty',
      }));
      return html().match(/autoCookPortions(?:Unit|Most|About|All|Skip)(?:\(rounds=\d+\))?/)?.[0];
    };
    expect(await shown(2, 5)).toBe('autoCookPortionsUnit(rounds=1)');
    expect(await shown(1, 5)).toBe('autoCookPortionsMost(rounds=5)');
    expect(await shown(1, 12)).toBe('autoCookPortionsAbout(rounds=7)');
    expect(await shown(null, 5)).toBe('autoCookPortionsMost(rounds=5)');
    expect(await shown(1, -1)).toBe('autoCookPortionsAll');
    expect(await shown(1, 0)).toBe('autoCookPortionsSkip');
  });

  it('shows the shared stock limit and accepts infinity or zero for portions', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookPlanList, {
      entries: [{ ...entries[0], portions: 20, materials: [fish, fish] }], statusById,
      inventory: record({ [fish]: [13, 0, 0] }).inventory, limits: { reserve: { [fish]: { keep: { 1: 4 } } } },
      onChange, emptyText: 'empty',
    }));
    expect(find('data-autocook-short').textContent).toContain('portions=4');
    for (const [text, expected] of [['inf', -1], ['0', 0]] as const) {
      await type(find('data-autocook-portions', '时鱼汤'), text);
      expect(onChange.mock.lastCall?.[0][0].portions).toBe(expected);
    }
  });

  it('omits unread fish counts and shortages but shows a measured zero', async () => {
    const inventory = { ...record({ [otherFish]: [0, 0, 0] }).inventory!, coverage: 'partial' as const };
    await render(React.createElement(AutoCookPlanList, {
      entries: entries.slice(0, 1), statusById, inventory, limits: {}, onChange: vi.fn(), emptyText: 'empty',
    }));
    const option = (id: string) => find('data-autocook-slot', '0').elements('button')
      .find((el) => el.getAttribute('data-option') === id);
    const unread = option(fish)?.textContent;
    expect(unread).toBeTruthy();
    expect(unread).not.toMatch(/\(\d+\)$/);
    expect(option(otherFish)?.textContent).toContain('(0)');
    expect(html()).not.toContain('autoCookMaterialShort');
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { keep: { 1: 10 } } }, inventory, onChange: vi.fn(),
    }));
    const row = find('data-autocook-reserve-item', fish);
    expect(row.textContent).not.toContain('autoCookReserveHave');
    expect(row.textContent).not.toContain('autoCookStockUnknown');
    expect(row.getAttribute('data-autocook-reserve-flag')).toBeNull();
  });

  it('shows zero and shortages for a missing item on a complete scan', async () => {
    const inventory = record({}).inventory;
    await render(React.createElement(AutoCookPlanList, {
      entries: entries.slice(0, 1), statusById, inventory, limits: {}, onChange: vi.fn(), emptyText: 'empty',
    }));
    expect(find('data-option', fish).textContent).toContain('(0)');
    expect(html()).toContain('autoCookMaterialShort');
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { keep: { 1: 1 } } }, inventory, onChange: vi.fn(),
    }));
    expect(find('data-autocook-reserve-item', fish).getAttribute('data-autocook-reserve-flag')).toBe('zero');
    expect(html()).toContain('autoCookReserveOver');
  });

  it('shows positive partial counts in the slot, reserve picker and reserve row without claiming a shortage', async () => {
    const inventory = { ...record({ [fish]: [34, 0, 0] }).inventory!,
      coverage: 'partial' as const, unread_levels: { [fish]: [2, 3] } };
    const plan = [{ ...entries[0], portions: 50 }];
    await render(React.createElement(AutoCookPlanList, {
      entries: plan, statusById, inventory, limits: { maxStars: 3 }, onChange: vi.fn(), emptyText: 'empty',
    }));
    expect(find('data-option', fish).textContent).toContain('(34)');
    expect(html()).not.toContain('autoCookMaterialShort');
    const props = { entries: plan, inventory, onChange: vi.fn() };
    await render(React.createElement(AutoCookReserveList, { ...props, reserve: {} }));
    await click(find('data-autocook-reserve').elements('button')[0]);
    expect(html()).toContain('count=34');
    await render(React.createElement(AutoCookReserveList, { ...props, reserve: { [fish]: { keep: { 1: 4 } } } }));
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('30');
    expect(html()).not.toContain('autoCookReserveZero');
  });

  it('adds dishes from the dropdown; one not learned is added marked as skipped, or handed back to ask', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookAddRecipe, { entries: entries.slice(0, 1), statusById, onChange }));
    await click(find('data-autocook-browse'));
    expect(dom.document.body.elements().some((element) => element.getAttribute('data-autocook-result') === '时鱼汤')).toBe(false);
    // The task options have no auto-explore: a dish not learned is added, and the agent skips it.
    expect(find('data-autocook-result', '菌菇汤').getAttribute('data-autocook-unlearned')).toBe('skip');
    expect(find('data-autocook-result', '菌菇汤').textContent).toContain('cookingWorkbench.autoCookUnlearnedSkip');
    await click(find('data-autocook-result', '菌菇汤'));
    await click(find('data-autocook-result', '乡蔬小麦面'));
    expect(onChange.mock.calls.map(([next]) => shape(next).at(-1))).toEqual([['菌菇汤', 5, null, 'cook'], ['乡蔬小麦面', 5, null, 'cook']]);

    // The workbench tab asks first (explore it, or add it to both lists).
    const onUnlearned = vi.fn();
    onChange.mockClear();
    await render(React.createElement(AutoCookAddRecipe, { entries: entries.slice(0, 1), statusById, onChange, onUnlearned }));
    // Same component, so the list is still open.
    expect(find('data-autocook-result', '菌菇汤').getAttribute('data-autocook-unlearned')).toBe('ask');
    await click(find('data-autocook-result', '菌菇汤'));
    expect(onUnlearned).toHaveBeenCalledWith('菌菇汤');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes the dish list on a click outside it, also after adding from it', async () => {
    const onChange = vi.fn();
    await render(React.createElement('div', null,
      React.createElement(AutoCookAddRecipe, { entries: entries.slice(0, 1), statusById, onChange }),
      React.createElement('p', { 'data-outside': '' }, 'outside')));
    await click(find('data-autocook-browse'));
    const result = find('data-autocook-result', '乡蔬小麦面');
    // The buttons keep the focus on the search box, so the list never loses track of it.
    expect((await mouseDown(result)).defaultPrevented).toBe(true);
    await click(result);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(results().length).toBeGreaterThan(0); // open for the next dish
    await mouseDown(find('data-autocook-browse'));
    expect(results().length).toBeGreaterThan(0);
    await mouseDown(find('data-outside'));
    expect(results()).toEqual([]);
  });

  it('asks about a four-slot dish not learned too: the agent explores it on its explore page', async () => {
    expect(fourSlots).toBeDefined();
    const locked = new Map([...statusById, [fourSlots.id, info('locked')]]);
    const onChange = vi.fn();
    const onUnlearned = vi.fn();
    const onExplore = vi.fn();
    await render(React.createElement(AutoCookAddRecipe, { entries: [], statusById: locked, onChange, onUnlearned }));
    await click(find('data-autocook-browse'));
    await click(find('data-autocook-result', fourSlots.id));
    expect(onUnlearned).toHaveBeenCalledWith(fourSlots.id);
    const planned = sanitizePlan({ entries: [{ recipe: fourSlots.id, portions: 5 }, { recipe: '菌菇汤', portions: 0 }] }).entries;
    await render(React.createElement(AutoCookPlanList, {
      entries: planned, statusById: locked, inventory: null, limits: {}, onChange, emptyText: 'empty', onExplore,
    }));
    const unlearned = dom.document.body.elements().filter((element) => element.getAttribute('data-autocook-unlearned') !== null);
    expect(unlearned.map((element) => element.getAttribute('data-autocook-unlearned'))).toEqual([fourSlots.id, '菌菇汤']);
    await click(unlearned[1].elements('button')[0]);
    expect(onExplore).toHaveBeenLastCalledWith('菌菇汤');
  });

  it('names the slots in the interface language', async () => {
    await render(React.createElement(AutoCookPlanList, {
      entries: entries.slice(0, 1), statusById, inventory: null, limits: {}, onChange: vi.fn(), emptyText: 'empty',
    }));
    const label = getSlotLabel(soup.ingredients[0]);
    expect(label).not.toBe(soup.ingredients[0].label); // the tests run in English
    expect(find('data-autocook-slot', '0').textContent.startsWith(label)).toBe(true);
    expect(find('data-autocook-slot', '0').textContent).not.toContain(soup.ingredients[0].label);
    expect(find('data-select', `cookingWorkbench.autoCookMaterial(slot=${label})`)).toBeDefined();
  });

  it('edits per star level how many of an ingredient to keep, or all of them', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { keep: { 1: 3 } } }, inventory: null, onChange,
    }));
    // No record: no estimate, and the row says so.
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('unknown');
    expect(find('data-autocook-reserve-item', fish).textContent).toContain('cookingWorkbench.autoCookStockUnknown');
    expect(dom.document.body.elements().some((el) => el.getAttribute('data-autocook-reserve-note') !== null)).toBe(false);
    expect(find('data-mp-tooltip', 'cookingWorkbench.autoCookReserveCountHint')).toBeDefined();
    const input = (level: string) => find('data-autocook-reserve-level', level).elements('input')[0];
    await type(input('2'), '7');
    // Saving the 3★ ones leaves 1★ and 2★ usable.
    await type(input('3'), 'inf');
    await type(input('3'), '-1');
    await click(find('data-autocook-reserve-remove', fish));
    await click(find('aria-label', 'cookingWorkbench.autoCookReserveAdd'));
    await click(find('data-autocook-reserve-option', otherFish));
    expect(onChange.mock.calls.map(([next]) => next)).toEqual([
      { [fish]: { keep: { 1: 3, 2: 7 } } },
      { [fish]: { keep: { 1: 3, 3: -1 } } },
      { [fish]: { keep: { 1: 3, 3: -1 } } },
      {},
      { [fish]: { keep: { 1: 3 } }, [otherFish]: { keep: {} } },
    ]);
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { stars: [1, 3], keep: {} } }, inventory: null, onChange,
    }));
    // 2★ is not used at all, so all of it is kept; that needs no inventory record.
    expect(find('data-autocook-reserve-item', fish).elements('input').map((entry) => entry.value)).toEqual(['0', '∞', '0']);
    // A count makes the level usable again.
    await type(input('2'), '∞5');
    expect(onChange).toHaveBeenLastCalledWith({ [fish]: { stars: [1, 2, 3], keep: { 2: 5 } } });
  });

  it('starts from the default star levels and allows keeping every level', async () => {
    const onChange = vi.fn();
    const show = (value: unknown, maxStars: 1 | 2 | 3) => render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: value as never }, inventory: null, limits: { maxStars }, onChange,
    }));
    const row = () => find('data-autocook-reserve-item', fish);
    const input = (level: string) => find('data-autocook-reserve-level', level).elements('input')[0];
    await show({ keep: { 3: 5 } }, 2);
    expect(row().elements('input').map((entry) => entry.value)).toEqual(['0', '0', '∞']);
    expect(input('3').getAttribute('data-mp-tooltip')).toContain('cookingWorkbench.autoCookReserveByDefault(');
    // One level of this ingredient can be allowed past the default.
    await type(input('3'), '2');
    expect(onChange).toHaveBeenLastCalledWith({ [fish]: { stars: [1, 2, 3], keep: { 3: 2 } } });
    // The last remaining level can be reserved too.
    await show({ stars: [3], keep: { 3: 5 } }, 3);
    expect(row().elements('input').map((entry) => entry.value)).toEqual(['∞', '∞', '5']);
    expect(input('1').getAttribute('data-mp-tooltip')).toContain('cookingWorkbench.autoCookReserveAllKept(');
    onChange.mockClear();
    await type(input('3'), 'inf');
    expect(onChange).toHaveBeenLastCalledWith({ [fish]: { stars: [3], keep: { 3: -1 } } });
  });

  it('places the shared rule first, shows no stock warning for the group and steps between zero and infinity', async () => {
    const onChange = vi.fn();
    const show = (count: number) => render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), inventory: record({ [fish]: [5, 0, 0] }).inventory, reserve: { [fish]: { keep: {} }, all_fish: { keep: { 1: count } } }, onChange,
    }));
    await show(0);
    const row = () => find('data-autocook-reserve-item', 'all_fish');
    expect(find('data-autocook-reserve-item')).toBe(row());
    expect(row().getAttribute('data-autocook-reserve-flag')).toBeNull();
    const step = (index: number) => find('data-autocook-reserve-level', '1').elements('button')[index];
    await click(step(1));
    expect(onChange.mock.lastCall?.[0].all_fish.keep[1]).toBe(-1);
    await show(-1);
    expect(row().elements('input')[0].value).toBe('∞');
    await click(step(0));
    expect(onChange.mock.lastCall?.[0].all_fish.keep[1]).toBe(0);
  });

  it('keeps a half-typed value in the box until it can be read', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: { keep: { 3: 5 } } }, inventory: null, onChange,
    }));
    const input = () => find('data-autocook-reserve-level', '3').elements('input')[0];
    for (const text of ['-', 'in', '']) {
      await type(input(), text);
      expect(input().value).toBe(text);
    }
    expect(onChange).not.toHaveBeenCalled();
    await React.act(async () => { input().dispatchEvent(new WorkbenchEvent('focusout')); });
    expect(input().value).toBe('5');
  });

  it('marks an old-format row and switches it to per star level on the first change', async () => {
    const onChange = vi.fn();
    await render(React.createElement(AutoCookReserveList, {
      entries: entries.slice(0, 1), reserve: { [fish]: 4 }, inventory: record({ [fish]: [10, 5, 0] }).inventory, onChange,
    }));
    expect(find('data-autocook-reserve-legacy', '4').textContent).toBe('cookingWorkbench.autoCookReserveLegacy(count=4)');
    // The agent keeps 4 of all stars together: 15 - 4 = 11 usable.
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('11');
    // Every level starts at 0: the total is not split for the user.
    expect(find('data-autocook-reserve-item', fish).elements('input').map((input) => input.value)).toEqual(['0', '0', '0']);
    await type(find('data-autocook-reserve-level', '1').elements('input')[0], '2');
    await type(find('data-autocook-reserve-level', '2').elements('input')[0], 'inf');
    expect(onChange.mock.calls.map(([next]) => next)).toEqual([{ [fish]: { keep: { 1: 2 } } }, { [fish]: { keep: { 2: -1 } } }]);
  });

  it('shows what is left to use and flags a reserve beyond the stock', async () => {
    const inventory = record({ [fish]: [10, 5, 0] }).inventory;
    const show = (value: unknown, limits = {}) =>
      render(React.createElement(AutoCookReserveList, {
        entries: entries.slice(0, 1), reserve: { [fish]: value as never }, inventory, limits, onChange: vi.fn(),
      }));
    await show({ stars: [1, 3], keep: { 1: 4, 3: 2 } });
    const row = () => find('data-autocook-reserve-item', fish);
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('6');
    expect(row().textContent).toContain('cookingWorkbench.autoCookReserveUsable(count=6)');
    expect(row().textContent).toContain('cookingWorkbench.autoCookReserveHave(count=10)');
    expect(row().getAttribute('data-autocook-reserve-flag')).toBe('over');
    expect(find('data-autocook-reserve-warning').textContent).toBe('cookingWorkbench.autoCookReserveOver(level=3★,keep=2,have=0)');
    expect(find('data-autocook-reserve-level', '3').elements('input')[0].getAttribute('aria-invalid')).toBe('true');
    // A star level outside the range is never used: all of it is kept, whatever was entered before.
    await show({ stars: [1], keep: { 1: 4, 3: 2 } });
    expect(row().elements('input').map((input) => input.value)).toEqual(['4', '∞', '∞']);
    expect(find('data-autocook-reserve-level', '3').elements('input')[0].getAttribute('data-mp-tooltip'))
      .toContain('cookingWorkbench.autoCookReserveAllKept(');
    expect(row().getAttribute('data-autocook-reserve-flag')).toBeNull();
    // Nothing left to use: the dish choosing it will stop.
    await show({ stars: [1], keep: { 1: 300 } });
    expect(row().getAttribute('data-autocook-reserve-flag')).toBe('zero');
    expect(find('data-autocook-reserve-warning').textContent).toContain('cookingWorkbench.autoCookReserveZero(name=');
    // Without a range of its own the global one applies.
    await show({ keep: { 1: 4 } }, { maxStars: 2 });
    expect(row().elements('input').map((input) => input.value)).toEqual(['4', '0', '∞']);
    expect(find('data-autocook-reserve-usable').getAttribute('data-autocook-reserve-usable')).toBe('11');
    expect(row().getAttribute('data-autocook-reserve-flag')).toBeNull();
    expect(dom.document.body.elements().some((element) => element.getAttribute('data-autocook-reserve-warning') !== null)).toBe(false);
  });
});

describe('the task option editor', () => {
  const props = (value: string, extra: Partial<React.ComponentProps<typeof CookingPlanOptionEditor>> = {}) => ({
    kind: 'plan' as const, label: 'label', value, error: 'broken', disabled: false, onChange: vi.fn(), params: {}, ...extra,
  });

  it('writes the option value as JSON and shows no estimate without a record', async () => {
    const editor = props(planOptionValue(entries));
    await render(React.createElement(CookingPlanOptionEditor, editor));
    expect(records.state.load).toHaveBeenCalledTimes(1);
    expect(html()).not.toContain('cookingWorkbench.autoCookStock');
    expect(html()).toContain('cookingPlanOption.summaryDishes(count=2)');
    await click(find('data-autocook-remove', '时鱼汤'));
    expect(editor.onChange).toHaveBeenCalledWith(planOptionValue(entries.slice(1)));
  });

  it('marks an assorted dish the handbook has not collected as skipped, only when it keeps a collection', async () => {
    const assorted = CUISINE_RECIPES.find((recipe) => recipe.name === '家常什锦砂锅')!;
    const value = planOptionValue([{ recipe: assorted.id, portions: 1, materials: [] } as unknown as AutoCookPlanEntry]);
    const marked = () => dom.document.body.elements().filter((element) => element.getAttribute('data-autocook-unlearned') !== null).length;
    for (const [collection, count] of [[undefined, 0], [[], 1], [[assorted.id], 0]] as const) {
      records.state.view = { record: { ...record({}), ...(collection && { collected_recipes: { items: collection, updated_at: null } }) } };
      await render(React.createElement(CookingPlanOptionEditor, { ...props(value), key: String(collection) }));
      expect(marked(), String(collection)).toBe(count);
    }
  });

  it('does not call an assorted dish "not applicable": it says free cooking, or only that it is not learned', async () => {
    const [cooked, unseen] = ['家常什锦砂锅', '梦幻什锦烧烤'];
    const name = (id: string) => getRecipeName(CUISINE_RECIPES.find((recipe) => recipe.id === id)!);
    const free = getCategoryLabel('free');
    const statuses = new Map([...statusById, [cooked, info('na')], [unseen, info('na')]]);
    const collected = new Set([cooked]);
    await render(React.createElement(AutoCookAddRecipe, { entries: [], statusById: statuses, collected, onChange: vi.fn(), onUnlearned: vi.fn() }));
    await click(find('data-autocook-browse'));
    expect(find('data-autocook-result', cooked).textContent).toBe(name(cooked) + free);
    expect(find('data-autocook-result', unseen).textContent).toBe(`${name(unseen)}cookingWorkbench.autoCookUnlearned`);
    // A dish of the recipe list still shows both.
    expect(find('data-autocook-result', '菌菇汤').textContent).toBe(`${name('菌菇汤')}cookingWorkbench.statusLocked· cookingWorkbench.autoCookUnlearned`);

    const planned = sanitizePlan({ entries: [{ recipe: cooked, portions: 1 }, { recipe: '时鱼汤', portions: 1 }] }).entries;
    await render(React.createElement(AutoCookPlanList, {
      entries: planned, statusById: statuses, collected, inventory: null, limits: {}, onChange: vi.fn(), emptyText: 'empty',
    }));
    expect(find('data-autocook-entry', cooked).textContent).toContain(name(cooked) + free);
    expect(find('data-autocook-entry', cooked).textContent).not.toContain('·');
    expect(html()).not.toContain('statusNotApplicable');
  });

  it('estimates the servings from the record within the ranges and the reserve the task sends', async () => {
    // The chosen fish in the first slot limits it; the second slot takes any fish.
    records.state.view = { record: record({ [fish]: [4, 0, 6], [otherFish]: [20, 0, 0] }) };
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries.slice(0, 1)))));
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=10)');
    expect(records.state.load).not.toHaveBeenCalled();
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries.slice(0, 1)), {
      params: { max_stars: 2, reserve: JSON.stringify({ [fish]: 8 }) },
    })));
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=2)');
    // Per star level: the chosen fish uses only 3★ (its own range, past the task's 2★) less the 5 kept.
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries.slice(0, 1)), {
      params: { max_stars: 2, reserve: JSON.stringify({ [fish]: { stars: [3], keep: { 3: 5 } } }) },
    })));
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=1)');
  });

  it('estimates again only when the dishes, the ranges or the record change', async () => {
    records.state.view = { record: record({ [fish]: [4, 0, 6], [otherFish]: [20, 0, 0] }) };
    const estimates = vi.mocked(estimateServings);
    estimates.mockClear();
    const value = planOptionValue(entries.slice(0, 1));
    const params = () => ({ max_stars: 2, reserve: JSON.stringify({ [fish]: 8 }) });
    await render(React.createElement(CookingPlanOptionEditor, props(value, { params: params() })));
    await render(React.createElement(CookingPlanOptionEditor, props(value, { params: params() })));
    expect(estimates).toHaveBeenCalledTimes(1);
    await render(React.createElement(CookingPlanOptionEditor, props(value, { params: { ...params(), max_stars: 3 } })));
    expect(estimates).toHaveBeenCalledTimes(2);
    expect(html()).toContain('cookingWorkbench.autoCookStock(count=2)'); // the reserve leaves 2 of the chosen fish
  });

  it('offers to clear a value it cannot read', async () => {
    const editor = props('时鱼汤*8');
    await render(React.createElement(CookingPlanOptionEditor, editor));
    expect(html()).toContain('broken');
    await click(dom.document.body.elements('button').find((button) => button.textContent === 'cookingPlanOption.clear')!);
    expect(editor.onChange).toHaveBeenCalledWith('[]');
  });

  it('picks reserve ingredients from the dishes of the same task', async () => {
    const editor = props('{}', { kind: 'reserve', params: { plan: planOptionValue(entries.slice(0, 1)) } });
    await render(React.createElement(CookingPlanOptionEditor, editor));
    const open = () => click(find('aria-label', 'cookingWorkbench.autoCookReserveAdd'));
    await open();
    const search = () => find('data-mp-select-menu').elements('input')[0];
    const option = () => find('data-autocook-reserve-option', fish);
    const name = option().textContent;
    await type(search(), 'abc-no-match');
    expect(find('data-mp-select-menu').textContent).toContain('cookingWorkbench.slotPickerEmpty');
    await type(search(), name);
    expect(find('data-mp-select-menu').elements('button').map((el) => el.textContent)).toEqual([name]);
    await click(option());
    expect(editor.onChange).toHaveBeenCalledWith(JSON.stringify({ [fish]: { keep: {} } }));
    await open();
    expect(search().value).toBe('');
    expect(find('data-autocook-reserve-option', otherFish)).toBeDefined();
    await render(React.createElement(CookingPlanOptionEditor, { ...editor, params: {} }));
    expect(html()).toContain('cookingPlanOption.reserveEmpty');
  });

  it('counts what is left of a reserve within the task\'s own ranges', async () => {
    records.state.view = { record: record({ [fish]: [10, 5, 8] }) };
    const value = JSON.stringify({ [fish]: { keep: { 1: 4 } }, [otherFish]: 3 });
    const editor = props(value, { kind: 'reserve', params: { plan: planOptionValue(entries.slice(0, 1)), max_stars: 1 } });
    await render(React.createElement(CookingPlanOptionEditor, editor));
    expect(find('data-autocook-reserve-item', fish).textContent).toContain('cookingWorkbench.autoCookReserveUsable(count=6)');
    expect(find('data-autocook-reserve-legacy', '3')).toBeDefined();
    await type(find('data-autocook-reserve-item', otherFish).elements('input')[0], '1');
    expect(editor.onChange).toHaveBeenLastCalledWith(JSON.stringify({ [fish]: { keep: { 1: 4 } }, [otherFish]: { keep: { 1: 1 } } }));
  });

  it('locks every control while the option is disabled', async () => {
    await render(React.createElement(CookingPlanOptionEditor, props(planOptionValue(entries), { disabled: true })));
    const controls = dom.document.body.elements().filter((element) => ['button', 'input'].includes(element.localName));
    expect(controls.length).toBeGreaterThan(5);
    expect(controls.filter((element) => element.getAttribute('data-option') === null && element.getAttribute('disabled') === null)).toEqual([]);
    expect(find('data-select').getAttribute('data-disabled')).toBe('true');
  });
});
