import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AudioLines, CircleAlert, Info, Loader2, ShieldCheck, Square } from 'lucide-react';
import { HandbookModal } from '@/components/handbook/HandbookUI';
import { MusicBuguLibraryModal } from '@/components/MusicBuguLibraryModal';
import { MusicSourcePicker } from '@/components/MusicSourcePicker';
import { MusicTemplatesPanel } from '@/components/MusicTemplatesPanel';
import { MusicStaffMotif } from '@/components/starlightBazaar/BazaarMotifs';
import { isTauri } from '@/utils/paths';
import { NativeFileTooLargeError, pickNativeFiles } from '@/utils/nativeFilePicker';
import { MidiImportError, parseMidiFile } from '@/utils/music/midiImport';
import type { BuguSheet, BuguSong } from '@/utils/music/buguLibrary';
import { MusicClipSection } from './music/MusicClipSection';
import { MusicResultSection } from './music/MusicResultSection';
import { useMusicAnalyzer } from './music/useMusicAnalyzer';
import { useMusicAudioPlayer } from './music/useMusicAudioPlayer';
import { useMusicRecorder } from './music/useMusicRecorder';
import {
  BUGU_DEFAULT_ANCHOR_MIDI,
  MAX_MIDI_BYTES,
  MAX_RECORDING_SECONDS,
  MIN_TRIM_SECONDS,
  formatSeconds,
  readableError,
  type BuguImportInfo,
  type MidiImportInfo,
} from './music/musicWorkbenchTypes';

export interface MusicWorkbenchModalProps {
  open: boolean;
  variant?: 'modal' | 'page';
  /** When true, renders the workbench body directly inside a host page tab without an outer HandbookModal shell. */
  embedded?: boolean;
  backBanner?: ReactNode;
  onClose: () => void;
}

export function MusicWorkbenchModal({
  open,
  variant = 'modal',
  embedded = false,
  backBanner,
  onClose,
}: MusicWorkbenchModalProps) {
  const { t, i18n } = useTranslation();

  const [loadingMidi, setLoadingMidi] = useState(false);
  const [midiImport, setMidiImport] = useState<MidiImportInfo | null>(null);
  const [buguImport, setBuguImport] = useState<BuguImportInfo | null>(null);
  const [buguLibraryOpen, setBuguLibraryOpen] = useState(false);
  const [buguInstrumentRevision, setBuguInstrumentRevision] = useState(0);
  const [sourceError, setSourceError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const midiInputRef = useRef<HTMLInputElement>(null);
  const autoPlaySectionRef = useRef<HTMLDivElement>(null);

  const analyzer = useMusicAnalyzer({ open });

  const clearRecordingLimitRef = useRef<() => void>(() => {});
  const player = useMusicAudioPlayer({
    open,
    onClipApplied: () => {
      analyzer.resetForNewClip();
      setMidiImport(null);
      setBuguImport(null);
    },
    onTrimChanged: () => analyzer.invalidateAnalysis(),
    onSourceError: setSourceError,
    onClearRecordingLimit: () => clearRecordingLimitRef.current(),
  });

  const recorder = useMusicRecorder({
    open,
    busy: player.loadingAudio || loadingMidi,
    onBeforeStart: () => {
      setSourceError(null);
      if (player.playing) player.stopPlayback(false);
    },
    onRecorded: player.decodeRecordedBlob,
    onError: setSourceError,
  });
  clearRecordingLimitRef.current = () => recorder.setRecordingLimitReached(false);

  const handleBuguSelect = (song: BuguSong, sheet: BuguSheet) => {
    player.stopPlayback(false);
    player.clearClip();
    setSourceError(null);
    recorder.setRecordingLimitReached(false);
    setMidiImport(null);
    // Bugu sheets map physical keys A..L directly to C4 major; lock anchorMidi = 60
    // so sheets without an 'A' (Do) note are never transposed by MISSING_TONIC_PENALTY.
    analyzer.applyImportedNotes(sheet.notes, BUGU_DEFAULT_ANCHOR_MIDI);
    setBuguImport({ song, sheet });
    setBuguInstrumentRevision((revision) => revision + 1);
  };

  const loadMidiFile = async (file: File) => {
    setSourceError(null);
    recorder.setRecordingLimitReached(false);
    if (file.size > MAX_MIDI_BYTES) {
      setSourceError(i18n.t('music.midi.fileTooLarge'));
      return;
    }
    setLoadingMidi(true);
    try {
      if (player.playing) player.stopPlayback(false);
      analyzer.cancelInFlightAnalysis();
      const parsed = parseMidiFile(await file.arrayBuffer());
      player.clearClip();
      analyzer.applyImportedNotes(parsed.parts[parsed.lead].notes, 'auto');
      setBuguImport(null);
      setMidiImport({ ...parsed, name: file.name, selected: parsed.lead });
    } catch (error) {
      // Reset all prior source/result state completely on parse failure.
      player.clearClip();
      setMidiImport(null);
      setBuguImport(null);
      analyzer.invalidateAnalysis();
      if (error instanceof MidiImportError) {
        setSourceError(i18n.t(`music.midi.errors.${error.code}`, { message: error.message }));
      } else {
        setSourceError(i18n.t('music.midi.errors.invalid', { message: readableError(error) }));
      }
    } finally {
      setLoadingMidi(false);
    }
  };

  const handlePickMidiFile = async () => {
    if (!isTauri()) {
      midiInputRef.current?.click();
      return;
    }
    try {
      const [file] = await pickNativeFiles({
        filters: [{ name: 'MIDI', extensions: ['mid', 'midi', 'kar'] }],
        maxBytes: MAX_MIDI_BYTES,
      });
      if (file) await loadMidiFile(file);
    } catch (error) {
      if (error instanceof NativeFileTooLargeError) {
        setSourceError(i18n.t('music.midi.fileTooLarge'));
      } else {
        setSourceError(i18n.t('music.midi.errors.invalid', { message: readableError(error) }));
      }
    }
  };

  const handleUseTemplate = (id: string) => {
    const used = analyzer.useTemplate(id, () => {
      if (player.playing) player.stopPlayback(false);
      player.clearClip();
      recorder.setRecordingLimitReached(false);
      setMidiImport(null);
      setBuguImport(null);
    });
    if (!used) return;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        autoPlaySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  };

  const notesDuration = useMemo(
    () => analyzer.notes?.reduce((max, note) => Math.max(max, note.end), 0) ?? 0,
    [analyzer.notes],
  );

  const canStartSource = !player.loadingAudio && !loadingMidi && !recorder.recordingMode;
  const canAnalyze =
    Boolean(player.clip) &&
    !analyzer.analyzing &&
    !player.loadingAudio &&
    !loadingMidi &&
    !recorder.recordingMode &&
    player.trimmedDuration >= MIN_TRIM_SECONDS;
  const hasAnalysis =
    analyzer.analysisMode === 'rhythm' ? analyzer.rhythm !== null : analyzer.notes !== null;
  const analysisActionLabel = buguImport
    ? t('music.library.importedTitle')
    : midiImport
      ? t('music.midi.imported')
      : analyzer.analyzing
        ? t('music.analyzing')
        : hasAnalysis && player.clip
          ? t('music.reanalyze')
          : analyzer.analysisMode === 'rhythm'
            ? t('music.rhythm.analyze')
            : t('music.analyze');
  const recordingLimitLabel = formatSeconds(MAX_RECORDING_SECONDS, false);
  const recordingStatus = recorder.recordingMode
    ? t(recorder.recordingMode === 'mic' ? 'music.micRecording' : 'music.systemRecording', {
        time: formatSeconds(recorder.recordingSeconds, false),
        limit: recordingLimitLabel,
      })
    : '';

  const workbenchBody = (
      <div className="mx-auto w-full max-w-5xl space-y-4 pb-6" data-testid="music-workbench">
        <section className="relative overflow-hidden rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5">
          <MusicStaffMotif className="opacity-[0.09] dark:opacity-[0.14]" />
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-reading font-semibold text-text-primary">
              <AudioLines className="h-4 w-4 text-accent" aria-hidden="true" />
              {t('music.inputTitle')}
            </h2>
            <span className="inline-flex items-center gap-1.5 text-caption font-medium text-text-secondary">
              <ShieldCheck className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              {t('music.localBadge')}
            </span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
            className="hidden"
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void player.loadAudioFile(file);
            }}
            data-testid="music-file-input"
          />
          <input
            ref={midiInputRef}
            type="file"
            accept=".mid,.midi,audio/midi,audio/x-midi"
            className="hidden"
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void loadMidiFile(file);
            }}
            data-testid="music-midi-input"
          />
          <MusicSourcePicker
            canStart={canStartSource}
            recordingMode={recorder.recordingMode}
            onLibrary={() => {
              player.stopPlayback(false);
              setBuguLibraryOpen(true);
            }}
            onUpload={() => void player.pickAudioFile(() => fileInputRef.current?.click())}
            onMidi={() => void handlePickMidiFile()}
            onRecord={(mode) =>
              recorder.recordingMode === mode
                ? recorder.stopRecording()
                : !recorder.recordingMode && void recorder.startRecording(mode)
            }
          />
          {(player.loadingAudio || loadingMidi) && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/[0.06] px-3 py-2 text-caption text-text-primary" role="status">
              <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
              {loadingMidi ? t('music.midi.loading') : t('music.loadingAudio')}
            </div>
          )}
          {recorder.recordingMode && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-error/30 bg-error/[0.06] px-3 py-2 text-caption text-text-primary" role="status" aria-live="polite">
              <span className="flex items-center gap-2 font-medium">
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-error opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-error" />
                </span>
                {recordingStatus}
              </span>
              <button type="button" onClick={recorder.stopRecording} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-bg-elevated px-2.5 py-1 text-caption font-semibold text-text-primary transition-colors hover:border-accent/50 hover:bg-accent/10">
                <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                {t('music.stopRecording')}
              </button>
            </div>
          )}
          {recorder.recordingLimitReached && !recorder.recordingMode && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-accent/30 bg-accent/[0.06] px-3 py-2 text-caption leading-relaxed text-text-primary" role="status" data-testid="music-recording-limit-notice">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <span>{t('music.recordingLimitReached', { limit: recordingLimitLabel })}</span>
            </div>
          )}
          {sourceError && (
            <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2.5 text-caption leading-relaxed text-text-primary">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="min-w-0 whitespace-pre-line">{sourceError}</span>
            </div>
          )}
        </section>

        <MusicClipSection
          open={open}
          clip={player.clip}
          peaks={player.peaks}
          trimStart={player.trimStart}
          trimEnd={player.trimEnd}
          playhead={player.playhead}
          playing={player.playing}
          playbackRate={player.playbackRate}
          midiImport={midiImport}
          buguImport={buguImport}
          notesCount={analyzer.notes?.length ?? 0}
          notesDuration={notesDuration}
          onChangeTrim={player.changeTrim}
          onResetTrim={player.resetTrim}
          onSeekPlayhead={player.seekPlayhead}
          onStartPlayback={() => void player.startPlayback()}
          onStopPlayback={player.stopPlayback}
          onRateChange={player.changeRate}
          onExportTrim={player.exportTrim}
          onSelectMidiTrack={(selected) => {
            if (!midiImport) return;
            setMidiImport({ ...midiImport, selected });
            analyzer.selectTrackNotes(selected < 0 ? midiImport.notes : midiImport.parts[selected].notes);
          }}
        />

        <MusicResultSection
          open={open}
          clip={player.clip}
          midiImport={midiImport}
          buguImport={buguImport}
          buguInstrumentRevision={buguInstrumentRevision}
          analysisMode={analyzer.analysisMode}
          analyzing={analyzer.analyzing}
          canAnalyze={canAnalyze}
          analysisActionLabel={analysisActionLabel}
          analyzeError={analyzer.analyzeError}
          notes={analyzer.notes}
          rhythm={analyzer.rhythm}
          plan={analyzer.plan}
          keySelection={analyzer.keySelection}
          activeTemplate={analyzer.activeTemplate}
          copyState={analyzer.copyState}
          playing={player.playing}
          recording={Boolean(recorder.recordingMode)}
          buguLibraryOpen={buguLibraryOpen}
          autoPlaySectionRef={autoPlaySectionRef}
          onModeChange={(nextMode) =>
            analyzer.changeMode(nextMode, Boolean(midiImport || buguImport), () => {
              setMidiImport(null);
              setBuguImport(null);
            })
          }
          onAnalyze={() =>
            analyzer.analyzeClip(
              player.clip,
              player.mono,
              player.trimStart,
              player.trimEnd,
              player.trimmedDuration,
              () => {
                if (player.playing) player.stopPlayback(false);
              },
            )
          }
          onAnchorChange={analyzer.changeAnchor}
          onSaveTemplate={() =>
            analyzer.saveTemplate(midiImport?.name ?? buguImport?.song.title ?? player.clip?.name)
          }
          onCopySequence={() => void analyzer.copySequence()}
          onBeforeAutoPlaySound={() => player.stopPlayback(false)}
        />

        <MusicTemplatesPanel
          templates={analyzer.templates}
          activeTemplateId={analyzer.activeTemplateId}
          disabled={Boolean(recorder.recordingMode) || player.loadingAudio || loadingMidi}
          error={analyzer.templateError}
          onUse={handleUseTemplate}
          onRename={analyzer.renameTemplate}
          onDelete={analyzer.deleteTemplate}
          onClearError={analyzer.clearTemplateError}
        />

        <MusicBuguLibraryModal
          open={buguLibraryOpen}
          onClose={() => setBuguLibraryOpen(false)}
          onSelect={handleBuguSelect}
        />
      </div>
  );

  if (embedded) {
    return workbenchBody;
  }

  return (
    <HandbookModal open={open} onClose={onClose} title={t('music.title')} variant={variant} backBanner={backBanner}>
      {workbenchBody}
    </HandbookModal>
  );
}
