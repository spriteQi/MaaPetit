import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { BackgroundOverlay } from '@/components/BackgroundOverlay';
import { SnowfallOverlay } from '@/components/SnowfallOverlay';
import { useWinterSnowSeason } from '@/utils/winterSnow';
import { ConnectionLostOverlay } from '@/components/app/ConnectionLostOverlay';
import { WebUIBetaBanner } from '@/components/app/WebUIBetaBanner';
import { TitleBar } from '@/components/TitleBar';
import { Toolbar } from '@/components/Toolbar';
import { ConnectionPanel } from '@/components/ConnectionPanel';
import { ResidentAssistModal } from '@/components/ResidentAssistModal';
import { MiniGamesPage } from '@/components/MiniGamesPage';
import { detectPlatform, isTauri } from '@/utils/paths';
import { playInterfaceEntry } from '@/utils/interfaceMotion';
import { DesktopSidebar } from './DesktopSidebar';
import { ConnectPopover } from './ConnectPopover';
import { useShell } from './ShellContext';
import { WorkbenchBackPill } from '@/components/handbook/HandbookUI';

const TileArtPage = lazy(() => import('@/components/TileArtPage'));

const CropWorkbenchModal = lazy(() =>
  import('@/components/CropWorkbenchModal').then((m) => ({ default: m.CropWorkbenchModal })),
);
const FlowerWorkbenchModal = lazy(() =>
  import('@/components/FlowerWorkbenchModal').then((m) => ({ default: m.FlowerWorkbenchModal })),
);
const CookingWorkbenchModal = lazy(() =>
  import('@/components/CookingWorkbenchModal').then((m) => ({ default: m.CookingWorkbenchModal })),
);
const NeighborWorkbenchModal = lazy(() =>
  import('@/components/NeighborWorkbenchModal').then((m) => ({
    default: m.NeighborWorkbenchModal,
  })),
);
const CreatureWorkbenchModal = lazy(() =>
  import('@/components/CreatureWorkbenchModal').then((m) => ({
    default: m.CreatureWorkbenchModal,
  })),
);
const FurnitureWorkbenchModal = lazy(() =>
  import('@/components/FurnitureWorkbenchModal').then((m) => ({
    default: m.FurnitureWorkbenchModal,
  })),
);
const ClothingWorkbenchModal = lazy(() =>
  import('@/components/ClothingWorkbenchModal').then((m) => ({
    default: m.ClothingWorkbenchModal,
  })),
);
const StarseaWorkbenchModal = lazy(() =>
  import('@/components/StarseaWorkbenchModal').then((m) => ({
    default: m.StarseaWorkbenchModal,
  })),
);
const PhotoAlbumPage = lazy(() =>
  import('@/components/PhotoAlbumPage').then((m) => ({
    default: m.PhotoAlbumPage,
  })),
);

export interface DesktopAppShellProps {
  backgroundImageDataUrl?: string;
  onBackgroundError?: (url: string) => void;
  topBanner?: ReactNode;
  globalModals: ReactNode;
  mainWorkspace: ReactNode;
  aggregatorView: ReactNode;
  statisticsView: ReactNode;
  settingsView: ReactNode;
  toaster: ReactNode;
}

type WorkbenchKey =
  | 'crop' | 'flower' | 'cooking' | 'neighbor' | 'creature' | 'furniture' | 'clothing' | 'starsea' | 'album' | 'tileArt' | 'minigames';

export function DesktopAppShell({
  backgroundImageDataUrl,
  onBackgroundError,
  topBanner,
  globalModals,
  mainWorkspace,
  aggregatorView,
  statisticsView,
  settingsView,
  toaster,
}: DesktopAppShellProps) {
  const { t } = useTranslation();
  const currentPage = useAppStore((s) => s.currentPage);
  const interfaceMotionEnabled = useAppStore((s) => s.interfaceMotionEnabled);
  const winterSnowEnabled = useAppStore((s) => s.winterSnowEnabled);
  const inSeason = useWinterSnowSeason();
  const snow = inSeason && winterSnowEnabled;
  const setCurrentPage = useAppStore((s) => s.setCurrentPage);
  const rawDialogueHotkey = useAppStore((s) => s.hotkeys?.toggleDialogue || 'F9');

  const {
    showAddTaskPanel,
    toggleAddTaskPanel,
    toolbarSlotEl,
    connectionSlotEl,
    cropInitialTab,
    cropJumpSeq,
    flowerJumpTarget,
    flowerJumpSeq,
    openFlowerPage,
    clearFlowerJumpTarget,
    openAggregatorSearch,
    cookingJumpRecipeId,
    cookingJumpSeq,
    openCookingPage,
    clearCookingJumpRecipeId,
    neighborJumpId,
    neighborJumpSeq,
    openNeighborPage,
    clearNeighborJumpId,
    creatureJumpId,
    creatureJumpSeq,
    openCreaturePage,
    clearCreatureJumpId,
    starseaJumpTarget,
    starseaJumpSeq,
    openStarseaPage,
    clearStarseaJumpTarget,
    backStack,
    popBackEntry,
    clearBackStack,
    sidebarCollapsed,
  } = useShell();

  const dialogueHotkey =
    rawDialogueHotkey === 'MouseX1'
      ? t('mouseKey.x1')
      : rawDialogueHotkey === 'MouseX2'
        ? t('mouseKey.x2')
        : rawDialogueHotkey === 'MouseMiddle'
          ? t('mouseKey.middle')
          : rawDialogueHotkey;

  const [visitedWorkbenches, setVisitedWorkbenches] = useState<Record<WorkbenchKey, boolean>>(
    () => ({
      crop: currentPage === 'crop',
      flower: currentPage === 'flower',
      cooking: currentPage === 'cooking',
      neighbor: currentPage === 'neighbor',
      creature: currentPage === 'creature',
      furniture: currentPage === 'furniture',
      clothing: currentPage === 'clothing',
      starsea: currentPage === 'starsea',
      album: currentPage === 'album',
      tileArt: currentPage === 'tileArt',
      minigames: currentPage === 'minigames' || currentPage === 'music',
    }),
  );
  const mainRef = useRef<HTMLElement>(null);
  const previousPageRef = useRef(currentPage);

  useLayoutEffect(() => {
    if (previousPageRef.current === currentPage) return;
    previousPageRef.current = currentPage;
    const animation = playInterfaceEntry(mainRef.current, interfaceMotionEnabled);
    return () => animation?.cancel();
  }, [currentPage, interfaceMotionEnabled]);

  useEffect(() => {
    if (
      currentPage === 'crop' ||
      currentPage === 'flower' ||
      currentPage === 'cooking' ||
      currentPage === 'neighbor' ||
      currentPage === 'creature' ||
      currentPage === 'furniture' ||
      currentPage === 'clothing' ||
      currentPage === 'starsea' ||
      currentPage === 'album' ||
      currentPage === 'tileArt'
    ) {
      setVisitedWorkbenches((prev) =>
        prev[currentPage] ? prev : { ...prev, [currentPage]: true },
      );
    } else if (currentPage === 'minigames' || currentPage === 'music') {
      setVisitedWorkbenches((prev) =>
        prev.minigames ? prev : { ...prev, minigames: true },
      );
    }
  }, [currentPage]);

  const returnToMain = () => {
    clearFlowerJumpTarget();
    clearCookingJumpRecipeId();
    clearNeighborJumpId();
    clearCreatureJumpId();
    clearStarseaJumpTarget();
    clearBackStack();
    setCurrentPage('main');
  };

  const backTop = backStack[backStack.length - 1] ?? null;
  const backBanner = backTop ? (
    <WorkbenchBackPill label={backTop.label} onClick={popBackEntry} />
  ) : null;

  const renderMainRoute = () => {
    switch (currentPage) {
      case 'aggregator':
        return (
          <Suspense
            fallback={
              <div
                className="flex-1 min-h-0 flex items-center justify-center bg-bg-canvas text-text-secondary"
                role="status"
              >
                {t('common.loading')}
              </div>
            }
          >
            {aggregatorView}
          </Suspense>
        );
      case 'statistics':
        return <Suspense fallback={null}>{statisticsView}</Suspense>;
      case 'settings':
        return <Suspense fallback={null}>{settingsView}</Suspense>;
      case 'crop':
      case 'flower':
      case 'cooking':
      case 'neighbor':
      case 'creature':
      case 'furniture':
      case 'clothing':
      case 'starsea':
      case 'album':
      case 'tileArt':
      case 'minigames':
      case 'music':
        return null;
      case 'assist':
        return isTauri() ? (
          <ResidentAssistModal
            open
            variant="page"
            onClose={returnToMain}
            hotkeyLabel={dialogueHotkey}
          />
        ) : (
          mainWorkspace
        );
      default:
        return mainWorkspace;
    }
  };

  const loadingFallback = (
    <div
      className="flex-1 min-h-0 flex items-center justify-center bg-bg-canvas text-text-secondary"
      role="status"
    >
      {t('handbook.loading')}
    </div>
  );

  return (
    <div
      data-winter-sky={snow && !backgroundImageDataUrl ? true : undefined}
      data-window-platform={isTauri() ? detectPlatform() : undefined}
      className={`h-[100dvh] md:h-full w-full flex flex-col overflow-x-auto overflow-y-hidden md:overflow-hidden bg-bg-canvas relative ${backgroundImageDataUrl || snow ? 'has-background-image' : ''}`}
    >
      <div className={`${currentPage === 'aggregator' ? 'min-w-0' : 'min-w-[375px] md:min-w-0'} w-full flex-1 min-h-0 flex flex-col relative`}>
        <BackgroundOverlay imageDataUrl={backgroundImageDataUrl} onError={onBackgroundError}>
          {snow && <SnowfallOverlay animate={interfaceMotionEnabled} wallpaper={!!backgroundImageDataUrl} />}

        <ConnectionLostOverlay />

      <TitleBar />

      {/* Non-blocking top banners sit below blocking modals (FirstRunSetup / DialogFrame z-[150+]) */}
      <div className="mp-shell-banners relative z-20 shrink-0">
        <WebUIBetaBanner />
        {topBanner}
      </div>

      {/*
        Single persistent desktop hosts:
        - Toolbar keeps taskStartService, global hotkeys and preflight/permission modals alive across ALL pages.
        - ConnectionPanel keeps active-instance auto-reconnect alive even while ConnectPopover is closed.
      */}
      <Toolbar
        headless
        hideCollapseAll
        desktopHeaderMode
        showAddPanel={showAddTaskPanel}
        onToggleAddPanel={toggleAddTaskPanel}
        portalTarget={currentPage === 'main' ? toolbarSlotEl : null}
      />
      <ConnectionPanel
        headless
        forceExpanded
        panelId={null}
        portalTarget={connectionSlotEl}
      />

      <div className="relative z-10 flex-1 min-h-0 w-full overflow-hidden">
        <div
          className="mp-nav-shell h-full min-w-0 flex min-h-0"
          data-nav-collapsed={sidebarCollapsed ? 'true' : 'false'}
        >
          <DesktopSidebar dialogueHotkey={dialogueHotkey} />
          <main ref={mainRef} className="flex-1 min-w-0 flex flex-col bg-bg-canvas md:bg-transparent overflow-hidden relative">
            {renderMainRoute()}
            <Suspense fallback={currentPage === 'crop' ? loadingFallback : null}>
              {visitedWorkbenches.crop && (
                <CropWorkbenchModal
                  open={currentPage === 'crop'}
                  variant="page"
                  backBanner={currentPage === 'crop' ? backBanner : null}
                  onClose={returnToMain}
                  initialTab={cropInitialTab}
                  jumpSeq={cropJumpSeq}
                  onJumpToFlower={(family, color) =>
                    openFlowerPage(
                      { family, color, openDetail: true },
                      { fromPage: 'crop', label: t('quickAssist.cropTileTitle', '作物与堆肥') },
                    )
                  }
                  onJumpToRecipe={(id) =>
                    openCookingPage(id, {
                      fromPage: 'crop',
                      label: t('quickAssist.cropTileTitle', '作物与堆肥'),
                    })
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'flower' ? loadingFallback : null}>
              {visitedWorkbenches.flower && (
                <FlowerWorkbenchModal
                  open={currentPage === 'flower'}
                  variant="page"
                  backBanner={currentPage === 'flower' ? backBanner : null}
                  onClose={returnToMain}
                  initialTarget={flowerJumpTarget}
                  jumpSeq={flowerJumpSeq}
                  onSearchAggregator={openAggregatorSearch}
                  onJumpToNeighbor={(id) =>
                    openNeighborPage(id, {
                      fromPage: 'flower',
                      label: t('quickAssist.flowerTileTitle', '花朵杂交'),
                    })
                  }
                  onJumpToStarsea={(id) =>
                    openStarseaPage(
                      { id },
                      { fromPage: 'flower', label: t('quickAssist.flowerTileTitle', '花朵杂交') },
                    )
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'cooking' ? loadingFallback : null}>
              {visitedWorkbenches.cooking && (
                <CookingWorkbenchModal
                  open={currentPage === 'cooking'}
                  variant="page"
                  backBanner={currentPage === 'cooking' ? backBanner : null}
                  onClose={returnToMain}
                  initialRecipeId={cookingJumpRecipeId}
                  jumpSeq={cookingJumpSeq}
                  onJumpToNeighbor={(id) =>
                    openNeighborPage(id, {
                      fromPage: 'cooking',
                      label: t('quickAssist.cookingTileTitle', '料理食谱'),
                    })
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'neighbor' ? loadingFallback : null}>
              {visitedWorkbenches.neighbor && (
                <NeighborWorkbenchModal
                  open={currentPage === 'neighbor'}
                  variant="page"
                  backBanner={currentPage === 'neighbor' ? backBanner : null}
                  onClose={returnToMain}
                  initialNeighborId={neighborJumpId}
                  jumpSeq={neighborJumpSeq}
                  onJumpToRecipe={(id) =>
                    openCookingPage(id, {
                      fromPage: 'neighbor',
                      label: t('handbook.neighbors', '友邻手册'),
                    })
                  }
                  onJumpToStarsea={(id) =>
                    openStarseaPage(
                      { id },
                      { fromPage: 'neighbor', label: t('handbook.neighbors', '友邻手册') },
                    )
                  }
                  onSearchAggregator={openAggregatorSearch}
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'creature' ? loadingFallback : null}>
              {visitedWorkbenches.creature && (
                <CreatureWorkbenchModal
                  open={currentPage === 'creature'}
                  variant="page"
                  backBanner={currentPage === 'creature' ? backBanner : null}
                  onClose={returnToMain}
                  initialCreatureId={creatureJumpId}
                  jumpSeq={creatureJumpSeq}
                  onJumpToStarsea={(id, highlight) =>
                    openStarseaPage(
                      { id, highlight },
                      { fromPage: 'creature', label: t('handbook.creatures', '生物手册') },
                    )
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'furniture' ? loadingFallback : null}>
              {visitedWorkbenches.furniture && (
                <FurnitureWorkbenchModal
                  open={currentPage === 'furniture'}
                  variant="page"
                  backBanner={currentPage === 'furniture' ? backBanner : null}
                  onClose={returnToMain}
                  onSearchAggregator={openAggregatorSearch}
                  onJumpToNeighbor={(id) =>
                    openNeighborPage(id, { fromPage: 'furniture', label: t('handbook.living.furniture', '家具') })
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'clothing' ? loadingFallback : null}>
              {visitedWorkbenches.clothing && (
                <ClothingWorkbenchModal
                  open={currentPage === 'clothing'}
                  variant="page"
                  backBanner={currentPage === 'clothing' ? backBanner : null}
                  onClose={returnToMain}
                  onSearchAggregator={openAggregatorSearch}
                  onJumpToNeighbor={(id) =>
                    openNeighborPage(id, { fromPage: 'clothing', label: t('handbook.living.clothing', '服饰') })
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'starsea' ? loadingFallback : null}>
              {visitedWorkbenches.starsea && (
                <StarseaWorkbenchModal
                  open={currentPage === 'starsea'}
                  variant="page"
                  backBanner={currentPage === 'starsea' ? backBanner : null}
                  onClose={returnToMain}
                  initialIsletId={starseaJumpTarget?.id}
                  initialHighlightCreatureId={starseaJumpTarget?.highlight}
                  jumpSeq={starseaJumpSeq}
                  onJumpToCreature={(id) =>
                    openCreaturePage(id, {
                      fromPage: 'starsea',
                      label: t('handbook.starsea', '星海探索'),
                    })
                  }
                  onJumpToFlower={(family, color) =>
                    openFlowerPage(
                      { family, color, openDetail: true },
                      { fromPage: 'starsea', label: t('handbook.starsea', '星海探索') },
                    )
                  }
                  onJumpToNeighbor={(id) =>
                    openNeighborPage(id, {
                      fromPage: 'starsea',
                      label: t('handbook.starsea', '星海探索'),
                    })
                  }
                />
              )}
            </Suspense>
            <Suspense fallback={currentPage === 'album' ? loadingFallback : null}>
              {visitedWorkbenches.album && <PhotoAlbumPage open={currentPage === 'album'} />}
            </Suspense>
            <Suspense fallback={currentPage === 'tileArt' ? loadingFallback : null}>
              {visitedWorkbenches.tileArt && <TileArtPage open={currentPage === 'tileArt'} />}
            </Suspense>
            {visitedWorkbenches.minigames && (
              <MiniGamesPage
                open={currentPage === 'minigames' || currentPage === 'music'}
                initialTab={currentPage === 'music' ? 'music' : undefined}
              />
            )}
          </main>
        </div>
      </div>

      <ConnectPopover />

      {/* Global blocking modals sit above ConnectPopover and z-[145] portaled connection menus, below z-[150] DialogFrame. */}
      <div className="relative z-[148]">{globalModals}</div>

      {toaster}
        </BackgroundOverlay>
      </div>
    </div>
  );
}
