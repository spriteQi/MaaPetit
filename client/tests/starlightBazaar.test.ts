import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import zhCN from '@/i18n/locales/zh-CN';
import enUS from '@/i18n/locales/en-US';
import zhTW from '@/i18n/locales/zh-TW';
import jaJP from '@/i18n/locales/ja-JP';
import koKR from '@/i18n/locales/ko-KR';
import viVN from '@/i18n/locales/vi-VN';
import { useAppStore } from '@/stores/appStore';
import * as explorationService from '@/services/explorationService';
import { useExplorationStore } from '@/services/explorationService';
import {
  BazaarDanceView,
  BazaarHubView,
  formatDialogueHotkey,
  toggleBazaarDance,
  toggleBazaarRhythmAudio,
} from '@/components/starlightBazaar';
import { StoryAuctionPanel } from '@/modules/storyAuction';
import { MusicResultSection } from '@/components/music/MusicResultSection';
import type { TilePlan } from '@/utils/music/types';

vi.mock('@tauri-apps/plugin-global-shortcut', () => ({
  register: vi.fn(),
  unregister: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(true),
  Channel: class {},
}));
vi.mock('@/i18n', () => ({
  default: { t: (k: string) => k },
  uiLanguage: () => 'zh-CN',
}));

const i18n = createInstance();
const initialExploration = useExplorationStore.getState();

beforeAll(async () => {
  await i18n.init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: zhCN } } });
});

beforeEach(() => {
  useExplorationStore.setState(initialExploration, true);
  useAppStore.getState().setExplorationFeature('AssistRhythm', false);
  useAppStore.getState().setGlobalOptionValue('AssistRhythmAudio', {
    type: 'switch',
    value: true,
  });
});

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj)
    .flatMap(([key, value]) => {
      const full = prefix ? `${prefix}.${key}` : key;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return collectKeys(value as Record<string, unknown>, full);
      }
      return [full];
    })
    .sort();
}

describe('Starlight Bazaar fusion UI', () => {
  it('defines matching starlightBazaar keys across all 6 locales', () => {
    const baseKeys = collectKeys(zhCN.starlightBazaar as Record<string, unknown>);
    expect(baseKeys.length).toBeGreaterThan(15);
    for (const locale of [enUS, zhTW, jaJP, koKR, viVN]) {
      expect(collectKeys(locale.starlightBazaar as Record<string, unknown>)).toEqual(baseKeys);
    }
  });

  it('renders the 3 thematic cards with accessible switches in the Bazaar Hub', () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(BazaarHubView, {
          onSelectTab: vi.fn(),
          desktopAvailable: true,
        }),
      ),
    );
    expect(html).toContain('bazaar-hub-view');
    expect(html).toContain('mp-eq-bars');
    expect(html).toContain('role="switch"');
    expect(html).toContain('阿莱舞台 · 自动跳舞');
    expect(html).toContain('梗力收购');
    expect(html).toContain('进入自动音乐工坊');
    expect(html).toContain('♪ Do–Ti');
    expect(html).not.toContain('Do–Si');
  });

  it('shows a Windows-desktop-only notice on disabled cards when not on Windows desktop', () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(BazaarHubView, {
          onSelectTab: vi.fn(),
          desktopAvailable: false,
        }),
      ),
    );
    expect(html).toContain('仅 Windows 桌面端可用');
  });

  it('renders the Alai Stage Dance tab with synchronized controls, A/W/D keycaps, and assistError alert', () => {
    // Server rendering reads Zustand's initial snapshot; supply the error snapshot explicitly.
    const hook = vi
      .spyOn(explorationService, 'useExplorationStore')
      .mockReturnValue({
        ...initialExploration,
        error: '游戏窗口未连接，无法启动常驻辅助',
      });
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(BazaarDanceView),
      ),
    );
    hook.mockRestore();
    expect(html).toContain('bazaar-dance-view');
    expect(html).toContain('mp-stage-spotlight');
    expect(html).toContain('mp-stage-keycap');
    expect(html).toContain('role="switch"');
    expect(html).toContain('自动节奏挑战');
    expect(html).toContain('音频识别');
    expect(html).toContain('模拟下一拍');
    expect(html).toContain('bazaar-dance-error');
    expect(html).toContain('游戏窗口未连接，无法启动常驻辅助');
  });

  it('synchronizes AssistRhythm and AssistRhythmAudio bidirectionally with appStore', () => {
    toggleBazaarDance(true);
    expect(useAppStore.getState().explorationSettings.AssistRhythm).toBe(true);

    toggleBazaarRhythmAudio(false);
    expect(useAppStore.getState().globalOptionValues.AssistRhythmAudio).toEqual({
      type: 'switch',
      value: false,
    });

    toggleBazaarDance(false);
    expect(useAppStore.getState().explorationSettings.AssistRhythm).toBe(false);

    expect(formatDialogueHotkey('F9', i18n.t)).toBe('F9');
    expect(formatDialogueHotkey('MouseX1', i18n.t)).toBe(zhCN.mouseKey.x1);
  });

  it('renders StoryAuctionPanel inline when embedded in the Bazaar auction tab', () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(StoryAuctionPanel, { variant: 'inline' }),
      ),
    );
    expect(html).toContain('story-auction-inline');
    expect(html).not.toContain('aria-haspopup="dialog"');
    expect(html).toContain('梗力收购');
  });

  it('keeps minigames persistently mounted in DesktopAppShell and normalizes SelectionIndicator for music route', () => {
    const appShell = readFileSync(
      new URL('../src/components/shell/DesktopAppShell.tsx', import.meta.url),
      'utf8',
    );
    const sidebar = readFileSync(
      new URL('../src/components/shell/DesktopSidebar.tsx', import.meta.url),
      'utf8',
    );
    const css = readFileSync(new URL('../src/maapetit.css', import.meta.url), 'utf8');
    expect(appShell).toContain('visitedWorkbenches.minigames');
    expect(sidebar).toContain("activeKey={currentPage === 'music' ? 'minigames' : currentPage}");
    expect(css).not.toContain('.mp-nav-row-music');
  });

  it('renders tone-colored top accents and ratio bars on MusicResultSection tile count cards', () => {
    const plan: TilePlan = {
      anchorMidi: 60,
      anchorName: 'C4',
      steps: [],
      counts: { do: 4, re: 2, mi: 0, fa: 1, sol: 0, la: 0, ti: 0, doHigh: 0 },
      combos: [],
      totalSteps: 7,
      totalNotes: 7,
      foldedCount: 0,
      snappedCount: 0,
      collapsedCount: 0,
      droppedCount: 0,
    };
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(MusicResultSection, {
          open: true,
          clip: null,
          midiImport: null,
          buguImport: null,
          buguInstrumentRevision: 0,
          analysisMode: 'melody',
          analyzing: false,
          canAnalyze: false,
          analysisActionLabel: '开始分析',
          analyzeError: null,
          notes: [],
          rhythm: null,
          plan,
          keySelection: 'auto',
          activeTemplate: null,
          copyState: 'idle',
          playing: false,
          recording: false,
          buguLibraryOpen: false,
          autoPlaySectionRef: { current: null },
          onModeChange: vi.fn(),
          onAnalyze: vi.fn(),
          onAnchorChange: vi.fn(),
          onSaveTemplate: vi.fn(),
          onCopySequence: vi.fn(),
          onBeforeAutoPlaySound: vi.fn(),
        }),
      ),
    );
    expect(html).toContain('data-testid="music-counts"');
    expect(html).toContain('background-color:#38bdf8');
    expect(html).toContain('width:100%');
    expect(html).toContain('width:50%');
    expect(html).toContain('width:25%');
    expect(html).toContain('width:0%');
  });
});
