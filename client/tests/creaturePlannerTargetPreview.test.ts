import { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { vi } from 'vitest';
import { CreaturePlannerPanel } from '@/components/handbook/CreaturePlannerPanel';
import { creatures } from '@/utils/handbookCreatures';
import { makeWorkbenchDom, WorkbenchElement } from './stubs/workbenchDom';

let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;
const noop = () => {};

beforeEach(async () => {
  dom = makeWorkbenchDom();
  const { document } = dom;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', document);
  vi.stubGlobal('HTMLElement', WorkbenchElement);
  vi.stubGlobal('window', document.defaultView);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.body.appendChild(document.createElement('div')) as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function render(targetIds: string[]) {
  await act(async () => root.render(createElement(CreaturePlannerPanel, {
    language: 'en-US', area: 'all', onAreaChange: noop, owned: new Set(), targetIds,
    pinnedPlans: [], onToggleTarget: noop, onAddTargets: noop, onRemoveTargets: noop,
    onClearTargets: noop, onToggleOwned: noop, onOpenCreature: noop,
    onTogglePinPlan: noop, onClearPinnedPlans: noop,
  })));
}

const buttons = () => dom.document.body.elements('button');
const targetChips = () => buttons().filter((el) => el.getAttribute('aria-label')?.startsWith('Remove target ·'));
const targetDisclosure = () => buttons().find((el) => /^(Show \d+ more targets|Collapse target list)$/.test(el.textContent));

it('previews four targets per region and expands without changing the selected count', async () => {
  const targets = ['hexia', 'tafa', 'home', 'starsea'].flatMap((region) => creatures
    .filter((item) => region === 'starsea' ? item.where.startsWith(region) : item.where === region)
    .slice(0, 6)
    .map((item) => item.id));
  expect(targets).toHaveLength(24);
  await render(targets);

  expect(targetChips()).toHaveLength(16);
  expect(targetDisclosure()?.textContent).toBe('Show 8 more targets');
  expect(targetDisclosure()?.getAttribute('aria-expanded')).toBe('false');
  expect(dom.document.body.textContent).toContain('Filtered targets 24/24');

  await act(async () => targetDisclosure()!.click());
  expect(targetDisclosure()?.getAttribute('aria-expanded')).toBe('true');
  expect(targetChips()).toHaveLength(24);
  expect(dom.document.body.textContent).toContain('Filtered targets 24/24');

  await act(async () => targetDisclosure()!.click());
  expect(targetChips()).toHaveLength(16);
  expect(targetDisclosure()?.getAttribute('aria-expanded')).toBe('false');
});

it('does not show an expansion control when there are no overflow targets', async () => {
  await render([]);
  expect(targetDisclosure()).toBeUndefined();
  expect(targetChips()).toHaveLength(0);

  await render(creatures.slice(0, 4).map((item) => item.id));
  expect(targetDisclosure()).toBeUndefined();
  expect(targetChips()).toHaveLength(4);
});
