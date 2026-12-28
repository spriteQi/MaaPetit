/**
 * 库存手动修改：改一种食材各星级的数量、删掉一种，或添加库存里没有的食材。
 * 每次只改一种食材，写进当前账号的料理记录，来源记为手动。
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import { SearchInput } from './ui/SearchInput';
import type { CuisineInventory } from '@/services/cuisineRecordService';
import { useCuisineRecordStore } from '@/stores/cuisineRecordStore';
import { cookingItems } from '@/utils/handbookCooking';
import { cookingMaterialName } from '@/utils/cookingMaterialName';
import { getMaterialById, type MaterialCategory } from '@/utils/materialPrices';
import { matchesPinyinQuery } from '@/utils/pinyinSearch';
import { starSlots } from '@/utils/cuisineInventory';

const MAX_COUNT = 999_999;

/** 添加列表的分组顺序（只有能做菜的食材） */
const PICK_ORDER: (MaterialCategory | 'other')[] = ['aquatic', 'coastal', 'crop', 'flower', 'forage', 'material', 'other'];

export { starSlots };

function parseCount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= MAX_COUNT ? value : null;
}

function sameCounts(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((count, index) => count === b[index]);
}

/** 输入框里填的是不是 0 而且有旧数量可以提示 */
function hintedAt(counts: readonly number[], hints: readonly number[], index: number): boolean {
  return counts[index] === 0 && (hints[index] ?? 0) > 0;
}

/**
 * 输入框的内容换成要写入的各星级数量；有框填错时返回 null。空着的提示框（部分扫描沿用旧数量的那一级）：
 * 什么都没改时保持原样；改了别的星级时按旧数量一起写入，免得整组提交把它变成 0。
 */
export function draftsToCounts(drafts: readonly string[], counts: readonly number[], hints: readonly number[] = []): number[] | null {
  const initial = counts.map((count, index) => (hintedAt(counts, hints, index) ? '' : String(count)));
  const changed = drafts.some((draft, index) => draft !== initial[index]);
  const parsed = drafts.map((draft, index) =>
    draft.trim() === '' && hintedAt(counts, hints, index) ? (changed ? hints[index] : counts[index]) : parseCount(draft),
  );
  return parsed.some((value) => value === null) ? null : (parsed as number[]);
}

/**
 * 提交的数量要不要写入：数量变了，或者在提示框里填了数（哪怕填的是 0 或和旧数量一样），
 * 都算手动确认，写入后这一级不再沿用旧数量。
 */
export function draftsChangeCounts(
  drafts: readonly string[],
  next: readonly number[],
  counts: readonly number[],
  hints: readonly number[] = [],
): boolean {
  return !sameCounts(next, counts) || drafts.some((draft, index) => hintedAt(counts, hints, index) && draft.trim() !== '');
}

/**
 * 各星级的数量输入，从上到下 3 星、2 星、1 星，和只读卡片一致；没有星级时只有一个框。
 * 失焦或回车时整组提交，填错的框退回原值。`hints` 是部分扫描沿用的旧数量：这一级没读到时
 * 框是空的，旧数量作为提示显示；不填就保持原样，不会被当成手动确认。
 */
function CountFields({
  name,
  counts,
  hints = [],
  onCommit,
  onSubmit,
}: {
  name: string;
  counts: readonly number[];
  hints?: readonly number[];
  /** `changed`：数量变了或在提示框里填了数，要写入 */
  onCommit: (next: number[], changed: boolean) => void;
  onSubmit?: (next: number[]) => void;
}) {
  const { t } = useTranslation();
  const hinted = (index: number) => hintedAt(counts, hints, index);
  const initial = () => counts.map((count, index) => (hinted(index) ? '' : String(count)));
  const [drafts, setDrafts] = useState(initial);
  const key = `${counts.join(',')}|${hints.join(',')}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDrafts(initial()), [key]);

  const commit = () => {
    const next = draftsToCounts(drafts, counts, hints);
    if (next === null) {
      setDrafts(initial());
      return null;
    }
    const changed = draftsChangeCounts(drafts, next, counts, hints);
    setDrafts(changed ? next.map(String) : initial());
    onCommit(next, changed);
    return next;
  };

  const field = (index: number) => (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={MAX_COUNT}
      value={drafts[index] ?? ''}
      placeholder={hinted(index) ? String(hints[index]) : undefined}
      data-mp-tooltip={hinted(index) ? t('cookingWorkbench.inventoryCarriedHint', { count: hints[index] }) : undefined}
      onChange={(event) => setDrafts((prev) => prev.map((value, i) => (i === index ? event.target.value : value)))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          const next = commit();
          if (next) onSubmit?.(next);
        } else if (event.key === 'Escape') {
          setDrafts(initial());
        }
      }}
      aria-label={
        counts.length > 1
          ? t('cookingWorkbench.inventoryCountStars', { name, stars: index + 1 })
          : t('cookingWorkbench.inventoryCount', { name })
      }
      className="h-5 w-[58px] rounded-xs border border-border-strong bg-bg-elevated px-1 text-right text-caption text-text-primary tabular-nums focus:border-accent focus-visible:outline-2 focus-visible:outline-accent"
      data-stock-count={index + 1}
    />
  );

  if (counts.length <= 1) return <span className="shrink-0">{field(0)}</span>;
  return (
    <div className="grid shrink-0 grid-cols-[auto_auto] items-center gap-x-1 gap-y-0.5 text-caption leading-[14px] text-text-secondary">
      {counts
        .map((_, index) => index)
        .reverse()
        .map((index) => (
          <Fragment key={index}>
            <span className="text-right tracking-[-1px]">{'★'.repeat(index + 1)}</span>
            {field(index)}
          </Fragment>
        ))}
    </div>
  );
}

/** 库存卡片的编辑状态：数量输入和删除按钮 */
export function StockItemEditor({ id, name, counts, carried }: { id: string; name: string; counts: number[]; carried?: number[] }) {
  const { t } = useTranslation();
  const setInventoryItem = useCuisineRecordStore((state) => state.setInventoryItem);
  return (
    <>
      <CountFields
        name={name}
        counts={counts}
        hints={carried}
        onCommit={(next, changed) => {
          if (changed) void setInventoryItem(id, next);
        }}
      />
      <button
        type="button"
        onClick={() => void setInventoryItem(id, null)}
        aria-label={t('cookingWorkbench.inventoryRemove', { name })}
        data-mp-tooltip=""
        className="shrink-0 rounded-xs p-0.5 text-text-muted hover:bg-bg-hover hover:text-error"
        data-stock-remove={id}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </>
  );
}

interface Candidate {
  id: string;
  zhName: string;
  name: string;
  category: MaterialCategory | 'other';
}

/** 添加食材：搜索或展开列表挑一种库存里没有的，填好数量再添加 */
export function AddStockItem({ inventory, onAdded }: { inventory: CuisineInventory | null; onAdded?: () => void }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const setInventoryItem = useCuisineRecordStore((state) => state.setInventoryItem);
  const ready = useCuisineRecordStore((state) => state.view !== null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<{ id: string; counts: number[] } | null>(null);
  // 点「添加」前输入框先失焦提交，这里记下最新填的数量
  const pickedCounts = useRef<number[]>([]);

  const candidates = useMemo<Candidate[]>(
    () =>
      Object.entries(cookingItems).map(([id, item]) => {
        const material = getMaterialById(Number(id));
        return {
          id,
          zhName: item.name,
          name: cookingMaterialName(id, item.name, language),
          category: material?.category ?? 'other',
        };
      }),
    [language],
  );

  const groups = useMemo(() => {
    const stocked = (id: string) => (inventory?.items[id] ?? []).some((count) => count > 0);
    // 和库存搜索一样：中文名、当前语言的名字，以及中文名的全拼、首字母和中拼混输
    const matches = candidates.filter((item) => !stocked(item.id) && matchesPinyinQuery(query, item.zhName, item.name));
    return PICK_ORDER.map((category) => ({
      category,
      items: matches.filter((item) => item.category === category).sort((a, b) => a.name.localeCompare(b.name)),
    })).filter((group) => group.items.length > 0);
  }, [candidates, inventory, query]);

  const add = (counts = pickedCounts.current) => {
    // 全是 0 的食材不显示在库存里，等填了数量再添加
    if (!picked || !counts.some((count) => count > 0)) return;
    void setInventoryItem(picked.id, counts);
    setPicked(null);
    setQuery('');
    onAdded?.();
  };

  if (picked) {
    const item = cookingItems[picked.id];
    const name = cookingMaterialName(picked.id, item?.name ?? picked.id, language);
    return (
      <div
        className="mp-surface flex w-full flex-wrap items-center gap-2 px-2 py-1.5 sm:w-auto"
        data-stock-add-draft={picked.id}
      >
        <HandbookItemIcon name={item?.name ?? name} size={28} />
        <span className="min-w-0 truncate text-xs font-semibold text-text-primary">{name}</span>
        <CountFields
          name={name}
          counts={picked.counts}
          onCommit={(counts) => {
            pickedCounts.current = counts;
            setPicked((prev) => (prev ? { ...prev, counts } : prev));
          }}
          onSubmit={add}
        />
        <button type="button" onClick={() => add()} className="mp-btn mp-btn-sm" data-stock-add-confirm>
          <Plus className="h-3.5 w-3.5 text-accent" />
          {t('cookingWorkbench.inventoryAddConfirm')}
        </button>
        <button type="button" onClick={() => setPicked(null)} className="mp-btn mp-btn-sm mp-btn-ghost">
          {t('common.cancel')}
        </button>
      </div>
    );
  }

  return (
    <div
      className="relative w-full sm:w-[260px]"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <div className="flex items-center gap-1">
        <SearchInput
          className="min-w-0 flex-1"
          type="text"
          value={query}
          disabled={!ready}
          onFocus={() => setOpen(true)}
          onChange={(value) => {
            setQuery(value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
          placeholder={t('cookingWorkbench.inventoryAdd')}
          clear={{ label: t('cookingWorkbench.clearSearch'), onClick: () => setQuery('') }}
          data-stock-add-search
        />
        <button
          type="button"
          disabled={!ready}
          onClick={() => setOpen((value) => !value)}
          aria-label={t('cookingWorkbench.inventoryAddBrowse')}
          aria-expanded={open}
          data-mp-tooltip=""
          className="mp-icon-btn"
        >
          <ChevronDown className={clsx('h-4 w-4 transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {open && ready && (
        <div className="absolute left-0 right-0 top-9 z-20 max-h-[360px] overflow-auto rounded-md border border-border bg-bg-elevated py-1 text-left shadow-lg">
          {groups.length === 0 && <p className="px-3 py-2 text-xs text-text-secondary">{t('cookingWorkbench.noMatch')}</p>}
          {groups.map((group) => (
            <div key={group.category}>
              <div className="sticky top-0 bg-bg-elevated px-2.5 pb-0.5 pt-1.5 text-caption font-semibold text-text-muted">
                {t(`cookingWorkbench.materialCategory.${group.category}`)}
                <span className="ml-1 tabular-nums opacity-75">{group.items.length}</span>
              </div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    const counts = new Array<number>(starSlots(item.id)).fill(0);
                    pickedCounts.current = counts;
                    setPicked({ id: item.id, counts });
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-bg-hover"
                  data-stock-add-result={item.id}
                >
                  <HandbookItemIcon name={item.zhName} size={22} />
                  <span className="min-w-0 flex-1 truncate font-semibold text-text-primary">{item.name}</span>
                  <Plus className="h-3.5 w-3.5 shrink-0 text-accent" />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
