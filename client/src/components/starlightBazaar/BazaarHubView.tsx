import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { ArrowRight, BookOpenText, Music2, Sparkles } from 'lucide-react';
import { useStory } from '@/modules/storyAuction/store';
import { storyWords } from '@/modules/storyAuction/locales';
import { autoWords } from '@/modules/storyAuction/locales/auto';
import { loadMusicTemplates } from '@/utils/music/musicTemplates';
import { SwitchTrack } from '@/components/ui/SwitchTrack';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Button } from '@/components/ui/Button';
import {
  AuctionGavelMotif,
  MusicEqualizer,
  MusicStaffMotif,
  StageSpotlightMotif,
} from './BazaarMotifs';
import { useBazaarDance } from './useBazaarDance';

export type BazaarTab = 'hub' | 'music' | 'dance' | 'auction';

export interface BazaarHubViewProps {
  open?: boolean;
  onSelectTab: (tab: BazaarTab) => void;
  desktopAvailable: boolean;
}

export function BazaarHubView({ open = true, onSelectTab, desktopAvailable }: BazaarHubViewProps) {
  const { t } = useTranslation();
  const {
    danceEnabled,
    rhythmAudio,
    assistEnabled: assistRunning,
    toggleDance,
  } = useBazaarDance();

  const storyPhase = useStory((s) => s.phase);
  const storyAutomatic = useStory((s) => s.automatic);
  const storyCursor = useStory((s) => s.cursor);
  const storyTotal = useStory((s) => s.lines.length);
  const storyTiming = useStory((s) => s.timing);
  const configureAuto = useStory((s) => s.configureAuto);

  const [templatesCount, setTemplatesCount] = useState(() => loadMusicTemplates().length);
  useEffect(() => {
    if (open) {
      setTemplatesCount(loadMusicTemplates().length);
    }
  }, [open]);
  const words = storyWords();
  const autoW = autoWords();

  const handleToggleAuctionAuto = (next: boolean) => {
    if (storyPhase !== 'idle') return;
    configureAuto(next, storyTiming);
  };

  return (
    <div className="space-y-4" data-testid="bazaar-hub-view">
      {/* Live Bazaar overview strip */}
      <section className="mp-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <MusicEqualizer />
          <StatusBadge tone="accent">
            ♪ {t('starlightBazaar.hub.musicTemplatesBadge', { count: templatesCount })}
          </StatusBadge>
          {desktopAvailable && (
            <>
              <StatusBadge tone={danceEnabled ? 'success' : 'neutral'} dot={danceEnabled && assistRunning}>
                {t('starlightBazaar.hub.danceStatusBadge', {
                  status: danceEnabled
                    ? t(rhythmAudio ? 'starlightBazaar.dance.modeAudio' : 'starlightBazaar.dance.modeVisual')
                    : t('redesign.status.off'),
                })}
              </StatusBadge>
              <StatusBadge tone={storyPhase === 'running' ? 'accent' : 'neutral'} dot={storyPhase === 'running'}>
                {words.title}
                {storyTotal > 0 ? ` · ${storyCursor} / ${storyTotal}` : ` · ${words.idle}`}
              </StatusBadge>
            </>
          )}
        </div>
        <Button
          variant="primary"
          size="sm"
          icon={<Music2 size={14} />}
          onClick={() => onSelectTab('music')}
        >
          {t('starlightBazaar.hub.openMusicQuick')}
        </Button>
      </section>

      {/* 3-card thematic bazaar square */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Card 1: Auto Music (Notes & Staff Motif) */}
        <article className="mp-bazaar-card group relative flex flex-col gap-3.5 overflow-hidden rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] transition-colors hover:border-accent/50">
          <MusicStaffMotif />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-accent/30 bg-accent/12 text-accent">
              <Music2 size={20} aria-hidden="true" />
            </span>
            <StatusBadge tone="accent">♪ {t('starlightBazaar.hub.musicLibraryBadge')}</StatusBadge>
          </div>
          <div className="relative z-10 space-y-1">
            <h2 className="text-base font-semibold text-text-primary">{t('music.navTitle')}</h2>
            <p className="text-caption leading-relaxed text-text-secondary">
              {t('starlightBazaar.hub.musicDesc')}
            </p>
          </div>
          <div className="relative z-10 flex items-center justify-between gap-2 rounded-lg border border-border bg-bg-primary/60 px-3 py-2 text-caption">
            <span className="inline-flex items-center gap-2 text-text-secondary">
              <MusicEqualizer />
              <span>{t('starlightBazaar.hub.musicInlineSummary', { count: templatesCount })}</span>
            </span>
            <span className="font-medium text-accent">♪ Do–Ti</span>
          </div>
          <button
            type="button"
            onClick={() => onSelectTab('music')}
            className="relative z-10 mt-auto flex items-center justify-between border-t border-border pt-3 text-caption font-semibold text-accent transition-colors hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span>{t('starlightBazaar.hub.enterMusic')}</span>
            <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </button>
        </article>

        {/* Card 2: Alai Stage Dance (Spotlight & Beat Motif) */}
        <article
          className={clsx(
            'mp-bazaar-card group relative flex flex-col gap-3.5 overflow-hidden rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] transition-colors hover:border-rose-400/55',
            !desktopAvailable && 'opacity-70',
          )}
        >
          <StageSpotlightMotif />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/12 text-rose-500 dark:text-rose-400">
              <Sparkles size={20} aria-hidden="true" />
            </span>
            {desktopAvailable ? (
              <StatusBadge tone={danceEnabled ? 'success' : 'neutral'} dot={danceEnabled && assistRunning}>
                {danceEnabled
                  ? assistRunning
                    ? t('starlightBazaar.dance.badgeRunning')
                    : t('starlightBazaar.dance.badgeArmed')
                  : t('redesign.status.off')}
              </StatusBadge>
            ) : (
              <StatusBadge tone="neutral">{t('starlightBazaar.hub.windowsDesktopOnly')}</StatusBadge>
            )}
          </div>
          <div className="relative z-10 space-y-1">
            <h2 className="text-base font-semibold text-text-primary">{t('starlightBazaar.dance.cardTitle')}</h2>
            <p className="text-caption leading-relaxed text-text-secondary">
              {t('residentAssist.features.AssistRhythm.hint')}
            </p>
          </div>
          <div className="relative z-10 flex items-center justify-between gap-2 rounded-lg border border-border bg-bg-primary/60 px-3 py-2 text-caption">
            <span className="text-text-secondary">
              {t('residentAssist.features.AssistRhythm.shortLabel')} ·{' '}
              {t(rhythmAudio ? 'starlightBazaar.dance.modeAudio' : 'starlightBazaar.dance.modeVisual')}
            </span>
            <label className="inline-flex cursor-pointer items-center">
              <input
                type="checkbox"
                role="switch"
                aria-checked={danceEnabled}
                className="peer sr-only"
                checked={danceEnabled}
                disabled={!desktopAvailable}
                aria-label={t('residentAssist.features.AssistRhythm.label')}
                onChange={(e) => toggleDance(e.target.checked)}
              />
              <SwitchTrack checked={danceEnabled} />
            </label>
          </div>
          <button
            type="button"
            disabled={!desktopAvailable}
            onClick={() => onSelectTab('dance')}
            className="relative z-10 mt-auto flex items-center justify-between border-t border-border pt-3 text-caption font-semibold text-rose-500 transition-colors hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-50 dark:text-rose-400 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span>{desktopAvailable ? t('starlightBazaar.hub.enterDance') : t('starlightBazaar.hub.windowsDesktopOnly')}</span>
            <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </button>
        </article>

        {/* Card 3: Story Auction Assistant (Auction Gavel Motif) */}
        <article
          className={clsx(
            'mp-bazaar-card group relative flex flex-col gap-3.5 overflow-hidden rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] transition-colors hover:border-violet-400/55',
            !desktopAvailable && 'opacity-70',
          )}
        >
          <AuctionGavelMotif />
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-500/12 text-violet-500 dark:text-violet-400">
              <BookOpenText size={20} aria-hidden="true" />
            </span>
            {desktopAvailable ? (
              <StatusBadge tone={storyPhase === 'running' ? 'accent' : 'neutral'} dot={storyPhase === 'running'}>
                {storyTotal > 0 ? `${storyCursor} / ${storyTotal}` : words.idle}
              </StatusBadge>
            ) : (
              <StatusBadge tone="neutral">{t('starlightBazaar.hub.windowsDesktopOnly')}</StatusBadge>
            )}
          </div>
          <div className="relative z-10 space-y-1">
            <h2 className="text-base font-semibold text-text-primary">{words.title}</h2>
            <p className="text-caption leading-relaxed text-text-secondary">{words.summary}</p>
          </div>
          <div className="relative z-10 flex items-center justify-between gap-2 rounded-lg border border-border bg-bg-primary/60 px-3 py-2 text-caption">
            <span className="truncate text-text-secondary">{autoW.automatic}</span>
            <label className="inline-flex cursor-pointer items-center">
              <input
                type="checkbox"
                role="switch"
                aria-checked={storyAutomatic}
                className="peer sr-only"
                checked={storyAutomatic}
                disabled={!desktopAvailable || storyPhase !== 'idle'}
                aria-label={autoW.automatic}
                onChange={(e) => handleToggleAuctionAuto(e.target.checked)}
              />
              <SwitchTrack checked={storyAutomatic} />
            </label>
          </div>
          <button
            type="button"
            disabled={!desktopAvailable}
            onClick={() => onSelectTab('auction')}
            className="relative z-10 mt-auto flex items-center justify-between border-t border-border pt-3 text-caption font-semibold text-violet-500 transition-colors hover:text-violet-400 disabled:cursor-not-allowed disabled:opacity-50 dark:text-violet-400 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span>{desktopAvailable ? t('starlightBazaar.hub.enterAuction') : t('starlightBazaar.hub.windowsDesktopOnly')}</span>
            <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </button>
        </article>
      </div>
    </div>
  );
}
