import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useMenuNavigation } from './useMenuNavigation';
import clsx from 'clsx';
import { Check, ChevronDown, MoreHorizontal, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { SelectionIndicator } from './SelectionIndicator';
import { findNextEnabledOptionIndex, useDropdownPosition } from './SelectDropdown';
import { computeTabRailWheelScrollDelta } from '@/utils/tabBarWheelScroll';
import {
  computeTabRailScrollLeftForItem,
  resolveTabRailWheelTarget,
} from './tabRailScroll';

export type TabRailMode = 'readonly' | 'editable';

export interface TabRailCloseState {
  /** Whether the close button is currently available. */
  canClose: boolean;
  /** Whether the tab can visually reserve room for a close affordance. */
  isClosable?: boolean;
  isClosing?: boolean;
  isCloseVisible?: boolean;
  isCloseArmed?: boolean;
}

export interface TabRailItem<T extends string> {
  id: T;
  content: ReactNode;
  ariaLabel?: string;
  domId?: string;
  controls?: string;
  disabled?: boolean;
  title?: string;
  isRunning?: boolean;
  close?: TabRailCloseState;
}

export interface TabRailEditingState<T extends string> {
  id: T;
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

export interface TabRailEditableOptions<T extends string> {
  editing: TabRailEditingState<T> | null;
  closeLabel: string;
  renameHint?: string;
  onStartEdit?: (id: T) => void;
  onClose?: (id: T) => void;
  onContextMenu?: (id: T, event: ReactMouseEvent<HTMLElement>) => void;
  onPointerEnter?: (id: T) => void;
  onPointerLeave?: (id: T) => void;
  onPointerDown?: (id: T) => void;
}

export interface TabRailProps<T extends string> {
  mode?: TabRailMode;
  items: readonly TabRailItem<T>[];
  activeId: T | null;
  onSelect: (id: T) => void;
  ariaLabel: string;
  className?: string;
  showEdgeFades?: boolean;
  layoutKey?: string;
  /** Increment to reveal the current tab again even when the active id did not change. */
  revealToken?: number;
  trailing?: ReactNode;
  editable?: TabRailEditableOptions<T>;
  onOverflowChange?: (overflow: boolean) => void;
  /**
   * How narrow page-navigation rails handle overflow.
   * Scroll keeps every tab in the rail; menu keeps a prefix visible and puts the rest in a menu.
   * Editable flow rails always scroll so rename/close controls stay in place.
   */
  overflowMode?: 'scroll' | 'menu';
  overflowLabel?: string;
  /** Optional test id for the rendered tab list. */
  testId?: string;
}

const isClosingItem = <T extends string>(item: TabRailItem<T>) => Boolean(item.close?.isClosing);
const isDisabledItem = <T extends string>(item: TabRailItem<T>) =>
  Boolean(item.disabled || isClosingItem(item));

export interface TabRailLayoutInput {
  tabWidths: readonly number[];
  availableWidth: number;
  compactTriggerWidth: number;
  activeTriggerWidth?: number;
  activeIndex: number;
  gap?: number;
  railPadding?: number;
}

export interface TabRailLayoutResult {
  visibleCount: number;
  hasOverflow: boolean;
  activeInOverflow: boolean;
}

/**
 * Pure Priority+ overflow calculator used by the shared menu-style TabRail.
 * It keeps an unclipped prefix of tabs and moves the remainder into an overflow menu.
 */
export function computeVisibleTabCount({
  tabWidths,
  availableWidth,
  compactTriggerWidth,
  activeTriggerWidth,
  activeIndex,
  gap = 4,
  railPadding = 12,
}: TabRailLayoutInput): TabRailLayoutResult {
  const count = tabWidths.length;
  if (count === 0 || availableWidth <= 0) {
    return { visibleCount: count, hasOverflow: false, activeInOverflow: false };
  }

  let allWidth = railPadding + gap * Math.max(0, count - 1);
  for (let i = 0; i < count; i++) allWidth += tabWidths[i];
  if (allWidth <= availableWidth) {
    return { visibleCount: count, hasOverflow: false, activeInOverflow: false };
  }

  const fitWithTrigger = (triggerWidth: number): number => {
    const budget = availableWidth - railPadding - triggerWidth;
    if (budget <= 0) return 0;
    let used = 0;
    let visible = 0;
    for (let i = 0; i < count; i++) {
      const needed = used + tabWidths[i] + gap;
      if (needed <= budget) {
        used = needed;
        visible++;
      } else {
        break;
      }
    }
    return visible;
  };

  const compactCount = fitWithTrigger(compactTriggerWidth);
  if (activeIndex < 0 || activeIndex < compactCount) {
    return { visibleCount: compactCount, hasOverflow: true, activeInOverflow: false };
  }

  const activeCount = fitWithTrigger(
    Math.max(compactTriggerWidth, activeTriggerWidth ?? compactTriggerWidth),
  );
  return { visibleCount: activeCount, hasOverflow: true, activeInOverflow: true };
}

const RAIL_MENU_GAP = 4;
// 4px left + 4px right padding + 2px borders + 2px subpixel safety cushion.
const RAIL_MENU_CHROME_PX = 12;

/** Read-only page navigation that keeps a visible prefix and collapses the rest into a menu. */
function MenuTabRail<T extends string>(props: TabRailProps<T>) {
  const {
    items,
    activeId,
    onSelect,
    ariaLabel,
    className,
    overflowLabel = 'More',
    testId,
    trailing,
    onOverflowChange,
  } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabProbeRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const triggerProbeRef = useRef<HTMLSpanElement>(null);
  const activeTriggerProbeRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const [menuOpen, setMenuOpen] = useState(false);
  const [layout, setLayout] = useState<TabRailLayoutResult>(() => ({
    visibleCount: items.length,
    hasOverflow: false,
    activeInOverflow: false,
  }));

  const activeIndex = useMemo(
    () => items.findIndex((item) => item.id === activeId),
    [items, activeId],
  );
  const activeTab = activeIndex >= 0 ? items[activeIndex] : undefined;
  const activeTriggerLabel = activeTab && (
    <span className="mp-rail-trigger-label">
      {typeof activeTab.content === 'string' ? <span>{activeTab.content}</span> : activeTab.content}
    </span>
  );

  const measure = useCallback(() => {
    tabProbeRefs.current.length = items.length;
    const container = containerRef.current;
    if (!container) return;
    const availableWidth = Math.floor(container.clientWidth);
    if (availableWidth <= 0) return;

    const tabWidths = items.map((_, index) => {
      const element = tabProbeRefs.current[index];
      return element ? Math.ceil(element.getBoundingClientRect().width) : 0;
    });
    if (tabWidths.some((width) => width <= 0)) return;

    const compactTriggerWidth = triggerProbeRef.current
      ? Math.ceil(triggerProbeRef.current.getBoundingClientRect().width)
      : 60;
    const activeTriggerWidth = activeTriggerProbeRef.current
      ? Math.ceil(activeTriggerProbeRef.current.getBoundingClientRect().width)
      : compactTriggerWidth;

    const next = computeVisibleTabCount({
      tabWidths,
      availableWidth,
      compactTriggerWidth,
      activeTriggerWidth: Math.max(compactTriggerWidth, activeTriggerWidth),
      activeIndex,
      gap: RAIL_MENU_GAP,
      railPadding: RAIL_MENU_CHROME_PX,
    });

    setLayout((previous) =>
      previous.visibleCount === next.visibleCount &&
      previous.hasOverflow === next.hasOverflow &&
      previous.activeInOverflow === next.activeInOverflow
        ? previous
        : next,
    );
  }, [items, activeIndex]);

  useEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(container);
    let active = true;
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready) {
      void fonts.ready.then(() => {
        if (active) measure();
      });
    }
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [measure]);

  const visibleCount = Math.min(layout.visibleCount, items.length);
  const visibleTabs = items.slice(0, visibleCount);
  const overflowTabs = items.slice(visibleCount);
  const hasOverflow = overflowTabs.length > 0;
  const activeInOverflow = hasOverflow && activeIndex >= visibleCount;
  const tabStop = visibleTabs[activeIndex] && !visibleTabs[activeIndex].disabled
    ? activeIndex
    : visibleTabs.findIndex(item => !item.disabled);

  useEffect(() => {
    onOverflowChange?.(hasOverflow);
  }, [hasOverflow, onOverflowChange]);

  useEffect(() => {
    if (!hasOverflow && menuOpen) setMenuOpen(false);
  }, [hasOverflow, menuOpen]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
  }, []);
  const { position, hasWallpaper, portalZClass } = useDropdownPosition({
    open: menuOpen,
    triggerRef,
    menuRef,
    onClose: closeMenu,
    minWidth: 210,
    maxMenuHeight: 360,
    align: 'end',
  });

  const handleMenuKeyDown = useMenuNavigation(menuOpen && !!position, menuRef, triggerRef, closeMenu);

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    if (visibleTabs.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = currentIndex + 1 < visibleTabs.length ? currentIndex + 1 : 0;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = visibleTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' || event.key === 'End' ? -1 : 1;
    const index = findNextEnabledOptionIndex(visibleTabs, nextIndex, step);
    const target = visibleTabs[index];
    if (!target) return;
    if (target.id !== activeId) onSelect(target.id);
    tabRefs.current[index]?.focus();
  };

  return (
    <div ref={containerRef} className="relative flex min-w-0 flex-1 items-center">
      <div
        aria-hidden="true"
        className="pointer-events-none invisible fixed -top-[9999px] -left-[9999px] inline-flex items-center gap-1 whitespace-nowrap"
      >
        {items.map((item, index) => (
          <span
            key={item.id}
            ref={(element) => {
              tabProbeRefs.current[index] = element;
            }}
            className="mp-rail-tab font-semibold"
          >
            {item.content}
          </span>
        ))}
        <span ref={triggerProbeRef} className="mp-rail-tab !px-2.5 gap-1 font-semibold">
          <MoreHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums text-xs">+{items.length}</span>
          <ChevronDown className="w-3 h-3 shrink-0" />
        </span>
        {activeTab && (
          <span ref={activeTriggerProbeRef} className="mp-rail-tab !px-2.5 gap-1.5 font-semibold">
            {activeTriggerLabel}
            <ChevronDown className="w-3 h-3 shrink-0" />
          </span>
        )}
      </div>

      <div
        ref={railRef}
        className={clsx('mp-rail mp-has-selection-indicator min-w-0', className)}
      >
        <SelectionIndicator
          containerRef={railRef}
          activeKey={activeId ?? ''}
          variant="segmented"
          layoutKey={`${visibleCount}:${activeInOverflow ? activeId ?? '' : ''}`}
        />
        <div
          role="tablist"
          aria-label={ariaLabel}
          data-testid={testId}
          className="inline-flex min-w-0 items-center gap-1"
        >
          {visibleTabs.map((item, index) => {
            const selected = item.id === activeId;
            return (
              <button
                key={item.id}
                ref={(button) => { tabRefs.current[index] = button; }}
                type="button"
                id={item.domId}
                role="tab"
                aria-selected={selected}
                aria-controls={item.controls}
                aria-label={item.ariaLabel}
                disabled={item.disabled}
                tabIndex={index === tabStop ? 0 : -1}
                data-selection-key={item.id}
                data-mp-tab-id={item.id}
                data-mp-tooltip={item.title}
                className={clsx('mp-rail-tab relative z-[1]', selected && 'is-active')}
                onClick={() => onSelect(item.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {item.content}
              </button>
            );
          })}
        </div>
        {hasOverflow && (
          <button
            ref={triggerRef}
            type="button"
            data-testid={testId ? `${testId}-overflow-trigger` : undefined}
            data-selection-key={activeInOverflow ? activeId ?? undefined : undefined}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            aria-label={
              activeInOverflow && activeTab
                ? `${activeTab.ariaLabel ?? activeTab.title ?? activeTab.id} · ${overflowLabel}`
                : overflowLabel
            }
            data-mp-tooltip={overflowLabel}
            // Keep the overflow trigger in the tab order even when the active tab is visible;
            // otherwise keyboard users could never reach tabs collapsed into the menu.
            tabIndex={0}
            onKeyDown={(event) => handleTabKeyDown(event, visibleCount)}
            className={clsx(
              'mp-rail-tab relative z-[1] !px-2.5',
              activeInOverflow ? 'is-active gap-1.5 min-w-0 !shrink' : 'gap-1',
            )}
            onClick={() => {
              setMenuOpen((open) => !open);
            }}
          >
            {activeInOverflow && activeTab ? (
              <>
                {activeTriggerLabel}
                <ChevronDown className="w-3 h-3 shrink-0" />
              </>
            ) : (
              <>
                <MoreHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="tabular-nums text-xs">+{overflowTabs.length}</span>
                <ChevronDown
                  className={clsx(
                    'w-3 h-3 shrink-0 transition-transform duration-150',
                    menuOpen && 'rotate-180',
                  )}
                />
              </>
            )}
          </button>
        )}
        {trailing}
      </div>

      {position &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const menuContent = (
              <div
                ref={menuRef}
                id={menuId}
                role="menu"
                tabIndex={-1}
                inert={!menuOpen}
                aria-hidden={!menuOpen}
                data-mp-select-menu="true"
                aria-label={overflowLabel}
                onKeyDown={handleMenuKeyDown}
                style={{
                  position: 'fixed',
                  top: position.top,
                  bottom: position.bottom,
                  left: position.left,
                  minWidth: position.width,
                  maxHeight: position.maxHeight,
                  transformOrigin: position.bottom != null ? 'bottom' : 'top',
                }}
                className={clsx(
          'mxu-overlay-surface overflow-y-auto rounded-panel border border-border-strong bg-bg-elevated p-1 shadow-[var(--mp-shadow-popover)]',
                  portalZClass,
                )}
              >
                {overflowTabs.map((item) => {
                  const selected = item.id === activeId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitemradio"
                      tabIndex={-1}
                      aria-checked={selected}
                      disabled={item.disabled}
                      className={clsx(
                  'w-full flex items-center justify-between gap-2.5 rounded-md px-2.5 py-2 text-left text-reading transition-colors',
                        selected
                          ? 'bg-[var(--mp-accent-soft)] text-accent font-semibold'
                          : 'text-text-primary hover:bg-bg-hover font-medium',
                      )}
                      onClick={() => {
                        onSelect(item.id);
                        setMenuOpen(false);
                        triggerRef.current?.focus();
                      }}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        {item.content}
                      </span>
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        {selected && <Check className="w-3.5 h-3.5 text-accent" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
            return hasWallpaper ? <div className="has-background-image">{menuContent}</div> : menuContent;
          })(),
          document.body,
        )}
    </div>
  );
}

/**
 * Shared horizontal tab rail:
 * - The mouse wheel scrolls the rail itself and never changes the active tab.
 * - Selection is controlled and animated with SelectionIndicator.
 * - Editable rails add renaming and close controls to the same tabs.
 * - Page-owned business actions stay in callbacks; the rail owns only display/interaction state.
 */
export function TabRail<T extends string>({
  ...props
}: TabRailProps<T>) {
  if (props.overflowMode === 'menu' && props.mode !== 'editable') {
    return <MenuTabRail {...props} />;
  }
  return <ScrollTabRail {...props} />;
}

function ScrollTabRail<T extends string>({
  mode = 'readonly',
  items,
  activeId,
  onSelect,
  ariaLabel,
  className,
  showEdgeFades = false,
  layoutKey,
  revealToken = 0,
  trailing,
  editable,
  onOverflowChange,
}: TabRailProps<T>) {
  const isEditable = mode === 'editable' && editable !== undefined;
  const scrollRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<T, HTMLElement>());
  const scrollTargetRef = useRef<number | null>(null);
  const scrollPositionRef = useRef<number | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const lastFrameRef = useRef(0);
  const overflowRef = useRef(false);
  const edgesRef = useRef({ left: false, right: false });
  const [overflow, setOverflow] = useState(false);
  const [edges, setEdges] = useState({ left: false, right: false });
  const interfaceMotionEnabled = useAppStore((state) => state.interfaceMotionEnabled);

  const updateOverflow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nextOverflow = el.scrollWidth > el.clientWidth + 4;
    const nextLeft = nextOverflow && el.scrollLeft > 4;
    const nextRight = nextOverflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    if (nextOverflow !== overflowRef.current) {
      overflowRef.current = nextOverflow;
      setOverflow(nextOverflow);
    }
    if (nextLeft !== edgesRef.current.left || nextRight !== edgesRef.current.right) {
      edgesRef.current = { left: nextLeft, right: nextRight };
      setEdges({ left: nextLeft, right: nextRight });
    }
  }, []);

  useEffect(() => {
    onOverflowChange?.(overflow);
  }, [overflow, onOverflowChange]);

  const stopScrollAnimation = useCallback(() => {
    if (animationFrameRef.current !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(animationFrameRef.current);
      }
      animationFrameRef.current = null;
    }
    scrollTargetRef.current = null;
    scrollPositionRef.current = null;
    lastFrameRef.current = 0;
  }, []);

  const animateScrollTo = useCallback(
    (rawTarget: number, immediate = false) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const target = Math.max(0, Math.min(maxScroll, rawTarget));
      const shouldAnimate =
        interfaceMotionEnabled &&
        typeof window !== 'undefined' &&
        (typeof window.matchMedia !== 'function' ||
          !window.matchMedia('(prefers-reduced-motion: reduce)').matches);

      if (
        immediate ||
        !shouldAnimate ||
        typeof requestAnimationFrame !== 'function'
      ) {
        stopScrollAnimation();
        if (Math.abs(el.scrollLeft - target) > 0.5) {
          el.scrollLeft = target;
        }
        updateOverflow();
        return;
      }

      scrollTargetRef.current = target;
      if (animationFrameRef.current !== null) return;
      scrollPositionRef.current = el.scrollLeft;

      const tick = (timestamp: number) => {
        const node = scrollRef.current;
        if (!node || scrollTargetRef.current === null) {
          animationFrameRef.current = null;
          scrollTargetRef.current = null;
          scrollPositionRef.current = null;
          return;
        }
        const maxNow = Math.max(0, node.scrollWidth - node.clientWidth);
        const goal = Math.max(0, Math.min(maxNow, scrollTargetRef.current));
        const current = scrollPositionRef.current ?? node.scrollLeft;
        const diff = goal - current;
        if (Math.abs(diff) < 0.5) {
          node.scrollLeft = goal;
          scrollPositionRef.current = null;
          scrollTargetRef.current = null;
          animationFrameRef.current = null;
          lastFrameRef.current = 0;
          updateOverflow();
          return;
        }
        if (lastFrameRef.current === 0) lastFrameRef.current = timestamp;
        const elapsed = Math.max(0, Math.min(64, timestamp - lastFrameRef.current));
        lastFrameRef.current = timestamp;
        const alpha = 1 - Math.exp(-Math.max(elapsed || 16, 1) / 95);
        const next = current + diff * alpha;
        scrollPositionRef.current = next;
        node.scrollLeft = next;
        updateOverflow();
        animationFrameRef.current = requestAnimationFrame(tick);
      };

      animationFrameRef.current = requestAnimationFrame(tick);
    },
    [interfaceMotionEnabled, stopScrollAnimation, updateOverflow],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        stopScrollAnimation();
        return;
      }
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 1) return;
      const delta = computeTabRailWheelScrollDelta(event.deltaX, event.deltaY, event.deltaMode);
      if (delta === 0) {
        if (event.deltaX !== 0) stopScrollAnimation();
        return;
      }
      // Keep vertical wheel input on the overflowing rail even at either edge.
      event.preventDefault();
      const baseTarget = scrollTargetRef.current ?? el.scrollLeft;
      const nextTarget = resolveTabRailWheelTarget(baseTarget, delta, maxScroll);
      if (nextTarget === null) return;
      animateScrollTo(nextTarget);
    };

    const cancelOnUserScroll = () => stopScrollAnimation();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', cancelOnUserScroll, { passive: true });
    el.addEventListener('pointerdown', cancelOnUserScroll);

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', cancelOnUserScroll);
      el.removeEventListener('pointerdown', cancelOnUserScroll);
    };
  }, [animateScrollTo, stopScrollAnimation]);

  const itemIdSignature = items.map((item) => item.id).join('\u0001');

  useEffect(() => {
    updateOverflow();
    const el = scrollRef.current;
    if (!el) return;
    const frame =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(updateOverflow)
        : null;
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (frame !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(frame);
        }
      };
    }
    const observer = new ResizeObserver(updateOverflow);
    observer.observe(el);
    itemRefs.current.forEach((node) => observer.observe(node));
    return () => {
      if (frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frame);
      }
      observer.disconnect();
    };
  }, [itemIdSignature, updateOverflow]);

  useEffect(() => {
    if (activeId === null) return;
    const frame =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
            const el = scrollRef.current;
            const item = itemRefs.current.get(activeId);
            if (
              !el ||
              !item ||
              typeof el.getBoundingClientRect !== 'function' ||
              typeof item.getBoundingClientRect !== 'function'
            ) return;
            const elRect = el.getBoundingClientRect();
            const itemRect = item.getBoundingClientRect();
            const nextScrollLeft = computeTabRailScrollLeftForItem({
              scrollLeft: el.scrollLeft,
              clientWidth: el.clientWidth,
              scrollWidth: el.scrollWidth,
              itemLeft: el.scrollLeft + (itemRect.left - elRect.left),
              itemWidth: itemRect.width,
            });
            if (Math.abs(nextScrollLeft - el.scrollLeft) > 0.5) {
              animateScrollTo(nextScrollLeft);
            }
          })
        : null;
    return () => {
      if (frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frame);
      }
    };
  }, [activeId, itemIdSignature, layoutKey, overflow, revealToken, animateScrollTo]);

  useEffect(() => stopScrollAnimation, [stopScrollAnimation]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>, currentId: T) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target !== event.currentTarget) return;
      if (event.key === 'F2' && editable?.onStartEdit && !editable.editing) {
        const item = items.find((it) => it.id === currentId);
        if (item && !isDisabledItem(item)) {
          event.preventDefault();
          editable.onStartEdit(currentId);
        }
        return;
      }
      if (isEditable && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        const currentItem = items.find((item) => item.id === currentId);
        if (
          currentItem &&
          !isDisabledItem(currentItem) &&
          editable?.editing?.id !== currentItem.id
        ) {
          onSelect(currentItem.id);
        }
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();

      const currentIndex = items.findIndex((item) => item.id === currentId);
      const step: 1 | -1 = event.key === 'ArrowLeft' ? -1 : 1;
      const startIndex =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : currentIndex + step;
      const keyboardItems = items.map((item) => ({ disabled: isDisabledItem(item) }));
      const nextIndex =
        event.key === 'Home'
          ? findNextEnabledOptionIndex(keyboardItems, 0, 1)
          : event.key === 'End'
            ? findNextEnabledOptionIndex(keyboardItems, keyboardItems.length - 1, -1)
            : findNextEnabledOptionIndex(keyboardItems, startIndex, step);
      if (nextIndex < 0) return;
      const nextItem = items[nextIndex];
      if (!nextItem) return;
      if (nextItem.id !== activeId) onSelect(nextItem.id);
      itemRefs.current.get(nextItem.id)?.focus();
    },
    [activeId, editable, isEditable, items, onSelect],
  );

  const selectItem = (item: TabRailItem<T>) => {
    if (isDisabledItem(item)) return;
    if (isEditable && editable?.editing?.id === item.id) return;
    onSelect(item.id);
  };

  const activeFocusableItem = items.find(
    (item) => item.id === activeId && !isDisabledItem(item),
  );
  const focusableItemId =
    activeFocusableItem?.id ?? items.find((item) => !isDisabledItem(item))?.id ?? null;

  return (
    <div className={clsx('mp-rail min-w-0', className)} data-mp-tab-rail="">
      <div className="relative min-w-0 flex-1 overflow-hidden flex items-center">
        <div
          ref={scrollRef}
          role="tablist"
          aria-label={ariaLabel}
          className="relative mp-rail-scroll mp-has-selection-indicator"
          onScroll={updateOverflow}
        >
          <SelectionIndicator
            containerRef={scrollRef}
            activeKey={activeId ?? ''}
            variant="segmented"
            layoutKey={layoutKey}
          />
          {items.map((item) => {
            const active = item.id === activeId;
            const editing = isEditable && editable?.editing?.id === item.id;
            const editingState = editing && editable ? editable.editing : null;
            const close = item.close;
            const showClose = Boolean(isEditable && close?.canClose && !editing);
            const hasCloseLayout = Boolean(
              isEditable &&
                !editing &&
                ((close?.isClosable ?? close?.canClose) || close?.isClosing),
            );
            const setItemRef = (node: HTMLElement | null) => {
              if (node) itemRefs.current.set(item.id, node);
              else itemRefs.current.delete(item.id);
            };

            if (isEditable) {
              return (
                <div
                  key={item.id}
                  ref={setItemRef}
                  id={item.domId}
                  role="tab"
                  aria-selected={active}
                  aria-controls={item.controls}
                  aria-label={item.ariaLabel}
                  aria-disabled={item.disabled || undefined}
                  tabIndex={item.id === focusableItemId ? 0 : -1}
                  data-selection-key={item.id}
                  data-mp-tab-id={item.id}
                  className={clsx(
                    'relative z-[1] group mp-rail-tab max-w-[168px]',
                    active && 'active',
                    hasCloseLayout && 'mp-rail-tab-closable',
                    close?.isCloseVisible && 'is-close-visible',
                    close?.isCloseArmed && 'is-close-armed',
                    item.disabled && 'opacity-50 cursor-not-allowed',
                  )}
                  onClick={() => selectItem(item)}
                  aria-keyshortcuts={editable?.onStartEdit ? 'F2' : undefined}
                  onDoubleClick={(event) => {
                    if (!editable?.onStartEdit || isDisabledItem(item) || editing) return;
                    if ((event.target as HTMLElement | null)?.closest('.mp-rail-tab-close')) {
                      return;
                    }
                    event.stopPropagation();
                    editable.onStartEdit(item.id);
                  }}
                  onContextMenu={(event) => {
                    if (!isEditable) return;
                    if (close?.isClosing) {
                      event.preventDefault();
                      return;
                    }
                    if (!editable?.onContextMenu) return;
                    event.preventDefault();
                    editable.onContextMenu(item.id, event);
                  }}
                  onMouseDown={(event) => {
                    if (event.button === 1 && close?.canClose) event.preventDefault();
                  }}
                  onAuxClick={(event) => {
                    if (event.button !== 1 || !close?.canClose || close.isClosing) return;
                    event.preventDefault();
                    event.stopPropagation();
                    editable?.onClose?.(item.id);
                  }}
                  onPointerEnter={() => editable?.onPointerEnter?.(item.id)}
                  onPointerLeave={() => editable?.onPointerLeave?.(item.id)}
                  onPointerDown={() => editable?.onPointerDown?.(item.id)}
                  onKeyDown={(event) => handleKeyDown(event, item.id)}
                >
                  {editingState ? (
                    <input
                      type="text"
                      value={editingState.value}
                      autoFocus
                      aria-label={editable?.renameHint}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => editingState.onChange(event.target.value)}
                      onBlur={editingState.onCommit}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === 'Enter') editingState.onCommit();
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          editingState.onCancel();
                        }
                      }}
                      className="w-28 h-6 px-1.5 text-xs rounded-xs border border-accent bg-bg-elevated text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
                    />
                  ) : (
                    <>
                      {item.isRunning && (
                        <span className="w-2 h-2 rounded-full bg-accent task-running-indicator shrink-0" />
                      )}
                      <span
                        className={clsx('truncate', hasCloseLayout && 'mp-rail-tab-label')}
                        data-mp-tooltip={editable?.renameHint ?? item.title}
                      >
                        {item.content}
                      </span>
                      {showClose && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            editable?.onClose?.(item.id);
                          }}
                          aria-label={editable?.closeLabel}
                          data-mp-tooltip={editable?.closeLabel}
                          className="mp-rail-tab-close w-4 h-4 rounded text-text-muted"
                        >
                          <X className="w-3.5 h-3.5" strokeWidth={2} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            }

            return (
              <button
                key={item.id}
                ref={setItemRef}
                id={item.domId}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={item.controls}
                aria-label={item.ariaLabel}
                disabled={item.disabled}
                tabIndex={item.id === focusableItemId ? 0 : -1}
                data-mp-tooltip={item.title}
                data-selection-key={item.id}
                data-mp-tab-id={item.id}
                className={clsx(
                  'mp-rail-tab relative z-[1]',
                  active && 'is-active',
                )}
                onClick={() => selectItem(item)}
                onKeyDown={(event) => handleKeyDown(event, item.id)}
              >
                {item.content}
              </button>
            );
          })}
        </div>
        {showEdgeFades && overflow && (
          <>
            {edges.left && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-[var(--color-bg-panel)] to-transparent"
              />
            )}
            {edges.right && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-[var(--color-bg-panel)] to-transparent"
              />
            )}
          </>
        )}
      </div>
      {trailing}
    </div>
  );
}
