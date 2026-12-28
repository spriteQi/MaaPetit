import { useId, useLayoutEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { BarChart3, Crown, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { uiLanguage } from '@/i18n';
import { SegmentedButton } from '@/components/ui/Segmented';
import {
  formatAppVersionTag,
  type ComparableFishingSession,
} from '@/utils/fishingComparison';
import {
  buildSmoothChartPath,
  formatChartDecimal,
  type FishingChartStyle,
} from '@/utils/fishingDashboard';

export interface FishingComparisonChartProps {
  /** Recent comparable sessions in chronological order (oldest → newest). */
  sessions: readonly ComparableFishingSession[];
  avgCph: number;
  sessionAId: string | null;
  sessionBId: string | null;
  onSelectSessionB: (id: string) => void;
  formatSessionOption: (session: ComparableFishingSession) => string;
}

type ComparisonChartStyle = FishingChartStyle;

const CHART_HEIGHT = 112;
const PAD_LEFT = 32;
const PAD_RIGHT = 8;
const PAD_TOP = 12;
const PAD_BOTTOM = 2;
const PLOT_HEIGHT = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
const COLUMN_GAP = 8;
const FALLBACK_WIDTH = 560;

function AxisLabel({
  session,
  isA,
  isB,
  showVersion = true,
  hidden = false,
  compact = false,
}: {
  session: ComparableFishingSession;
  isA: boolean;
  isB: boolean;
  showVersion?: boolean;
  hidden?: boolean;
  compact?: boolean;
}) {
  if (hidden) return <div className="h-[26px] shrink-0" aria-hidden="true" />;
  return (
    <div className="flex h-[26px] shrink-0 flex-col items-center leading-tight max-w-full">
      <span
        className={clsx(
          'truncate max-w-full text-caption font-semibold tabular-nums',
          isA
            ? 'text-[var(--color-blue-text)] font-bold'
            : isB
              ? 'text-[var(--color-purple-text)] font-bold'
              : 'text-text-muted',
        )}
      >
        {isA ? 'A' : isB ? 'B' : compact ? session.dateShort.slice(3) : session.dateShort}
      </span>
      {showVersion && session.appVersion && (
        <span className="truncate max-w-full text-caption text-text-muted tabular-nums">
          {formatAppVersionTag(session.appVersion)}
        </span>
      )}
    </div>
  );
}

export function FishingComparisonChart({
  sessions,
  avgCph,
  sessionAId,
  sessionBId,
  onSelectSessionB,
  formatSessionOption,
}: FishingComparisonChartProps) {
  const { t, i18n } = useTranslation();
  const lang = uiLanguage(i18n.language);
  const TC = (key: string, vars?: Record<string, unknown>) =>
    t(`stats.fishing.compare.${key}`, vars);
  const TStyle = (key: string) => t(`stats.fishing.dashboard.chart.${key}`);
  const modeShort = (mode: ComparableFishingSession['mode']) =>
    t(`stats.fishing.modes.${mode}.shortLabel`);
  const num = (value: number) => Math.round(value).toLocaleString(lang);

  const [chartStyle, setChartStyle] = useState<ComparisonChartStyle>('line');
  const [hoverId, setHoverId] = useState<string | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(FALLBACK_WIDTH);
  const gradientId = useId();

  useLayoutEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const measure = () => {
      const next = element.clientWidth;
      if (next > 0) setChartWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const count = sessions.length;
  const maxCph = Math.max(
    10,
    Math.ceil((Math.max(avgCph, ...sessions.map((session) => session.cph)) * 1.15) / 10) * 10,
  );
  const plotWidth = Math.max(1, chartWidth - PAD_LEFT - PAD_RIGHT);
  const columnWidth =
    count > 1 ? (plotWidth - COLUMN_GAP * (count - 1)) / count : plotWidth;
  const coords = sessions.map((session, index) => {
    const ratio = maxCph > 0 ? Math.min(1, Math.max(0, session.cph / maxCph)) : 0;
    return {
      x: PAD_LEFT + columnWidth / 2 + index * (columnWidth + COLUMN_GAP),
      y: PAD_TOP + PLOT_HEIGHT - ratio * PLOT_HEIGHT,
    };
  });
  const baseline = PAD_TOP + PLOT_HEIGHT;
  const linePath = buildSmoothChartPath(coords);
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseline} L ${coords[0].x.toFixed(1)} ${baseline} Z`
      : '';
  const hovered = hoverId ? sessions.find((session) => session.id === hoverId) : undefined;
  const hoveredIndex = hovered ? sessions.indexOf(hovered) : -1;
  const averageY =
    avgCph > 0 && avgCph <= maxCph
      ? PAD_TOP + PLOT_HEIGHT - (avgCph / maxCph) * PLOT_HEIGHT
      : null;
  const focusSession =
    hovered ?? sessions.find((session) => session.id === sessionBId) ?? sessions[count - 1] ?? null;
  const gridColumns = `repeat(${Math.max(1, count)}, minmax(0, 1fr))`;
  const showVersion = chartWidth >= 480;
  const compactLabels = chartWidth < 480;

  // Label only as many points as fit without overlapping. A/B and both ends stay labeled.
  const labelIndices = (() => {
    const accepted: Array<{ index: number; left: number; right: number }> = [];
    const halfWidth = (session: ComparableFishingSession) => {
      const isAB = session.id === sessionAId || session.id === sessionBId;
      const labelWidth =
        (isAB ? 'A' : compactLabels ? session.dateShort.slice(3) : session.dateShort).length * 6 + 6;
      // A/B labels are a single letter in the line view; never let generic labels crowd them out.
      if (isAB) return labelWidth / 2;
      const versionWidth =
        showVersion && session.appVersion ? formatAppVersionTag(session.appVersion).length * 6 + 6 : 0;
      return Math.max(14, (labelWidth + versionWidth) / 2);
    };
    const push = (index: number) => {
      const half = halfWidth(sessions[index]);
      accepted.push({ index, left: coords[index].x - half, right: coords[index].x + half });
    };
    const tryAdd = (index: number) => {
      const half = halfWidth(sessions[index]);
      const left = coords[index].x - half;
      const right = coords[index].x + half;
      if (accepted.some((item) => left < item.right + 6 && right > item.left - 6)) return;
      accepted.push({ index, left, right });
    };
    // A and B are always labeled first, then the two ends, then a stride of readable labels.
    for (const id of [sessionAId, sessionBId]) {
      const index = sessions.findIndex((session) => session.id === id);
      if (index >= 0) push(index);
    }
    if (count > 0) tryAdd(count - 1);
    if (count > 1) tryAdd(0);
    const stride = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(plotWidth / 48))));
    for (let index = stride; index < count - 1; index += stride) tryAdd(index);
    return new Set(accepted.map((item) => item.index));
  })();

  return (
    <div className="rounded-xl border border-border bg-bg-canvas/75 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-semibold text-text-primary">
            {TC('chartTitle', { n: count })}
          </span>
          <span className="text-text-muted">{TC('chartHint')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {avgCph > 0 && (
            <span className="mp-pill mp-pill-gold tabular-nums">
              {TC('avgRateBadge', { n: formatChartDecimal(avgCph) })}
            </span>
          )}
          {/* Bar / Line style switcher, matching the fishing trend card */}
          <div role="group" aria-label={TStyle('styleLabel')} className="mp-segmented shrink-0">
            <SegmentedButton
              active={chartStyle === 'bar'}
              data-chart-style="bar"
              data-mp-tooltip={TStyle('styleBar')}
              onClick={() => setChartStyle('bar')}
              className="inline-flex items-center gap-1"
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{TStyle('styleBar')}</span>
            </SegmentedButton>
            <SegmentedButton
              active={chartStyle === 'line'}
              data-chart-style="line"
              data-mp-tooltip={TStyle('styleLine')}
              onClick={() => setChartStyle('line')}
              className="inline-flex items-center gap-1"
            >
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{TStyle('styleLine')}</span>
            </SegmentedButton>
          </div>
        </div>
      </div>

      {/* Live hover / focused readout strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-bg-canvas/75 px-3 py-2 text-xs tabular-nums"
        data-compare-readout="true"
        data-session-id={focusSession?.id ?? ''}
      >
        {focusSession ? (
          <>
            <span className="inline-flex items-center gap-1.5 font-semibold text-text-primary">
              {focusSession.isBestCph && (
                <Crown className="h-3.5 w-3.5 text-[var(--color-gold-text)]" aria-hidden="true" />
              )}
              <span>{focusSession.compactLabel}</span>
              {focusSession.id === sessionAId && (
                <span className="rounded bg-[var(--color-blue-bg)] px-1 text-caption font-extrabold text-[var(--color-blue-text)]">
                  A
                </span>
              )}
              {focusSession.id === sessionBId && (
                <span className="rounded bg-[var(--color-purple-bg)] px-1 text-caption font-extrabold text-[var(--color-purple-text)]">
                  B
                </span>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-text-secondary">
              <strong className="font-bold text-text-primary">
                {focusSession.cph > 0
                  ? TC('rateShort', { n: formatChartDecimal(focusSession.cph) })
                  : '—'}
              </strong>
              {focusSession.catches > 0 && (
                <span>{TC('catchesShort', { n: num(focusSession.catches) })}</span>
              )}
              <span>{modeShort(focusSession.mode)}</span>
            </div>
          </>
        ) : (
          <span className="text-text-muted">{TC('emptySessions')}</span>
        )}
      </div>

      <div
        ref={chartRef}
        className="relative h-[142px] select-none"
        onMouseLeave={() => setHoverId(null)}
      >
        {chartStyle === 'line' ? (
          <>
            <div className="relative h-[112px]" data-compare-chart="line">
              <svg
                viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
                className="h-full w-full overflow-visible"
                role="img"
                aria-label={TC('chartTitle', { n: count })}
              >
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {[0, 0.5, 1].map((ratio) => {
                  const y = PAD_TOP + PLOT_HEIGHT * (1 - ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1={PAD_LEFT}
                        x2={chartWidth - PAD_RIGHT}
                        y1={y}
                        y2={y}
                        className={ratio === 0 ? 'stroke-border-strong' : 'stroke-border'}
                        strokeDasharray={ratio === 0 ? undefined : '3 3'}
                        strokeWidth="1"
                      />
                      <text
                        x={PAD_LEFT - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        className="fill-text-muted text-caption tabular-nums"
                      >
                        {num(maxCph * ratio)}
                      </text>
                    </g>
                  );
                })}

                {averageY !== null && (
                  <line
                    x1={PAD_LEFT}
                    x2={chartWidth - PAD_RIGHT}
                    y1={averageY}
                    y2={averageY}
                    stroke="var(--color-gold)"
                    strokeOpacity="0.85"
                    strokeWidth="1"
                    strokeDasharray="4 3"
                  />
                )}

                {hoveredIndex >= 0 && (
                  <line
                    x1={coords[hoveredIndex].x}
                    x2={coords[hoveredIndex].x}
                    y1={PAD_TOP}
                    y2={baseline}
                    stroke="var(--color-accent)"
                    strokeOpacity="0.35"
                    strokeDasharray="3 3"
                    strokeWidth="1.2"
                  />
                )}

                {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
                {coords.length > 1 && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="var(--color-accent)"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {sessions.map((session, index) => {
                  const { x, y } = coords[index];
                  const isA = session.id === sessionAId;
                  const isB = session.id === sessionBId;
                  const isHovered = session.id === hoverId;
                  const color = isA ? 'var(--color-blue-text)' : isB ? 'var(--color-purple)' : 'var(--color-accent)';
                  return (
                    <g key={session.id}>
                      {(isA || isB || isHovered) && (
                        <circle cx={x} cy={y} r="7" fill={color} fillOpacity="0.2" />
                      )}
                      <circle
                        cx={x}
                        cy={y}
                        r={isHovered ? 4.2 : 2.8}
                        fill={isHovered ? color : 'var(--color-bg-elevated)'}
                        stroke={color}
                        strokeWidth="2"
                      />
                      {session.isBestCph && (
                        <Crown
                          x={x - 6}
                          y={Math.max(0, y - 19)}
                          width={12}
                          height={12}
                          className="text-[var(--color-gold-text)]"
                          aria-hidden="true"
                        />
                      )}
                    </g>
                  );
                })}
              </svg>

              {/* Full-column hover / click / keyboard hit targets */}
              <div
                className="absolute grid"
                style={{
                  top: PAD_TOP,
                  left: PAD_LEFT,
                  right: PAD_RIGHT,
                  height: PLOT_HEIGHT,
                  gridTemplateColumns: gridColumns,
                  columnGap: COLUMN_GAP,
                }}
              >
                {sessions.map((session) => (
                  <button
                    key={session.id}
                    type="button"
                    data-comparison-session={session.id}
                    aria-label={formatSessionOption(session)}
                    data-mp-tooltip={formatSessionOption(session)}
                    onMouseEnter={() => setHoverId(session.id)}
                    onFocus={() => setHoverId(session.id)}
                    onBlur={() => setHoverId(null)}
                    onClick={() => {
                      if (session.id !== sessionAId) onSelectSessionB(session.id);
                    }}
                    className="h-full w-full cursor-pointer rounded-md bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  />
                ))}
              </div>
            </div>

            <div
              className="grid h-[30px] shrink-0 gap-2 pt-1"
              style={{
                gridTemplateColumns: gridColumns,
                paddingLeft: PAD_LEFT,
                paddingRight: PAD_RIGHT,
              }}
            >
              {sessions.map((session, index) => (
                <AxisLabel
                  key={session.id}
                  session={session}
                  isA={session.id === sessionAId}
                  isB={session.id === sessionBId}
                  showVersion={showVersion && !(session.id === sessionAId || session.id === sessionBId)}
                  hidden={!labelIndices.has(index)}
                  compact={compactLabels}
                />
              ))}
            </div>
          </>
        ) : (
          <div className="relative h-full pt-5" data-compare-chart="bar">
            <div
              className="grid h-full items-end gap-2"
              style={{ gridTemplateColumns: gridColumns }}
            >
              {sessions.map((session) => {
                const isA = session.id === sessionAId;
                const isB = session.id === sessionBId;
                const barPct = maxCph > 0 ? (session.cph / maxCph) * 100 : 0;
                const aboveAvg = avgCph > 0 && session.cph >= avgCph;

                return (
                  <button
                    key={session.id}
                    type="button"
                    data-comparison-session={session.id}
                    aria-label={formatSessionOption(session)}
                    data-mp-tooltip={formatSessionOption(session)}
                    onMouseEnter={() => setHoverId(session.id)}
                    onFocus={() => setHoverId(session.id)}
                    onBlur={() => setHoverId(null)}
                    onClick={() => {
                      if (session.id !== sessionAId) onSelectSessionB(session.id);
                    }}
                    className="group flex h-full flex-col items-center justify-end gap-1"
                  >
                    <span
                      className={clsx(
                        'inline-flex items-center gap-1 text-caption font-bold leading-none tabular-nums',
                        isA
                          ? 'text-[var(--color-blue-text)]'
                          : isB
                            ? 'text-[var(--color-purple-text)]'
                            : 'text-text-secondary',
                      )}
                    >
                      {session.isBestCph && (
                        <Crown className="pointer-events-none h-3.5 w-3.5 text-[var(--color-gold-text)]" />
                      )}
                      {session.cph > 0 ? formatChartDecimal(session.cph) : '—'}
                    </span>

                    <div className="relative flex h-[78px] shrink-0 w-full items-end justify-center">
                      <div
                        style={{ height: `${barPct}%` }}
                        className={clsx(
                          'w-full max-w-[36px] rounded-t-lg transition-all duration-200',
                          isA
                            ? 'bg-[var(--color-blue-text)] ring-2 ring-[var(--color-blue-border)]'
                            : isB
                              ? 'bg-purple ring-2 ring-purple/40'
                              : aboveAvg
                                ? 'bg-success/75 group-hover:bg-success'
                                : 'bg-text-muted/35 group-hover:bg-text-muted/60',
                        )}
                      />
                      {avgCph > 0 && (
                        <div
                          className="pointer-events-none absolute -inset-x-1 border-t border-dashed border-gold/80"
                          style={{ bottom: `${(avgCph / maxCph) * 100}%` }}
                        />
                      )}
                    </div>

                    <AxisLabel
                      session={session}
                      isA={isA}
                      isB={isB}
                      showVersion
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
