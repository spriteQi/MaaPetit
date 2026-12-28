import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import enUS from '@/i18n/locales/en-US';
import jaJP from '@/i18n/locales/ja-JP';
import koKR from '@/i18n/locales/ko-KR';
import zhCN from '@/i18n/locales/zh-CN';
import zhTW from '@/i18n/locales/zh-TW';

type Nested = { [key: string]: string | Nested };

function flatten(obj: Nested, prefix = ''): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') result[path] = value;
    else Object.assign(result, flatten(value, path));
  }
  return result;
}

const MUSIC_SOURCE_FILES = [
  'src/components/MusicWorkbenchModal.tsx',
  'src/components/MusicAutoPlayPanel.tsx',
  'src/components/MusicBuguLibraryModal.tsx',
  'src/components/MusicSourcePicker.tsx',
  'src/components/MusicTemplatesPanel.tsx',
  'src/components/music/MusicClipSection.tsx',
  'src/components/music/MusicResultSection.tsx',
  'src/components/music/musicWorkbenchTypes.ts',
  'src/components/music/useMusicRecorder.ts',
  'src/components/music/useMusicAudioPlayer.ts',
  'src/components/music/useMusicAnalyzer.ts',
];

const CORE_LOCALES = {
  'zh-CN': zhCN,
  'en-US': enUS,
  'zh-TW': zhTW,
  'ja-JP': jaJP,
  'ko-KR': koKR,
};

describe('music workbench i18n keys', () => {
  it('resolves every static music.* key referenced by music components in all 5 core locales', () => {
    const referenced = new Set<string>();
    for (const relPath of MUSIC_SOURCE_FILES) {
      const content = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      for (const match of content.matchAll(/['"`](music\.[a-zA-Z0-9_.${}]+)['"`]/g)) {
        const key = match[1];
        if (key.includes('${') || key.endsWith('.')) continue;
        referenced.add(key);
      }
    }
    expect(referenced.size).toBeGreaterThan(50);

    for (const [lang, locale] of Object.entries(CORE_LOCALES)) {
      const flat = flatten(locale.music as unknown as Nested, 'music');
      const missing = [...referenced].filter((key) => !(key in flat));
      expect(missing, `${lang} missing keys`).toEqual([]);
    }
  });

  it('does not retain removed vocal-separation keys in core locales', () => {
    const removedMatchKeys = ['source', 'mix', 'voice', 'backing', 'export', 'local', 'limit'];
    for (const [lang, locale] of Object.entries(CORE_LOCALES)) {
      const music = locale.music as Record<string, unknown>;
      expect(music.vocal, `${lang} should not have music.vocal`).toBeUndefined();
      const match = music.match as Record<string, unknown>;
      for (const key of removedMatchKeys) {
        expect(match[key], `${lang} should not have music.match.${key}`).toBeUndefined();
      }
    }
  });
});
