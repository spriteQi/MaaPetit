import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Bug,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eraser,
  FileText,
  Lock,
  Pause,
  Play,
  Unlock,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { useOverlayWindowSync } from '@/hooks/useOverlayWindowSync';
import {
  appendDebugLog,
  buildDiagnosticCopyText,
  buildTimeoutProgress,
  classifyReelLineBadge,
  filterVisibleLogs,
  formatFishingModeLabel,
  formatFishShadowState,
  formatOutcomeLabel,
  normalizeIncomingLog,
  type DebugLogItem,
  type DebugLogLevel,
  type DebugTelemetryState,
} from '@/utils/debugOverlayModel';

import { isTauri } from '@/utils/paths';

interface DebugOverlayOptionsPayload {
  island?: boolean;
  enabled: boolean;
  visible: boolean;
  position: string;
  customX?: number | null;
  customY?: number | null;
  collapsed: boolean;
  clickThroughLocked: boolean;
  opacity: number;
  headerHeight?: number;
  showDetailLogs: boolean;
  maxLogLines: number;
  taskRunning?: boolean;
  language?: string | null;
}

interface DebugOverlaySnapshotPayload {
  udpPort?: number | null;
  latestState?: DebugTelemetryState | null;
  logs?: unknown[];
}

const EXPANDED_WIDTH = 460;
const COLLAPSED_WIDTH = 340;
const HEADER_HEIGHT = 36;
const DRAG_THRESHOLD_PX = 4;

const LOG_LEVEL_CLASS: Record<DebugLogLevel, string> = {
  error: 'text-[var(--mp-hud-danger)]',
  warning: 'text-[var(--mp-hud-warning)]',
  success: 'text-[var(--mp-hud-success)]',
  focus: 'text-[var(--mp-hud-accent)]',
  info: 'text-[var(--mp-hud-accent)]',
  agent: 'text-[var(--mp-hud-secondary)]',
  detail: 'text-[var(--mp-hud-muted)]',
};

const LOG_LEVEL_TAG: Record<DebugLogLevel, string> = {
  error: 'ERR',
  warning: 'WRN',
  success: 'OK ',
  focus: 'FOC',
  info: 'INF',
  agent: 'AGT',
  detail: 'DTL',
};

export function DebugOverlayApp() {
  const { t } = useTranslation();
  const [options, setOptions] = useState<DebugOverlayOptionsPayload>({
    enabled: true,
    visible: true,
    position: 'top-left',
    collapsed: false,
    clickThroughLocked: false,
    opacity: 0.86,
    showDetailLogs: true,
    maxLogLines: 60,
    taskRunning: false,
  });
  const [telemetry, setTelemetry] = useState<DebugTelemetryState | null>(null);
  const [logs, setLogs] = useState<DebugLogItem[]>([]);
  const [udpPort, setUdpPort] = useState<number | null>(null);
  const [scrollPaused, setScrollPaused] = useState(false);
  const [copied, setCopied] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const logBoxRef = useRef<HTMLDivElement>(null);
  const logCounterRef = useRef(0);
  const dragStateRef = useRef<{
    pointerDown: boolean;
    started: boolean;
    startX: number;
    startY: number;
  }>({ pointerDown: false, started: false, startX: 0, startY: 0 });

  // 透明窗口标记
  useEffect(() => {
    document.documentElement.classList.add('debug-overlay-page');
    return () => {
      document.documentElement.classList.remove('debug-overlay-page');
    };
  }, []);

  // 初始化配置、回填历史快照并订阅实时事件
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    void invoke<DebugOverlayOptionsPayload>('get_debug_overlay_options')
      .then((opts) => {
        if (disposed || !opts) return;
        setOptions(opts);
        if (opts.language && opts.language !== 'system') {
          void i18n.changeLanguage(opts.language);
        }
      })
      .catch(() => {});

    void invoke<DebugOverlaySnapshotPayload>('get_debug_overlay_snapshot')
      .then((snap) => {
        if (disposed || !snap) return;
        setUdpPort(snap.udpPort ?? null);
        if (snap.latestState) {
          setTelemetry(snap.latestState);
        }
        if (Array.isArray(snap.logs) && snap.logs.length > 0) {
          const parsed: DebugLogItem[] = [];
          for (const raw of snap.logs) {
            logCounterRef.current += 1;
            const item = normalizeIncomingLog(raw, logCounterRef.current);
            if (item) parsed.push(item);
          }
          setLogs(parsed.slice(-200));
        }
      })
      .catch(() => {});

    void listen<DebugOverlayOptionsPayload>('debug-overlay-options', (event) => {
      if (disposed || !event.payload) return;
      setOptions(event.payload);
      if (event.payload.language && event.payload.language !== 'system') {
        void i18n.changeLanguage(event.payload.language);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });

    void listen<DebugTelemetryState>('debug-overlay-telemetry', (event) => {
      if (disposed || !event.payload) return;
      setTelemetry(event.payload);
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });

    void listen<unknown>('debug-overlay-log', (event) => {
      if (disposed || !event.payload) return;
      logCounterRef.current += 1;
      const item = normalizeIncomingLog(event.payload, logCounterRef.current);
      if (!item) return;
      setLogs((prev) => appendDebugLog(prev, item, 200));
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });

    void listen('debug-overlay-logs-cleared', () => {
      if (disposed) return;
      setLogs([]);
    }).then((fn) => {
      if (disposed) fn();
      else unlisteners.push(fn);
    });

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  // 自动跟随最新日志滚底
  const visibleLogs = useMemo(
    () => filterVisibleLogs(logs, options.showDetailLogs, options.maxLogLines),
    [logs, options.showDetailLogs, options.maxLogLines],
  );

  useEffect(() => {
    if (scrollPaused || options.collapsed) return;
    const el = logBoxRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visibleLogs, scrollPaused, options.collapsed]);

  // 监听内容自然尺寸、DPI/文本缩放与可用区域变化，同步原生窗口物理尺寸
  const { fitTransformStyle, requestResync } = useOverlayWindowSync({
    rootRef,
    headerRef,
    sizeCommand: 'set_debug_overlay_size',
    layoutEvent: 'debug-overlay-layout',
    fallbackHeaderHeight: HEADER_HEIGHT,
    layoutKey: options.collapsed,
  });

  const toggleCollapsed = useCallback(() => {
    setOptions((prev) => {
      const next = !prev.collapsed;
      void emit('debug-overlay-collapsed-changed', { collapsed: next });
      return { ...prev, collapsed: next };
    });
  }, []);

  const toggleLock = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setOptions((prev) => {
      const next = !prev.clickThroughLocked;
      void emit('debug-overlay-lock-changed', { clickThroughLocked: next });
      return { ...prev, clickThroughLocked: next };
    });
  }, []);

  const toggleDetailLogs = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setOptions((prev) => {
      const next = !prev.showDetailLogs;
      void emit('debug-overlay-detail-changed', { showDetailLogs: next });
      return { ...prev, showDetailLogs: next };
    });
  }, []);

  const handleCopySnapshot = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      const text = buildDiagnosticCopyText(telemetry, visibleLogs);
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      } catch {
        // Clipboard unavailable in restricted context
      }
    },
    [telemetry, visibleLogs],
  );

  const handleClearLogs = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setLogs([]);
    void invoke('clear_debug_overlay_logs').catch(() => {});
  }, []);

  // 抬头栏拖拽（>4px 触发原生拖动）与轻点展开/收起
  const handleHeaderMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    dragStateRef.current = {
      pointerDown: true,
      started: false,
      startX: e.screenX,
      startY: e.screenY,
    };

    const onMove = (ev: MouseEvent) => {
      const ds = dragStateRef.current;
      if (!ds.pointerDown || ds.started) return;
      if (Math.hypot(ev.screenX - ds.startX, ev.screenY - ds.startY) < DRAG_THRESHOLD_PX) return;
      ds.started = true;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      void (async () => {
        try {
          await invoke('debug_overlay_drag_start');
          await getCurrentWindow().startDragging();
        } catch {
          // ignore
        } finally {
          ds.pointerDown = false;
          ds.started = false;
          await invoke('debug_overlay_drag_end').catch(() => {});
          requestResync({ resetCalibration: false });
        }
      })();
    };

    const onUp = () => {
      const ds = dragStateRef.current;
      const wasClick = ds.pointerDown && !ds.started;
      ds.pointerDown = false;
      ds.started = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (wasClick) {
        toggleCollapsed();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [requestResync, toggleCollapsed]);

  const alpha = Math.max(0.35, Math.min(1, options.opacity || 0.86));
  const baseWidth = options.collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH;
  const bgStyle = {
    backgroundColor: `rgba(11, 16, 26, ${alpha.toFixed(2)})`,
    width: `${baseWidth}px`,
    ...fitTransformStyle,
  };

  const isLive = Boolean(telemetry?.running);
  const isFrozen = Boolean(telemetry && !telemetry.running);
  const fishing = telemetry?.fishing ?? null;
  const patrol = fishing?.patrol ?? null;
  const shadow = fishing?.fish_shadow ?? null;
  const bite = fishing?.bite ?? null;
  const reel = fishing?.reel ?? null;
  const timerProgress = useMemo(
    () => buildTimeoutProgress(telemetry?.timer),
    [telemetry?.timer, i18n.language],
  );
  const reelBadge = useMemo(() => classifyReelLineBadge(reel), [reel, i18n.language]);

  const phaseText = telemetry?.phase_label || telemetry?.phase || t('debugOverlay.idle');
  const modeText = formatFishingModeLabel(telemetry?.mode);

  const compactHighlight = useMemo(() => {
    if (!telemetry) return t('debugOverlay.waitingTelemetry');
    if (telemetry.phase === 'reeling' && reel) {
      return `${reelBadge.label} · ${reel.lmb_down ? 'HOLD' : 'REL'} #${reel.red_pauses ?? 0}`;
    }
    if (timerProgress) {
      return `${timerProgress.label} ${timerProgress.elapsedText}/${timerProgress.timeoutText}`;
    }
    if (patrol?.recovery) {
      return patrol.recovery;
    }
    if (shadow?.retreat_reason) {
      return t('chrome.debugHud.retreat', { reason: shadow.retreat_reason });
    }
    return telemetry.detail || modeText;
  }, [telemetry, reel, reelBadge.label, timerProgress, patrol?.recovery, shadow?.retreat_reason, modeText, t]);

  if (options.island) return null;

  return (
    <div
      ref={rootRef}
      style={bgStyle}
      className="mp-hud-surface select-none rounded-xl border border-[var(--mp-hud-border)] shadow-2xl backdrop-blur-md overflow-hidden font-sans"
    >
      {/* 顶部抬头栏（支持拖动与点击展开/收起） */}
      <div
        ref={headerRef}
        onMouseDown={handleHeaderMouseDown}
        style={{ height: HEADER_HEIGHT }}
        className="flex items-center justify-between gap-1.5 px-2.5 border-b border-[var(--mp-hud-border)] cursor-move bg-[var(--mp-hud-panel)]"
        title={t('debugOverlay.headerTooltip')}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Bug className="w-3.5 h-3.5 text-[var(--mp-hud-accent)] shrink-0" />
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLive
                ? 'bg-[var(--mp-hud-success)]'
                : isFrozen
                  ? 'bg-[var(--mp-hud-warning)]'
                  : 'bg-[var(--mp-hud-muted)]'
            }`}
          />
          <span className="text-xs font-semibold tracking-wide text-[var(--mp-hud-text)] shrink-0">
            {t('debugOverlay.title')}
          </span>
          {!options.collapsed && (
            <span className="text-caption px-1.5 py-0.5 rounded bg-[var(--mp-hud-accent-bg)] text-[var(--mp-hud-accent)] border border-[var(--mp-hud-accent-border)] truncate">
              {modeText}
            </span>
          )}
          {options.collapsed && (
            <span className="text-caption text-[var(--mp-hud-secondary)] truncate font-mono">
              {phaseText} · {compactHighlight}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {!options.collapsed && (
            <>
              <button
                type="button"
                onClick={toggleDetailLogs}
                title={
                  options.showDetailLogs
                    ? t('debugOverlay.hideDetailLogs')
                    : t('debugOverlay.showDetailLogs')
                }
                className={`p-1 rounded transition-colors ${
                  options.showDetailLogs
                    ? 'text-[var(--mp-hud-accent)] bg-[var(--mp-hud-accent-bg)]'
                    : 'text-[var(--mp-hud-muted)] hover:text-[var(--mp-hud-text)] hover:bg-[var(--mp-hud-control-hover)]'
                }`}
              >
                <FileText className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setScrollPaused((v) => !v);
                }}
                title={
                  scrollPaused
                    ? t('debugOverlay.resumeScroll')
                    : t('debugOverlay.pauseScroll')
                }
                className={`p-1 rounded transition-colors ${
                  scrollPaused
                    ? 'text-[var(--mp-hud-warning)] bg-[var(--mp-hud-warning-bg)]'
                    : 'text-[var(--mp-hud-muted)] hover:text-[var(--mp-hud-text)] hover:bg-[var(--mp-hud-control-hover)]'
                }`}
              >
                {scrollPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={handleCopySnapshot}
                title={t('debugOverlay.copySnapshot')}
                className="p-1 rounded text-[var(--mp-hud-muted)] hover:text-[var(--mp-hud-text)] hover:bg-[var(--mp-hud-control-hover)] transition-colors"
              >
                {copied ? (
                  <Check className="w-3 h-3 text-[var(--mp-hud-success)]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                onClick={handleClearLogs}
                title={t('debugOverlay.clearLogs')}
                className="p-1 rounded text-[var(--mp-hud-muted)] hover:text-[var(--mp-hud-text)] hover:bg-[var(--mp-hud-control-hover)] transition-colors"
              >
                <Eraser className="w-3 h-3" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={toggleLock}
            title={
              options.clickThroughLocked
                ? t('debugOverlay.unlockClickThrough')
                : t('debugOverlay.lockClickThrough')
            }
            className={`p-1 rounded transition-colors ${
              options.clickThroughLocked
                ? 'text-[var(--mp-hud-warning)] bg-[var(--mp-hud-warning-bg)]'
                : 'text-[var(--mp-hud-muted)] hover:text-[var(--mp-hud-text)] hover:bg-[var(--mp-hud-control-hover)]'
            }`}
          >
            {options.clickThroughLocked ? (
              <Lock className="w-3 h-3" />
            ) : (
              <Unlock className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleCollapsed();
            }}
            title={options.collapsed ? t('debugOverlay.expand') : t('debugOverlay.collapse')}
            className="p-1 rounded text-[var(--mp-hud-secondary)] hover:text-[var(--mp-hud-text)] hover:bg-[var(--mp-hud-control-hover)] transition-colors"
          >
            {options.collapsed ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* 展开详情视图 */}
      {!options.collapsed && (
        <div className="p-2.5 space-y-2 text-xs">
          {/* 1. 当前运行阶段 + 超时进度条 */}
          <div className="rounded-lg bg-[var(--mp-hud-panel)] border border-[var(--mp-hud-border)] px-2.5 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`px-1.5 py-0.5 rounded text-caption font-semibold shrink-0 border ${
                    isLive
                      ? 'bg-[var(--mp-hud-success-bg)] text-[var(--mp-hud-success)] border-[var(--mp-hud-success-border)]'
                      : isFrozen
                        ? 'bg-[var(--mp-hud-warning-bg)] text-[var(--mp-hud-warning)] border-[var(--mp-hud-warning-border)]'
                        : 'bg-[var(--mp-hud-control)] text-[var(--mp-hud-secondary)] border-[var(--mp-hud-border)]'
                  }`}
                >
                  {isLive
                    ? 'LIVE'
                    : isFrozen
                      ? `FROZEN${telemetry?.outcome ? ` · ${formatOutcomeLabel(telemetry.outcome)}` : ''}`
                      : 'IDLE'}
                </span>
                <span className="font-semibold text-[var(--mp-hud-text)] truncate">{phaseText}</span>
              </div>
              <div className="flex items-center gap-2 text-caption font-mono tabular-nums text-[var(--mp-hud-muted)] shrink-0">
                {fishing && (
                  <span>
                    {t('chrome.debugHud.castLine', { cast: fishing.cast_no ?? 0, catches: fishing.catches ?? 0 })}
                  </span>
                )}
                {udpPort && <span>UDP:{udpPort}</span>}
              </div>
            </div>

            <div className="text-xs text-[var(--mp-hud-secondary)] font-mono truncate">
              {telemetry?.detail || t('debugOverlay.waitingTelemetry')}
            </div>

            {timerProgress && (
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-caption font-mono tabular-nums">
                  <span className="text-[var(--mp-hud-muted)]">{timerProgress.label}</span>
                  <span
                    className={
                      timerProgress.tone === 'danger'
                        ? 'text-[var(--mp-hud-danger)] font-semibold'
                        : timerProgress.tone === 'warn'
                          ? 'text-[var(--mp-hud-warning)]'
                          : 'text-[var(--mp-hud-accent)]'
                    }
                  >
                    {timerProgress.elapsedText} / {timerProgress.timeoutText} ({timerProgress.pct.toFixed(0)}%)
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[var(--mp-hud-control)] overflow-hidden">
                  <div
                    style={{ width: `${timerProgress.pct}%` }}
                    className={`h-full rounded-full transition-all duration-100 ${
                      timerProgress.tone === 'danger'
                        ? 'bg-[var(--mp-hud-danger)]'
                        : timerProgress.tone === 'warn'
                          ? 'bg-[var(--mp-hud-warning)]'
                          : 'bg-[var(--mp-hud-accent)]'
                    }`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* 2. 钓鱼全链路状态网格（收线红白线 / 鱼影捕获回退 / 巡逻卡路 / 等咬钩） */}
          <div className="grid grid-cols-2 gap-1.5">
            {/* 收线 & 红白线检测 */}
            <div
              className={`rounded-lg border px-2 py-1.5 space-y-1 ${
                reelBadge.tone === 'danger'
                  ? 'bg-[var(--mp-hud-danger-bg)] border-[var(--mp-hud-danger-border)]'
                  : telemetry?.phase === 'reeling'
                    ? 'bg-[var(--mp-hud-accent-bg)] border-[var(--mp-hud-accent-border)]'
                    : 'bg-[var(--mp-hud-panel)] border-[var(--mp-hud-border)]'
              }`}
            >
              <div className="flex items-center justify-between text-caption text-[var(--mp-hud-muted)]">
                <span>{t('debugOverlay.cardReel')}</span>
                <span
                  className={`font-mono px-1 rounded ${
                    reel?.lmb_down
                      ? 'bg-[var(--mp-hud-success-bg)] text-[var(--mp-hud-success)]'
                      : 'bg-[var(--mp-hud-control)] text-[var(--mp-hud-secondary)]'
                  }`}
                >
                  {reel ? (reel.lmb_down ? 'LMB HOLD' : 'LMB REL') : '--'}
                </span>
              </div>
              <div
                className={`text-xs font-semibold truncate ${
                  reelBadge.tone === 'danger'
                    ? 'text-[var(--mp-hud-danger)]'
                    : reelBadge.tone === 'warn'
                      ? 'text-[var(--mp-hud-warning)]'
                      : reelBadge.tone === 'safe'
                        ? 'text-[var(--mp-hud-success)]'
                        : 'text-[var(--mp-hud-muted)]'
                }`}
              >
                {reelBadge.label}
              </div>
              <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-caption font-mono text-[var(--mp-hud-secondary)]">
                <span>{t('chrome.debugHud.redPauses', { count: reel?.red_pauses ?? 0 })}</span>
                <span>{reel?.line_locked ? t('chrome.debugHud.lineLocked') : t('chrome.debugHud.lineOpen')}</span>
                {reel?.hdr_guard && <span className="text-[var(--mp-hud-warning)]">HDR</span>}
                {typeof reel?.bg_ignored === 'number' && reel.bg_ignored > 0 && (
                  <span>{t('chrome.debugHud.bgIgnored', { count: reel.bg_ignored })}</span>
                )}
              </div>
            </div>

            {/* 鱼影捕获 / 瞄准 / 回退 */}
            <div
              className={`rounded-lg border px-2 py-1.5 space-y-1 ${
                shadow?.state === 'retreating' || shadow?.state === 'lost'
                  ? 'bg-[var(--mp-hud-warning-bg)] border-[var(--mp-hud-warning-border)]'
                  : shadow?.state === 'locked' || shadow?.state === 'aiming'
                    ? 'bg-[var(--mp-hud-success-bg)] border-[var(--mp-hud-success-border)]'
                    : 'bg-[var(--mp-hud-panel)] border-[var(--mp-hud-border)]'
              }`}
            >
              <div className="flex items-center justify-between text-caption text-[var(--mp-hud-muted)]">
                <span>{t('debugOverlay.cardFishShadow')}</span>
                <span className="font-mono text-[var(--mp-hud-secondary)]">
                  {shadow?.reticle_state ? t('chrome.debugHud.reticle', { state: shadow.reticle_state }) : shadow?.is_gold ? t('chrome.debugHud.goldShadow') : '--'}
                </span>
              </div>
              <div className="text-xs font-semibold text-[var(--mp-hud-text)] truncate">
                {formatFishShadowState(shadow?.state)}
              </div>
              <div className="text-caption font-mono text-[var(--mp-hud-secondary)] truncate">
                {shadow?.retreat_reason
                  ? t('chrome.debugHud.retreatShort', {
                      reason: shadow.retreat_reason,
                      cooldown: shadow.cooldown_s ? ` (${shadow.cooldown_s}s)` : '',
                    })
                  : shadow?.x !== undefined && shadow?.y !== undefined
                    ? `(${shadow.x},${shadow.y})${shadow.dist_px ? ` · ${Math.round(shadow.dist_px)}px` : ''}`
                    : shadow?.cooldown_s
                      ? t('chrome.debugHud.cooldown', { seconds: shadow.cooldown_s })
                      : t('chrome.debugHud.scanning')}
              </div>
            </div>

            {/* 巡逻 & 卡路脱困 */}
            <div
              className={`rounded-lg border px-2 py-1.5 space-y-1 ${
                patrol?.recovery || (patrol?.stall_streak ?? 0) > 0
                  ? 'bg-[var(--mp-hud-warning-bg)] border-[var(--mp-hud-warning-border)]'
                  : 'bg-[var(--mp-hud-panel)] border-[var(--mp-hud-border)]'
              }`}
            >
              <div className="flex items-center justify-between text-caption text-[var(--mp-hud-muted)]">
                <span>{t('debugOverlay.cardPatrol')}</span>
                <span className="font-mono text-[var(--mp-hud-secondary)]">
                  {patrol?.sprinting ? t('chrome.debugHud.sprint') : patrol ? t('chrome.debugHud.walk') : '--'}
                </span>
              </div>
              <div className="text-xs font-semibold text-[var(--mp-hud-text)] truncate">
                {patrol?.recovery || (patrol ? t('chrome.debugHud.patrolOk', { side: patrol.ocean_side === 'left' ? t('chrome.debugHud.oceanLeft') : t('chrome.debugHud.oceanRight') }) : t('chrome.debugHud.notPatrolling'))}
              </div>
              <div className="flex flex-wrap gap-x-2 text-caption font-mono text-[var(--mp-hud-secondary)]">
                <span>{patrol ? t('chrome.debugHud.ocean', { pct: Math.round((patrol.ocean_ratio ?? 0) * 100) }) : '--'}</span>
                <span>{t('chrome.debugHud.stallStep', { count: patrol?.stall_streak ?? 0 })}</span>
                <span>{t('chrome.debugHud.stallTicks', { count: patrol?.stall_ticks ?? 0 })}</span>
              </div>
            </div>

            {/* 等咬钩检测 */}
            <div
              className={`rounded-lg border px-2 py-1.5 space-y-1 ${
                bite?.hit
                  ? 'bg-[var(--mp-hud-success-bg)] border-[var(--mp-hud-success-border)]'
                  : telemetry?.phase === 'waiting_bite'
                    ? 'bg-[var(--mp-hud-accent-bg)] border-[var(--mp-hud-accent-border)]'
                    : 'bg-[var(--mp-hud-panel)] border-[var(--mp-hud-border)]'
              }`}
            >
              <div className="flex items-center justify-between text-caption text-[var(--mp-hud-muted)]">
                <span>{t('debugOverlay.cardBite')}</span>
                <span className="font-mono text-[var(--mp-hud-secondary)]">
                  {bite?.hit ? t('chrome.debugHud.biteHit') : bite?.fish_present === false ? t('chrome.debugHud.biteAway') : bite ? t('chrome.debugHud.biteWatch') : '--'}
                </span>
              </div>
              <div className="text-xs font-semibold text-[var(--mp-hud-text)] truncate">
                {bite?.hit
                  ? t('chrome.debugHud.biteHooked', { score: (bite.cc_score ?? 0).toFixed(2) })
                  : bite
                    ? `${(bite.elapsed_s ?? 0).toFixed(1)}s / ${bite.timeout_s ?? '--'}s`
                    : t('chrome.debugHud.biteWait')}
              </div>
              <div className="flex flex-wrap gap-x-2 text-caption font-mono text-[var(--mp-hud-secondary)]">
                <span>{t('chrome.debugHud.missStreak', { count: bite?.miss_streak ?? 0 })}</span>
                <span>{t('chrome.debugHud.tabStreak', { count: bite?.tab_streak ?? 0 })}</span>
                {bite?.sq_score !== undefined && <span>sq:{bite.sq_score.toFixed(2)}</span>}
              </div>
            </div>
          </div>

          {/* 3. 实时运行日志流（融合主日志 + detail=True 明细） */}
          <div className="rounded-lg bg-[var(--mp-hud-bar)] border border-[var(--mp-hud-border)] overflow-hidden">
            <div className="flex items-center justify-between px-2 py-1 border-b border-[var(--mp-hud-border)] text-caption text-[var(--mp-hud-muted)]">
              <span>
                {t('debugOverlay.logStreamTitle')} ({visibleLogs.length})
              </span>
              <span className="font-mono">
                {options.showDetailLogs ? 'ALL + DETAIL' : 'SUMMARY'}
                {scrollPaused ? ' · PAUSED' : ''}
              </span>
            </div>
            <div
              ref={logBoxRef}
              className="h-[196px] overflow-y-auto px-2 py-1.5 space-y-0.5 font-mono text-caption leading-[16px]"
            >
              {visibleLogs.length === 0 ? (
                <div className="text-[var(--mp-hud-muted)] py-8 text-center">
                  {t('debugOverlay.noLogsYet')}
                </div>
              ) : (
                visibleLogs.map((item) => (
                  <div key={item.id} className="flex items-start gap-1.5 break-all">
                    <span className="text-[var(--mp-hud-muted)] shrink-0 tabular-nums">{item.timeLabel}</span>
                    <span
                      className={`shrink-0 font-semibold ${LOG_LEVEL_CLASS[item.level]}`}
                    >
                      [{LOG_LEVEL_TAG[item.level]}]
                    </span>
                    <span className={`min-w-0 flex-1 ${LOG_LEVEL_CLASS[item.level]}`}>
                      {item.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 底部极简提示 */}
          <div className="flex items-center justify-between text-caption text-[var(--mp-hud-muted)] px-0.5">
            <span>{t('debugOverlay.footerHint')}</span>
            {options.clickThroughLocked && (
              <span className="text-[var(--mp-hud-warning)]">{t('debugOverlay.lockedHint')}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
