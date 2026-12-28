import { useTranslation } from 'react-i18next';
import { BookOpenText } from 'lucide-react';
import { MiniGameOption } from '@/components/ui/MiniGameOption';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AuctionGavelMotif } from '@/components/starlightBazaar/BazaarMotifs';
import { PromptCard } from './components/PromptCard';
import { StoryEditor } from './components/StoryEditor';
import { SessionControls, SessionFooter } from './components/SessionControls';
import { storyWords } from './locales';
import { autoWords } from './locales/auto';
import { useStory } from './store';

export interface StoryAuctionPanelProps {
  /** `dialog` renders the compact modal launcher (default); `inline` renders the full workspace directly. */
  variant?: 'dialog' | 'inline';
}

export function StoryAuctionPanel({ variant = 'dialog' }: StoryAuctionPanelProps = {}) {
  useTranslation();
  const words = storyWords();
  const phase = useStory(state => state.phase);
  const automatic = useStory(state => state.automatic);
  const autoStage = useStory(state => state.autoStage);
  const review = useStory(state => state.phase === 'paused' && state.pending);
  const status = review ? autoWords().pending : automatic && phase === 'running' ? autoWords()[autoStage]
    : automatic && phase === 'done' ? autoWords().done : words[phase];
  const error = useStory(state => state.error);
  const cursor = useStory(state => state.cursor);
  const total = useStory(state => state.lines.length);

  const statusBadge = total > 0 && (
    <StatusBadge tone={phase === 'running' ? 'accent' : 'neutral'} dot={phase === 'running'}>
      {phase === 'idle' ? words.stories : status} · {phase !== 'idle' && `${cursor} / `}{total}
    </StatusBadge>
  );

  const body = (
    <div className="space-y-4 text-text-primary">
      {!review && <p className="text-sm leading-5 text-text-secondary">{automatic ? autoWords().intro : words.intro}</p>}
      {phase === 'idle' && (
        <>
          <PromptCard words={words} />
          <StoryEditor words={words} />
        </>
      )}
      <SessionControls words={words} />
      {!review && <p className="text-xs leading-5 text-text-secondary">{automatic ? autoWords().warning : words.warning}</p>}
      {error && <p role="alert" className="text-sm text-warning">{words[error]}</p>}
    </div>
  );

  if (variant === 'inline') {
    return (
      <section
        className="relative overflow-hidden rounded-xl border border-border bg-bg-elevated shadow-[var(--mp-card-shadow)]"
        aria-label={words.title}
        data-testid="story-auction-inline"
      >
        <AuctionGavelMotif />
        <header className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg-primary/45 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-violet-500/30 bg-violet-500/12 text-violet-500 dark:text-violet-400">
              <BookOpenText size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-reading font-semibold text-text-primary">{words.title}</h2>
              <p className="truncate text-caption text-text-secondary">{words.summary}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {statusBadge}
            <SessionFooter words={words} />
          </div>
        </header>
        <div className="relative z-10 p-4 md:p-5">{body}</div>
      </section>
    );
  }

  return (
    <MiniGameOption
      title={words.title}
      summary={words.summary}
      icon={BookOpenText}
      status={statusBadge}
      footer={<SessionFooter words={words} />}
    >
      {body}
    </MiniGameOption>
  );
}
