import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  AlertTriangle,
  AudioLines,
  Bookmark,
  BookOpen,
  Check,
  CircleAlert,
  ClipboardCopy,
  FileMusic,
  Info,
  Loader2,
  Music2,
  Sparkles,
} from 'lucide-react';
import { MusicAutoPlayPanel } from '@/components/MusicAutoPlayPanel';
import { ANCHOR_OPTIONS, midiNoteName } from '@/utils/music/tileMapping';
import type { MusicTemplate } from '@/utils/music/musicTemplates';
import {
  MUSIC_TILES,
  type MusicAnalysisMode,
  type NoteEvent,
  type RhythmAnalysis,
  type TilePlan,
} from '@/utils/music/types';
import {
  TILE_BY_ID,
  stepTooltip,
  tileText,
  type BuguImportInfo,
  type Clip,
  type CopyState,
  type KeySelection,
  type MidiImportInfo,
} from './musicWorkbenchTypes';

const TILE_TONE_ACCENTS: readonly string[] = [
  '#38bdf8', // Do
  '#818cf8', // Re
  '#a78bfa', // Mi
  '#fb7185', // Fa
  '#fbbf24', // Sol
  '#34d399', // La
  '#2dd4bf', // Ti
  '#0ea5e9', // Do↑
];

interface MusicResultSectionProps {
  open: boolean;
  clip: Clip | null;
  midiImport: MidiImportInfo | null;
  buguImport: BuguImportInfo | null;
  buguInstrumentRevision: number;
  analysisMode: MusicAnalysisMode;
  analyzing: boolean;
  canAnalyze: boolean;
  analysisActionLabel: string;
  analyzeError: string | null;
  notes: NoteEvent[] | null;
  rhythm: RhythmAnalysis | null;
  plan: TilePlan | null;
  keySelection: KeySelection;
  activeTemplate: MusicTemplate | null;
  copyState: CopyState;
  playing: boolean;
  recording: boolean;
  buguLibraryOpen: boolean;
  autoPlaySectionRef: RefObject<HTMLDivElement | null>;
  onModeChange: (mode: MusicAnalysisMode) => void;
  onAnalyze: () => void;
  onAnchorChange: (next: KeySelection) => void;
  onSaveTemplate: () => void;
  onCopySequence: () => void;
  onBeforeAutoPlaySound: () => void;
}

export function MusicResultSection({
  open,
  clip,
  midiImport,
  buguImport,
  buguInstrumentRevision,
  analysisMode,
  analyzing,
  canAnalyze,
  analysisActionLabel,
  analyzeError,
  notes,
  rhythm,
  plan,
  keySelection,
  activeTemplate,
  copyState,
  playing,
  recording,
  buguLibraryOpen,
  autoPlaySectionRef,
  onModeChange,
  onAnalyze,
  onAnchorChange,
  onSaveTemplate,
  onCopySequence,
  onBeforeAutoPlaySound,
}: MusicResultSectionProps) {
  const { t } = useTranslation();

  const warningBadge = (key: string, n: number) =>
    n > 0 ? (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-warning/35 bg-warning/10 px-2.5 py-1 text-caption font-medium text-text-primary">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
        {t(key, { n })}
      </span>
    ) : null;

  return (
    <section className="rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            <h2 className="text-reading font-semibold text-text-primary">{t('music.analyzeTitle')}</h2>
            {midiImport && (
              <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-micro font-semibold text-accent" data-testid="music-midi-badge">
                <FileMusic className="h-3 w-3" aria-hidden="true" />
                MIDI
              </span>
            )}
            {buguImport && (
              <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-micro font-semibold text-accent" data-testid="music-bugu-badge">
                <BookOpen className="h-3 w-3" aria-hidden="true" />
                {t('music.library.badge')}
              </span>
            )}
          </div>
          {!buguImport && !midiImport && (
            <p className="mt-1 text-caption leading-relaxed text-text-secondary">
              {analysisMode === 'rhythm' ? t('music.rhythm.analysisHint') : t('music.analysisHint')}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <div
            className="inline-flex rounded-lg border border-border bg-bg-primary/60 p-0.5"
            role="tablist"
            aria-label={t('music.mode.label')}
            data-testid="music-mode-switch"
          >
            <button
              type="button"
              role="tab"
              aria-selected={analysisMode === 'melody'}
              onClick={() => onModeChange('melody')}
              className={clsx(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                analysisMode === 'melody'
                  ? 'bg-accent text-on-accent'
                  : 'text-text-secondary hover:bg-accent/10 hover:text-text-primary',
              )}
              data-testid="music-mode-melody"
            >
              <Music2 className="h-3.5 w-3.5" aria-hidden="true" />
              {t('music.mode.melody')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={analysisMode === 'rhythm'}
              disabled={Boolean(midiImport || buguImport)}
              onClick={() => onModeChange('rhythm')}
              className={clsx(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40',
                analysisMode === 'rhythm'
                  ? 'bg-accent text-on-accent'
                  : 'text-text-secondary hover:bg-accent/10 hover:text-text-primary',
              )}
              data-testid="music-mode-rhythm"
            >
              <AudioLines className="h-3.5 w-3.5" aria-hidden="true" />
              {t('music.mode.rhythm')}
            </button>
          </div>
          <button
            type="button"
            onClick={onAnalyze}
            disabled={!canAnalyze}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-accent px-4 text-caption font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
            data-testid="music-analyze-button"
          >
            {analyzing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            {analysisActionLabel}
          </button>
        </div>
      </div>

      {analyzeError && (
        <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2.5 text-caption leading-relaxed text-text-primary">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{analyzeError}</span>
        </div>
      )}

      {analyzing ? (
        <div className="flex flex-col items-center justify-center gap-2 py-10 text-text-secondary" role="status" data-testid="music-analyze-status">
          <Loader2 className="h-6 w-6 animate-spin text-accent" aria-hidden="true" />
          <span className="text-caption">
            {analysisMode === 'rhythm' ? t('music.rhythm.analyzingHint') : t('music.analyzingHint')}
          </span>
        </div>
      ) : plan ? (
        <div className="mt-4 space-y-4" data-testid="music-result">
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-accent/25 bg-accent/[0.05] p-3 md:p-4">
            {analysisMode === 'rhythm' ? (
              <div className="min-w-0">
                <span className="text-caption font-medium text-text-secondary">{t('music.mode.rhythm')}</span>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent/15 px-2.5 text-caption font-semibold tabular-nums text-text-primary" data-testid="music-rhythm-summary">
                    <AudioLines className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    {t('music.rhythm.summary', { hits: plan.totalSteps })}
                  </span>
                  <span className="inline-flex h-9 items-center rounded-lg border border-border bg-bg-elevated px-2.5 text-caption font-semibold tabular-nums text-text-secondary" data-testid="music-rhythm-bpm">
                    {rhythm?.bpm ? t('music.rhythm.bpm', { bpm: rhythm.bpm }) : t('music.rhythm.bpmUnknown')}
                  </span>
                </div>
              </div>
            ) : (
              <div className="min-w-0">
                <label className="flex flex-col gap-1 text-caption font-medium text-text-secondary">
                  <span>{t('music.anchorLabel')}</span>
                  <select
                    value={String(keySelection)}
                    onChange={(event) => onAnchorChange(event.target.value === 'auto' ? 'auto' : Number(event.target.value))}
                    className="h-9 max-w-full rounded-lg border border-border bg-bg-elevated px-2.5 text-caption font-semibold text-text-primary outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/30"
                    aria-label={t('music.anchorLabel')}
                    data-testid="music-anchor-select"
                  >
                    <option value="auto">{t('music.anchorAuto')}</option>
                    {ANCHOR_OPTIONS.map((midi) => (
                      <option key={midi} value={midi}>
                        {t('music.anchorOption', { note: midiNoteName(midi) })}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {analysisMode === 'melody' && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-accent/15 px-2.5 py-1 text-caption font-semibold tabular-nums text-text-primary" data-testid="music-anchor-summary">
                  <Music2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  {t('music.anchorSummary', { note: plan.anchorName, n: plan.totalNotes })}
                </span>
              )}
              {activeTemplate ? (
                <span className="inline-flex h-9 max-w-[260px] items-center gap-1.5 rounded-lg border border-success/40 bg-success/10 px-3 text-caption font-semibold text-text-primary" data-testid="music-template-saved" title={t('music.templates.savedAs', { name: activeTemplate.name })}>
                  <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                  <span className="truncate">{t('music.templates.savedAs', { name: activeTemplate.name })}</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onSaveTemplate}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 text-caption font-semibold text-text-primary transition-colors hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  data-testid="music-save-template"
                >
                  <Bookmark className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  {t('music.templates.save')}
                </button>
              )}
              <button
                type="button"
                onClick={onCopySequence}
                className={clsx(
                  'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  copyState === 'copied'
                    ? 'border-success/50 bg-success/10 text-text-primary'
                    : 'border-accent/40 bg-accent/10 text-text-primary hover:bg-accent/20',
                )}
                data-testid="music-copy-button"
              >
                {copyState === 'copied' ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copyState === 'copied' ? t('music.copied') : copyState === 'failed' ? t('music.copyFailedShort') : t('music.copySequence')}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {analysisMode === 'melody' ? (
              <>
                {warningBadge('music.foldedCount', plan.foldedCount)}
                {warningBadge('music.snappedCount', plan.snappedCount)}
                {warningBadge('music.collapsedCount', plan.collapsedCount)}
                {warningBadge('music.droppedCount', plan.droppedCount)}
                {plan.foldedCount === 0 && plan.snappedCount === 0 && plan.collapsedCount === 0 && plan.droppedCount === 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-success/35 bg-success/10 px-2.5 py-1 text-caption font-medium text-text-primary">
                    <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                    {t('music.cleanSummary')}
                  </span>
                )}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/[0.07] px-2.5 py-1 text-caption font-medium text-text-secondary">
                <Info className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                {t('music.rhythm.cleanSummary')}
              </span>
            )}
            {copyState === 'failed' && <span className="text-caption text-error" role="alert">{t('music.copyFailed')}</span>}
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-caption font-semibold text-text-primary">{t('music.countTitle')}</h3>
              <span className="text-caption tabular-nums text-text-secondary" data-testid="music-plan-summary">
                {t('music.planSummary', { steps: plan.totalSteps, notes: plan.totalNotes })}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-8" data-testid="music-counts">
              {(() => {
                const maxCount = Math.max(1, ...MUSIC_TILES.map((item) => plan.counts[item.id]));
                return MUSIC_TILES.map((tile, idx) => {
                  const count = plan.counts[tile.id];
                  const tone = TILE_TONE_ACCENTS[idx % TILE_TONE_ACCENTS.length];
                  const ratio = count > 0 ? Math.max(14, Math.round((count / maxCount) * 100)) : 0;
                  return (
                    <div
                      key={tile.id}
                      className={clsx(
                        'relative flex flex-col items-center justify-center overflow-hidden rounded-xl border px-1.5 py-2.5',
                        count > 0 ? 'border-accent/35 bg-accent/[0.08]' : 'border-border bg-bg-primary/40 opacity-55',
                      )}
                    >
                      <span
                        className="absolute inset-x-0 top-0 h-[3px]"
                        style={{ backgroundColor: tone, opacity: count > 0 ? 0.9 : 0.25 }}
                        aria-hidden="true"
                      />
                      <span className="text-caption font-semibold leading-none text-text-primary">
                        {tile.label}
                        {tile.high && <span className="ml-0.5 align-super text-micro text-accent">↑</span>}
                      </span>
                      <span className="mt-1.5 text-heading font-bold leading-none tabular-nums text-text-primary">×{count}</span>
                      <span className="mt-2 h-1 w-full overflow-hidden rounded-full bg-bg-primary/70" aria-hidden="true">
                        <span
                          className="block h-full rounded-full transition-[width] duration-200"
                          style={{ width: `${ratio}%`, backgroundColor: tone }}
                        />
                      </span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>

          {plan.combos.length > 0 && (
            <div data-testid="music-combos">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-caption font-semibold text-text-primary">{t('music.comboTitle')}</h3>
                <span className="text-caption text-text-secondary">{t('music.comboHint')}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {plan.combos.map((combo) => (
                  <span key={combo.key} className="inline-flex items-center gap-2 rounded-lg border border-accent/35 bg-accent/[0.08] px-2.5 py-1.5 text-caption font-semibold text-text-primary" data-testid={`music-combo-${combo.key}`}>
                    {combo.tileIds.map((tileId) => tileText(TILE_BY_ID[tileId])).join(' + ')}
                    <span className="rounded bg-accent/15 px-1.5 text-caption tabular-nums">×{combo.count}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-caption font-semibold text-text-primary">{t('music.sequenceTitle')}</h3>
              <span className="text-caption text-text-secondary">
                {analysisMode === 'rhythm' ? t('music.rhythm.sequenceHint') : t('music.sequenceHint')}
              </span>
            </div>
            <ol className="mt-2 flex flex-wrap gap-2" data-testid="music-sequence">
              {plan.steps.map((step) => {
                const rhythmStep = analysisMode === 'rhythm';
                const accent = rhythmStep && (rhythm?.hits[step.index]?.accent ?? false);
                const stepLabel = rhythmStep
                  ? t('music.rhythm.stepTooltip', { index: step.index + 1, time: step.start.toFixed(2) })
                  : stepTooltip(t, step);
                return (
                  <li
                    key={step.index}
                    title={stepLabel}
                    aria-label={stepLabel}
                    className={clsx(
                      'flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5',
                      step.folded
                        ? 'border-warning/50 bg-warning/10'
                        : rhythmStep
                          ? accent ? 'border-accent/60 bg-accent/15' : 'border-border bg-bg-primary/50'
                          : 'border-accent/30 bg-accent/[0.07]',
                    )}
                    data-testid={`music-step-${step.index}`}
                  >
                    <span className="text-micro tabular-nums text-text-muted">{step.index + 1}</span>
                    {rhythmStep ? (
                      <span className="flex items-center gap-1.5" data-testid={`music-step-${step.index}-hit-${step.tiles[0].tileId}`}>
                        {accent && <span className="text-micro leading-none text-accent" aria-hidden="true">●</span>}
                        <span className="text-reading font-bold leading-none text-text-primary">{tileText(TILE_BY_ID[step.tiles[0].tileId])}</span>
                        <span className="text-micro tabular-nums text-text-secondary">{t('music.rhythm.timeShort', { time: step.start.toFixed(2) })}</span>
                      </span>
                    ) : (
                      <span className="flex items-center gap-1">
                        {step.tiles.map((hit, hitIndex) => (
                          <span key={`${hit.tileId}-${hit.sourceMidi}`} className="flex items-center gap-1" data-testid={`music-step-${step.index}-hit-${hit.tileId}`}>
                            {hitIndex > 0 && <span className="px-0.5 text-caption font-bold leading-none text-text-secondary" aria-hidden="true">+</span>}
                            <span className="text-reading font-bold leading-none text-text-primary">{tileText(TILE_BY_ID[hit.tileId])}</span>
                            <span className="text-micro text-text-secondary">{midiNoteName(hit.sourceMidi)}</span>
                            {hit.folded && <span className="rounded bg-warning/20 px-1 text-micro font-bold leading-4 text-text-primary" aria-hidden="true">↕</span>}
                            {!hit.folded && hit.deviation > 0.01 && <span className="rounded bg-bg-primary px-1 text-micro font-bold leading-4 text-text-secondary" aria-hidden="true">±</span>}
                          </span>
                        ))}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          <p className="flex items-start gap-1.5 rounded-lg bg-bg-primary/60 px-2.5 py-2 text-caption leading-relaxed text-text-secondary">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>{analysisMode === 'rhythm' ? t('music.rhythm.resultHint') : t('music.resultHint')}</span>
          </p>
        </div>
      ) : analysisMode === 'rhythm' && rhythm !== null ? (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-caption leading-relaxed text-text-primary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{t('music.rhythm.noHits')}</span>
        </div>
      ) : notes !== null && notes.length === 0 ? (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/10 px-4 py-3 text-caption leading-relaxed text-text-primary" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{t('music.noNotes')}</span>
        </div>
      ) : !clip ? (
        <p className="mt-4 rounded-xl border border-dashed border-border bg-bg-primary/50 px-4 py-6 text-center text-caption leading-relaxed text-text-secondary">
          {t('music.noClip')}
        </p>
      ) : (
        <p className="mt-4 rounded-xl border border-dashed border-border bg-bg-primary/50 px-4 py-6 text-center text-caption leading-relaxed text-text-secondary">
          {analysisMode === 'rhythm' ? t('music.rhythm.analyzeReady') : t('music.analyzeReady')}
        </p>
      )}

      <div ref={autoPlaySectionRef} className="mt-4">
        <MusicAutoPlayPanel
          plan={plan}
          rhythm={rhythm}
          preferredInstrument={buguImport?.song.instrument ?? null}
          instrumentRevision={buguInstrumentRevision}
          listening={playing || !open || recording || buguLibraryOpen}
          beforeSound={onBeforeAutoPlaySound}
        />
      </div>

      <div className="mt-4 space-y-1.5 border-t border-border pt-3 text-caption leading-relaxed text-text-secondary">
        <p>{t('music.disclaimer')}</p>
        <p>{t('music.privacyNote')}</p>
      </div>
    </section>
  );
}
