import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { AudioLines, Bookmark, Check, Pencil, Play, Trash2, X } from 'lucide-react';
import { buildRhythmTilePlan } from '@/utils/music/rhythmAnalysis';
import { buildTilePlan } from '@/utils/music/tileMapping';
import {
  MAX_TEMPLATE_NAME_LENGTH,
  type MusicTemplate,
} from '@/utils/music/musicTemplates';

export interface MusicTemplatesPanelProps {
  templates: readonly MusicTemplate[];
  activeTemplateId: string | null;
  disabled?: boolean;
  error?: string | null;
  onUse: (id: string) => void;
  onRename: (id: string, name: string) => boolean;
  onDelete: (id: string) => void;
  onClearError: () => void;
}

/**
 * The saved-song shelf. Templates can be reused without any audio, renamed
 * inline, or deleted after a small inline confirmation.
 */
export function MusicTemplatesPanel({
  templates,
  activeTemplateId,
  disabled = false,
  error,
  onUse,
  onRename,
  onDelete,
  onClearError,
}: MusicTemplatesPanelProps) {
  const { t } = useTranslation();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      templates.map((template) => ({
        template,
        plan:
          template.mode === 'rhythm'
            ? template.rhythm
              ? buildRhythmTilePlan(template.rhythm)
              : null
            : buildTilePlan(template.notes, template.anchorMidi === null ? {} : { anchorMidi: template.anchorMidi }),
      })),
    [templates],
  );

  useEffect(() => {
    if (editingId && !templates.some((template) => template.id === editingId)) setEditingId(null);
    if (deletingId && !templates.some((template) => template.id === deletingId)) setDeletingId(null);
  }, [templates, editingId, deletingId]);

  const beginRename = (template: MusicTemplate) => {
    onClearError();
    setDeletingId(null);
    setEditingId(template.id);
    setDraftName(template.name);
  };

  const submitRename = (event?: FormEvent) => {
    event?.preventDefault();
    if (!editingId || disabled) return;
    if (!draftName.trim()) {
      onRename(editingId, draftName);
      return;
    }
    if (onRename(editingId, draftName)) {
      setEditingId(null);
      setDraftName('');
    }
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraftName('');
    onClearError();
  };

  const iconButtonClass =
    'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-bg-primary text-text-secondary transition-colors hover:border-accent/50 hover:bg-accent/10 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <section
      className="rounded-xl border border-border bg-bg-elevated p-4 shadow-[var(--mp-card-shadow)] md:p-5"
      data-testid="music-templates-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bookmark className="h-4 w-4 text-accent" aria-hidden="true" />
          <h2 className="text-reading font-semibold text-text-primary">{t('music.templates.title')}</h2>
          <span
            className="rounded-full bg-accent/10 px-2 py-0.5 text-micro font-semibold tabular-nums text-text-secondary"
            data-testid="music-template-count"
          >
            {t('music.templates.count', { n: templates.length })}
          </span>
        </div>
        <span className="text-caption text-text-secondary">{t('music.templates.subtitle')}</span>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-caption leading-relaxed text-text-primary"
          data-testid="music-template-error"
        >
          <span className="min-w-0">{error}</span>
        </div>
      )}

      {templates.length === 0 ? (
        <p
          className="mt-3 rounded-xl border border-dashed border-border bg-bg-primary/40 px-4 py-4 text-center text-caption leading-relaxed text-text-secondary"
          data-testid="music-template-empty"
        >
          {t('music.templates.empty')}
        </p>
      ) : (
        <ul className="mt-3 space-y-2" data-testid="music-template-list">
          {rows.map(({ template, plan }) => {
            const active = template.id === activeTemplateId;
            const editing = editingId === template.id;
            const deleting = deletingId === template.id;
            return (
              <li
                key={template.id}
                className={clsx(
                  'flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 transition-colors',
                  active ? 'border-accent/45 bg-accent/[0.07]' : 'border-border bg-bg-primary/50',
                )}
                data-testid="music-template-row"
                data-template-id={template.id}
                data-active={active ? 'true' : 'false'}
              >
                {editing ? (
                  <form onSubmit={submitRename} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={draftName}
                      onChange={(event) => setDraftName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          cancelRename();
                        }
                      }}
                      maxLength={MAX_TEMPLATE_NAME_LENGTH}
                      autoFocus
                      disabled={disabled}
                      aria-label={t('music.templates.renameInputAria')}
                      className="h-8 min-w-0 flex-1 rounded-lg border border-accent/50 bg-bg-elevated px-2.5 text-body font-semibold text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
                      data-testid="music-template-rename-input"
                    />
                    <button
                      type="submit"
                      disabled={disabled || !draftName.trim()}
                      aria-label={t('music.templates.saveName')}
                      title={t('music.templates.saveName')}
                      className={clsx(iconButtonClass, 'border-success/45 bg-success/10 text-success')}
                      data-action="confirm-rename"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={cancelRename}
                      aria-label={t('music.templates.cancel')}
                      title={t('music.templates.cancel')}
                      className={iconButtonClass}
                      data-action="cancel-rename"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </form>
                ) : deleting ? (
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2" role="alert">
                    <span className="min-w-0 flex-1 text-caption leading-relaxed text-text-primary">
                      {t('music.templates.deleteConfirm', { name: template.name })}
                    </span>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        onDelete(template.id);
                        setDeletingId(null);
                      }}
                      className="inline-flex h-8 items-center rounded-lg border border-error/45 bg-error/10 px-2.5 text-caption font-semibold text-text-primary transition-colors hover:bg-error/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                      data-action="confirm-delete"
                    >
                      {t('music.templates.confirmDelete')}
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => setDeletingId(null)}
                      className="inline-flex h-8 items-center rounded-lg border border-border bg-bg-primary px-2.5 text-caption font-semibold text-text-primary transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                      data-action="cancel-delete"
                    >
                      {t('music.templates.cancel')}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-body font-semibold text-text-primary" title={template.name} data-testid="music-template-name">
                          {template.name}
                        </span>
                        {template.mode === 'rhythm' && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-bg-primary px-2 py-0.5 text-micro font-semibold text-text-secondary">
                            <AudioLines className="h-3 w-3 text-accent" aria-hidden="true" />
                            {t('music.mode.rhythm')}
                          </span>
                        )}
                        {active && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-micro font-semibold text-accent">
                            <Check className="h-3 w-3" aria-hidden="true" />
                            {t('music.templates.activeBadge')}
                          </span>
                        )}
                      </div>
                      {plan && (
                        <p className="mt-1 truncate text-caption tabular-nums text-text-secondary" data-testid="music-template-meta">
                          {template.mode === 'rhythm'
                            ? t('music.templates.rhythmMeta', {
                                hits: template.rhythm?.hits.length ?? plan.totalSteps,
                                bpm: template.rhythm?.bpm ?? '—',
                              })
                            : t('music.templates.meta', {
                                steps: plan.totalSteps,
                                notes: plan.totalNotes,
                                anchor: plan.anchorName,
                              })}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUse(template.id)}
                        disabled={disabled || active}
                        className={clsx(
                          'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-caption font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed',
                          active
                            ? 'border-accent/35 bg-accent/10 text-text-primary opacity-80'
                            : 'border-accent/40 bg-accent/10 text-text-primary hover:bg-accent/20 disabled:opacity-50',
                        )}
                        data-action="use"
                      >
                        {active ? (
                          <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        ) : (
                          <Play className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        )}
                        {active ? t('music.templates.using') : t('music.templates.use')}
                      </button>
                      <button
                        type="button"
                        onClick={() => beginRename(template)}
                        disabled={disabled}
                        aria-label={t('music.templates.renameAria', { name: template.name })}
                        title={t('music.templates.rename')}
                        className={iconButtonClass}
                        data-action="rename"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClearError();
                          setEditingId(null);
                          setDeletingId(template.id);
                        }}
                        disabled={disabled}
                        aria-label={t('music.templates.deleteAria', { name: template.name })}
                        title={t('music.templates.delete')}
                        className={clsx(iconButtonClass, 'hover:border-error/45 hover:bg-error/10')}
                        data-action="delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
