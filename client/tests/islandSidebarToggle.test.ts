import * as React from 'react';
import type { Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage as setLocaleLanguage } from '@/i18n';
import { makeWorkbenchDom, WorkbenchElement, WorkbenchEvent } from './stubs/workbenchDom';

vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

const sidebar = readFileSync(new URL('../src/components/shell/DesktopSidebar.tsx', import.meta.url), 'utf8');
const minimapButtons = readFileSync(new URL('../src/components/MinimapToolbarButtons.tsx', import.meta.url), 'utf8');

describe('sidebar dynamic island quick toggle', () => {
  let dom: ReturnType<typeof makeWorkbenchDom>;
  let root: Root;

  beforeEach(async () => {
    dom = makeWorkbenchDom();
    vi.stubGlobal('React', React);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('document', dom.document);
    vi.stubGlobal('window', dom.document.defaultView);
    vi.stubGlobal('HTMLElement', WorkbenchElement);
    Object.assign(dom.document.defaultView, {
      HTMLElement: WorkbenchElement,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      __TAURI__: {},
    });
    const container = dom.document.body.appendChild(dom.document.createElement('div'));
    const { createRoot } = await import('react-dom/client');
    root = createRoot(container as unknown as HTMLElement);
    setLocaleLanguage('zh-CN');
  });

  afterEach(async () => {
    if (root) await React.act(async () => root.unmount());
    vi.unstubAllGlobals();
    setLocaleLanguage('zh-CN');
  });

  it('keeps the desktop quick-tool row single-line inside the connection card by folding active minimap actions into a popover', () => {
    expect(sidebar).toContain('<IslandToolbarButton />');
    expect(sidebar.indexOf('<IslandToolbarButton />')).toBeLessThan(sidebar.indexOf('<MinimapToolbarButtons'));
    expect(sidebar).toContain('mp-conn-card');
    expect(sidebar).toContain('grid-cols-3 gap-1');
    expect(minimapButtons).toContain('const showMenu = visible;');
    expect(minimapButtons).toContain('collapsed={collapsed}');
  });

  it('toggles fishingOverlay.enabled, updates dynamic mode aria-label, and opens overlay settings on right-click', async () => {
    const { useAppStore } = await import('@/stores/appStore');
    const { IslandToolbarButton } = await import('@/components/IslandToolbarButton');

    useAppStore.setState({
      backendOS: 'windows',
      currentPage: 'tasks',
      settingsTargetSection: null,
      fishingOverlay: {
        ...useAppStore.getState().fishingOverlay,
        enabled: false,
        uiMode: 'dynamic-island',
      },
    });

    await React.act(async () => {
      root.render(React.createElement(IslandToolbarButton));
    });

    const getBtn = () =>
      dom.document.body
        .elements('button')
        .find((el) => el.getAttribute('data-testid') === 'sidebar-island-toggle');

    const btn = getBtn();
    expect(btn).toBeDefined();
    expect(btn?.getAttribute('aria-pressed')).toBe('false');
    expect(btn?.getAttribute('aria-label')).toBe('开启灵动岛');
    expect(btn?.getAttribute('title')).toBeNull();
    expect(btn?.className).toContain('hover:bg-bg-hover');
    expect(btn?.className).not.toContain('bg-[var(--mp-accent-soft)]');

    // Left-click enables the overlay and updates pressed state + active styling.
    await React.act(async () => {
      btn!.click();
    });
    expect(useAppStore.getState().fishingOverlay.enabled).toBe(true);
    expect(getBtn()?.getAttribute('aria-pressed')).toBe('true');
    expect(getBtn()?.getAttribute('aria-label')).toBe('关闭灵动岛');
    expect(getBtn()?.className).toContain('bg-[var(--mp-accent-soft)]');

    // Switching uiMode to classic updates the accessible label dynamically.
    await React.act(async () => {
      useAppStore.getState().setFishingOverlay({ uiMode: 'classic' });
    });
    expect(getBtn()?.getAttribute('aria-label')).toBe('关闭钓鱼数据悬浮窗');

    // Right-click navigates straight to Settings -> Overlays without toggling enabled.
    const ctxEvent = new WorkbenchEvent('contextmenu');
    await React.act(async () => {
      getBtn()!.dispatchEvent(ctxEvent);
    });
    expect(ctxEvent.defaultPrevented).toBe(true);
    expect(useAppStore.getState().settingsTargetSection).toBe('overlays');
    expect(useAppStore.getState().currentPage).toBe('settings');
    expect(useAppStore.getState().fishingOverlay.enabled).toBe(true);
  });

  it('hides the button outside Windows Tauri desktop environments', async () => {
    const { useAppStore } = await import('@/stores/appStore');
    const { IslandToolbarButton } = await import('@/components/IslandToolbarButton');

    const getBtn = () =>
      dom.document.body
        .elements('button')
        .find((el) => el.getAttribute('data-testid') === 'sidebar-island-toggle');

    // Non-Windows Tauri (macOS / Linux) must not render a non-functional toggle.
    for (const os of ['macos', 'linux'] as const) {
      await React.act(async () => {
        useAppStore.setState({ backendOS: os });
        root.render(React.createElement(IslandToolbarButton));
      });
      expect(getBtn()).toBeUndefined();
    }

    // Browser / WebUI without __TAURI__ must not render either.
    delete (dom.document.defaultView as Record<string, unknown>).__TAURI__;
    await React.act(async () => {
      useAppStore.setState({ backendOS: 'windows' });
      root.render(React.createElement(IslandToolbarButton));
    });
    expect(getBtn()).toBeUndefined();
  });
});
