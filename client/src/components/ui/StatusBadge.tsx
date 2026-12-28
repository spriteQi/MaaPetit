import type { ReactNode } from 'react';
import clsx from 'clsx';

export type StatusTone =
  | 'neutral'
  | 'accent'
  | 'success'
  | 'warning'
  | 'danger'
  | 'gold'
  | 'purple'
  | 'radiant';

export interface StatusBadgeProps {
  children: ReactNode;
  tone?: StatusTone;
  dot?: boolean;
  icon?: ReactNode;
  tooltip?: string;
  className?: string;
}

/** Compact read-only status for headers and toolbars. Never used as an action button. */
export function StatusBadge({
  children,
  tone = 'neutral',
  dot = false,
  icon,
  tooltip,
  className,
}: StatusBadgeProps) {
  return (
    <span
      className={clsx('mp-status-badge', `mp-status-${tone}`, className)}
      data-mp-tooltip={tooltip}
    >
      {dot && <span className="mp-status-dot" aria-hidden="true" />}
      {icon}
      <span>{children}</span>
    </span>
  );
}

export interface ProgressSummaryProps {
  label?: string;
  current: number;
  total: number;
  tone?: 'accent' | 'success';
  showBar?: boolean;
  tooltip?: string;
  className?: string;
}

/** Lightweight numeric progress used beside handbook titles and in compact toolbars. */
export function ProgressSummary({
  label,
  current,
  total,
  tone = 'accent',
  showBar = true,
  tooltip,
  className,
}: ProgressSummaryProps) {
  const safeTotal = Math.max(1, total);
  const pct = Math.max(0, Math.min(100, Math.round((current / safeTotal) * 100)));
  return (
    <span
      className={clsx('mp-progress-summary', className)}
      aria-label={`${label ? `${label} ` : ''}${current}/${total}`}
      data-mp-tooltip={tooltip}
    >
      {label && <span className="mp-progress-summary-label">{label}</span>}
      <span className="mp-progress-summary-value">
        {current}
        <span className="mp-progress-summary-total">/{total}</span>
      </span>
      {showBar && (
        <span className="mp-progress-summary-track" aria-hidden="true">
          <span
            className={clsx('mp-progress-summary-fill', tone === 'success' && 'is-success')}
            style={{ width: `${pct}%` }}
          />
        </span>
      )}
    </span>
  );
}
