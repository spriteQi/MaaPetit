import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { BookOpen, BookOpenText, LayoutGrid, Music2, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { StoryAuctionPanel } from '@/modules/storyAuction';
import { openDocsPage } from '@/utils/docsLinks';
import { detectPlatform, isTauri } from '@/utils/paths';
import { useAppStore } from '@/stores/appStore';
import { useStory } from '@/modules/storyAuction/store';
import { Button } from './ui/Button';
import { PageFrame, PageHeader, PageHeaderTabs } from './ui/PageFrame';
import type { TabRailItem } from './ui/TabRail';
import {
  BazaarDanceView,
  BazaarHubView,
  type BazaarTab,
} from './starlightBazaar';

const MusicWorkbenchModal = lazy(() =>
  import('@/components/MusicWorkbenchModal').then((m) => ({
    default: m.MusicWorkbenchModal,
  })),
);

export interface MiniGamesPageProps {
  open?: boolean;
  initialTab?: BazaarTab;
}

export function MiniGamesPage({ open = true, initialTab }: MiniGamesPageProps) {
  const { t, i18n } = useTranslation();
  const title = t('redesign.nav.minigames');
  const desktopAvailable = isTauri() && detectPlatform() === 'windows';
  const [activeTab, setActiveTab] = useState<BazaarTab>(initialTab ?? 'hub');
  const [musicMounted, setMusicMounted] = useState(initialTab === 'music');

  const danceEnabled = useAppStore((s) => !!s.explorationSettings.AssistRhythm);
  const storyRunning = useStory((s) => s.phase === 'running');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (activeTab === 'music' && !musicMounted) {
      setMusicMounted(true);
    }
  }, [activeTab, musicMounted]);

  const tabItems = useMemo<readonly TabRailItem<BazaarTab>[]>(() => {
    const items: TabRailItem<BazaarTab>[] = [
      {
        id: 'hub',
        ariaLabel: t('starlightBazaar.tabs.hub'),
        content: (
          <span className="inline-flex items-center gap-1.5">
            <LayoutGrid size={14} aria-hidden="true" />
            <span>{t('starlightBazaar.tabs.hub')}</span>
          </span>
        ),
      },
      {
        id: 'music',
        ariaLabel: t('starlightBazaar.tabs.music'),
        content: (
          <span className="inline-flex items-center gap-1.5">
            <Music2 size={14} aria-hidden="true" />
            <span>{t('starlightBazaar.tabs.music')}</span>
          </span>
        ),
      },
    ];
    if (desktopAvailable) {
      items.push(
        {
          id: 'dance',
          ariaLabel: t('starlightBazaar.tabs.dance'),
          isRunning: danceEnabled,
          content: (
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={14} aria-hidden="true" />
              <span>{t('starlightBazaar.tabs.dance')}</span>
            </span>
          ),
        },
        {
          id: 'auction',
          ariaLabel: t('starlightBazaar.tabs.auction'),
          isRunning: storyRunning,
          content: (
            <span className="inline-flex items-center gap-1.5">
              <BookOpenText size={14} aria-hidden="true" />
              <span>{t('starlightBazaar.tabs.auction')}</span>
            </span>
          ),
        },
      );
    }
    return items;
  }, [t, desktopAvailable, danceEnabled, storyRunning]);

  const musicLoadingFallback = (
    <div
      className="flex min-h-[240px] items-center justify-center rounded-xl border border-border bg-bg-elevated text-caption text-text-secondary"
      role="status"
    >
      {t('handbook.loading')}
    </div>
  );

  return (
    <PageFrame scrollKey={activeTab} className={clsx(!open && 'hidden')}>
      <PageHeader
        title={title}
        navigation={
          <PageHeaderTabs<BazaarTab>
            items={tabItems}
            activeId={activeTab}
            onSelect={setActiveTab}
            ariaLabel={title}
            overflowLabel={t('common.more', '更多')}
            testId="starlight-bazaar-tabs"
          />
        }
        actions={
          <Button
            icon={<BookOpen size={15} />}
            tooltip={t('docs.openTutorialHint')}
            onClick={() => void openDocsPage('manual/features/minigames/', i18n.language)}
          >
            {t('docs.tutorial')}
          </Button>
        }
      />
      <div className="px-[var(--mp-page-gutter)] py-4">
        {activeTab === 'hub' && (
          <BazaarHubView
            open={open}
            onSelectTab={setActiveTab}
            desktopAvailable={desktopAvailable}
          />
        )}

        {musicMounted && (
          <div className={clsx(activeTab !== 'music' && 'hidden')}>
            <Suspense fallback={activeTab === 'music' ? musicLoadingFallback : null}>
              <MusicWorkbenchModal
                open={open && activeTab === 'music'}
                embedded
                variant="page"
                onClose={() => setActiveTab('hub')}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'dance' && desktopAvailable && <BazaarDanceView />}

        {activeTab === 'auction' && desktopAvailable && (
          <StoryAuctionPanel variant="inline" />
        )}
      </div>
    </PageFrame>
  );
}
