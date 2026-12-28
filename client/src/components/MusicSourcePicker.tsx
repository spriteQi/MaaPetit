import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  BookOpen,
  FileMusic,
  FlaskConical,
  Mic,
  MonitorSpeaker,
  Square,
  Upload,
} from 'lucide-react';

interface MusicSourcePickerProps {
  canStart: boolean;
  recordingMode: 'mic' | 'system' | null;
  onLibrary: () => void;
  onUpload: () => void;
  onMidi: () => void;
  onRecord: (mode: 'mic' | 'system') => void;
}

export function MusicSourcePicker({
  canStart, recordingMode, onLibrary, onUpload, onMidi, onRecord,
}: MusicSourcePickerProps) {
  const { t } = useTranslation();
  const alternatives = [
    { id: 'upload', Icon: Upload, title: t('music.file'), hint: t('music.fileHint'), onClick: onUpload },
    { id: 'midi', Icon: FileMusic, title: t('music.midi.button'), hint: t('music.midi.buttonHint'), onClick: onMidi },
    { id: 'mic', Icon: Mic, title: t('music.mic'), hint: t('music.micHint'), onClick: () => onRecord('mic') },
    { id: 'system', Icon: MonitorSpeaker, title: t('music.system'), hint: t('music.systemHint'), onClick: () => onRecord('system') },
  ] as const;

  return (
    <div className="@container mt-3">
      <button
        type="button"
        onClick={onLibrary}
        disabled={!canStart}
        data-testid="music-bugu-button"
        className="group flex w-full flex-col items-start gap-3 overflow-hidden rounded-xl border border-accent/40 bg-linear-to-r from-accent/12 to-accent/[0.04] p-4 text-left transition-colors enabled:hover:border-accent enabled:hover:bg-accent/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-55 @lg:flex-row @lg:items-center @lg:gap-4 @lg:p-5"
      >
        <span className="flex min-w-0 flex-1 items-center gap-3 @lg:gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-accent/20 bg-bg-elevated text-accent @lg:size-12">
            <BookOpen className="size-6" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-title font-bold leading-snug text-text-primary @lg:text-title">
                {t('music.library.button')}
              </span>
              <span className="rounded-md border border-accent/25 bg-accent/10 px-2 py-0.5 text-caption font-semibold text-accent">
                {t('music.library.recommended')}
              </span>
            </span>
            <span className="mt-1 block text-caption leading-relaxed text-text-secondary @lg:text-body">
              {t('music.library.buttonHint')}
            </span>
          </span>
        </span>
        <span className="inline-flex min-h-9 shrink-0 items-center justify-center gap-2 self-stretch rounded-lg bg-accent px-4 py-2 text-body font-semibold text-on-accent transition-colors group-[:enabled:hover]:bg-accent-hover @lg:self-center">
          {t('music.library.choose')}
          <ArrowRight className="size-4" aria-hidden="true" />
        </span>
      </button>

      <div className="mt-3 grid gap-2.5 @md:grid-cols-2 @4xl:grid-cols-4">
        {alternatives.map(({ id, Icon, title, hint, onClick }) => {
          const recording = recordingMode === id;
          const capture = id === 'mic' || id === 'system';
          return (
            <button
              key={id}
              type="button"
              onClick={onClick}
              disabled={!canStart && !recording}
              aria-pressed={capture ? recording : undefined}
              data-testid={`music-${id}-button`}
              className={clsx(
                'flex min-w-0 flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-55',
                recording
                  ? 'border-accent bg-accent/10'
                  : 'border-border bg-bg-primary enabled:hover:border-accent/55 enabled:hover:bg-accent/[0.05]',
              )}
            >
              <span className="flex w-full flex-wrap items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-body font-semibold text-text-primary">
                  {recording
                    ? <Square className="size-3.5 shrink-0 fill-current text-error" aria-hidden="true" />
                    : <Icon className="size-4 shrink-0 text-text-secondary" aria-hidden="true" />}
                  {recording ? t('music.stopRecording') : title}
                </span>
                <span className={clsx(
                  'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-caption font-medium',
                  id === 'system'
                    ? 'border-warning/40 bg-warning/10 text-text-primary'
                    : 'border-border bg-bg-elevated text-text-secondary',
                )}>
                  {id === 'system' && <FlaskConical className="size-3 text-warning" aria-hidden="true" />}
                  {t('music.experimental')}
                </span>
              </span>
              <span className="text-caption leading-relaxed text-text-secondary">{hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
