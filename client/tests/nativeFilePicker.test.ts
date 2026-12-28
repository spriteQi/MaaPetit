import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  readFile: vi.fn(),
  stat: vi.fn(),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: mocks.open }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  readFile: mocks.readFile,
  stat: mocks.stat,
}));

import { NativeFileTooLargeError, basename, pickNativeFiles } from '@/utils/nativeFilePicker';

describe('nativeFilePicker', () => {
  beforeEach(() => {
    mocks.open.mockReset();
    mocks.readFile.mockReset();
    mocks.stat.mockReset();
  });

  it('returns a File carrying the chosen file bytes and name', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const modified = new Date('2026-01-02T03:04:05Z');
    mocks.open.mockResolvedValue('C:\\Users\\demo\\music\\song.wav');
    mocks.readFile.mockResolvedValue(bytes);
    mocks.stat.mockResolvedValue({ isFile: true, size: bytes.length, mtime: modified });

    const files = await pickNativeFiles({
      filters: [{ name: 'Audio', extensions: ['wav'] }],
    });

    expect(mocks.open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      filters: [{ name: 'Audio', extensions: ['wav'] }],
    });
    expect(mocks.readFile).toHaveBeenCalledWith('C:\\Users\\demo\\music\\song.wav');
    expect(files).toHaveLength(1);
    expect(files[0]).toBeInstanceOf(File);
    expect(files[0].name).toBe('song.wav');
    expect(files[0].lastModified).toBe(modified.getTime());
    expect(Array.from(new Uint8Array(await files[0].arrayBuffer()))).toEqual([1, 2, 3, 4]);
  });

  it('returns no files when the dialog is cancelled', async () => {
    mocks.open.mockResolvedValue(null);
    await expect(pickNativeFiles({ multiple: true })).resolves.toEqual([]);
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it('reads every file when multiple selection is enabled', async () => {
    mocks.open.mockResolvedValue(['/tmp/one.png', '/tmp/two.png']);
    mocks.readFile.mockImplementation(async (path: string) =>
      path.endsWith('one.png') ? new Uint8Array([1]) : new Uint8Array([2, 3]));
    mocks.stat.mockRejectedValue(new Error('stat unavailable'));

    const files = await pickNativeFiles({ multiple: true });

    expect(files.map((file) => file.name)).toEqual(['one.png', 'two.png']);
    expect(files.map((file) => file.size)).toEqual([1, 2]);
  });

  it('extracts the basename for Windows and POSIX paths', () => {
    expect(basename('C:\\Users\\demo\\旋律.mid')).toBe('旋律.mid');
    expect(basename('/home/demo/music/track.ogg')).toBe('track.ogg');
  });

  it('rejects oversized files via stat before reading bytes into memory', async () => {
    mocks.open.mockResolvedValue('C:\\Users\\demo\\music\\huge.wav');
    mocks.stat.mockResolvedValue({ isFile: true, size: 300 * 1024 * 1024, mtime: new Date() });

    await expect(
      pickNativeFiles({ maxBytes: 10 * 1024 * 1024 }),
    ).rejects.toBeInstanceOf(NativeFileTooLargeError);
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it('refuses to read the file when maxBytes is set and stat fails', async () => {
    mocks.open.mockResolvedValue('C:\\Users\\demo\\music\\unknown.wav');
    mocks.stat.mockRejectedValue(new Error('stat denied'));

    await expect(
      pickNativeFiles({ maxBytes: 10 * 1024 * 1024 }),
    ).rejects.toThrow('stat denied');
    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it('refuses to read the file when maxBytes is set and stat reports an invalid size', async () => {
    mocks.open.mockResolvedValue('C:\\Users\\demo\\music\\nosize.wav');
    mocks.stat.mockResolvedValue({ isFile: true, size: Number.NaN, mtime: new Date() });

    await expect(
      pickNativeFiles({ maxBytes: 10 * 1024 * 1024 }),
    ).rejects.toThrow();
    expect(mocks.readFile).not.toHaveBeenCalled();
  });
});
