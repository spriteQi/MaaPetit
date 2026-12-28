/**
 * 用系统原生文件选择框读取用户选择的文件。
 *
 * Windows 上提升权限的 WebView2 不支持 HTML `<input type="file">` 的
 * 文件选择框（点击没有反应）。Tauri 原生对话框不受这个限制，因此桌面端
 * 的文件导入统一走这里；浏览器里仍由调用方使用普通的 file input。
 */

export interface NativeFileFilter {
  name: string;
  extensions: string[];
}

export interface NativeFilePickerOptions {
  multiple?: boolean;
  filters?: NativeFileFilter[];
  /** Optional per-file byte limit checked via `stat` before reading bytes into memory. */
  maxBytes?: number;
}

export class NativeFileTooLargeError extends Error {
  readonly fileName: string;
  readonly size: number;
  readonly maxBytes: number;

  constructor(fileName: string, size: number, maxBytes: number) {
    super(`File "${fileName}" exceeds size limit (${size} > ${maxBytes})`);
    this.name = 'NativeFileTooLargeError';
    this.fileName = fileName;
    this.size = size;
    this.maxBytes = maxBytes;
  }
}

export function basename(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed.split(/[\\/]/).pop() || 'file';
}

/**
 * 打开桌面原生打开框并返回 File 对象（与 <input type="file"> 的 files 对等）。
 * 用户取消时返回空数组；对话框本身打不开、超过大小上限或读取失败会抛出错误，由调用方提示。
 */
export async function pickNativeFiles(options: NativeFilePickerOptions = {}): Promise<File[]> {
  const [{ open }, fs] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-fs'),
  ]);
  const selected = await open({
    multiple: Boolean(options.multiple),
    directory: false,
    ...(options.filters?.length ? { filters: options.filters } : {}),
  });
  if (!selected) return [];
  const paths = Array.isArray(selected) ? selected : [selected];
  const hasMaxBytes =
    typeof options.maxBytes === 'number' &&
    Number.isFinite(options.maxBytes) &&
    options.maxBytes > 0;
  return Promise.all(
    paths.map(async (path) => {
      const name = basename(path);
      let lastModified = Date.now();
      if (hasMaxBytes) {
        // When a size limit is requested, never fall through to an unbounded
        // readFile() if stat() fails or omits a valid byte size.
        const info = await fs.stat(path);
        if (typeof info.size !== 'number' || !Number.isFinite(info.size) || info.size < 0) {
          throw new Error(`Unable to determine file size for "${name}"`);
        }
        if (info.size > options.maxBytes!) {
          throw new NativeFileTooLargeError(name, info.size, options.maxBytes!);
        }
        if (info.mtime) lastModified = info.mtime.getTime();
      } else {
        try {
          const info = await fs.stat(path);
          if (info.mtime) lastModified = info.mtime.getTime();
        } catch {
          // 修改时间只影响列表排序/展示；未要求大小上限时 stat 不可用可继续读取。
        }
      }
      const bytes = await fs.readFile(path);
      if (hasMaxBytes && bytes.byteLength > options.maxBytes!) {
        throw new NativeFileTooLargeError(name, bytes.byteLength, options.maxBytes!);
      }
      return new File([bytes], name, { lastModified });
    }),
  );
}
