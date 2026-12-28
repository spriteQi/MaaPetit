import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isTauri } from '@/utils/paths';
import { NativeFileTooLargeError, pickNativeFiles } from '@/utils/nativeFilePicker';
import { encodeWavPcm16 } from '@/utils/music/wav';
import {
  MAX_FILE_BYTES,
  MIN_TRIM_SECONDS,
  WAVE_BUCKETS,
  clamp,
  computePeaks,
  downmixToMono,
  readableError,
  type CaptureMode,
  type Clip,
  type ClipOrigin,
} from './musicWorkbenchTypes';

interface UseMusicAudioPlayerOptions {
  open: boolean;
  onClipApplied: () => void;
  onTrimChanged: () => void;
  onSourceError: (message: string | null) => void;
  onClearRecordingLimit: () => void;
}

export function useMusicAudioPlayer({
  open,
  onClipApplied,
  onTrimChanged,
  onSourceError,
  onClearRecordingLimit,
}: UseMusicAudioPlayerOptions) {
  const { i18n } = useTranslation();

  const [clip, setClip] = useState<Clip | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loadingAudio, setLoadingAudio] = useState(false);

  const openRef = useRef(open);
  openRef.current = open;
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const playSessionRef = useRef(0);
  const playheadRef = useRef(0);
  const trimRef = useRef({ start: 0, end: 0 });

  trimRef.current = { start: trimStart, end: trimEnd };
  playheadRef.current = playhead;

  const mono = useMemo(() => (clip ? downmixToMono(clip.buffer) : null), [clip]);
  const peaks = useMemo(() => (mono ? computePeaks(mono, WAVE_BUCKETS) : null), [mono]);
  const trimmedDuration = Math.max(0, trimEnd - trimStart);

  const ensureAudioContext = () => {
    if (!audioContextRef.current) audioContextRef.current = new AudioContext();
    return audioContextRef.current;
  };

  const stopAnimation = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const stopPlayback = (resetToStart = false) => {
    playSessionRef.current += 1;
    stopAnimation();
    const node = sourceNodeRef.current;
    if (node) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // Already stopped.
      }
      node.disconnect();
      sourceNodeRef.current = null;
    }
    setPlaying(false);
    if (resetToStart) setPlayhead(trimRef.current.start);
  };

  const startPlayback = async () => {
    if (!clip || playing || trimmedDuration < 0.05) return;
    // Claim a session ID BEFORE awaiting resume() so rapid double-clicks or
    // navigating away during resume() never leak an un-stoppable source node.
    const session = ++playSessionRef.current;
    const ctx = ensureAudioContext();
    try {
      await ctx.resume();
    } catch {
      // resume() failures surface as silence.
    }
    if (playSessionRef.current !== session || !openRef.current) return;
    let offset = playheadRef.current;
    if (offset < trimStart + 0.005 || offset >= trimEnd - 0.03) offset = trimStart;
    const node = ctx.createBufferSource();
    node.buffer = clip.buffer;
    node.playbackRate.value = playbackRate;
    node.connect(ctx.destination);
    const startedAt = ctx.currentTime;
    const rate = playbackRate;
    const endAt = trimEnd;
    sourceNodeRef.current = node;
    setPlaying(true);
    setPlayhead(offset);

    const tick = () => {
      if (playSessionRef.current !== session) return;
      const current = offset + (ctx.currentTime - startedAt) * rate;
      if (current >= endAt) {
        setPlayhead(endAt);
        return;
      }
      setPlayhead(current);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    node.onended = () => {
      if (playSessionRef.current !== session) return;
      stopAnimation();
      sourceNodeRef.current = null;
      setPlaying(false);
      setPlayhead(endAt);
    };
    node.start(0, offset);
    node.stop(ctx.currentTime + (endAt - offset) / rate + 0.015);
  };

  const clearClip = () => {
    setClip(null);
    setTrimStart(0);
    setTrimEnd(0);
    setPlayhead(0);
    trimRef.current = { start: 0, end: 0 };
  };

  const applyClip = (buffer: AudioBuffer, name: string, origin: ClipOrigin) => {
    stopPlayback(false);
    setClip({ name, buffer, origin });
    setTrimStart(0);
    setTrimEnd(buffer.duration);
    setPlayhead(0);
    trimRef.current = { start: 0, end: buffer.duration };
    onSourceError(null);
    onClipApplied();
  };

  const changeTrim = (which: 'start' | 'end', rawValue: number) => {
    if (!clip || !Number.isFinite(rawValue)) return;
    const duration = clip.buffer.duration;
    const minLength = Math.min(MIN_TRIM_SECONDS, duration);
    const next =
      which === 'start'
        ? clamp(rawValue, 0, Math.max(0, trimEnd - minLength))
        : clamp(rawValue, trimStart + minLength, duration);
    if (Math.abs(next - (which === 'start' ? trimStart : trimEnd)) < 1e-4) return;
    if (playing) stopPlayback(false);
    onTrimChanged();
    if (which === 'start') {
      setTrimStart(next);
      setPlayhead((current) => clamp(current, next, trimEnd));
    } else {
      setTrimEnd(next);
      setPlayhead((current) => clamp(current, trimStart, next));
    }
  };

  const resetTrim = () => {
    if (!clip) return;
    if (playing) stopPlayback(false);
    onTrimChanged();
    setTrimStart(0);
    setTrimEnd(clip.buffer.duration);
    setPlayhead(0);
  };

  const seekPlayhead = (next: number) => {
    if (playing) stopPlayback(false);
    setPlayhead(next);
  };

  const changeRate = (nextRate: number) => {
    if (playing) stopPlayback(false);
    setPlaybackRate(nextRate);
  };

  const loadAudioFile = async (file: File) => {
    onSourceError(null);
    onClearRecordingLimit();
    if (file.size > MAX_FILE_BYTES) {
      onSourceError(i18n.t('music.fileTooLarge'));
      return;
    }
    setLoadingAudio(true);
    if (playing) stopPlayback(false);
    try {
      const ctx = ensureAudioContext();
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      applyClip(buffer, file.name, 'file');
    } catch (error) {
      onSourceError(i18n.t('music.decodeFailed', { message: readableError(error) }));
    } finally {
      setLoadingAudio(false);
    }
  };

  const pickAudioFile = async (openBrowserPicker: () => void) => {
    if (!isTauri()) {
      openBrowserPicker();
      return;
    }
    try {
      const [file] = await pickNativeFiles({
        filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac', 'opus', 'webm'] }],
        maxBytes: MAX_FILE_BYTES,
      });
      if (file) await loadAudioFile(file);
    } catch (error) {
      if (error instanceof NativeFileTooLargeError) {
        onSourceError(i18n.t('music.fileTooLarge'));
      } else {
        onSourceError(i18n.t('music.decodeFailed', { message: readableError(error) }));
      }
    }
  };

  const decodeRecordedBlob = async (blob: Blob, mode: CaptureMode) => {
    if (blob.size === 0) {
      onSourceError(i18n.t('music.decodeRecordingFailed', { message: 'empty recording' }));
      return;
    }
    setLoadingAudio(true);
    try {
      const ctx = ensureAudioContext();
      const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      applyClip(buffer, i18n.t(mode === 'mic' ? 'music.micClipName' : 'music.systemClipName'), mode);
    } catch (error) {
      onSourceError(i18n.t('music.decodeRecordingFailed', { message: readableError(error) }));
    } finally {
      setLoadingAudio(false);
    }
  };

  const exportTrim = () => {
    if (!clip) return;
    const rate = clip.buffer.sampleRate;
    const startSample = Math.max(0, Math.round(trimStart * rate));
    const endSample = Math.min(clip.buffer.length, Math.round(trimEnd * rate));
    if (endSample <= startSample) return;
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < clip.buffer.numberOfChannels; ch++) {
      channels.push(clip.buffer.getChannelData(ch).slice(startSample, endSample));
    }
    const url = URL.createObjectURL(new Blob([encodeWavPcm16(channels, rate)], { type: 'audio/wav' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${clip.name.replace(/\.[^/.]+$/, '') || 'audio'}-trimmed.wav`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  useEffect(() => {
    if (!open) stopPlayback(false);
  }, [open]);

  useEffect(() => {
    return () => {
      stopPlayback(false);
      if (audioContextRef.current) {
        void audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
    };
  }, []);

  return {
    clip,
    trimStart,
    trimEnd,
    playhead,
    playing,
    playbackRate,
    loadingAudio,
    mono,
    peaks,
    trimmedDuration,
    startPlayback,
    stopPlayback,
    clearClip,
    changeTrim,
    resetTrim,
    seekPlayhead,
    changeRate,
    loadAudioFile,
    pickAudioFile,
    decodeRecordedBlob,
    exportTrim,
  };
}
