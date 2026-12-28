import i18n from '@/i18n';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddTaskPanel } from '@/components/AddTaskPanel';
import { FlowerPlacementPanel } from '@/components/FlowerPlacementPanel';
import { TaskItem } from '@/components/TaskItem';
import { useAppStore } from '@/stores/appStore';
import { TextInput } from '@/components/FormControls';
import { MaskedOptionInput, OptionEditor } from '@/components/OptionEditor';
import { maskUid, maskUidInText } from '@/utils/uid';
import treeChopping from '../../tasks/TreeChopping.json';
import runtime from '../../options/Runtime.json';
import { createDefaultOptionValue } from '@/stores/helpers';
import type { OptionDefinition, ProjectInterface } from '@/types/interface';

// Render the current fixture instead of Zustand's empty server snapshot.
vi.mock('@/stores/appStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/appStore')>();
  const store = actual.useAppStore;
  return {
    ...actual,
    useAppStore: Object.assign((select: (state: ReturnType<typeof store.getState>) => unknown) =>
      select(store.getState()), store),
  };
});

const initialLanguage = i18n.language;

afterEach(async () => {
  await i18n.changeLanguage(initialLanguage);
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe('completed desktop task selection', () => {
  it.each([
    [true, false, false, 'true'],
    [false, false, false, 'false'],
    [false, true, false, 'mixed'],
    [true, false, true, 'true'],
  ] as const)('enabled=%s once=%s running=%s', (enabled, runOnce, isRunning, checked) => {
    const task = { id: 'a', taskName: 'Cook', enabled, runOnce, optionValues: {}, expanded: false };
    useAppStore.setState({
      projectInterface: {
        interface_version: 2, name: 'Test', controller: [], resource: [],
        task: [{ name: 'Cook', entry: 'Cook' }],
      },
      instances: [{ id: 'flow', name: 'Flow', selectedTasks: [task], isRunning }],
      instanceTaskRunStatus: { flow: { a: 'succeeded' } },
    });
    const html = renderToStaticMarkup(createElement(TaskItem, { task, instanceId: 'flow', desktopMode: true }));
    const checkbox = html.match(/<button[^>]*role="checkbox"[^>]*>/)?.[0];
    expect(checkbox).toContain('aria-checked="' + checked + '"');
    expect(checkbox).toContain('aria-keyshortcuts="Shift+Space"');
    expect(checkbox?.includes('disabled=')).toBe(isRunning);
    expect(html).toContain('text-success');
  });
});

it('enables UID masking in runtime settings independently of resident assist', () => {
  expect(runtime.global_option).toContain('TaskUidMask');
  expect(runtime.setting.find(({ name }) => name === 'uid_cover')?.option).toEqual(['TaskUidMask']);
  expect(runtime.setting.find(({ name }) => name === 'task_behavior')?.option).not.toContain('TaskUidMask');
  expect(createDefaultOptionValue(runtime.option.TaskUidMask as OptionDefinition)).toEqual({
    type: 'switch', value: true,
  });
});

it.each([undefined, false, true])('shows the UID switch with saved value %s', (saved) => {
  useAppStore.setState({
    projectInterface: { ...runtime, interface_version: 2, name: 'Test', controller: [], resource: [], task: [] } as ProjectInterface,
    globalOptionValues: saved === undefined ? {} : { TaskUidMask: { type: 'switch', value: saved } },
  });
  const html = renderToStaticMarkup(createElement(OptionEditor, { optionKey: 'TaskUidMask', globalScope: true }));
  expect(html).toContain(`aria-checked="${saved ?? true}"`);
});

it('offers the UID cover styles under the switch, warning only for the mosaic', () => {
  const style = (caseName?: string) => {
    useAppStore.setState({
      projectInterface: { ...runtime, interface_version: 2, name: 'Test', controller: [], resource: [], task: [] } as ProjectInterface,
      globalOptionValues: caseName ? { TaskUidMaskStyle: { type: 'select', caseName } } : {},
    });
    return renderToStaticMarkup(createElement(OptionEditor, { optionKey: 'TaskUidMaskStyle', globalScope: true }));
  };
  expect(runtime.option.TaskUidMask.cases[0].option).toEqual(['TaskUidMaskStyle']);
  expect(runtime.option.TaskUidMaskStyle.cases.map(({ name }) => name)).toEqual(['black', 'white', 'custom', 'mosaic']);
  expect(style()).not.toContain('data-option-case-note');
  expect(style('white')).not.toContain('data-option-case-note');
  expect(style('mosaic')).toContain('data-option-case-note="mosaic"');
  expect(style('mosaic')).toContain('data-caution="yes"');
  // A case's description is a plain note unless the case says it is a caution.
  const plain = structuredClone(runtime);
  delete (plain.option.TaskUidMaskStyle.cases[3] as { caution?: boolean }).caution;
  useAppStore.setState({
    projectInterface: { ...plain, interface_version: 2, name: 'Test', controller: [], resource: [], task: [] } as ProjectInterface,
    globalOptionValues: { TaskUidMaskStyle: { type: 'select', caseName: 'mosaic' } },
  });
  const note = renderToStaticMarkup(createElement(OptionEditor, { optionKey: 'TaskUidMaskStyle', globalScope: true }));
  expect(note).toContain('data-option-case-note="mosaic"');
  expect(note).not.toContain('data-caution');
  expect(note).not.toContain('text-red-700');
  // A colour of the user's: the colour field shows under the style, with its swatch.
  expect(style('custom')).toContain('data-color-swatch="#808080"');
});

describe('uid display masking', () => {
  it('masks middle digits with the shared format', () => {
    expect(maskUid('101234207')).toBe('101***207');
    expect(maskUid('102337')).toBe('10***7');
    expect(maskUid('1234')).toBe('1234');
  });

  it('masks UID values embedded in display labels', () => {
    expect(maskUidInText('UID 101234207')).toBe('UID 101***207');
    expect(maskUidInText('CN:101234207')).toBe('CN:101***207');
    expect(maskUidInText('101234207')).toBe('101***207');
    expect(maskUidInText('默认记录')).toBe('默认记录');
  });
});

describe('MaskedOptionInput & sensitive TextInput', () => {
  it('keeps autocomplete off and spellcheck disabled for sensitive inputs even when revealed', () => {
    const maskedMarkup = renderToStaticMarkup(
      createElement(TextInput, {
        value: 'ABCD1234',
        onChange: () => {},
        type: 'password',
      }),
    );
    expect(maskedMarkup).toContain('type="password"');
    expect(maskedMarkup).toContain('autoComplete="off"');
    expect(maskedMarkup).toContain('spellCheck="false"');

    const revealedMarkup = renderToStaticMarkup(
      createElement(TextInput, {
        value: 'ABCD1234',
        onChange: () => {},
        type: 'text',
        sensitive: true,
      }),
    );
    expect(revealedMarkup).toContain('type="text"');
    expect(revealedMarkup).toContain('autoComplete="off"');
    expect(revealedMarkup).toContain('spellCheck="false"');
  });

  it('renders password input hidden by default with accessible reveal toggle', () => {
    const markup = renderToStaticMarkup(
      createElement(MaskedOptionInput, {
        label: '目标星空码',
        value: 'ABCD1234',
        onChange: () => {},
      }),
    );
    expect(markup).toContain('type="password"');
    expect(markup).toContain('autoComplete="off"');
    expect(markup).toContain('spellCheck="false"');
    expect(markup).toContain('aria-pressed="false"');
    const showLabel = i18n.t('taskRuntime.showInput', { label: '目标星空码' });
    expect(markup).toContain(`aria-label="${showLabel}"`);
    expect(markup).toContain(`data-mp-tooltip="${showLabel}"`);
    expect(markup).not.toContain('disabled=""');
  });

  it('disables both the input and reveal button when disabled', () => {
    const markup = renderToStaticMarkup(
      createElement(MaskedOptionInput, {
        label: '目标星空码',
        value: 'ABCD1234',
        onChange: () => {},
        disabled: true,
      }),
    );
    expect(markup).toContain('type="password"');
    expect(markup).toContain('aria-pressed="false"');
    const disabledMatches = markup.match(/disabled=""/g) ?? [];
    expect(disabledMatches).toHaveLength(2);
  });
});


const chineseRecognitionTasks = [
  'claim_mail', 'claim_events', 'claim_footprints', 'claim_encyclopedia', 'claim_bazaar_daily',
  'redeem_codes', 'open_meteors', 'npc_chat', 'auto_navigate', 'auto_recovery',
  'cooking_recipe_scan_next', 'cooking_inventory_scan_next',
  'glen_auto_select_daily_fish', 'shop_item_scan', 'daily_routine',
];

it.each([true, false])('uses the task ID for language labels in the queue (desktop=%s)', async desktopMode => {
  await i18n.changeLanguage('en-US');
  for (const taskName of [...chineseRecognitionTasks, 'start_game', 'star_visit', 'tree_chopping']) {
    const task = { id: 'language', taskName, customName: 'Renamed task', enabled: true, optionValues: {} };
    useAppStore.setState({
      projectInterface: {
        interface_version: 2, name: 'Test', controller: [], resource: [],
        task: [{ name: taskName, entry: taskName }],
      },
      instances: [{ id: 'flow', name: 'Flow', selectedTasks: [task] }],
    });
    const html = renderToStaticMarkup(createElement(TaskItem, { task, instanceId: 'flow', desktopMode }));
    expect(html).toContain('Renamed task');
    expect(html.includes('data-game-language="chinese-text"'), taskName).toBe(chineseRecognitionTasks.includes(taskName));
    expect(html).not.toContain('data-game-language="required"');
  }
});

it.each(['en-US', 'zh-CN'])('shows the map-selection language requirement in %s when applicable', async language => {
  await i18n.changeLanguage(language);
  const project = {
    ...treeChopping, interface_version: 2, name: 'Test', controller: [], resource: [],
  } as ProjectInterface;
  for (const { name } of treeChopping.option.TreeChopping_Route.cases) {
    useAppStore.setState({
      projectInterface: project,
      globalOptionValues: { TreeChopping_Route: { type: 'select', caseName: name } },
    });
    const html = renderToStaticMarkup(createElement(OptionEditor, { optionKey: 'TreeChopping_Route', globalScope: true }));
    const expected = language !== 'zh-CN' && name === 'orchard_select';
    expect(html.includes('data-game-language="required"'), name).toBe(expected);
    expect(html.includes(` · ${i18n.t('common.gameLanguageRequired')}`), name).toBe(expected);
  }
});


it.each([
  [true, 'en-US'], [false, 'en-US'], [true, 'zh-CN'], [false, 'zh-CN'],
] as const)('marks confirmed tasks in the picker (desktop=%s, language=%s)', async (desktopMode, language) => {
  await i18n.changeLanguage(language);
  useAppStore.setState({
    projectInterface: {
      interface_version: 2, name: 'Test', controller: [], resource: [],
      task: [
        { name: 'claim_encyclopedia', label: 'Claim rewards', entry: 'claim_encyclopedia' },
        { name: 'start_game', label: 'Start game', entry: 'start_game' },
      ],
    },
    instances: [{ id: 'flow', name: 'Flow', selectedTasks: [] }],
    activeInstanceId: 'flow',
  });
  const html = renderToStaticMarkup(createElement(AddTaskPanel, { desktopMode }));
  expect(html).toContain('Claim rewards');
  expect(html).toContain('Start game');
  expect(html.match(/data-game-language="chinese-text"/g) ?? []).toHaveLength(language === 'zh-CN' ? 0 : 1);
  expect(html).not.toContain('data-game-language="required"');
});

it.each(['en-US', 'zh-CN'])('links the flower placement notice when shown in %s', async language => {
  await i18n.changeLanguage(language);
  const html = renderToStaticMarkup(createElement(FlowerPlacementPanel, {
    rows: 1, cols: 1, cells: [null], obstacles: [false], computing: false, reserve: 0,
  }));
  const id = html.match(/id="([^"]+)" data-game-language="required"/)?.[1];
  if (language === 'zh-CN') {
    expect(id).toBeUndefined();
    expect(html).not.toContain('aria-describedby');
  } else {
    expect(id).toBeTruthy();
    expect(html).toContain('aria-describedby="' + id + '"');
  }
});
