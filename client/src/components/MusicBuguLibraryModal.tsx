import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BookOpen,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  Guitar,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { DialogFrame } from '@/components/ui/DialogFrame';
import { openExternalUrl } from '@/components/aggregator/aggregatorUtils';
import {
  BUGU_LIBRARY_SITE_URL,
  BuguLibraryError,
  BuguSheetError,
  loadBuguCatalog,
  parseBuguSheet,
  type BuguCatalog,
  type BuguInstrument,
  type BuguSheet,
  type BuguSong,
} from '@/utils/music/buguLibrary';

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';
type InstrumentFilter = 'all' | BuguInstrument;
type DifficultyFilter = 0 | 1 | 2 | 3;

export interface MusicBuguLibraryModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (song: BuguSong, sheet: BuguSheet) => void;
}

/**
 * 布谷小调公开曲库的选谱弹窗。
 *
 * 目录只通过本机后端读取；选中的顺序谱在本地解析，不会把任何音频或曲谱内容上传。
 */
export function MusicBuguLibraryModal({ open, onClose, onSelect }: MusicBuguLibraryModalProps) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<BuguCatalog | null>(null);
  const [status, setStatus] = useState<LoadStatus>('idle');
  const [loadError, setLoadError] = useState<BuguLibraryError['code'] | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [instrument, setInstrument] = useState<InstrumentFilter>('all');
  const [difficulty, setDifficulty] = useState<DifficultyFilter>(0);
  const requestRef = useRef(0);

  const fetchCatalog = async () => {
    const requestId = ++requestRef.current;
    setStatus('loading');
    setLoadError(null);
    try {
      const next = await loadBuguCatalog();
      if (requestId !== requestRef.current) return;
      setCatalog(next);
      setStatus('ready');
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setLoadError(error instanceof BuguLibraryError ? error.code : 'requestFailed');
      setStatus('error');
    }
  };

  useEffect(() => {
    if (open && status === 'idle') void fetchCatalog();
  }, [open, status]);

  useEffect(() => () => {
    requestRef.current += 1;
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setInstrument('all');
    setDifficulty(0);
    setSelectionError(null);
  }, [open]);

  const songs = catalog?.songs ?? [];
  const visibleSongs = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return songs.filter((song) => {
      if (instrument !== 'all' && song.instrument !== instrument) return false;
      if (difficulty !== 0 && song.difficulty !== difficulty) return false;
      if (!needle) return true;
      return [song.title, song.subtitle, song.author, ...song.tags]
        .some((text) => text?.toLocaleLowerCase().includes(needle));
    });
  }, [difficulty, instrument, query, songs]);
  const filtersActive = Boolean(query.trim()) || instrument !== 'all' || difficulty !== 0;

  const clearFilters = () => {
    setQuery('');
    setInstrument('all');
    setDifficulty(0);
  };

  const handleChoose = (song: BuguSong) => {
    setSelectionError(null);
    try {
      onSelect(song, parseBuguSheet(song.sheet, song.bpm));
      onClose();
    } catch (error) {
      setSelectionError(
        error instanceof BuguSheetError
          ? t(`music.library.sheetErrors.${error.code}`)
          : t('music.library.parseFailed'),
      );
    }
  };

  return (
    <DialogFrame
      open={open}
      onClose={onClose}
      title={t('music.library.title')}
      description={t('music.library.description')}
      closeLabel={t('common.close')}
      width={760}
      bodyClassName="flex flex-col gap-3"
      testId="music-bugu-dialog"
      footer={(
        <>
          <button
            type="button"
            onClick={() => void openExternalUrl(BUGU_LIBRARY_SITE_URL)}
            className="mr-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-caption font-medium text-accent transition-colors hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            {t('music.library.openSite')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg border border-border bg-bg-primary px-3 text-caption font-medium text-text-primary transition-colors hover:border-accent/50 hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {t('common.close')}
          </button>
        </>
      )}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-secondary"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('music.library.searchLabel')}
            placeholder={t('music.library.searchPlaceholder')}
            className="h-9 w-full rounded-lg border border-border bg-bg-primary pl-9 pr-3 text-caption text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
            data-testid="music-bugu-search"
          />
        </div>
        <label className="flex items-center gap-1.5 text-caption text-text-secondary">
          <span className="sr-only">{t('music.library.instrument')}</span>
          <select
            aria-label={t('music.library.instrument')}
            value={instrument}
            onChange={(event) => setInstrument(event.target.value as InstrumentFilter)}
            className="h-9 rounded-lg border border-border bg-bg-primary px-2 text-caption text-text-primary focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
            data-testid="music-bugu-instrument-filter"
          >
            <option value="all">{t('music.library.allInstruments')}</option>
            <option value="recorder">{t('music.autoPlay.instrumentNames.recorder')}</option>
            <option value="guitar">{t('music.autoPlay.instrumentNames.guitar')}</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-caption text-text-secondary">
          <span className="sr-only">{t('music.library.difficulty')}</span>
          <select
            aria-label={t('music.library.difficulty')}
            value={difficulty}
            onChange={(event) => setDifficulty(Number(event.target.value) as DifficultyFilter)}
            className="h-9 rounded-lg border border-border bg-bg-primary px-2 text-caption text-text-primary focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
            data-testid="music-bugu-difficulty-filter"
          >
            <option value={0}>{t('music.library.allDifficulties')}</option>
            <option value={1}>{t('music.library.difficultyNames.1')}</option>
            <option value={2}>{t('music.library.difficultyNames.2')}</option>
            <option value={3}>{t('music.library.difficultyNames.3')}</option>
          </select>
        </label>
      </div>

      {selectionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-caption leading-relaxed text-text-primary"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{selectionError}</span>
        </div>
      )}

      {status === 'loading' && (
        <div
          role="status"
          className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-bg-primary/40 px-4 py-10 text-center text-caption text-text-secondary"
          data-testid="music-bugu-loading"
        >
          <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
          {t('music.library.loading')}
        </div>
      )}

      {status === 'error' && (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-xl border border-warning/35 bg-warning/10 px-4 py-8 text-center"
          data-testid="music-bugu-error"
        >
          <CircleAlert className="h-5 w-5 text-warning" aria-hidden="true" />
          <span className="text-caption leading-relaxed text-text-primary">
            {t(`music.library.loadErrors.${loadError ?? 'requestFailed'}`)}
          </span>
          <button
            type="button"
            onClick={() => void fetchCatalog()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 text-caption font-semibold text-text-primary transition-colors hover:bg-accent/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            data-testid="music-bugu-retry"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('music.library.retry')}
          </button>
        </div>
      )}

      {status === 'ready' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-text-secondary">
            <span className="tabular-nums" data-testid="music-bugu-count">
              {t('music.library.count', { shown: visibleSongs.length, total: songs.length })}
            </span>
            <button
              type="button"
              onClick={() => void fetchCatalog()}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-text-secondary transition-colors hover:bg-accent/10 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              {t('music.library.retry')}
            </button>
          </div>

          {visibleSongs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-bg-primary/40 px-4 py-8 text-center text-caption text-text-secondary">
              <span>{t('music.library.empty')}</span>
              {filtersActive && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-caption font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {t('music.library.clearFilters')}
                </button>
              )}
            </div>
          ) : (
            <ul className="grid gap-2 md:grid-cols-2" data-testid="music-bugu-list">
              {visibleSongs.map((song) => (
                <li key={song.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => handleChoose(song)}
                    aria-label={t('music.library.useAria', { title: song.title })}
                    className="group flex h-full w-full flex-col gap-2 rounded-xl border border-border bg-bg-primary/50 p-3 text-left transition-colors hover:border-accent/55 hover:bg-accent/[0.05] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    data-testid={`music-bugu-song-${song.id}`}
                  >
                    <span className="flex w-full items-start justify-between gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="break-words text-body font-semibold leading-snug text-text-primary">
                            {song.title}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-micro font-medium text-text-secondary">
                            {song.instrument === 'guitar' ? (
                              <Guitar className="h-3 w-3 text-accent" aria-hidden="true" />
                            ) : (
                              <BookOpen className="h-3 w-3 text-accent" aria-hidden="true" />
                            )}
                            {t(`music.autoPlay.instrumentNames.${song.instrument}`)}
                          </span>
                          {song.difficulty && (
                            <span className="inline-flex items-center rounded-md border border-border bg-bg-elevated px-1.5 py-0.5 text-micro font-medium text-text-secondary">
                              {t(`music.library.difficultyNames.${song.difficulty}`)}
                            </span>
                          )}
                        </span>
                        {song.subtitle && (
                          <span className="mt-1 block break-words text-caption leading-relaxed text-text-secondary">
                            {song.subtitle}
                          </span>
                        )}
                      </span>
                      <ChevronRight
                        className="mt-0.5 h-4 w-4 shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                        aria-hidden="true"
                      />
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-micro leading-relaxed text-text-secondary">
                      <span className="font-semibold tabular-nums text-text-primary">
                        {t('music.library.bpm', { bpm: song.bpm })}
                      </span>
                      {song.author && <span>{t('music.library.by', { author: song.author })}</span>}
                      {song.tags.slice(0, 4).map((tag) => (
                        <span key={tag} className="rounded bg-bg-elevated px-1.5 py-0.5">
                          #{tag}
                        </span>
                      ))}
                    </span>
                    {song.notes && (
                      <span className="line-clamp-2 break-words text-micro leading-relaxed text-text-secondary">
                        {song.notes}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </DialogFrame>
  );
}
