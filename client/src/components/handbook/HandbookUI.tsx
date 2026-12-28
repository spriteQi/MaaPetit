import { useTabEntry } from '@/components/ui/useTabEntry';
import { SearchInput } from '@/components/ui/SearchInput';
import { DisclosureChevron } from '@/components/ui/Disclosure';
import { SegmentedButton } from '../ui/Segmented';
import { PageFrame, PageHeader } from '@/components/ui/PageFrame';
import { useEffect, useId, useRef, type ReactNode, type Ref } from 'react';
import { ArrowLeft, Grid2X2, List, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { ModalPortal, useModalFocusTrap } from '../ui/Modal';
import { CollectIcon } from './CollectIcon';
import { ProgressSummary } from '../ui/StatusBadge';
import { HandbookItemIcon } from './HandbookItemIcon';

export type HandbookLayout = 'grid' | 'list';
export type ProgressFilter = 'all' | 'missing' | 'owned';

export const handbookControl = 'mp-btn mp-btn-sm';
export const handbookSelected = 'mp-btn-selected text-choice';
export const handbookGrid = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

export function WorkbenchBackPill({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onClick} className="mp-dex-crumb">
      <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
      <span>{t('handbook.backTo', { label })}</span>
    </button>
  );
}

export function WorkbenchNavigationBack({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const label = t('handbook.backToPreviousWorkbench');
  return (
    <button
      type="button"
      onClick={onBack}
      className={clsx(handbookControl, 'inline-flex shrink-0 items-center gap-1.5 px-2')}
      aria-label={label}
      data-mp-tooltip={label}
    >
      <ArrowLeft className="h-4 w-4" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

export function HandbookProgressPill({
  label,
  current,
  total,
  tone = 'accent',
  onClick,
  expanded,
}: {
  label: string;
  current: number;
  total: number;
  tone?: 'accent' | 'ok';
  /** 传入时渲染成按钮（例如点开收集明细），expanded 表示明细是否展开 */
  onClick?: () => void;
  expanded?: boolean;
}) {
  const summary = (
    <ProgressSummary
      label={label}
      current={current}
      total={total}
      tone={tone === 'ok' || current >= total ? 'success' : 'accent'}
    />
  );
  if (!onClick) return summary;
  return (
    <button
      type="button"
      className="mp-btn mp-btn-sm mp-btn-ghost"
      aria-expanded={expanded}
      onClick={onClick}
    >
      {summary}
      <DisclosureChevron expanded={Boolean(expanded)} />
    </button>
  );
}

export function HandbookModal({
  open,
  onClose,
  onBack,
  navigationBack,
  title,
  children,
  saveFailed,
  variant = 'modal',
  navigation,
  context,
  actions,
  backBanner,
  tabKey,
  noBodyPadding = false,
}: {
  open: boolean;
  onClose: () => void;
  onBack?: () => void;
  navigationBack?: () => void;
  title: string;
  children: ReactNode;
  saveFailed?: boolean;
  variant?: 'modal' | 'page';
  navigation?: ReactNode;
  context?: ReactNode;
  actions?: ReactNode;
  backBanner?: ReactNode;
  tabKey?: string;
  noBodyPadding?: boolean;
}) {
  const { t } = useTranslation();
  const tabBody = useTabEntry(tabKey);
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const isPage = variant === 'page';

  useModalFocusTrap({
    active: open && !isPage,
    containerRef: dialog,
    onEscape: onBack ?? navigationBack ?? onClose,
  });
  if (!open) return null;

  if (isPage) {
    return (
      <PageFrame>
        <PageHeader
          title={title}
          backBanner={backBanner}
          navigation={navigation}
          context={context}
          actions={actions}
        />
        {saveFailed && (
          <p
            role="alert"
            className="shrink-0 border-b border-warning/30 bg-warning/10 px-3 md:px-6 py-2 text-xs text-text-primary"
          >
            {t('common.workbenchSaveFailed')}
          </p>
        )}
        <div
          ref={tabBody}
          className={clsx(
            'grow shrink-0 flex flex-col',
            !noBodyPadding && 'px-3 py-3 md:px-6 md:py-5',
          )}
        >
          {children}
        </div>
      </PageFrame>
    );
  }

  return (
    <ModalPortal>
      <div
        data-mp-blocking-modal="true"
        className="fixed inset-x-0 bottom-0 top-[var(--mp-titlebar-height,0px)] z-[130] grid place-items-center p-4 sm:p-6"
        style={{ backgroundColor: 'var(--color-backdrop, rgba(15, 23, 42, 0.36))' }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={dialog}
          role="dialog"
          data-mp-expand=""
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="mxu-overlay-surface flex max-h-[92vh] w-full max-w-6xl min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-bg-elevated text-text-primary shadow-[var(--mp-shadow-dialog)] outline-none"
        >
          <header className="flex items-center justify-between gap-3 border-b border-border p-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              {navigationBack && <WorkbenchNavigationBack onBack={navigationBack} />}
              <h2 id={titleId} className="min-w-0 text-choice text-title font-semibold">
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className={handbookControl}
              aria-label={t('handbook.close')}
            >
              <X size={18} />
            </button>
          </header>
          {saveFailed && (
            <p
              role="alert"
              className="border-b border-warning/30 bg-warning/10 px-6 py-2 text-sm text-text-primary"
            >
              {t('common.workbenchSaveFailed')}
            </p>
          )}
          <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
            {onBack && <HandbookBack onBack={onBack} />}
            {children}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

export function HandbookBack({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => back.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <button
      ref={back}
      type="button"
      className={clsx(handbookControl, 'mb-4 inline-flex items-center gap-2')}
      onClick={onBack}
    >
      <ArrowLeft size={16} /> {t('handbook.back')}
    </button>
  );
}

/** Keep filter groups on one line and use the shared mouse-wheel handler. */
export function HandbookFilterRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      data-tab-wheel-scroll="true"
      className={clsx(
        'flex min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function HandbookSearch({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (query: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = placeholder ?? t('handbook.search');
  return (
    <SearchInput
      value={value}
      onChange={onChange}
      placeholder={label}
      className={clsx('min-w-[180px] flex-1 max-w-[280px]', className)}
    />
  );
}

export function HandbookChoice<T extends string>({
  value,
  options,
  onChange,
  label,
  ref,
}: {
  ref?: Ref<HTMLDivElement>;
  value: T;
  options: ReadonlyArray<{ id: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div ref={ref} role="group" aria-label={label} className="mp-segmented">
      {options.map((option) => (
        <SegmentedButton
          key={option.id}
          onClick={() => onChange(option.id)}
          active={option.id === value}
        >
          {option.label}
        </SegmentedButton>
      ))}
    </div>
  );
}

/**
 * 网格/列表切换，只显示图标。别的视图（星海的地图、生物的游戏图鉴）用 `leading` 放在前面或
 * `children` 放在后面，也只放图标（`HandbookViewButton`）。
 */
export function HandbookLayoutToggle({
  value,
  onChange,
  leading,
  children,
}: {
  value: HandbookLayout | null;
  leading?: ReactNode;
  children?: ReactNode;
  onChange: (layout: HandbookLayout) => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t('handbook.layout')} className="mp-segmented">
      {leading}
      {(
        [
          ['grid', Grid2X2],
          ['list', List],
        ] as const
      ).map(([mode, Icon]) => (
        <HandbookViewButton key={mode} label={t(`handbook.${mode}`)} active={value === mode} onClick={() => onChange(mode)}>
          <Icon size={14} />
        </HandbookViewButton>
      ))}
      {children}
    </div>
  );
}

/** 视图切换里的一个只有图标的按钮，名字放在无障碍标签和悬停提示里 */
export function HandbookViewButton({ label, active, onClick, children }: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SegmentedButton aria-label={label} data-mp-tooltip={label} active={active} className="!px-2" onClick={onClick}>
      {children}
    </SegmentedButton>
  );
}

export function HandbookCard({
  name,
  icon,
  subtitle,
  badge,
  layout = 'grid',
  onOpen,
  mark,
}: {
  name: string;
  icon: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  layout?: HandbookLayout;
  onOpen: () => void;
  mark?: { checked: boolean; label: string; onToggle: () => void };
}) {
  const iconBox = clsx(
    'shrink-0 grid place-items-center rounded-md bg-bg-panel border border-border/60 overflow-hidden',
    layout === 'grid' ? 'w-12 h-12' : 'w-10 h-10',
  );
  const iconImage = <HandbookItemIcon name={icon} size={layout === 'grid' ? 42 : 34} rounded />;
  return (
    <article className="relative min-w-0 mp-surface hover:border-border-strong transition-colors flex items-center">
      {/* 有收集状态的卡片：图标亮着是已收集，点图标切换 */}
      {mark && (
        <CollectIcon {...mark} className={clsx(iconBox, 'ml-3.5')}>
          {iconImage}
        </CollectIcon>
      )}
      <button
        type="button"
        onClick={onOpen}
        className={clsx(
          'flex w-full min-w-0 items-center gap-3 rounded-md text-left',
          layout === 'grid' ? 'p-3.5' : 'px-3.5 py-2.5',
          mark && '!pl-3',
        )}
      >
        {!mark && <span className={iconBox}>{iconImage}</span>}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="break-words text-sm font-semibold text-text-primary leading-5">
              {name}
            </span>
            {badge && (
              <span className="mp-pill mp-pill-neutral border-accent/35 text-text-primary">
                {badge}
              </span>
            )}
          </span>
          {subtitle && (
            <span className="break-words text-xs text-text-secondary leading-4">{subtitle}</span>
          )}
        </span>
      </button>
    </article>
  );
}

export function HandbookSection({
  title,
  children,
  id,
}: {
  title: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section
      id={id}
      className="min-w-0 space-y-3 mp-surface p-4"
    >
      <h3 className="text-sm font-semibold text-text-primary">{title}</h3>
      {children}
    </section>
  );
}

export function HandbookHero({
  name,
  icon,
  caption,
  tone = 'accent',
  children,
}: {
  name: string;
  icon: string;
  caption?: string;
  tone?: 'accent' | 'success' | 'warning';
  children?: ReactNode;
}) {
  return (
    <section
      className={clsx(
        'flex flex-wrap items-center gap-4 mp-surface p-4',
        {
          accent: 'border-border',
          success: 'border-success/35',
          warning: 'border-warning/35',
        }[tone],
      )}
    >
      <HandbookItemIcon name={icon} size={80} rounded />
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="break-words text-xl font-bold text-text-primary">{name}</h3>
        {caption && <p className="text-xs text-text-secondary">{caption}</p>}
        {children}
      </div>
    </section>
  );
}

export function HandbookLink({
  icon,
  children,
  onClick,
  active = false,
}: {
  icon?: string;
  children: ReactNode;
  onClick?: () => void;
  active?: boolean;
}) {
  const content = (
    <>
      {icon && <HandbookItemIcon name={icon} size={28} />}
      <span className="min-w-0">{children}</span>
    </>
  );
  const className = clsx(
    handbookControl,
    'inline-flex min-w-0 max-w-full items-center gap-2 [overflow-wrap:anywhere] text-left',
    active && handbookSelected,
  );
  return onClick ? (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  ) : (
    <span className={className}>{content}</span>
  );
}
