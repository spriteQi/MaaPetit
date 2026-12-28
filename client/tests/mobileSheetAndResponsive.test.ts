import * as React from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileSheet } from '@/components/shell/MobileSheet';
import { SelectDropdown, useDropdownPosition } from '@/components/ui/SelectDropdown';
import { SwitchButton } from '@/components/FormControls';
import { ScheduleButton } from '@/components/toolbar/ScheduleButton';
import { SchedulePanel } from '@/components/SchedulePanel';
import { useAppStore } from '@/stores/appStore';
import cn from '@/i18n/locales/zh-CN';
import tw from '@/i18n/locales/zh-TW';
import en from '@/i18n/locales/en-US';
import ja from '@/i18n/locales/ja-JP';
import ko from '@/i18n/locales/ko-KR';
import { makeWorkbenchDom, WorkbenchEvent } from './stubs/workbenchDom';


let dom: ReturnType<typeof makeWorkbenchDom>;
let root: Root;

beforeEach(async () => {
  dom = makeWorkbenchDom();
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', Object.assign(dom.document.defaultView, { clearTimeout, setTimeout }));
  vi.stubGlobal('requestAnimationFrame', dom.scheduleFrame);
  vi.stubGlobal('cancelAnimationFrame', dom.cancelFrame);
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '0px' }));
  const container = dom.document.body.appendChild(dom.document.createElement('div'));
  const { createRoot } = await import('react-dom/client');
  root = createRoot(container as unknown as HTMLElement);
});

afterEach(async () => {
  await React.act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function render(element: React.ReactElement) {
  await React.act(async () => root.render(element));
  dom.flushFrames();
}

it('keeps local schedule edits without undoing other fields synced while the editor is open', async () => {
  const { instances, activeInstanceId } = useAppStore.getState();
  const policy = { id: 'p', name: 'Morning', enabled: false, weekdays: [1], times: ['06:45'] };
  const flow = { id: 'a', name: 'A', selectedTasks: [], isRunning: false, schedulePolicies: [policy] };
  useAppStore.setState({ instances: [flow], activeInstanceId: flow.id });
  try {
    await render(React.createElement(SchedulePanel, {
      target: { instanceId: flow.id, editingPolicyId: policy.id }, onClose: vi.fn(),
    }));
    const buttons = () => dom.document.body.elements('button');
    const byLabel = (label: string) => buttons().find(b => b.getAttribute('aria-label') === label)!;
    await React.act(async () => { byLabel(`${en.common.delete} 06:45`).click(); });
    const latest = { ...policy, name: 'Weekend', enabled: true, weekdays: [6] };
    await React.act(async () => {
      useAppStore.getState().updateInstance(flow.id, { schedulePolicies: [latest] });
    });
    expect(byLabel(en.schedule.weekdays[6]).getAttribute('aria-pressed')).toBe('true');
    await React.act(async () => { buttons().find(b => b.textContent === en.schedule.savePolicyBtn)!.click(); });
    expect(useAppStore.getState().getActiveInstance()?.schedulePolicies).toEqual([{ ...latest, times: [] }]);
  } finally {
    await React.act(async () => { useAppStore.setState({ instances, activeInstanceId }); });
  }
});

it('merges local cutoff edits with added, removed and updated slots from another client', async () => {
  const { instances, activeInstanceId } = useAppStore.getState();
  const policy = {
    id: 'p', name: 'Daily', enabled: true, weekdays: [1],
    times: ['08:00', '12:00', '16:00', '20:00'],
    endTimes: { '12:00': '13:00', '16:00': '17:00', '20:00': '21:00' },
  };
  const flow = { id: 'a', name: 'A', selectedTasks: [], isRunning: false, schedulePolicies: [policy] };
  useAppStore.setState({ instances: [flow], activeInstanceId: flow.id });
  try {
    await render(React.createElement(SchedulePanel, {
      target: { instanceId: flow.id, editingPolicyId: policy.id }, onClose: vi.fn(),
    }));
    const click = (label: string) => React.act(async () => {
      dom.document.body.elements('button').find(b =>
        b.textContent === label || b.getAttribute('aria-label') === label,
      )!.click();
    });
    await click(en.schedule.addEndTime);
    await click(en.common.delete + ' 13:00');
    await click(en.common.delete + ' 17:00');
    const latest = {
      ...policy, times: ['08:00', '10:00', '12:00', '20:00'],
      endTimes: { '10:00': '11:30', '12:00': '13:00', '20:00': '22:30' },
    };
    await React.act(async () => {
      useAppStore.getState().updateInstance(flow.id, { schedulePolicies: [latest] });
    });
    await click(en.schedule.savePolicyBtn);
    expect(useAppStore.getState().getActiveInstance()?.schedulePolicies).toStrictEqual([{
      ...latest, endTimes: { '08:00': '09:00', '10:00': '11:30', '20:00': '22:30' },
    }]);
  } finally {
    await React.act(async () => { useAppStore.setState({ instances, activeInstanceId }); });
  }
});

it('adds and removes an overnight cutoff in the schedule editor', async () => {
  const { instances, activeInstanceId } = useAppStore.getState();
  const policy = { id: 'p', name: 'Night', enabled: true, weekdays: [1], times: ['23:00'] };
  const flow = { id: 'a', name: 'A', selectedTasks: [], isRunning: false, schedulePolicies: [policy] };
  useAppStore.setState({ instances: [flow], activeInstanceId: flow.id });
  try {
    await render(React.createElement(SchedulePanel, {
      target: { instanceId: flow.id, editingPolicyId: policy.id }, onClose: vi.fn(),
    }));
    const buttons = () => dom.document.body.elements('button');
    const click = (title: string) => React.act(async () => {
      buttons().find(b => b.textContent === title || b.getAttribute('aria-label') === title)!.click();
    });
    const saved = () => useAppStore.getState().getActiveInstance()?.schedulePolicies?.[0];
    await click(en.schedule.addEndTime);
    expect(dom.document.body.textContent).toContain(en.schedule.nextDay);
    await click(en.schedule.savePolicyBtn);
    expect(saved()?.endTimes).toEqual({ '23:00': '00:00' });
    await click(en.common.delete + ' 00:00');
    await click(en.schedule.savePolicyBtn);
    expect(saved()).toStrictEqual(policy);
    await click(en.schedule.addEndTime);
    await click(en.common.delete + ' 23:00');
    await click(en.schedule.savePolicyBtn);
    expect(saved()).toStrictEqual({ ...policy, times: [] });
  } finally {
    await React.act(async () => { useAppStore.setState({ instances, activeInstanceId }); });
  }
});

it('keeps the listbox inside its open native dialog for pointer and keyboard input', async () => {
  const onChange = vi.fn();
  Object.assign(dom.document.defaultView, { innerWidth: 800, innerHeight: 600 });
  const create = dom.document.createElement.bind(dom.document);
  dom.document.createElement = tag => Object.assign(create(tag), { querySelector: () => null });
  await render(React.createElement('dialog', { open: true }, React.createElement(SelectDropdown, {
    value: '23', options: [{ value: '22', label: '22:00' }, { value: '23', label: '23:00' }], onChange,
  })));
  const dialog = dom.document.body.elements('dialog')[0];
  const trigger = dialog.elements('button')[0];
  Object.assign(trigger, {
    getBoundingClientRect: () => ({ top: 120, bottom: 146, left: 20, right: 90, width: 70 }),
  });
  const open = () => React.act(async () => trigger.click());
  await open();
  const options = dialog.elements('button').filter(el => el.getAttribute('role') === 'option');
  expect(options.map(el => el.textContent)).toEqual(['22:00', '23:00']);
  await React.act(async () => options[0].click());
  expect(onChange).toHaveBeenCalledExactlyOnceWith('22');
  for (const key of ['Escape', 'Tab']) {
    await open();
    const event = new WorkbenchEvent('keydown', key);
    await React.act(async () => { trigger.dispatchEvent(event); });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(event.defaultPrevented).toBe(key === 'Escape');
  }
});

it('keeps keyboard selection when the dropdown opens under a stationary mouse', async () => {
  const onChange = vi.fn();
  Object.assign(dom.document.defaultView, { innerWidth: 800, innerHeight: 600 });
  // No scrolling or layout engine in the workbench DOM.
  const createElement = dom.document.createElement.bind(dom.document);
  dom.document.createElement = tag => Object.assign(createElement(tag), { querySelector: () => null });
  await render(React.createElement(SelectDropdown, {
    value: 'b',
    options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C', disabled: true }],
    onChange,
  }));
  const trigger = dom.document.body.elements('button')[0];
  Object.assign(trigger, {
    getBoundingClientRect: () => ({ top: 100, bottom: 132, left: 20, right: 160, width: 140 }),
  });
  const enter = () => React.act(async () => { trigger.dispatchEvent(new WorkbenchEvent('keydown', 'Enter')); });
  const options = () => dom.document.body.elements('button').filter(b => b.getAttribute('role') === 'option');
  await enter();
  await React.act(async () => { options()[0].dispatchEvent(new WorkbenchEvent('mouseover')); });
  expect(trigger.getAttribute('aria-activedescendant')).toBe(options()[1].getAttribute('id'));
  await enter();
  expect(onChange).not.toHaveBeenCalled();

  await enter();
  await React.act(async () => { options()[0].dispatchEvent(new WorkbenchEvent('mousemove')); });
  await React.act(async () => { options()[2].dispatchEvent(new WorkbenchEvent('mousemove')); });
  await enter();
  expect(onChange).toHaveBeenCalledExactlyOnceWith('a');
});

describe('MobileSheet modal focus stack, a11y, and gesture safety', () => {
  it('uses aria-labelledby for JSX titles instead of falling back to common.close', async () => {
    await render(
      React.createElement(
        MobileSheet,
        {
          open: true,
          onClose: vi.fn(),
          title: React.createElement('span', null, '最近关闭'),
        },
        React.createElement('button', { type: 'button' }, 'Restore'),
      ),
    );

    const dialog = dom.document.body.elements('section').find((el) => el.getAttribute('role') === 'dialog');
    expect(dialog).toBeDefined();
    expect(dialog?.getAttribute('aria-label')).toBeNull();
    const labelledBy = dialog?.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    const titleEl = dom.document.body.elements('div').find((el) => el.getAttribute('id') === labelledBy);
    expect(titleEl?.textContent).toContain('最近关闭');
  });

  it('closes only the topmost nested modal on Escape before closing parent MobileSheet', async () => {
    const onSheetClose = vi.fn();
    const onNestedClose = vi.fn();

    function Harness() {
      const [sheetOpen, setSheetOpen] = React.useState(true);
      const [nestedOpen, setNestedOpen] = React.useState(true);
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          MobileSheet,
          {
            open: sheetOpen,
            onClose: () => {
              onSheetClose();
              setSheetOpen(false);
            },
            title: 'Parent Sheet',
          },
          React.createElement('button', { type: 'button' }, 'Inside Sheet'),
        ),
        React.createElement(
          MobileSheet,
          {
            open: nestedOpen,
            onClose: () => {
              onNestedClose();
              setNestedOpen(false);
            },
            title: 'Nested Confirm',
          },
          React.createElement('button', { type: 'button' }, 'Confirm'),
        ),
      );
    }

    await render(React.createElement(Harness));

    await React.act(async () => {
      dom.document.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
      });
    });

    expect(onNestedClose).toHaveBeenCalledTimes(1);
    expect(onSheetClose).toHaveBeenCalledTimes(0);

    await React.act(async () => {
      dom.document.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
      });
    });

    expect(onSheetClose).toHaveBeenCalledTimes(1);
  });

  it('keeps sibling portal clicks from bubbling into a clickable parent row', async () => {
    const onRowSelect = vi.fn();
    const onSheetClose = vi.fn();

    await render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(
          'div',
          { onClick: onRowSelect },
          React.createElement('span', null, 'Task Row'),
        ),
        React.createElement(
          MobileSheet,
          { open: true, onClose: onSheetClose, title: 'Task Actions' },
          React.createElement('button', { type: 'button', onClick: onSheetClose }, 'Rename'),
        ),
      ),
    );

    const renameBtn = dom.document.body.elements('button').find((el) => el.textContent.trim() === 'Rename');
    expect(renameBtn).toBeDefined();
    await React.act(async () => {
      renameBtn!.click();
    });

    expect(onSheetClose).toHaveBeenCalledTimes(1);
    expect(onRowSelect).toHaveBeenCalledTimes(0);
  });

  it('ignores Escape during IME composition in useDropdownPosition and closes once composition ends', async () => {
    const onClose = vi.fn();

    function DropdownHarness() {
      const triggerRef = React.useRef<HTMLButtonElement>(null);
      const menuRef = React.useRef<HTMLDivElement>(null);
      useDropdownPosition({
        open: true,
        triggerRef,
        menuRef,
        onClose,
      });
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          'button',
          {
            ref: (node: HTMLButtonElement | null) => {
              if (node && typeof node.getBoundingClientRect !== 'function') {
                const stub = node as unknown as {
                  getBoundingClientRect: () => DOMRect;
                  closest: () => null;
                };
                stub.getBoundingClientRect = () =>
                  ({ top: 100, bottom: 132, left: 20, right: 160, width: 140, height: 32 }) as DOMRect;
                stub.closest = () => null;
              }
              triggerRef.current = node;
            },
            type: 'button',
          },
          'Trigger',
        ),
        React.createElement('div', { ref: menuRef }, 'Menu'),
      );
    }

    await render(React.createElement(DropdownHarness));

    await React.act(async () => {
      dom.document.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        isComposing: true,
        keyCode: 229,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
      });
    });
    expect(onClose).toHaveBeenCalledTimes(0);

    await React.act(async () => {
      dom.document.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        isComposing: false,
        keyCode: 27,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
      });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('exposes switch semantics on SwitchButton and preserves desktop ScheduleButton accessible name', async () => {
    await render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(SwitchButton, {
          value: true,
          ariaLabel: '定时任务',
          onChange: vi.fn(),
        }),
        React.createElement(ScheduleButton, {
          desktopHeaderMode: true,
          enabledCount: 2,
          nextScheduleLabel: '08:30',
          scheduleExecution: null,
          showPanel: false,
          onToggle: vi.fn(),
        }),
        React.createElement(ScheduleButton, {
          desktopHeaderMode: true,
          compactIconOnly: true,
          enabledCount: 2,
          nextScheduleLabel: '08:30',
          scheduleExecution: null,
          showPanel: false,
          onToggle: vi.fn(),
        }),
      ),
    );

    const switchEl = dom.document.body.elements('button').find((el) => el.getAttribute('role') === 'switch');
    expect(switchEl?.getAttribute('aria-checked')).toBe('true');
    expect(switchEl?.getAttribute('aria-label')).toBe('定时任务');

    const triggers = dom.document.body
      .elements('button')
      .filter((el) => el.getAttribute('data-schedule-trigger') === 'true');
    expect(triggers).toHaveLength(2);
    expect(triggers[0].getAttribute('aria-label')).toBeNull();
    expect(triggers[0].textContent).toContain('08:30');
    expect(triggers[1].getAttribute('aria-label')).toContain('08:30');
    expect(triggers[1].getAttribute('aria-label')).toContain('(2)');
  });

  it('keeps the next schedule in the delegated tooltip when the desktop label collapses', async () => {
    await render(
      React.createElement(ScheduleButton, {
        desktopHeaderMode: true,
        enabledCount: 2,
        nextScheduleLabel: '08:30',
        scheduleExecution: null,
        showPanel: false,
        onToggle: vi.fn(),
      }),
    );

    const trigger = dom.document.body
      .elements('button')
      .find((el) => el.getAttribute('data-schedule-trigger') === 'true');
    expect(trigger).toBeDefined();
    expect(trigger?.getAttribute('data-mp-tooltip')).toContain('08:30');
    expect(trigger?.getAttribute('title')).toBeNull();
    const spans = trigger?.elements('span') ?? [];
    const label = spans.find(
      (el) => el.textContent === '08:30' && el.className.includes('mp-action-label'),
    );
    expect(label?.className).toContain('mp-action-label-collapse');
    expect(label?.className).not.toContain('sm:inline');
    expect(spans.some((el) => el.textContent === '2')).toBe(true);
  });

  it('defines all redesign.mobile keys across all 5 locales', () => {
    const baseKeys = Object.keys(cn.redesign.mobile).sort();
    expect(baseKeys.length).toBeGreaterThan(0);
    for (const [name, locale] of [
      ['zh-TW', tw],
      ['en-US', en],
      ['ja-JP', ja],
      ['ko-KR', ko],
    ] as const) {
      expect(Object.keys(locale.redesign.mobile).sort(), name).toEqual(baseKeys);
      for (const key of baseKeys) {
        expect(
          locale.redesign.mobile[key as keyof typeof cn.redesign.mobile].trim().length,
          `${name}.${key}`,
        ).toBeGreaterThan(0);
      }
    }
  });
});
