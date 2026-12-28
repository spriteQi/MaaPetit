import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MusicSourcePicker } from '@/components/MusicSourcePicker';
import zhCN from '@/i18n/locales/zh-CN';

const i18n = createInstance();

beforeAll(async () => {
  await i18n.init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: zhCN } } });
});

function buttons(recordingMode: 'mic' | 'system' | null, canStart = !recordingMode) {
  const markup = renderToStaticMarkup(createElement(I18nextProvider, { i18n },
    createElement(MusicSourcePicker, {
      recordingMode, canStart, onLibrary: vi.fn(), onUpload: vi.fn(), onMidi: vi.fn(), onRecord: vi.fn(),
    }),
  ));
  return markup.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
}

describe('Music source picker', () => {
  it('offers Bugu first and marks only the four alternatives as experimental', () => {
    const [primary, ...others] = buttons(null);
    expect(primary).toContain('music-bugu-button');
    expect(primary).toContain('推荐');
    expect(primary).not.toContain('实验性');
    expect(others).toHaveLength(4);
    for (const button of others) expect(button).toContain('实验性');
    expect(others.find(button => button.includes('music-system-button'))).toContain('分享音频');
  });

  it.each(['mic', 'system'] as const)('keeps only the active %s recorder enabled', mode => {
    const enabled = buttons(mode).filter(button => !button.includes('disabled=""'));
    expect(enabled).toHaveLength(1);
    expect(enabled[0]).toContain(`music-${mode}-button`);
    expect(enabled[0]).toContain('aria-pressed="true"');
    expect(enabled[0]).toContain('停止录制');
  });

  it('prevents switching sources while loading a file', () => {
    expect(buttons(null, false).every(button => button.includes('disabled=""'))).toBe(true);
  });
});
