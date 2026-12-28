import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { CircleAlert, Eye, Play, Sparkles, Square, Volume2 } from 'lucide-react';
import { getExplorationStatusLabel } from '@/services/explorationService';
import { SwitchTrack } from '@/components/ui/SwitchTrack';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Button } from '@/components/ui/Button';
import { StageSpotlightMotif } from './BazaarMotifs';
import { useBazaarDance } from './useBazaarDance';

const STAGE_KEYS = [
  { key: 'A', labelKey: 'starlightBazaar.dance.keyLeft' },
  { key: 'W', labelKey: 'starlightBazaar.dance.keyCenter' },
  { key: 'D', labelKey: 'starlightBazaar.dance.keyRight' },
] as const;

export function BazaarDanceView() {
  const { t } = useTranslation();
  const {
    danceEnabled,
    rhythmAudio,
    assistEnabled,
    assistStatus,
    assistError,
    hotkeyLabel,
    toggleDance,
    toggleRhythmAudio,
    toggleResidentMaster,
  } = useBazaarDance();

  const [previewKey, setPreviewKey] = useState<'A' | 'W' | 'D'>('W');
  const [previewBeat, setPreviewBeat] = useState(1);

  const handleSimulateBeat = () => {
    const order: readonly ('A' | 'W' | 'D')[] = ['A', 'W', 'D'];
    setPreviewBeat((prev) => (prev + 1) % 4);
    setPreviewKey((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  };

  const statusTone =
    assistStatus === 'running'
      ? 'success'
      : assistStatus === 'starting'
        ? 'accent'
        : assistError
          ? 'warning'
          : 'neutral';

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" data-testid="bazaar-dance-view">
      {/* Left: Synchronized Rhythm Settings Card */}
      <section className="relative overflow-hidden rounded-xl border border-border bg-bg-elevated shadow-[var(--mp-card-shadow)]">
        <StageSpotlightMotif />
        <header className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-bg-primary/45 px-4 py-3">
          <div className="flex items-center gap-2 text-reading font-semibold text-text-primary">
            <Sparkles size={16} className="text-rose-500 dark:text-rose-400" aria-hidden="true" />
            <span>{t('starlightBazaar.dance.cardTitle')}</span>
          </div>
          <StatusBadge tone="neutral">
            {t('starlightBazaar.dance.syncedWithAssist', { hotkey: hotkeyLabel })}
          </StatusBadge>
        </header>

        <div className="relative z-10 divide-y divide-border">
          <label className="flex cursor-pointer items-start justify-between gap-4 px-4 py-3.5 hover:bg-bg-hover/60">
            <div className="min-w-0 space-y-1">
              <div className="text-reading font-medium text-text-primary">
                {t('residentAssist.features.AssistRhythm.label')}
              </div>
              <p className="text-caption leading-relaxed text-text-secondary">
                {t('residentAssist.features.AssistRhythm.hint')}
              </p>
            </div>
            <span className="mt-0.5 shrink-0">
              <input
                type="checkbox"
                role="switch"
                aria-checked={danceEnabled}
                className="peer sr-only"
                checked={danceEnabled}
                onChange={(e) => toggleDance(e.target.checked)}
              />
              <SwitchTrack checked={danceEnabled} />
            </span>
          </label>

          <label
            className={clsx(
              'flex cursor-pointer items-start justify-between gap-4 px-4 py-3.5 hover:bg-bg-hover/60',
              !danceEnabled && 'opacity-65',
            )}
          >
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 text-reading font-medium text-text-primary">
                {rhythmAudio ? (
                  <Volume2 size={15} className="text-rose-500 dark:text-rose-400" aria-hidden="true" />
                ) : (
                  <Eye size={15} className="text-text-muted" aria-hidden="true" />
                )}
                <span>{t('residentAssist.features.AssistRhythmAudio.label')}</span>
              </div>
              <p className="text-caption leading-relaxed text-text-secondary">
                {t('residentAssist.features.AssistRhythmAudio.hint')}
              </p>
            </div>
            <span className="mt-0.5 shrink-0">
              <input
                type="checkbox"
                role="switch"
                aria-checked={rhythmAudio}
                className="peer sr-only"
                checked={rhythmAudio}
                onChange={(e) => toggleRhythmAudio(e.target.checked)}
              />
              <SwitchTrack checked={rhythmAudio} />
            </span>
          </label>

          {/* Direct Resident Assist master trigger */}
          <div className="space-y-2.5 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 text-caption font-medium text-text-primary">
                  <span>{t('starlightBazaar.dance.assistRuntimeLabel')}</span>
                  <StatusBadge tone={statusTone} dot={assistStatus === 'running'}>
                    {getExplorationStatusLabel(assistStatus)}
                  </StatusBadge>
                </div>
                <p className="text-caption text-text-secondary">
                  {t('starlightBazaar.dance.assistRuntimeHint', { hotkey: hotkeyLabel })}
                </p>
              </div>
              <Button
                variant={assistEnabled ? 'secondary' : 'primary'}
                size="sm"
                icon={assistEnabled ? <Square size={13} /> : <Play size={13} />}
                onClick={toggleResidentMaster}
              >
                {assistEnabled
                  ? t('starlightBazaar.dance.stopAssist')
                  : t('starlightBazaar.dance.startAssist')}
              </Button>
            </div>
            {assistError && (
              <div
                role="alert"
                data-testid="bazaar-dance-error"
                className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-caption leading-relaxed text-text-primary"
              >
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                <span className="min-w-0 break-words">{assistError}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Right: Alai Stage Spotlight & Beat Keycap Preview */}
      <section className="flex flex-col overflow-hidden rounded-xl border border-border bg-bg-elevated shadow-[var(--mp-card-shadow)]">
        <header className="flex items-center justify-between gap-2 border-b border-border bg-bg-primary/45 px-4 py-3">
          <span className="text-reading font-semibold text-text-primary">
            {t('starlightBazaar.dance.stagePreviewTitle')}
          </span>
          <StatusBadge tone={danceEnabled ? 'success' : 'neutral'} dot={danceEnabled}>
            {rhythmAudio
              ? t('starlightBazaar.dance.modeAudio')
              : t('starlightBazaar.dance.modeVisual')}
          </StatusBadge>
        </header>

        <div className="flex flex-1 flex-col gap-4 p-4">
          <div className="mp-stage-spotlight relative flex flex-col items-center justify-center gap-3.5 rounded-xl border border-border px-4 py-5">
            {/* 4-beat sequencer dots */}
            <div className="flex items-center gap-2" aria-hidden="true">
              {[0, 1, 2, 3].map((beat) => (
                <span
                  key={beat}
                  className={clsx(
                    'h-2 w-2 rounded-full transition-all',
                    beat === previewBeat
                      ? 'scale-125 bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.65)] dark:bg-rose-400'
                      : 'bg-border-strong',
                  )}
                />
              ))}
            </div>

            {/* Tactile 3D A / W / D keycaps */}
            <div className="flex items-center justify-center gap-3.5">
              {STAGE_KEYS.map(({ key, labelKey }) => {
                const lit = previewKey === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPreviewKey(key)}
                    className={clsx(
                      'mp-stage-keycap flex h-14 w-14 flex-col items-center justify-center rounded-xl border font-bold transition-all focus-visible:outline-2 focus-visible:outline-accent',
                      lit
                        ? 'is-lit border-rose-500/70 bg-rose-500/18 text-rose-600 dark:border-rose-400/70 dark:bg-rose-400/20 dark:text-rose-200'
                        : 'border-border-strong bg-bg-elevated text-text-primary hover:border-rose-400/45',
                    )}
                    aria-pressed={lit}
                  >
                    <span className="text-lg leading-none">{key}</span>
                    <span className="mt-1 text-micro font-medium text-text-muted">
                      {t(labelKey)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 text-caption text-text-secondary">
              <span>{t('starlightBazaar.dance.stageHint')}</span>
              <Button variant="secondary" size="sm" onClick={handleSimulateBeat}>
                {t('starlightBazaar.dance.simulateBeat')}
              </Button>
            </div>
          </div>

          <p className="text-caption leading-relaxed text-text-secondary">
            {t('starlightBazaar.dance.audioTip')}
          </p>
        </div>
      </section>
    </div>
  );
}
