import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { copyTextToClipboard } from '@/components/aggregator/aggregatorUtils';
import { buildRhythmTilePlan } from '@/utils/music/rhythmAnalysis';
import { buildTilePlan } from '@/utils/music/tileMapping';
import {
  MAX_MUSIC_TEMPLATES,
  TEMPLATE_NAME_REQUIRED_ERROR,
  createMusicTemplate,
  deleteMusicTemplate,
  loadMusicTemplates,
  renameMusicTemplate,
  saveMusicTemplates,
  setMusicTemplateAnchor,
  suggestTemplateName,
  type MusicTemplate,
} from '@/utils/music/musicTemplates';
import type {
  MelodyAnalyzeRequest,
  MelodyAnalyzeResponse,
  MusicAnalysisMode,
  NoteEvent,
  RhythmAnalysis,
  TilePlan,
} from '@/utils/music/types';
import {
  MIN_TRIM_SECONDS,
  TILE_BY_ID,
  readableError,
  tileText,
  type Clip,
  type CopyState,
  type KeySelection,
} from './musicWorkbenchTypes';

interface UseMusicAnalyzerOptions {
  open: boolean;
}

export function useMusicAnalyzer({ open }: UseMusicAnalyzerOptions) {
  const { t, i18n } = useTranslation();

  const [notes, setNotes] = useState<NoteEvent[] | null>(null);
  const [rhythm, setRhythm] = useState<RhythmAnalysis | null>(null);
  const [analysisMode, setAnalysisMode] = useState<MusicAnalysisMode>('melody');
  const [analyzing, setAnalyzing] = useState(false);
  const [keySelection, setKeySelection] = useState<KeySelection>('auto');
  const [estimatedTonicPitchClass, setEstimatedTonicPitchClass] = useState<number | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const [templates, setTemplates] = useState<MusicTemplate[]>(() => loadMusicTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const analyzeRequestIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const plan: TilePlan | null = useMemo(() => {
    if (analysisMode === 'rhythm') return rhythm ? buildRhythmTilePlan(rhythm) : null;
    if (!notes || notes.length === 0) return null;
    if (keySelection !== 'auto') return buildTilePlan(notes, { anchorMidi: keySelection });
    return buildTilePlan(
      notes,
      estimatedTonicPitchClass === null ? {} : { tonicPitchClass: estimatedTonicPitchClass },
    );
  }, [analysisMode, notes, rhythm, keySelection, estimatedTonicPitchClass]);

  const activeTemplate = activeTemplateId
    ? (templates.find((item) => item.id === activeTemplateId) ?? null)
    : null;

  const cancelInFlightAnalysis = () => {
    analyzeRequestIdRef.current += 1;
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    setAnalyzing(false);
  };

  const invalidateAnalysis = () => {
    cancelInFlightAnalysis();
    setNotes(null);
    setRhythm(null);
    setEstimatedTonicPitchClass(null);
    setActiveTemplateId(null);
    setTemplateError(null);
    setAnalyzeError(null);
    setCopyState('idle');
  };

  const resetForNewClip = () => {
    invalidateAnalysis();
    setKeySelection('auto');
  };

  const applyImportedNotes = (nextNotes: NoteEvent[], nextKeySelection: KeySelection) => {
    cancelInFlightAnalysis();
    setAnalysisMode('melody');
    setNotes(nextNotes);
    setRhythm(null);
    setKeySelection(nextKeySelection);
    setEstimatedTonicPitchClass(null);
    setActiveTemplateId(null);
    setTemplateError(null);
    setAnalyzeError(null);
    setCopyState('idle');
  };

  const selectTrackNotes = (nextNotes: NoteEvent[]) => {
    setNotes(nextNotes);
    setActiveTemplateId(null);
    setKeySelection('auto');
    setCopyState('idle');
    setTemplateError(null);
  };

  const changeMode = (
    nextMode: MusicAnalysisMode,
    blockedByImport: boolean,
    onModeChanged?: () => void,
  ) => {
    if (nextMode === analysisMode) return;
    if (nextMode === 'rhythm' && blockedByImport) return;
    invalidateAnalysis();
    setAnalysisMode(nextMode);
    setKeySelection('auto');
    onModeChanged?.();
  };

  const analyzeClip = (
    clip: Clip | null,
    mono: Float32Array | null,
    trimStart: number,
    trimEnd: number,
    trimmedDuration: number,
    onBeforeAnalyze: () => void,
  ) => {
    if (!clip || !mono || analyzing) return;
    if (trimmedDuration < MIN_TRIM_SECONDS) {
      setAnalyzeError(t('music.trimTooShort'));
      return;
    }
    onBeforeAnalyze();
    setAnalyzeError(null);
    setNotes(null);
    setRhythm(null);
    setActiveTemplateId(null);
    setTemplateError(null);
    setCopyState('idle');
    setAnalyzing(true);
    const requestId = ++analyzeRequestIdRef.current;
    const rate = clip.buffer.sampleRate;
    const startSample = Math.max(0, Math.round(trimStart * rate));
    const endSample = Math.min(clip.buffer.length, Math.round(trimEnd * rate));
    const samples = mono.slice(startSample, endSample);
    try {
      let worker = workerRef.current;
      if (!worker) {
        worker = new Worker(new URL('../../workers/melodyAnalyzer.worker.ts', import.meta.url), {
          type: 'module',
        });
        worker.onmessage = (event: MessageEvent<MelodyAnalyzeResponse>) => {
          if (event.data.id !== analyzeRequestIdRef.current) return;
          setAnalyzing(false);
          if (event.data.type === 'done') {
            if (event.data.mode === 'rhythm') {
              setNotes(null);
              setRhythm(event.data.rhythm ?? { hits: [], bpm: null });
            } else {
              setRhythm(null);
              setNotes(event.data.notes);
              setEstimatedTonicPitchClass(event.data.estimatedTonicPitchClass ?? null);
            }
          } else {
            setNotes(null);
            setRhythm(null);
            setEstimatedTonicPitchClass(null);
            setAnalyzeError(i18n.t('music.workerFailed', { message: event.data.message }));
          }
        };
        worker.onerror = (event) => {
          setAnalyzing(false);
          setNotes(null);
          setRhythm(null);
          setEstimatedTonicPitchClass(null);
          setAnalyzeError(i18n.t('music.workerFailed', { message: event.message || 'worker' }));
          workerRef.current?.terminate();
          workerRef.current = null;
        };
        workerRef.current = worker;
      }
      const request: MelodyAnalyzeRequest = {
        type: 'analyze',
        id: requestId,
        samples,
        sampleRate: rate,
        mode: analysisMode,
      };
      worker.postMessage(request, [samples.buffer as ArrayBuffer]);
    } catch (error) {
      setAnalyzing(false);
      setAnalyzeError(i18n.t('music.workerFailed', { message: readableError(error) }));
    }
  };

  const copySequence = async () => {
    if (!plan) return;
    const sequenceText = plan.steps
      .map((step) => step.tiles.map((hit) => tileText(TILE_BY_ID[hit.tileId])).join(' + '))
      .join(' → ');
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    const copied = await copyTextToClipboard(sequenceText);
    setCopyState(copied ? 'copied' : 'failed');
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopyState('idle');
    }, 2400);
  };

  const saveTemplate = (sourceName: string | undefined) => {
    if (!plan || activeTemplate) return;
    if (analysisMode === 'melody' && (!notes || notes.length === 0)) return;
    if (analysisMode === 'rhythm' && !rhythm) return;
    if (templates.length >= MAX_MUSIC_TEMPLATES) {
      setTemplateError(t('music.templates.limitReached', { n: MAX_MUSIC_TEMPLATES }));
      return;
    }
    try {
      const fallback = t('music.templates.defaultName');
      const name = suggestTemplateName(
        sourceName ?? fallback,
        templates.map((item) => item.name),
        fallback,
      );
      const template =
        analysisMode === 'rhythm'
          ? createMusicTemplate({ name, mode: 'rhythm', rhythm })
          : createMusicTemplate({
              name,
              notes: notes ?? [],
              anchorMidi:
                keySelection === 'auto'
                  ? (estimatedTonicPitchClass === null ? null : plan.anchorMidi)
                  : keySelection,
            });
      const updated = [...templates, template];
      if (!saveMusicTemplates(updated)) {
        setTemplateError(t('music.templates.saveFailed'));
        return;
      }
      setTemplates(updated);
      setActiveTemplateId(template.id);
      setTemplateError(null);
    } catch (error) {
      setTemplateError(
        error instanceof Error && error.message === TEMPLATE_NAME_REQUIRED_ERROR
          ? t('music.templates.nameRequired')
          : t('music.templates.saveFailed'),
      );
    }
  };

  const renameTemplate = (id: string, name: string): boolean => {
    if (!templates.some((item) => item.id === id)) return false;
    try {
      const updated = renameMusicTemplate(templates, id, name);
      if (!saveMusicTemplates(updated)) {
        setTemplateError(t('music.templates.saveFailed'));
        return false;
      }
      setTemplates(updated);
      setTemplateError(null);
      return true;
    } catch (error) {
      setTemplateError(
        error instanceof Error && error.message === TEMPLATE_NAME_REQUIRED_ERROR
          ? t('music.templates.nameRequired')
          : t('music.templates.saveFailed'),
      );
      return false;
    }
  };

  const deleteTemplate = (id: string) => {
    const updated = deleteMusicTemplate(templates, id);
    if (updated === templates) return;
    if (!saveMusicTemplates(updated)) {
      setTemplateError(t('music.templates.saveFailed'));
      return;
    }
    setTemplates(updated);
    if (activeTemplateId === id) setActiveTemplateId(null);
    setTemplateError(null);
  };

  const useTemplate = (id: string, onBeforeUse: () => void): boolean => {
    const template = templates.find((item) => item.id === id);
    if (!template) return false;
    cancelInFlightAnalysis();
    onBeforeUse();
    setAnalyzeError(null);
    setCopyState('idle');
    setTemplateError(null);
    setEstimatedTonicPitchClass(null);
    if (template.mode === 'rhythm') {
      setAnalysisMode('rhythm');
      setNotes(null);
      setRhythm(template.rhythm ?? { hits: [], bpm: null });
      setKeySelection('auto');
    } else {
      setAnalysisMode('melody');
      setNotes(template.notes);
      setRhythm(null);
      setKeySelection(template.anchorMidi === null ? 'auto' : template.anchorMidi);
    }
    setActiveTemplateId(template.id);
    return true;
  };

  const changeAnchor = (next: KeySelection) => {
    if (activeTemplate?.mode === 'rhythm') return;
    setKeySelection(next);
    if (!activeTemplateId) return;
    const updated = setMusicTemplateAnchor(
      templates,
      activeTemplateId,
      next === 'auto' ? null : next,
    );
    if (updated === templates) return;
    setTemplates(updated);
    setTemplateError(saveMusicTemplates(updated) ? null : t('music.templates.saveFailed'));
  };

  // Cancel any in-flight analysis worker when hidden so returning to the page
  // never stays stuck in an eternal "analyzing" state.
  useEffect(() => {
    if (!open) cancelInFlightAnalysis();
  }, [open]);

  useEffect(() => {
    return () => {
      cancelInFlightAnalysis();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  return {
    notes,
    rhythm,
    analysisMode,
    analyzing,
    keySelection,
    plan,
    analyzeError,
    copyState,
    templates,
    activeTemplateId,
    activeTemplate,
    templateError,
    cancelInFlightAnalysis,
    invalidateAnalysis,
    resetForNewClip,
    applyImportedNotes,
    selectTrackNotes,
    changeMode,
    analyzeClip,
    copySequence,
    saveTemplate,
    renameTemplate,
    deleteTemplate,
    useTemplate,
    changeAnchor,
    clearTemplateError: () => setTemplateError(null),
  };
}
