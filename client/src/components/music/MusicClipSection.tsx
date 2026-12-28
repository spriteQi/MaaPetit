import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  AudioLines,
  BookOpen,
  Download,
  FileAudio,
  FileMusic,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import {
  MIN_TRIM_SECONDS,
  SPEED_OPTIONS,
  WAVE_HEIGHT,
  clamp,
  formatRate,
  formatSeconds,
  type BuguImportInfo,
  type Clip,
  type MidiImportInfo,
} from './musicWorkbenchTypes';

interface MusicClipSectionProps {
  open: boolean;
  clip: Clip | null;
  peaks: Float32Array | null;
  trimStart: number;
  trimEnd: number;
  playhead: number;
  playing: boolean;
  playbackRate: number;
  midiImport: MidiImportInfo | null;
  buguImport: BuguImportInfo | null;
  notesCount: number;
  notesDuration: number;
  onChangeTrim: (which: 'start' | 'end', rawValue: number) => void;
  onResetTrim: () => void;
  onSeekPlayhead: (next: number) => void;
  onStartPlayback: () => void;
  onStopPlayback: (resetToStart?: boolean) => void;
  onRateChange: (nextRate: number) => void;
  onExportTrim: () => void;
  onSelectMidiTrack: (selected: number) => void;
}

export function MusicClipSection({
  open,
  clip,
  peaks,
  trimStart,
  trimEnd,
  playhead,
  playing,
  playbackRate,
  midiImport,
  buguImport,
  notesCount,
  notesDuration,
  onChangeTrim,
  onResetTrim,
  onSeekPlayhead,
  onStartPlayback,
  onStopPlayback,
  onRateChange,
  onExportTrim,
  onSelectMidiTrack,
}: MusicClipSectionProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragHandleRef = useRef<'start' | 'end' | null>(null);
  const [waveWidth, setWaveWidth] = useState(640);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !clip || !canvas) return;
    const update = () => setWaveWidth(Math.max(120, canvas.clientWidth || 640));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [open, clip]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !clip || !peaks) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, waveWidth);
    const height = WAVE_HEIGHT;
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(height * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const duration = clip.buffer.duration;
    if (duration <= 0) return;
    let maxPeak = 0;
    for (const value of peaks) if (value > maxPeak) maxPeak = value;
    const scale = maxPeak > 1e-6 ? 1 / maxPeak : 0;
    const xStart = (trimStart / duration) * width;
    const xEnd = (trimEnd / duration) * width;

    ctx.fillStyle = 'rgba(14, 165, 233, 0.10)';
    ctx.fillRect(xStart, 0, Math.max(0, xEnd - xStart), height);

    const mid = height / 2;
    const barStep = width / peaks.length;
    const barWidth = Math.max(1, barStep * 0.68);
    for (let i = 0; i < peaks.length; i++) {
      const x = i * barStep;
      const centerX = x + barStep / 2;
      const inSelection = centerX >= xStart && centerX <= xEnd;
      const barHeight = Math.max(1, peaks[i] * scale * (height * 0.4));
      ctx.fillStyle = inSelection ? '#0ea5e9' : 'rgba(148, 163, 184, 0.62)';
      ctx.fillRect(x, mid - barHeight, Math.min(barStep, barWidth), barHeight * 2);
    }

    ctx.fillStyle = '#0284c7';
    for (const handleX of [xStart, xEnd]) {
      ctx.fillRect(clamp(handleX - 1.5, 0, width - 3), 0, 3, height);
      const gripWidth = 8;
      const gripHeight = 30;
      ctx.beginPath();
      const rx = clamp(handleX - gripWidth / 2, 0, Math.max(0, width - gripWidth));
      const ry = mid - gripHeight / 2;
      ctx.roundRect(rx, ry, gripWidth, gripHeight, 4);
      ctx.fill();
    }

    if (playhead >= 0 && playhead <= duration) {
      const playX = (playhead / duration) * width;
      ctx.fillStyle = '#e11d48';
      ctx.fillRect(clamp(playX - 1, 0, width - 2), 0, 2, height);
    }
  }, [clip, peaks, playhead, trimEnd, trimStart, waveWidth]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!clip || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const x = clamp(event.clientX - rect.left, 0, rect.width);
    const duration = clip.buffer.duration;
    const xStart = (trimStart / duration) * rect.width;
    const xEnd = (trimEnd / duration) * rect.width;
    const distanceStart = Math.abs(x - xStart);
    const distanceEnd = Math.abs(x - xEnd);
    if (distanceStart <= 14 || distanceEnd <= 14) {
      dragHandleRef.current = distanceStart <= distanceEnd ? 'start' : 'end';
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Optional enhancement.
      }
      event.preventDefault();
      return;
    }
    onSeekPlayhead(clamp((x / rect.width) * duration, trimStart, trimEnd));
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragHandleRef.current || !clip || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    onChangeTrim(dragHandleRef.current, ratio * clip.buffer.duration);
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragHandleRef.current) return;
    dragHandleRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore.
    }
  };

  if (clip) {
    return (
      <section className="rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <AudioLines className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <h2 className="text-reading font-semibold text-text-primary">{t('music.clipTitle')}</h2>
          </div>
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-bg-primary px-2.5 py-1 text-caption text-text-secondary">
            <FileAudio className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="max-w-[260px] truncate font-medium text-text-primary">{clip.name}</span>
            <span className="text-text-muted" aria-hidden="true">·</span>
            <span className="whitespace-nowrap">
              {t('music.clipMeta', {
                duration: formatSeconds(clip.buffer.duration),
                rate: formatRate(clip.buffer.sampleRate),
                channels: clip.buffer.numberOfChannels,
              })}
            </span>
          </span>
        </div>

        <div className="mt-3 rounded-xl border border-border bg-bg-primary/70 p-2">
          <canvas
            ref={canvasRef}
            style={{ height: `${WAVE_HEIGHT}px`, width: '100%' }}
            className="block w-full cursor-crosshair touch-none select-none"
            role="img"
            aria-label={t('music.waveAria')}
            data-testid="music-waveform"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        </div>
        <p className="mt-1.5 text-caption leading-relaxed text-text-secondary">{t('music.trimHint')}</p>

        <div className="mt-3 flex flex-wrap items-end gap-2.5">
          <label className="flex flex-col gap-1 text-caption font-medium text-text-secondary">
            <span>{t('music.startLabel')}</span>
            <span className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={Math.max(0, clip.buffer.duration - Math.min(MIN_TRIM_SECONDS, clip.buffer.duration))}
                step={0.01}
                value={Number(trimStart.toFixed(2))}
                onChange={(event) => onChangeTrim('start', Number(event.target.value))}
                aria-label={t('music.trimStartAria')}
                className="h-8 w-20 rounded-lg border border-border bg-bg-primary px-2 text-right text-caption tabular-nums text-text-primary outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/30"
                data-testid="music-trim-start"
              />
              <span className="text-caption text-text-muted">{t('music.secondsUnit')}</span>
            </span>
          </label>
          <label className="flex flex-col gap-1 text-caption font-medium text-text-secondary">
            <span>{t('music.endLabel')}</span>
            <span className="flex items-center gap-1">
              <input
                type="number"
                min={Math.min(MIN_TRIM_SECONDS, clip.buffer.duration)}
                max={clip.buffer.duration}
                step={0.01}
                value={Number(trimEnd.toFixed(2))}
                onChange={(event) => onChangeTrim('end', Number(event.target.value))}
                aria-label={t('music.trimEndAria')}
                className="h-8 w-20 rounded-lg border border-border bg-bg-primary px-2 text-right text-caption tabular-nums text-text-primary outline-none focus:border-accent focus-visible:ring-2 focus-visible:ring-accent/30"
                data-testid="music-trim-end"
              />
              <span className="text-caption text-text-muted">{t('music.secondsUnit')}</span>
            </span>
          </label>
          <span className="mb-1 inline-flex h-8 items-center rounded-lg bg-accent/10 px-2.5 text-caption font-medium tabular-nums text-text-primary" data-testid="music-selection-range">
            {t('music.selectionRange', {
              start: formatSeconds(trimStart),
              end: formatSeconds(trimEnd),
            })}
          </span>
          <span className="mb-1 inline-flex h-8 items-center gap-1 text-caption tabular-nums text-text-secondary">
            <Play className="h-3 w-3 text-accent" aria-hidden="true" />
            {formatSeconds(playhead)} / {formatSeconds(clip.buffer.duration)}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => (playing ? onStopPlayback(false) : onStartPlayback())}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-caption font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            data-testid="music-play-button"
          >
            {playing ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
            {playing ? t('music.pause') : t('music.playSelection')}
          </button>
          <button
            type="button"
            onClick={onResetTrim}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-bg-primary px-3 text-caption font-medium text-text-primary transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            data-testid="music-reset-trim"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('music.trimReset')}
          </button>
          <button
            type="button"
            onClick={onExportTrim}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-bg-primary px-3 text-caption font-medium text-text-primary transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            data-testid="music-export-wav"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {t('music.exportTrim')}
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <span className="mr-1 text-caption text-text-secondary">{t('music.playbackRate')}</span>
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => onRateChange(rate)}
                className={clsx(
                  'inline-flex h-7 items-center rounded-md border px-2 text-caption font-medium tabular-nums transition-colors',
                  playbackRate === rate
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-border bg-bg-primary text-text-secondary hover:border-accent/40 hover:text-text-primary',
                )}
              >
                {rate}×
              </button>
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (midiImport) {
    return (
      <section className="rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5" data-testid="music-midi-info">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <FileMusic className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <h2 className="text-reading font-semibold text-text-primary">{t('music.midi.title')}</h2>
          </div>
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-bg-primary px-2.5 py-1 text-caption text-text-secondary">
            <span className="max-w-[260px] truncate font-medium text-text-primary">{midiImport.name}</span>
            <span className="text-text-muted" aria-hidden="true">·</span>
            <span className="whitespace-nowrap">
              {t('music.midi.meta', {
                notes: notesCount,
                duration: formatSeconds(notesDuration),
                tracks: midiImport.trackCount,
              })}
            </span>
          </span>
          <span className="inline-flex items-center rounded-lg bg-accent/10 px-2.5 py-1 text-caption font-medium tabular-nums text-text-primary">
            ♩ = {midiImport.tempoBpm}
          </span>
        </div>
        {midiImport.parts.length > 1 && (
          <label className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-text-secondary">
            {t('music.match.track')}
            <select
              className="h-9 max-w-full rounded-lg border border-border bg-bg-primary px-3 text-text-primary"
              data-testid="music-track"
              value={midiImport.selected}
              onChange={(event) => onSelectMidiTrack(Number(event.target.value))}
            >
              {midiImport.parts.map((part, i) => (
                <option key={i} value={i}>
                  {i === midiImport.lead ? '★ ' : ''}#{part.track} · CH{part.channel} {part.name}
                  {part.channel === 10 ? ' · ' + t('music.match.drums') : ' · GM ' + (part.program + 1)}
                  {' · '}{part.notes.length} ♩
                </option>
              ))}
              <option value={-1}>{t('music.match.all')}</option>
            </select>
          </label>
        )}
        <p className="mt-2 text-caption leading-relaxed text-text-secondary">{t('music.midi.hint')}</p>
      </section>
    );
  }

  if (buguImport) {
    return (
      <section className="rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5" data-testid="music-bugu-info">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 flex-none text-accent" aria-hidden="true" />
          <h2 className="text-reading font-semibold text-text-primary">{t('music.library.importedTitle')}</h2>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg border border-border bg-bg-primary px-2.5 py-1 text-caption text-text-secondary">
            <span className="max-w-[340px] truncate font-semibold text-text-primary">{buguImport.song.title}</span>
            <span className="text-text-muted" aria-hidden="true">·</span>
            <span>
              {t('music.library.meta', {
                instrument: t(`music.autoPlay.instrumentNames.${buguImport.song.instrument}`),
                bpm: buguImport.song.bpm,
                notes: notesCount,
              })}
            </span>
          </span>
          {buguImport.song.author && (
            <span className="text-caption text-text-secondary">
              {t('music.library.by', { author: buguImport.song.author })}
            </span>
          )}
        </div>
        <p className="mt-2 text-caption leading-relaxed text-text-secondary">{t('music.library.importedHint')}</p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5">
      <div className="flex items-center gap-2">
        <AudioLines className="h-4 w-4 flex-none text-accent" aria-hidden="true" />
        <h2 className="text-reading font-semibold text-text-primary">{t('music.clipTitle')}</h2>
      </div>
      <p className="mt-3 rounded-xl border border-dashed border-border bg-bg-primary/40 px-4 py-6 text-center text-caption text-text-secondary">
        {t('music.clipEmpty')}
      </p>
    </section>
  );
}
