import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { PhysicalSize } from '@tauri-apps/api/dpi';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowLeftRight,
  Crosshair,
  Eye,
  EyeOff,
  Loader2,
  Minimize2,
  MoreHorizontal,
  MousePointer2,
  Pin,
  PinOff,
  Play,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

import {
  childSessionService,
  type ChildSessionStatus,
} from '@/services/childSessionService';

/**
 * 桌面分身窗口。
 *
 * 中间的画面不是 Web 内容：Rust 侧把 RDP ActiveX 的原生子窗口挂在同一个父窗口上，
 * 位置由这里上报的矩形决定（Windows 的 airspace 限制，原生窗口无法与 WebView 叠加）。
 * 所以这里只画标题栏、工具条与「未连接」时的引导页。
 */
/** 使用手册页（与 docs/zh-cn/manual/features/child-session.md 对应）。 */
const HELP_URL = 'https://maapetit.com/docs/manual/features/child-session';

export function ChildSessionApp() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ChildSessionStatus | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const viewRef = useRef<HTMLDivElement | null>(null);
  const attachedRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await childSessionService.status());
    } catch (error) {
      setMessage(String(error));
    }
  }, []);

  useEffect(() => {
    void refresh();
    let unlisten: (() => void) | undefined;
    void childSessionService
      .onState((next) => setStatus(next))
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, [refresh]);

  /** 上报画面矩形（物理像素）。首次调用负责挂载原生窗口，之后只调整位置。 */
  const reportRect = useCallback(() => {
    const element = viewRef.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    const payload = {
      x: Math.round(rect.left * scale),
      y: Math.round(rect.top * scale),
      width: Math.round(rect.width * scale),
      height: Math.round(rect.height * scale),
    };
    if (payload.width <= 0 || payload.height <= 0) return;

    if (!attachedRef.current) {
      attachedRef.current = true;
      void childSessionService.attachView(payload).catch((error) => {
        // 挂载失败（例如窗口刚建）时允许下次重试，并把原因显示出来 ——
        // 之前这里静默吞掉，导致「启动并连接」点了没有任何反应。
        attachedRef.current = false;
        setMessage(`挂载画面失败：${String(error)}`);
      });
    } else {
      void childSessionService.setViewRect(payload).catch((error) => {
        attachedRef.current = false;
        setMessage(`更新画面位置失败：${String(error)}`);
      });
    }
  }, []);

  useEffect(() => {
    reportRect();
    const observer = new ResizeObserver(() => reportRect());
    if (viewRef.current) observer.observe(viewRef.current);
    window.addEventListener('resize', reportRect);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', reportRect);
    };
  }, [reportRect]);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setMessage(null);
      try {
        await action();
        await refresh();
      } catch (error) {
        setMessage(String(error));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  const options = status?.options;
  const connected = status?.connectedState === 1;
  const connecting = status?.connectedState === 2;

  /** 16:9 锁定：与 BGI 的 WindowAspectRatioBehavior 同效，改高度跟随宽度。 */
  useEffect(() => {
    if (!options?.keepAspectRatio) return;
    let adjusting = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unlisten: (() => void) | undefined;

    void getCurrentWindow()
      .onResized(({ payload }) => {
        if (adjusting) return;
        const target = Math.round(payload.width / (16 / 9));
        // 2px 容差：DPI 取整会让宽度差一两个像素，没必要为它反复改尺寸。
        if (Math.abs(target - payload.height) <= 2) return;
        adjusting = true;
        void getCurrentWindow()
          .setSize(new PhysicalSize(payload.width, target))
          .finally(() => {
            timer = setTimeout(() => {
              adjusting = false;
            }, 150);
          });
      })
      .then((fn) => {
        unlisten = fn;
      });

    return () => {
      unlisten?.();
      if (timer) clearTimeout(timer);
    };
  }, [options?.keepAspectRatio]);

  /**
   * 小窗模式：记住当前窗口尺寸与位置，切成小窗；再切回来时恢复。
   * BGI 用同一个窗口做两套布局，这里保留同样的交互。
   */
  const toggleSmallWindow = useCallback(async () => {
    const win = getCurrentWindow();
    try {
      if (!options?.smallWindowMode) {
        const [size, position] = await Promise.all([win.outerSize(), win.outerPosition()]);
        localStorage.setItem(
          'maapetit.childSession.window',
          JSON.stringify({ width: size.width, height: size.height, x: position.x, y: position.y }),
        );
        await win.setSize(new PhysicalSize(480, 300));
      } else {
        const saved = localStorage.getItem('maapetit.childSession.window');
        if (saved) {
          const value = JSON.parse(saved) as { width: number; height: number };
          await win.setSize(new PhysicalSize(value.width, value.height));
        } else {
          await win.setSize(new PhysicalSize(1280, 752));
        }
      }
    } catch {
      // 窗口尺寸调整失败不影响选项本身
    }
  }, [options?.smallWindowMode]);

  const updateOptions = (patch: Partial<NonNullable<typeof options>>) => {
    if (!options) return;
    void run(() => childSessionService.setOptions({ ...options, ...patch }));
  };

  const handleClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch {
      await childSessionService.closeWindow();
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-black text-text-primary select-none">
      {/* 标题栏 */}
      <header
        data-tauri-drag-region
        className="flex h-8 shrink-0 items-center gap-2 bg-bg-secondary px-2"
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ background: connected ? '#4ade80' : connecting ? '#facc15' : '#9ca3af' }}
          title={status?.statusText ?? ''}
        />
        <span className="truncate text-xs font-medium">{t('childSession.title')}</span>

        <div className="ml-auto flex items-center gap-0.5">
          {!connected && (
            <ToolbarButton
              icon={<Play className="h-4 w-4" />}
              label={t('childSession.start')}
              tooltip={t('childSession.startHint')}
              disabled={busy}
              onClick={() => void run(() => childSessionService.start())}
            />
          )}
          <ToolbarButton
            icon={<EyeOff className="h-4 w-4" />}
            label={t('childSession.hide')}
            tooltip={t('childSession.hideHint')}
            onClick={() => void childSessionService.hide()}
          />
          <ToolbarButton
            icon={<ArrowLeftRight className="h-4 w-4" />}
            label={t('childSession.switchWindow')}
            tooltip={t('childSession.switchWindowHint')}
            disabled={!connected}
            onClick={() => void run(() => childSessionService.sendShortcut('task-view'))}
          />
          <ToolbarButton
            icon={
              options?.gameMouseMode ? (
                <Crosshair className="h-4 w-4" />
              ) : (
                <MousePointer2 className="h-4 w-4" />
              )
            }
            label={
              options?.gameMouseMode ? t('childSession.gameMouseOn') : t('childSession.gameMouse')
            }
            tooltip={t('childSession.gameMouseHint')}
            disabled={!options}
            onClick={() => updateOptions({ gameMouseMode: !options?.gameMouseMode })}
          />

          {/* 控制中心 */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              className="flex h-8 items-center gap-1 rounded px-2 text-xs hover:bg-bg-hover"
              title={t('childSession.controlCenter')}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {menuOpen && options && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 z-50 mt-1 w-64 rounded-lg border border-border bg-bg-secondary py-1 shadow-xl">
                  <MenuItem
                    label={t('childSession.launchInstance')}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => childSessionService.launchInstance());
                    }}
                  />
                  <MenuItem
                    label={options.smallWindowMode ? t('childSession.restoreWindow') : t('childSession.smallWindow')}
                    onClick={() => {
                      setMenuOpen(false);
                      void toggleSmallWindow();
                      updateOptions({ smallWindowMode: !options.smallWindowMode });
                    }}
                  />
                  <MenuItem
                    label={options.watchMode ? t('childSession.controlMode') : t('childSession.watchMode')}
                    hint={t('childSession.watchModeHint')}
                    onClick={() => {
                      setMenuOpen(false);
                      updateOptions({ watchMode: !options.watchMode });
                    }}
                  />
                  <div className="my-1 border-t border-border" />
                  <MenuItem
                    label={t('childSession.adaptive')}
                    checked={options.smartSizing}
                    onClick={() => {
                      setMenuOpen(false);
                      updateOptions({ smartSizing: true });
                    }}
                  />
                  <MenuItem
                    label={t('childSession.oneToOne')}
                    checked={!options.smartSizing}
                    onClick={() => {
                      setMenuOpen(false);
                      updateOptions({ smartSizing: false });
                    }}
                  />
                  <MenuItem
                    label={t('childSession.keepAspectRatio')}
                    checked={options.keepAspectRatio}
                    onClick={() => {
                      setMenuOpen(false);
                      updateOptions({ keepAspectRatio: !options.keepAspectRatio });
                    }}
                  />
                  <div className="my-1 border-t border-border" />
                  <MenuItem
                    label={t('childSession.sendSystemShortcuts')}
                    hint={t('childSession.sendSystemShortcutsHint')}
                    checked={options.sendSystemShortcuts}
                    onClick={() => {
                      setMenuOpen(false);
                      updateOptions({ sendSystemShortcuts: !options.sendSystemShortcuts });
                    }}
                  />
                  <MenuItem
                    label={t('childSession.showDesktop')}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => childSessionService.sendShortcut('show-desktop'));
                    }}
                  />
                  <MenuItem
                    label={t('childSession.taskView')}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => childSessionService.sendShortcut('task-view'));
                    }}
                  />
                  <div className="my-1 border-t border-border" />
                  <MenuItem
                    label={t('childSession.launchExecutable')}
                    onClick={async () => {
                      setMenuOpen(false);
                      try {
                        const { open } = await import('@tauri-apps/plugin-dialog');
                        const selected = await open({
                          multiple: false,
                          filters: [{ name: 'exe', extensions: ['exe'] }],
                        });
                        if (typeof selected === 'string') {
                          await run(() => childSessionService.launchExecutable(selected));
                        }
                      } catch (error) {
                        setMessage(String(error));
                      }
                    }}
                  />
                  <MenuItem
                    label={t('childSession.saveCredential')}
                    hint={t('childSession.saveCredentialHint')}
                    onClick={() => {
                      setMenuOpen(false);
                      setPasswordOpen(true);
                    }}
                  />
                  <MenuItem
                    label={t('childSession.clearCredential')}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => childSessionService.clearCredential());
                    }}
                  />
                  <div className="my-1 border-t border-border" />
                  <MenuItem
                    label={t('childSession.diagnostics')}
                    hint={t('childSession.diagnosticsHint')}
                    onClick={() => {
                      setMenuOpen(false);
                      void childSessionService.openDiagnostics();
                    }}
                  />
                  <MenuItem
                    label={t('childSession.logoff')}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => childSessionService.logoff());
                    }}
                  />
                </div>
              </>
            )}
          </div>

          <ToolbarButton
            icon={options?.audioMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            label=""
            tooltip={t('childSession.audio')}
            disabled={!options}
            onClick={() => updateOptions({ audioMuted: !options?.audioMuted })}
          />
          <ToolbarButton
            icon={options?.topmost ? <Pin className="h-4 w-4" /> : <PinOff className="h-4 w-4" />}
            label=""
            tooltip={t('childSession.topmost')}
            disabled={!options}
            onClick={async () => {
              const next = !options?.topmost;
              updateOptions({ topmost: next });
              try {
                await getCurrentWindow().setAlwaysOnTop(next);
              } catch {
                // 忽略：Tauri 侧失败不影响选项本身
              }
            }}
          />
          <ToolbarButton
            icon={<Minimize2 className="h-4 w-4" />}
            label=""
            tooltip={t('childSession.minimize')}
            onClick={() => void getCurrentWindow().minimize()}
          />
          <ToolbarButton
            icon={<X className="h-4 w-4" />}
            label=""
            tooltip={t('childSession.close')}
            onClick={() => void handleClose()}
          />
        </div>
      </header>

      {message && (
        <div className="shrink-0 border-b border-border bg-bg-tertiary px-3 py-1 text-[11px] text-text-muted">
          {message}
        </div>
      )}

      {/* 画面区域：连接后由原生 RDP 窗口覆盖，未连接时显示引导页 */}
      <div ref={viewRef} className="relative flex-1 bg-black">
        {!connected && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="w-full max-w-lg rounded-xl border border-border bg-bg-secondary p-6 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent/15">
                {connecting ? (
                  <Loader2 className="h-6 w-6 animate-spin text-accent" />
                ) : (
                  <Eye className="h-6 w-6 text-accent" />
                )}
              </div>
              <h3 className="mt-4 text-base font-semibold">
                {connecting ? t('childSession.statusConnecting') : t('childSession.promptTitle')}
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-text-muted">
                {status?.lastFailure ?? t('childSession.promptDescription')}
              </p>
              <pre className="mt-3 max-h-24 overflow-auto rounded-md bg-bg-primary p-2 text-left text-[11px] whitespace-pre-wrap text-text-muted">
                {status?.statusText ?? ''}
              </pre>
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => childSessionService.start())}
                  className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-60"
                >
                  <Play className="h-4 w-4" />
                  {t('childSession.startAndConnect')}
                </button>
                <button
                  type="button"
                  onClick={() => void childSessionService.openDiagnostics()}
                  className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-bg-hover"
                >
                  {t('childSession.diagnostics')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void openUrl(HELP_URL).catch(() => undefined);
                  }}
                  className="rounded-lg px-3 py-2 text-sm text-accent hover:underline"
                >
                  {t('childSession.help')}
                </button>
              </div>
              {status?.diagnosticsSuggested && (
                <p className="mt-3 text-[11px] text-text-muted">{t('childSession.diagnosticsHint')}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {passwordOpen && (
        <PasswordDialog
          defaultUser={t('childSession.passwordUser')}
          onClose={() => setPasswordOpen(false)}
          onSubmit={async (user, password) => {
            await run(() => childSessionService.saveCredential(user, password));
            setPasswordOpen(false);
          }}
        />
      )}
    </div>
  );
}

function ToolbarButton({
  icon,
  label,
  tooltip,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  tooltip: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={tooltip}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 items-center gap-1 rounded px-2 text-xs hover:bg-bg-hover disabled:opacity-50"
    >
      {icon}
      {label && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
}

function MenuItem({
  label,
  hint,
  checked,
  onClick,
}: {
  label: string;
  hint?: string;
  checked?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-bg-hover"
    >
      <span className="w-3 shrink-0 text-accent">{checked ? '✓' : ''}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function PasswordDialog({
  defaultUser,
  onClose,
  onSubmit,
}: {
  defaultUser: string;
  onClose: () => void;
  onSubmit: (user: string, password: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void invoke<string>('child_session_default_user')
      .then((value) => setUser(value || defaultUser))
      .catch(() => setUser(defaultUser));
  }, [defaultUser]);

  return (
    <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/60">
      <div className="w-full max-w-sm rounded-xl border border-border bg-bg-secondary p-5">
        <h3 className="text-sm font-semibold">{t('childSession.passwordTitle')}</h3>
        <p className="mt-1 text-[11px] text-text-muted">{t('childSession.saveCredentialHint')}</p>
        <label className="mt-3 block text-xs">
          {t('childSession.passwordUser')}
          <input
            value={user}
            onChange={(event) => setUser(event.target.value)}
            className="mt-1 w-full rounded-md border border-border bg-bg-primary px-2 py-1.5 text-sm"
          />
        </label>
        <label className="mt-2 block text-xs">
          {t('childSession.passwordValue')}
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-md border border-border bg-bg-primary px-2 py-1.5 text-sm"
          />
        </label>
        {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover"
          >
            {t('childSession.cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!user.trim()) {
                setError(t('childSession.passwordUserRequired'));
                return;
              }
              void onSubmit(user.trim(), password).catch((err) => setError(String(err)));
            }}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            {t('childSession.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
