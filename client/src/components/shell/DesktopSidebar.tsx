import { FloatingScroll } from '@/components/ui/FloatingScroll';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  Gamepad2,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { GAME_ICONS } from '@/assets/gameIcons';
import { useAppStore } from '@/stores/appStore';
import type { PageView } from '@/stores/types';
import { isTauri } from '@/utils/paths';
import { isWin32Instance } from '@/utils/idleRelease';
import { useExplorationStore } from '@/services/explorationService';
import { SelectionIndicator } from '@/components/ui/SelectionIndicator';
import { Tooltip } from '@/components/ui/Tooltip';
import { MinimapToolbarButtons } from '../MinimapToolbarButtons';
import { IslandToolbarButton } from '../IslandToolbarButton';
import { TopBarUpdateIndicator } from '../TopBarUpdateIndicator';
import { IntegrityBadge } from './IntegrityNotice';
import { WindowPinControl } from './WindowPinControl';
import { useShell } from './ShellContext';

interface SidebarNavItem {
  page: PageView;
  labelKey: string;
  fallback: string;
  iconSrc?: string;
  icon?: LucideIcon;
  desktopOnly?: boolean;
}

const PLANNING_ITEMS: SidebarNavItem[] = [
  { page: 'crop', labelKey: 'quickAssist.cropTileTitle', fallback: '作物与堆肥', iconSrc: GAME_ICONS.wheat },
  { page: 'flower', labelKey: 'quickAssist.flowerTileTitle', fallback: '花朵杂交', iconSrc: GAME_ICONS.flower },
  { page: 'cooking', labelKey: 'quickAssist.cookingTileTitle', fallback: '料理食谱', iconSrc: GAME_ICONS.dish },
];

const HANDBOOK_ITEMS: SidebarNavItem[] = [
  { page: 'neighbor', labelKey: 'redesign.nav.neighbor', fallback: '友邻手册', iconSrc: GAME_ICONS.npc },
  { page: 'creature', labelKey: 'redesign.nav.creature', fallback: '生物手册', iconSrc: GAME_ICONS.shell },
  { page: 'furniture', labelKey: 'handbook.living.furniture', fallback: '家具', iconSrc: GAME_ICONS.furniture },
  { page: 'clothing', labelKey: 'handbook.living.clothing', fallback: '服饰', iconSrc: GAME_ICONS.clothing },
  { page: 'starsea', labelKey: 'redesign.nav.starsea', fallback: '星海探索', iconSrc: GAME_ICONS.starsea },
];

const COMMUNITY_TOOL_ITEMS: SidebarNavItem[] = [
  { page: 'aggregator', labelKey: 'redesign.nav.marketShort', fallback: '聚合站', iconSrc: GAME_ICONS.ticket },
  {
    page: 'assist',
    labelKey: 'redesign.nav.assistShort',
    fallback: '常驻辅助',
    iconSrc: GAME_ICONS.plan,
    desktopOnly: true,
  },
  {
    page: 'minigames',
    labelKey: 'redesign.nav.minigames',
    fallback: '星空街市',
    iconSrc: GAME_ICONS.minigames,
  },
  {
    page: 'album',
    labelKey: 'redesign.nav.album',
    fallback: '本地相册',
    iconSrc: GAME_ICONS.album,
    desktopOnly: true,
  },
  { page: 'tileArt', labelKey: 'tileArt.title', fallback: '拼豆设计', iconSrc: GAME_ICONS.tileArt },
  { page: 'statistics', labelKey: 'redesign.nav.statistics', fallback: '统计', iconSrc: GAME_ICONS.cards },
];

/**
 * Icon-rail geometry shared by every rail row: the 56px rail minus `nav.p-3` padding leaves
 * 32px of usable width. Rows keep one horizontal layout in both states — `.mp-nav-row` owns the
 * padding/gap interpolation and the row height — so the glyph stays put while the rail's right
 * edge slides past it and the collapse transition never makes the icons jump.
 */
const RAIL_ROW = 'mp-nav-row';
const RAIL_ICON = 'w-[18px] h-[18px] shrink-0';
const RAIL_GLYPH = 'w-[17px] h-[17px] shrink-0';
const RAIL_LABEL = 'mp-nav-fade flex-1 min-w-0 truncate';

/**
 * 导航分组标题：展开时显示文字，收起为图标栏时退化为一条居中细横线。两层标记同时常驻，
 * 由 `.mp-nav-fade` / `.mp-nav-fade-collapsed` 交错淡入淡出，切换时不会闪烁或跳高。
 */
function NavGroupHeading({ label }: { label: string }) {
  return (
    <div className="relative h-5">
      <div className="mp-nav-fade absolute inset-y-0 left-2 right-0 flex items-center text-body font-semibold text-text-muted tracking-[0.01em]">
        {label}
      </div>
      <div
        className="mp-nav-fade-collapsed absolute inset-0 flex items-center justify-center"
        aria-hidden="true"
      >
        <span className="mp-nav-group-rule" />
      </div>
    </div>
  );
}

export function DesktopSidebar({ dialogueHotkey }: { dialogueHotkey: string }) {
  const { t } = useTranslation();
  const {
    navigateRootPage,
    sidebarCollapsed,
    toggleSidebarCollapsed,
    connectAnchorRef,
    connectPopoverOpen,
    toggleConnectPopover,
  } = useShell();
  const asideRef = useRef<HTMLElement>(null);
  const tauriRuntime = isTauri();

  const {
    currentPage,
    instances,
    activeInstanceId,
    instanceConnectionStatus,
    releaseWindowWhenIdle,
    projectInterface,
    selectedController,
  } = useAppStore(
    useShallow((state) => ({
      currentPage: state.currentPage,
      instances: state.instances,
      activeInstanceId: state.activeInstanceId,
      instanceConnectionStatus: state.instanceConnectionStatus,
      releaseWindowWhenIdle: state.releaseWindowWhenIdle,
      projectInterface: state.projectInterface,
      selectedController: state.selectedController,
    })),
  );

  const collapsed = sidebarCollapsed;
  const toggleLabel = collapsed
    ? t('redesign.nav.expandSidebar', '展开侧边栏')
    : t('redesign.nav.collapseSidebar', '收起侧边栏');
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const assistEnabled = useExplorationStore(state => state.enabled);
  const assistStatus = useExplorationStore((state) => state.status);

  const runningCount = useMemo(
    () => instances.filter((inst) => inst.isRunning).length,
    [instances],
  );

  const visibleTools = useMemo(
    () => COMMUNITY_TOOL_ITEMS.filter((item) => !item.desktopOnly || tauriRuntime),
    [tauriRuntime],
  );

  const connectionStatus = activeInstanceId ? instanceConnectionStatus[activeInstanceId] : undefined;
  // 优先级：已连接 > 连接中 > 空闲 > 未连接。
  // 常驻辅助用自己的连接，它在运行时游戏窗口其实是连着的，启动时也算连接中；
  // 开着「空闲时断开游戏窗口」时没连接是正常的，开始任务时会自动连接，显示为空闲。
  const connectionState: 'connected' | 'connecting' | 'idle' | 'disconnected' =
    connectionStatus === 'Connected' || assistStatus === 'running'
      ? 'connected'
      : connectionStatus === 'Connecting' || assistStatus === 'starting'
        ? 'connecting'
        : releaseWindowWhenIdle &&
            isWin32Instance(
              projectInterface,
              activeInstanceId ? selectedController[activeInstanceId] : undefined,
            )
          ? 'idle'
          : 'disconnected';
  const connectionPill = {
    connected: {
      className: 'mp-conn-pill-ok',
      dotClassName: 'mp-conn-dot-ok',
      label: t('controller.connected'),
    },
    connecting: {
      className: 'mp-conn-pill-connecting',
      dotClassName: 'bg-accent animate-pulse',
      label: t('controller.connecting'),
    },
    idle: {
      className: 'mp-conn-pill-idle',
      dotClassName: 'bg-text-muted',
      label: t('controller.idleStandby'),
    },
    disconnected: {
      className: 'mp-conn-pill-warn',
      dotClassName: 'bg-warning',
      label: t('controller.disconnected'),
    },
  }[connectionState];

  const renderNavItem = (item: SidebarNavItem) => {
    const active =
      currentPage === item.page || (item.page === 'minigames' && currentPage === 'music');
    const label = t(item.labelKey, item.fallback);
    const assist = item.page === 'assist';
    const description = assist
      ? [label, t(assistEnabled ? 'redesign.status.on' : 'redesign.status.off'), dialogueHotkey].join(' · ')
      : label;
    return (
      <Tooltip key={item.page} side="right" content={collapsed ? label : undefined}>
        <button
          type="button"
          onClick={() => navigateRootPage(item.page)}
          aria-current={active ? 'page' : undefined}
          data-selection-key={item.page}
          aria-label={assist ? description : undefined}
          className={clsx(
            'w-full rounded-md flex items-center text-reading select-none text-left focus-visible:outline-2 focus-visible:outline-accent',
            RAIL_ROW,
            assist && 'relative',
            active
              ? 'text-accent font-semibold'
              : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary font-medium',
          )}
        >
          {item.iconSrc ? (
            <img
              src={item.iconSrc}
              alt=""
              aria-hidden="true"
              className={clsx(RAIL_ICON, 'object-contain select-none')}
            />
          ) : item.icon ? (
            <item.icon
              className={clsx(RAIL_GLYPH, active ? 'text-accent' : 'text-text-muted')}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          ) : null}
          <span className={RAIL_LABEL}>{label}</span>
          {assist && assistEnabled && collapsed && (
            <span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-success" />
          )}
          {assist && (
            <span className="mp-nav-fade flex shrink-0 items-center gap-1.5 text-xs">
              {assistEnabled && <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />}
              <kbd className="mp-kbd mp-status-key max-w-12 truncate">{dialogueHotkey}</kbd>
            </span>
          )}
        </button>
      </Tooltip>
    );
  };

  const sidebarBody = () => (
    <>
      <FloatingScroll as="nav" className="relative z-[1] pl-3 flex flex-col gap-4">
        {/* Pinned primary entry: 自动流 */}
        <div className="mp-nav-primary">
          <button
            id="sidebar-autoflow-entry"
            type="button"
            onClick={() => navigateRootPage('main')}
            aria-current={currentPage === 'main' ? 'page' : undefined}
            data-selection-key="main"
            data-mp-tooltip={collapsed ? t('redesign.nav.instances', '自动流') : undefined}
            className={clsx(
              'mp-nav-row mp-nav-row-primary relative w-full rounded-md flex items-center text-reading text-left focus-visible:outline-2 focus-visible:outline-accent',
              currentPage === 'main'
                ? 'text-accent font-semibold'
                : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary font-medium',
            )}
          >
            <img
              src={GAME_ICONS.footprint}
              alt=""
              aria-hidden="true"
              className={clsx(RAIL_ICON, 'object-contain select-none')}
            />
            <span className={RAIL_LABEL}>{t('redesign.nav.instances', '自动流')}</span>
            {runningCount > 0 && (
              <>
                {/* 折叠态圆点与展开态徽标同时常驻，交错淡入淡出，收起过程中不会闪空。 */}
                <span
                  className="mp-nav-fade-collapsed absolute right-1 top-1 w-1.5 h-1.5 rounded-full bg-accent task-running-indicator"
                  aria-hidden="true"
                />
                <span
                  className="mp-nav-fade mp-nav-fade-badge shrink-0"
                  data-mp-tooltip={t('redesign.nav.running')}
                  aria-hidden="true"
                >
                  <span className="inline-flex items-center gap-1 px-1.5 h-5 rounded-full bg-[var(--mp-accent-soft)] border border-[var(--mp-selected-border)] text-accent text-body font-semibold tabular-nums">
                    <span className="w-1.5 h-1.5 rounded-full bg-accent task-running-indicator shrink-0" />
                    <span className="truncate">
                      {runningCount > 1 ? runningCount : t('redesign.nav.running', '运行中')}
                    </span>
                  </span>
                </span>
                <span className="sr-only">
                  {runningCount > 1
                    ? `${t('redesign.nav.running', '运行中')} ${runningCount}`
                    : t('redesign.nav.running', '运行中')}
                </span>
              </>
            )}
          </button>
        </div>

        {/* Group 1: 规划 */}
        <div className="space-y-1">
          <NavGroupHeading label={t('redesign.nav.planning', '规划')} />
          <div className="space-y-1">{PLANNING_ITEMS.map(renderNavItem)}</div>
        </div>

        {/* Group 2: 图鉴 */}
        <div className="space-y-1">
          <NavGroupHeading label={t('redesign.nav.handbooks', '星布谷图鉴')} />
          <div className="space-y-1">{HANDBOOK_ITEMS.map(renderNavItem)}</div>
        </div>
        {/* Group 3: 社区与工具 */}
        <div className="space-y-1">
          <NavGroupHeading label={t('redesign.nav.communityAndTools', '社区与工具')} />
          <div className="space-y-1">{visibleTools.map(renderNavItem)}</div>
        </div>

        <span aria-hidden="true" className="winter-drift">
          <span className="winter-friends">
            <span className="winter-snowman"><span /></span>
            <span className="winter-snowman"><span /></span>
          </span>
        </span>
      </FloatingScroll>

      {/* Direction B readable game connection status card + utility actions */}
      <div className="shrink-0 px-3 pt-1 pb-3 flex flex-col gap-1.5">
        <div className="relative z-[1] flex flex-wrap items-center gap-1 empty:hidden">
          {tauriRuntime && <TopBarUpdateIndicator placement="sidebar" />}
          <IntegrityBadge />
        </div>
        <div className="mp-conn-card relative z-[1]">
          <Tooltip
            content={collapsed ? connectionPill.label : undefined}
            className={connectPopoverOpen ? 'hidden' : undefined}
          >
            <button
              id="connection-panel"
              ref={connectAnchorRef}
              type="button"
              data-connect-trigger="true"
              onClick={(event) => toggleConnectPopover(event.currentTarget)}
              aria-expanded={connectPopoverOpen}
              aria-label={connectionPill.label}
              className={clsx(
                'relative w-full rounded-md flex items-center text-left',
                collapsed ? 'size-8 justify-center' : 'h-8 px-2 gap-2',
                'mp-nav-conn',
                connectionPill.className,
              )}
            >
              <span className="relative inline-flex shrink-0 items-center justify-center">
                <Gamepad2 className="size-[17px]" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className={clsx(
                    'absolute -top-0.5 -right-0.5 size-[7px] rounded-full ring-2 ring-bg-panel',
                    connectionPill.dotClassName,
                  )}
                />
              </span>
              <span className="mp-nav-fade flex-1 min-w-0 truncate text-caption font-semibold text-text-primary">
                {connectionPill.label}
              </span>
            </button>
          </Tooltip>
          {tauriRuntime && (
            <div className={clsx(
              'grid justify-items-center',
              collapsed ? 'grid-cols-1 gap-1' : 'grid-cols-3 gap-1 pt-0.5 border-t border-border/70',
            )}>
              <IslandToolbarButton />
              <MinimapToolbarButtons placement="sidebar" collapsed={collapsed} />
              <WindowPinControl collapsed={collapsed} />
            </div>
          )}
        </div>
        <div className={clsx('flex gap-1', collapsed && 'flex-col')}>
          <button
            type="button"
            onClick={() => navigateRootPage('settings')}
            aria-current={currentPage === 'settings' ? 'page' : undefined}
            data-selection-key="settings"
            data-mp-tooltip={collapsed ? t('settings.title', '设置') : undefined}
            className={clsx(
              'min-w-0 rounded-md flex items-center text-reading select-none text-left focus-visible:outline-2 focus-visible:outline-accent',
              RAIL_ROW,
              collapsed ? 'w-full' : 'flex-1',
              'relative z-[1]',
              currentPage === 'settings'
                ? 'text-accent font-semibold'
                : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary font-medium',
            )}
          >
            <Settings
              className={clsx(RAIL_GLYPH, currentPage === 'settings' ? 'text-accent' : 'text-text-muted')}
              strokeWidth={1.75}
            />
            <span className={RAIL_LABEL}>{t('settings.title', '设置')}</span>
          </button>
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            aria-controls="desktop-sidebar"
            data-mp-tooltip={toggleLabel}
            data-testid="sidebar-collapse-toggle"
            data-mp-no-press
            className={clsx(
              'group relative z-[1] flex shrink-0 rounded-md text-text-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent',
              collapsed ? '-mx-3 px-3' : 'w-8',
            )}
          >
            <span className={clsx(RAIL_ROW, 'flex w-full items-center rounded-md group-hover:bg-bg-hover', !collapsed && 'justify-center')}>
              <ToggleIcon className={RAIL_GLYPH} strokeWidth={1.75} aria-hidden="true" />
            </span>
          </button>
        </div>
      </div>
    </>
  );

  return (
    <aside
      id="desktop-sidebar"
      ref={asideRef}
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label={t('redesign.nav.sidebarLabel', 'Navigation')}
      className={clsx(
        'mp-nav-rail relative shrink-0 bg-bg-chrome flex flex-col min-h-0 select-none',
        sidebarCollapsed
          ? 'w-[var(--mp-sidebar-collapsed-width)]'
          : 'w-[var(--mp-sidebar-width)]',
      )}
    >
      <div className="mp-sidebar-content relative flex flex-col min-h-0 flex-1 w-full">
        <div className="mp-sidebar-caption" data-tauri-drag-region />
        <SelectionIndicator
          containerRef={asideRef}
          activeKey={currentPage === 'music' ? 'minigames' : currentPage}
          variant="nav"
          traverseOrdered
        />
        {sidebarBody()}
      </div>
    </aside>
  );
}
