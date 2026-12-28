import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { randomUUID } from '@/utils/randomUUID';
import {
  ALBUM_SECTIONS,
  AlbumMismatchError,
  commitAlbumSync,
  CREATURE_TABS,
  livingSectionOf,
  loadLivingNames,
  readCreatureCounts,
  resolveAlbumItemId,
  type CreatureTab,
  planAlbumSync,
  prepareDishProgress,
  readAlbumProgress,
  setDishProgressStorage,
  type AlbumResults,
  type AlbumSectionKey,
  type AlbumSyncPlan,
  type AlbumSuggestion,
  type AlbumTab,
  type AlbumTabSummary,
} from '@/utils/albumProgress';
import { recallChoices, rememberChoices } from '@/utils/albumCorrections';
import { apiGet } from '@/utils/backendApi';
import i18n from '@/i18n';
import { isTauri } from '@/utils/paths';
import { syncCollectedIngredients } from '@/services/cuisineCollectedSync';
import { cuisineDishProgressStorage } from '@/stores/cuisineRecordStore';

// 菜品收集写进游戏当前账号的料理记录，和料理食谱工作台里的勾选是同一份
setDishProgressStorage(cuisineDishProgressStorage);

/** 最近一次对齐的料理记录账号：菜品收集写进它，食材收集也写进它 */
let dishAccount: string | null = null;

/** 对齐到游戏当前账号再读菜品收集；写入前都要调用，弹窗期间工作台可能切了查看的账号 */
async function alignDishProgress(): Promise<void> {
  dishAccount = await prepareDishProgress();
}

/**
 * Commit album progress (the cooking record write is awaited and rolled back as a whole on failure),
 * then mirror the collected ingredients into the same account's cooking record for the inventory scan.
 */
async function commitAndRecordAlbum(plan: AlbumSyncPlan): Promise<string> {
  const message = await commitAlbumSync(plan);
  await syncCollectedIngredients(dishAccount);
  return message;
}

/** 正在写入确认后的结果：期间不接受新的确认、扫描或选项修改 */
function albumLocked(): boolean {
  const { busy, saving } = useAlbum.getState();
  return busy || saving;
}

const INSTANCE_ID = 'maapetit-album-sync';
const LAST_SESSION_KEY = 'maapetit-album-session-v1';

export type AlbumSyncReport = {
  session?: string;
  status?: 'running' | 'succeeded' | 'failed' | 'stopped';
  sections?: AlbumSectionKey[];
  lines: string[];
  results: AlbumResults | null;
  skipped?: Partial<Record<AlbumTab, number>>;
};

export interface AlbumReview {
  report: AlbumSyncReport;
  overwrite: boolean;
  rows: AlbumSuggestion[];
  sourceResults?: AlbumResults;
}

type AlbumState = {
  busy: boolean;
  retrying: boolean;
  stopping: boolean;
  speed: number;
  overwrite: boolean;
  sections: AlbumSectionKey[];
  creatureTabs: CreatureTab[];
  skipUnchanged: boolean;
  lines: string[];
  lastPlan: AlbumSyncPlan | null;
  pendingPlan: AlbumSyncPlan | null;
  review: AlbumReview | null;
  /** 正在写入确认覆盖或纠错框选择的结果 */
  saving: boolean;
};

export const useAlbum = create<AlbumState>(() => ({
  busy: false,
  retrying: false,
  stopping: false,
  speed: 1,
  overwrite: false,
  sections: ['creature', 'plant', 'dishes'],
  creatureTabs: [...CREATURE_TABS],
  skipUnchanged: false,
  lines: [],
  lastPlan: null,
  pendingPlan: null,
  review: null,
  saving: false,
}));

let cancellation: AbortController | null = null;
let lastReportResults: AlbumResults | null = null;

function notifyToast(kind: 'success' | 'error' | 'warning', message: string): void {
  void import('sonner').then(({ toast }) => {
    toast[kind](message);
  });
}

// Agent reports and older caches use a plain Chinese line for this recoverable error.
const OPEN_ALBUM_HOME_LINE = '请在游戏中打开万象收藏首页，保持默认分组。';

function safeReportLines(report: AlbumSyncReport | null | undefined): string[] {
  if (!Array.isArray(report?.lines)) return [];
  return report.lines
    .filter((line): line is string => typeof line === 'string')
    .map((line) => line === OPEN_ALBUM_HOME_LINE ? i18n.t('album.openHome') : line);
}

async function readAlbumReport(session: string): Promise<AlbumSyncReport | null> {
  if (isTauri()) {
    return invoke<AlbumSyncReport | null>('read_album_sync', { session });
  }
  return apiGet<AlbumSyncReport | null>(`/album-sync?session=${encodeURIComponent(session)}`);
}

/** 读扫描的最终结果，并准备好核对名字要用的物品表 */
async function readFinalReport(session: string): Promise<AlbumSyncReport | null> {
  const report = await readAlbumReport(session);
  await loadLivingNames(report?.results);
  return report;
}

/** 从家具或服饰页打开同步前选的分类；回到别的页面再打开时恢复 */
let sectionsBeforePreset: AlbumSectionKey[] | null = null;

/** 打开同步窗口时调用：家具页、服饰页（`section`）只选自己，其他页面用平时的选择 */
export function presetAlbumSections(section?: AlbumSectionKey): void {
  const { sections, pendingPlan } = useAlbum.getState();
  if (albumLocked() || pendingPlan) return;
  if (section) {
    sectionsBeforePreset ??= sections;
    useAlbum.setState({ sections: [section] });
  } else if (sectionsBeforePreset) {
    useAlbum.setState({ sections: sectionsBeforePreset });
    sectionsBeforePreset = null;
  }
}

export function setAlbumOverwrite(overwrite: boolean): void {
  if (albumLocked()) return;
  lastReportResults = null;
  useAlbum.setState((current) => ({
    overwrite,
    pendingPlan: null,
    review: null,
    lines: current.pendingPlan ? [...current.lines, i18n.t('album.cancelled')] : current.lines,
  }));
}

export function toggleAlbumSection(section: AlbumSectionKey): void {
  const { sections } = useAlbum.getState();
  if (albumLocked()) return;
  const exists = sections.includes(section);
  if (exists && sections.length <= 1) return;
  const next = exists ? sections.filter((item) => item !== section) : [...sections, section];
  lastReportResults = null;
  useAlbum.setState((current) => ({
    sections: next,
    pendingPlan: null,
    lines: current.pendingPlan ? [...current.lines, i18n.t('album.cancelled')] : current.lines,
  }));
}

export function toggleCreatureTab(tab: CreatureTab): void {
  const { creatureTabs } = useAlbum.getState();
  if (albumLocked() || (creatureTabs.includes(tab) && creatureTabs.length === 1)) return;
  lastReportResults = null;
  useAlbum.setState((current) => ({
    creatureTabs: creatureTabs.includes(tab)
      ? creatureTabs.filter((key) => key !== tab)
      : [...creatureTabs, tab],
    pendingPlan: null,
    lines: current.pendingPlan ? [...current.lines, i18n.t('album.cancelled')] : current.lines,
  }));
}

// A failed task may have cached complete earlier tabs. Only present suggestions;
// do not commit a partially scanned batch or use it to replace existing progress.
function reviewFailedScan(report: AlbumSyncReport, overwrite: boolean): void {
  if (report.status !== 'failed' || !report.results) return;
  try {
    const plan = planAlbumSync(report.results, overwrite);
    const rows = plan.summaries.flatMap((summary) => summary.suggestions);
    if (rows.length) {
      useAlbum.setState({
        review: { report, overwrite, rows, sourceResults: report.results },
      });
    }
  } catch (error) {
    if (!(error instanceof AlbumMismatchError)) return;
    const rows = error.mismatches.flatMap((summary) => summary.suggestions);
    if (rows.length) {
      useAlbum.setState({
        review: { report, overwrite, rows, sourceResults: report.results },
      });
    }
  }
}

async function applyReport(
  report: AlbumSyncReport,
  overwrite: boolean,
  sourceResults?: AlbumResults,
): Promise<void> {
  if (!report.results) throw new Error(i18n.t('album.noCache'));
  const originalResults = sourceResults ?? report.results;
  const reportLines = safeReportLines(report);
  if (
    !Object.keys(report.results).length &&
    report.status === 'succeeded' &&
    Object.keys(report.skipped ?? {}).length
  ) {
    const message = i18n.t('album.skippedAll');
    useAlbum.setState({ lines: [...reportLines, message], lastPlan: null });
    notifyToast('success', message);
    return;
  }
  const offerReview = (summaries: AlbumTabSummary[]) => {
    const rows = summaries.flatMap((summary) => summary.suggestions);
    useAlbum.setState({
      review: rows.length
        ? { report, overwrite, rows, sourceResults: originalResults }
        : null,
    });
  };
  try {
    let plan = planAlbumSync(report.results, overwrite);
    if (!overwrite && report.status === 'succeeded' && plan.totalUnmatched) {
      const hits = recallChoices(report.results, plan.summaries.flatMap((s) => s.suggestions));
      if (hits.length) {
        const results = { ...report.results };
        for (const { tab, index, label } of hits) {
          const source = results[tab]!;
          const names = [...source.names];
          names[index] = label;
          results[tab] = { ...source, names };
        }
        plan = planAlbumSync(results, false);
        const message = i18n.t('album.recalled', { count: hits.length });
        report = { ...report, results, lines: [...reportLines, message] };
      }
    }
    await applyAlbumPlan(plan, safeReportLines(report), report.results ?? undefined);
    // 覆盖时别的分类数量对得上才会走到这里，不用再核对；家具和服饰不核对数量，认不准的名字仍然给出候选
    offerReview(overwrite ? plan.summaries.filter(({ tab }) => livingSectionOf(tab) !== null) : plan.summaries);
  } catch (error) {
    if (error instanceof AlbumMismatchError) {
      offerReview(error.mismatches);
      // Keep the toast short, but show every blocked tab in the scan/replay log.
      const details = error.mismatches.map(({ tab, matched, expected, unmatched }) => {
        const counts = `${i18n.t(`album.${tab}`)} ${matched}/${expected}`;
        if (!unmatched.length) return counts;
        const names = unmatched.slice(0, 20).map((name) => name.replace(/\s+/g, ' ').slice(0, 64));
        if (unmatched.length > names.length) names.push('…');
        return `${counts} · ${i18n.t('album.blockedUnmatched')}: ${names.join('、')}`;
      });
      useAlbum.setState({ lines: [...safeReportLines(report), details.join('\n')], lastPlan: null });
    }
    throw error;
  }
}

export async function applyAlbumChoices(
  review: AlbumReview,
  choices: ReadonlyMap<number, string>,
  remember = false,
): Promise<void> {
  const stale = () => {
    const state = useAlbum.getState();
    return state.busy || state.review !== review || review.overwrite !== state.overwrite;
  };
  if (stale() || useAlbum.getState().saving || !choices.size) return;
  // Copy only edited tabs. Never alter the cached scan or bypass count/deletion checks.
  const results = { ...review.report.results };
  const selected: AlbumResults = {};
  const used = new Set<string>();
  for (const [rowIndex, label] of choices) {
    const row = review.rows[rowIndex];
    if (!row?.candidates.includes(label)) return;
    const canonical = resolveAlbumItemId(row.tab, label);
    const key = `${row.tab}:${canonical ?? label}`;
    if (used.has(key)) return;
    used.add(key);
    const tab = results[row.tab];
    if (!tab || tab.names[row.index] !== row.raw) return;
    if (review.report.status === 'failed') {
      const picked = selected[row.tab] ??= { count: 0, names: [] };
      picked.names.push(label);
      picked.count++;
      continue;
    }
    const names = [...tab.names];
    names[row.index] = label;
    results[row.tab] = { ...tab, names };
  }
  useAlbum.setState({ saving: true });
  try {
    // 和开始同步一样先对齐到游戏当前账号：纠错框打开期间工作台可能切了查看的账号
    await alignDishProgress();
    if (stale()) return;
    if (review.report.status === 'failed') {
      const plan = planAlbumSync(selected, false);
      const message = await commitAndRecordAlbum(plan);
      const rows = review.rows
        .filter((_, index) => !choices.has(index))
        .map((row) => ({
          ...row,
          candidates: row.candidates.filter((candidate) => {
            const canonical = resolveAlbumItemId(row.tab, candidate);
            return !used.has(`${row.tab}:${canonical ?? candidate}`);
          }),
        }))
        .filter((row) => row.candidates.length > 0);
      useAlbum.setState((current) => ({
        lines: [...current.lines, message],
        review: rows.length ? { ...review, rows } : null,
      }));
      notifyToast('success', message);
      return;
    }
    const originalResults = review.sourceResults ?? review.report.results;
    await applyReport({ ...review.report, results }, review.overwrite, originalResults ?? undefined);
    if (remember && !review.overwrite && review.report.status === 'succeeded' && originalResults) {
      try {
        rememberChoices(originalResults, review.rows, choices);
      } catch {
        notifyToast('warning', i18n.t('album.memoryFailed'));
      }
    }
    if (useAlbum.getState().review === review) useAlbum.setState({ review: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useAlbum.setState((current) => ({ lines: [...current.lines, message] }));
    notifyToast('error', message);
  } finally {
    useAlbum.setState({ saving: false });
  }
}

export async function applyAlbumPlan(
  plan: AlbumSyncPlan,
  reportLines?: string[],
  sourceResults?: AlbumResults,
): Promise<void> {
  lastReportResults = sourceResults ?? null;
  if (plan.totalRemoved > 0) {
    const notice = i18n.t('album.pendingOverwriteToast', { removed: plan.totalRemoved });
    useAlbum.setState((state) => ({
      lines: [...(reportLines ?? state.lines), notice],
      pendingPlan: plan,
    }));
    notifyToast('warning', notice);
    return;
  }
  const message = await commitAndRecordAlbum(plan);
  useAlbum.setState((state) => ({
    lines: [...(reportLines ?? state.lines), message],
    lastPlan: plan,
    pendingPlan: null,
  }));
  const toastKind = plan.totalMatched === 0 && plan.totalMissing > 0 ? 'warning' : 'success';
  notifyToast(toastKind, message);
}

export async function confirmPendingAlbumOverwrite(): Promise<void> {
  const { pendingPlan } = useAlbum.getState();
  if (!pendingPlan || albumLocked()) return;
  useAlbum.setState({ saving: true });
  try {
    // 和开始同步一样先对齐到游戏当前账号：确认框显示期间工作台可能切了查看的账号，
    // 切回后菜品收集和扫描时不一样会走下面的重新计算
    await alignDishProgress();
    if (useAlbum.getState().pendingPlan !== pendingPlan) return;
    const snapshots = pendingPlan.groupSnapshots ?? pendingPlan.changes;
    const drifted = snapshots.some(
      (snapshot) => readAlbumProgress(snapshot.key) !== snapshot.before,
    );
    if (drifted) {
      if (lastReportResults) {
        const refreshed = planAlbumSync(lastReportResults, pendingPlan.overwrite);
        if (refreshed.totalRemoved > 0) {
          const notice = i18n.t('album.driftRefreshed', { removed: refreshed.totalRemoved });
          useAlbum.setState((state) => ({
            lines: [...state.lines, notice],
            pendingPlan: refreshed,
          }));
          notifyToast('warning', notice);
          return;
        }
        const message = await commitAndRecordAlbum(refreshed);
        lastReportResults = null;
        useAlbum.setState((state) => ({
          lines: [...state.lines, message],
          lastPlan: refreshed,
          pendingPlan: null,
        }));
        notifyToast('success', message);
        return;
      }
      const notice = i18n.t('album.driftCancelled');
      lastReportResults = null;
      useAlbum.setState((state) => ({ lines: [...state.lines, notice], pendingPlan: null }));
      notifyToast('warning', notice);
      return;
    }

    const message = await commitAndRecordAlbum(pendingPlan);
    lastReportResults = null;
    useAlbum.setState((state) => ({
      lines: [...state.lines, message],
      lastPlan: pendingPlan,
      pendingPlan: null,
    }));
    notifyToast('success', message);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastReportResults = null;
    useAlbum.setState((state) => ({ lines: [...state.lines, message], pendingPlan: null }));
    notifyToast('error', message);
  } finally {
    useAlbum.setState({ saving: false });
  }
}

export function cancelPendingAlbumOverwrite(): void {
  if (useAlbum.getState().saving) return;
  lastReportResults = null;
  useAlbum.setState((state) => ({
    lines: [...state.lines, i18n.t('album.cancelled')],
    pendingPlan: null,
  }));
}

export async function retryAlbum(): Promise<void> {
  if (albumLocked()) return;
  lastReportResults = null;
  useAlbum.setState({ busy: true, retrying: true, pendingPlan: null, review: null, lastPlan: null });
  try {
    let session: string | null = null;
    try {
      session = localStorage.getItem(LAST_SESSION_KEY);
    } catch {
      session = null;
    }
    const report = session ? await readFinalReport(session) : null;
    if (!report?.results) throw new Error(i18n.t('album.noCache'));
    await alignDishProgress();
    const { overwrite } = useAlbum.getState();
    if (report.status === 'running' || (overwrite && report.status !== 'succeeded')) {
      const reportLines = safeReportLines(report);
      if (reportLines.length) useAlbum.setState({ lines: reportLines });
      reviewFailedScan(report, overwrite);
      throw new Error(i18n.t('album.failed'));
    }
    await applyReport(report, overwrite);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useAlbum.setState((state) => ({ lines: [...state.lines, message] }));
    notifyToast('error', message);
  } finally {
    useAlbum.setState({ busy: false, retrying: false });
  }
}

export function stopAlbum(): void {
  if (!cancellation) return;
  useAlbum.setState({ stopping: true });
  cancellation.abort();
}

export async function startAlbum(): Promise<void> {
  if (cancellation || albumLocked()) return;
  const { speed, sections, creatureTabs, skipUnchanged, overwrite } = useAlbum.getState();
  if (!sections.length || (sections.includes('creature') && !creatureTabs.length)) return;
  const tabs = ALBUM_SECTIONS.filter(({ key }) => sections.includes(key))
    .flatMap<AlbumTab>(({ key, tabs: all }) => (key === 'creature' ? creatureTabs : all));
  const options = {
    tabs,
    ...(sections.includes('creature') && skipUnchanged && !overwrite ? { known_counts: readCreatureCounts() } : {}),
    // 覆盖家具、服饰时要连没收集的名字一起读，才知道该取消哪些勾选
    ...(overwrite && tabs.some((tab) => livingSectionOf(tab)) ? { missing_names: true } : {}),
  };

  const session = randomUUID().replace(/-/g, '');
  cancellation = new AbortController();
  const signal = cancellation.signal;
  const onGlobalStop = () => stopAlbum();
  if (typeof document !== 'undefined') {
    document.addEventListener('mxu-stop-tasks', onGlobalStop);
  }
  lastReportResults = null;
  useAlbum.setState({
    busy: true,
    retrying: false,
    stopping: false,
    review: null,
    lastPlan: null,
    pendingPlan: null,
    lines: [i18n.t('album.connecting')],
  });

  let reading = false;
  let finished = false;
  const pollStatus = async () => {
    if (reading || finished || signal.aborted) return;
    reading = true;
    try {
      const report = await readAlbumReport(session);
      if (report && !finished && !signal.aborted) {
        useAlbum.setState({ lines: safeReportLines(report) });
      }
    } catch {
      /* Next poll or final read will retry. */
    } finally {
      reading = false;
    }
  };

  try {
    const { runWorkbenchTask } = await import('./workbenchTask');
    await runWorkbenchTask({
      instanceId: INSTANCE_ID,
      taskName: 'album_sync',
      label: i18n.t('album.task'),
      entry: 'MaaPetit_AlbumScanNext',
      params: { session, speed, ...options },
      signal,
      allowWeb: true,
      pollIntervalMs: 750,
      onStarted: () => {
        try {
          localStorage.setItem(LAST_SESSION_KEY, session);
        } catch {
          /* Ignore storage quota or private-mode restriction when persisting last session id. */
        }
      },
      poll: pollStatus,
      failureDetail: async () => {
        finished = true;
        const report = await readFinalReport(session).catch(() => null);
        if (report && !signal.aborted) {
          // 失败时可能还会在纠错框里保存部分菜品，先加载料理记录（保存时会再对齐一次）
          await alignDishProgress();
          reviewFailedScan(report, overwrite);
        }
        const lines = safeReportLines(report);
        if (lines.length) {
          useAlbum.setState({ lines });
          if (report?.status === 'failed') {
            return lines[lines.length - 1] || i18n.t('album.failed');
          }
        }
        return i18n.t('album.failed');
      },
      onSuccess: async () => {
        finished = true;
        const report = await readFinalReport(session);
        if (signal.aborted) throw new Error(i18n.t('album.stopped'));
        const lines = safeReportLines(report);
        if (report) useAlbum.setState({ lines });
        if (!report?.results || report.status !== 'succeeded') throw new Error(i18n.t('album.failed'));
        await alignDishProgress();
        if (signal.aborted) throw new Error(i18n.t('album.stopped'));
        await applyReport(report, overwrite);
      },
      onError: (message, aborted) => {
        finished = true;
        const line = aborted ? i18n.t('album.stopped') : message;
        useAlbum.setState((state) => ({
          lines: state.lines[state.lines.length - 1] === line ? state.lines : [...state.lines, line],
        }));
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useAlbum.setState((state) => ({
      lines: state.lines[state.lines.length - 1] === message ? state.lines : [...state.lines, message],
    }));
    notifyToast('error', message);
  } finally {
    finished = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('mxu-stop-tasks', onGlobalStop);
    }
    cancellation = null;
    useAlbum.setState({ busy: false, retrying: false, stopping: false });
  }
}
