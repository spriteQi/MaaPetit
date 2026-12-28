import { Copy, Pause, Play, SkipBack } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SelectDropdown } from '@/components/ui/SelectDropdown';
import { SwitchTrack } from '@/components/ui/SwitchTrack';
import type { StoryWords } from '../locales';
import { useStory } from '../store';
import { autoWords } from '../locales/auto';
import { validTiming } from '../services/automation';
import { AutoSettings } from './AutoSettings';

function RecognitionPreview() {
  const regions = useStory(state => state.regions);
  const t = autoWords();
  if (!regions) return null;
  return (
    <details className="mt-3 text-xs text-text-secondary">
      <summary className="cursor-pointer">{t.regions}</summary>
      <div className="mt-2 flex items-center gap-4">
        <svg viewBox="0 0 1280 720" className="w-44 max-w-1/2 rounded border border-border bg-bg-primary" aria-hidden>
          {[regions.timer, regions.composer].map(([x, y, width, height], index) => width > 0 && (
            <rect key={index} x={x} y={y} width={width} height={height} rx="5"
              fill="currentColor" className={index ? 'text-accent' : 'text-warning'} />
          ))}
        </svg>
        <div className="space-y-2">
          <p><span className="text-warning">●</span> {t.timer} · {regions.timer[2] ? t.found : t.missing}</p>
          <p><span className="text-accent">●</span> {t.field} · {regions.composer[2] ? t.found : t.missing}</p>
        </div>
      </div>
    </details>
  );
}

const keys = ['Ctrl', 'Alt', 'Ctrl+Shift', 'Shift', ''].flatMap(modifier =>
  [1, 2, 3, 4, 6, 7, 8, 9, 10, 11].map(n => [modifier, 'F' + n].filter(Boolean).join('+'))
).filter(key => key !== 'Alt+F4');

const keyOptions = keys.map(key => ({ value: key, label: key }));

export function SessionControls({ words }: { words: StoryWords }) {
  const { hotkey, setKey, preview, setPreview, phase, busy, cursor, lines, copy, automatic, autoStage, pending, resolvePending } = useStory();
  const t = autoWords();
  const review = phase === 'paused' && pending;
  let status: string = words[phase];
  if (automatic) {
    if (phase === 'done') status = t.done;
    else if (phase === 'running' || (phase === 'paused' && autoStage !== 'armed')) status = t[autoStage];
  }
  return (
    <>
      {(phase === 'idle' || (automatic && phase === 'paused' && !review)) && <AutoSettings />}
      {phase !== 'idle' && (
        <section className="rounded-xl border border-border bg-bg-secondary p-4">
          <div className="flex justify-between text-sm font-medium">
            <span>{review ? t.pending : status}</span>
            <span className="tabular-nums">{cursor} / {lines.length}</span>
          </div>
          <div className="my-3 h-1.5 overflow-hidden rounded-full bg-bg-tertiary">
            <div className="h-full rounded-full bg-cta-bg" style={{ width: (100 * cursor / lines.length) + '%' }} />
          </div>
          <p aria-live="polite" className="max-h-36 overflow-auto text-sm leading-6 break-words select-text">
            {pending ? lines[cursor] : cursor ? lines[cursor - 1] : hotkey + ' · ' + (automatic ? t.toggle : words.next)}
          </p>
          {review && <>
            <p role="alert" className="mt-2 text-xs leading-5 text-text-secondary">{status} · {t.reviewHint}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => resolvePending(true)}>{t.markSent}</Button>
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => resolvePending(false)}>{t.keepLine}</Button>
            </div>
          </>}
          {automatic && <RecognitionPreview />}
          {!automatic && <div className="mt-3 flex gap-2">
            <Button variant="secondary" size="sm" icon={<SkipBack size={14} />} disabled={cursor < 2 || busy}
              onClick={() => void copy('previous')}>{words.previous}</Button>
            <Button variant="secondary" size="sm" icon={<Copy size={14} />} disabled={!cursor || busy}
              onClick={() => void copy('repeat')}>{words.repeat}</Button>
          </div>}
        </section>
      )}
      {!review && <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-3">
          <span>{automatic ? t.toggle : words.next}</span>
          <SelectDropdown
            ariaLabel={automatic ? t.toggle : words.next}
            value={hotkey}
            disabled={busy || phase === 'running' || phase === 'done'}
            onChange={setKey}
            align="start"
            minMenuWidth={132}
            triggerClassName="mp-control-sm"
            options={keyOptions}
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2">{words.preview}
          <input type="checkbox" className="peer sr-only" checked={preview} onChange={e => setPreview(e.target.checked)} />
          <SwitchTrack checked={preview} />
        </label>
      </div>}
    </>
  );
}

export function SessionFooter({ words }: { words: StoryWords }) {
  const { busy, lines, phase, start, stop, automatic, timing, pending } = useStory();
  const running = phase === 'running';
  return (
    <>
      {phase !== 'idle' && (
        <Button variant="secondary" disabled={busy} onClick={() => void stop(true)}>{words.end}</Button>
      )}
      {phase !== 'done' && !(phase === 'paused' && pending) && (
        <Button variant="primary" disabled={busy || !lines.length || (automatic && !validTiming(timing))} icon={running ? <Pause size={15} /> : <Play size={15} />}
          onClick={() => void (running ? stop(false) : start())}>
          {running ? words.pause : automatic ? autoWords().arm : phase === 'paused' ? words.resume : words.start}
        </Button>
      )}
    </>
  );
}
