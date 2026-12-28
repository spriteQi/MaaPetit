import { useTabEntry } from '@/components/ui/useTabEntry';
import { SearchInput } from '@/components/ui/SearchInput';
import { PageFrame, PageHeader, PageHeaderTabs } from '@/components/ui/PageFrame';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useModalFocusTrap } from './ui/Modal';
import { WorkbenchModalShell } from './ui/WorkbenchModalShell';
import { DialogFrame } from './ui/DialogFrame';
import { SortControl } from '@/components/ui/SortControl';
import { CookingHandbookDetail } from './handbook/CookingHandbookDetail';
import { NeighborGiftFilterRow } from './CookingNeighborFilter';
import { matchesNeighborGift } from '@/utils/cookingNeighborGifts';
import { EMPTY_NEIGHBOR_GIFT_FILTER, type NeighborGiftFilter } from '@/utils/neighborGifts';
import { HandbookBack, HandbookFilterRow, HandbookLayoutToggle, HandbookProgressPill, WorkbenchBackPill, WorkbenchNavigationBack, handbookSelected, type HandbookLayout } from './handbook/HandbookUI';
import { CookingCatalogGridCard, CookingCatalogList } from './CookingCatalogCards';
import { cookingMaterialName } from '@/utils/cookingMaterialName';
import { cookingItems, cuisineById, recipeUsesItem } from '@/utils/handbookCooking';
import { useTranslation } from 'react-i18next';
import { AlbumControls } from './handbook/AlbumControls';
import clsx from 'clsx';
import {
  BookOpen,
  Compass,
  Flame,
  Plus,
  ChefHat,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  BUFF_FAMILIES,
  COOKING_APPLIANCES,
  CUISINE_RECIPES,
  DISH_CATEGORIES,
  DISH_QUALITIES,
  filterRecipes,
  getApplianceLabel,
  getBuffFamilyLabel,
  getBuffFamilySummary,
  getCategoryHint,
  getCategoryLabel,
  getQualityLabel,
  getRecipeBuffLabel,
  getRecipeName,
  isZeroRareRecipe,
  type BuffFamilyId,
  type CookingApplianceId,
  type CuisineRecipe,
  type DishCategoryId,
  type DishQuality,
} from '@/utils/cuisineRecipes';
import { sortRecipes, type RecipeSortMode } from '@/utils/recipeValue';
import {
  CookingAccountBar,
  CookingCollectionPanel,
  MultiChipGroup,
  RecipeStatusControl,
  StatusFilterRow,
  SyncCookingStationButton,
} from './CookingRecipeStatus';
import { CookingInventoryPanel } from './CookingInventoryPanel';
import { CookingAutoCookPanel, PlanButton } from './CookingAutoCookPanel';
import { useAutoCookPlanStore, useExplorePlanStore } from '@/stores/cookingAutoCookPlanStore';
import { AUTO_COOK_MAX_DISHES, explorable } from '@/utils/cookingAutoCookPlan';
import { useCuisineRecordStore } from '@/stores/cuisineRecordStore';
import { hasCuisineAlbumData, ownedRecipeIds } from '@/utils/cuisineOwnedRecipes';
import {
  EMPTY_STATUS_FILTERS,
  PROFICIENCY_LEVELS,
  canCookFromInventory,
  getRecipeStatus,
  isCookableNow,
  matchesStatusFilters,
  proficiencyKey,
  type ProficiencyFilter,
  type StatusFilters,
  type UnlockStatus,
  uncookedReason,
  unlockLevelKey,
  type UnlockLevelKey,
} from '@/utils/cuisineRecipeStatus';

function BuffBadge({ recipe }: { recipe: CuisineRecipe }) {
  const { t } = useTranslation();
  if (recipe.buffFamily === 'none') {
    return (
      <span className="mp-pill mp-pill-neutral">
        {t('cookingWorkbench.pureStamina')}
      </span>
    );
  }
  return (
    <span className="mp-pill mp-accent-tint">
      <Sparkles className="h-3 w-3 shrink-0" />
      <span>{getRecipeBuffLabel(recipe)}</span>
      {recipe.buffChance !== null && (
        <span className="ml-0.5 rounded bg-bg-hover px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums">
          {recipe.buffChance === 100
            ? t('cookingWorkbench.buffGuaranteed')
            : `${recipe.buffChance}%`}
        </span>
      )}
    </span>
  );
}

interface CookingWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  navigationBack?: () => void;
  variant?: 'modal' | 'page';
  backBanner?: ReactNode;
  initialRecipeId?: string | null;
  jumpSeq?: number;
  onJumpToNeighbor?: (id: string) => void;
}

export function CookingWorkbenchModal({
  open,
  onClose,
  navigationBack,
  variant = 'modal',
  backBanner,
  initialRecipeId,
  jumpSeq,
  onJumpToNeighbor,
}: CookingWorkbenchModalProps) {
  const { t, i18n } = useTranslation();
  const isPage = variant === 'page';
  const [tab, setTab] = useState<'recipes' | 'inventory' | 'autoCook' | 'explore'>('recipes');
  const body = useTabEntry(isPage ? tab : undefined);

  const dialog = useRef<HTMLDivElement>(null);
  const [detailStack, setDetailStack] = useState<string[]>(() => (initialRecipeId ? [initialRecipeId] : []));
  const [itemId, setItemId] = useState<string | null>(null);
  const [layout, setLayout] = useState<HandbookLayout>('grid');
  const detailId = detailStack[detailStack.length - 1] ?? null;
  const previousDetailId = detailStack.length > 1 ? detailStack[detailStack.length - 2] : null;
  const detailRecipe = detailId ? cuisineById.get(detailId) : undefined;
  const previousDetailRecipe = previousDetailId ? cuisineById.get(previousDetailId) : undefined;

  const openDetail = (id: string) => setDetailStack([id]);
  const pushDetail = (id: string) =>
    setDetailStack((prev) => {
      if (prev[prev.length - 1] === id) return prev;
      if (prev.length >= 2 && prev[prev.length - 2] === id) return prev.slice(0, -1);
      return [...prev, id];
    });
  const popDetail = () => setDetailStack((prev) => prev.slice(0, -1));
  const closeDetail = () => setDetailStack([]);

  // Tab 1: 食谱与 Buff 速查状态
  const [query, setQuery] = useState('');
  const [appliance, setAppliance] = useState<CookingApplianceId | 'all'>('all');
  const [category, setCategory] = useState<DishCategoryId | 'all'>('all');
  const [buffFamily, setBuffFamily] = useState<BuffFamilyId | 'all'>('all');
  const [quality, setQuality] = useState<DishQuality | 'all'>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [zeroRareOnly, setZeroRareOnly] = useState(false);
  const [neighborGift, setNeighborGift] = useState<NeighborGiftFilter>(EMPTY_NEIGHBOR_GIFT_FILTER);
  // 只看能加进「自动探索」的菜（还没学会、自由烹饪放得下）
  const [exploreOnly, setExploreOnly] = useState(false);
  const [statusFilters, setStatusFilters] = useState<StatusFilters>(EMPTY_STATUS_FILTERS);
  const [levelFilter, setLevelFilter] = useState<UnlockLevelKey[]>([]);
  const [showCollection, setShowCollection] = useState(false);
  const [sortBy, setSortBy] = useState<RecipeSortMode>('default');

  // 按账号的料理记录：烹饪等级、每道菜的状态、库存和图鉴收集（切换账号时跟着换）
  const cuisineRecord = useCuisineRecordStore((state) => state.view?.record ?? null);
  const setRecipesCollected = useCuisineRecordStore((state) => state.setRecipesCollected);
  const owned = useMemo(() => ownedRecipeIds(cuisineRecord), [cuisineRecord]);
  const autoCookPlan = useAutoCookPlanStore((state) => state.plan);
  const explorePlan = useExplorePlanStore((state) => state.plan);
  useEffect(() => {
    if (open) void useCuisineRecordStore.getState().load();
  }, [open]);
  const statusById = useMemo(
    () =>
      new Map(
        CUISINE_RECIPES.map((recipe) => [recipe.id, getRecipeStatus(recipe, cuisineRecord, owned.has(recipe.id))]),
      ),
    [cuisineRecord, owned],
  );
  // 卡片右下角和详情里的「+自动做菜」（自由烹饪专属菜没收集时是「+自动探索」）
  // 「待确认」的菜不算未解锁：工具还不知道，图标照常亮着
  const isLocked = (recipeId: string) => statusById.get(recipeId)?.status === 'locked';
  const planButton = (recipe: CuisineRecipe) => <PlanButton recipe={recipe} info={statusById.get(recipe.id)} />;
  // 只随库存重算：改状态、勾图鉴时不用把每道菜的槽位组合再试一遍
  const inventory = cuisineRecord?.inventory ?? null;
  const cookableById = useMemo(
    () => new Map(CUISINE_RECIPES.map((recipe) => [recipe.id, canCookFromInventory(recipe, inventory)])),
    [inventory],
  );
  // 切到没有库存的账号时「库存可做」按钮会隐藏，这里一并关掉这个筛选，免得列表变空又看不到是谁筛掉的
  if (!inventory && statusFilters.cookableOnly) setStatusFilters((prev) => ({ ...prev, cookableOnly: false }));
  const albumKnown = useMemo(() => hasCuisineAlbumData(cuisineRecord, owned), [cuisineRecord, owned]);
  // 自由烹饪专属菜只认图鉴收集：没同步过万象收藏时是 null（不知道），不算可探索
  const collectedOrUnknown = (id: string): boolean | null => (albumKnown ? owned.has(id) : null);
  const uncookedById = useMemo(
    () =>
      new Map(
        CUISINE_RECIPES.map((recipe) => [
          recipe.id,
          uncookedReason(statusById.get(recipe.id)!, owned.has(recipe.id), albumKnown),
        ]),
      ),
    [statusById, owned, albumKnown],
  );

  const lastAppliedJumpSeqRef = useRef<number>(0);
  const initializedModalRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (isPage && jumpSeq !== undefined) {
      if (jumpSeq === 0 || jumpSeq === lastAppliedJumpSeqRef.current) return;
      lastAppliedJumpSeqRef.current = jumpSeq;
    } else if (!isPage) {
      if (initializedModalRef.current) return;
      initializedModalRef.current = true;
    }
    setDetailStack(initialRecipeId ? [initialRecipeId] : []);
    if (initialRecipeId) setTab('recipes');
  }, [open, isPage, jumpSeq, initialRecipeId]);

  useModalFocusTrap({
    active: open && !isPage,
    containerRef: dialog,
    onEscape: detailRecipe ? closeDetail : navigationBack ?? onClose,
  });

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of CUISINE_RECIPES) {
      counts[r.category] = (counts[r.category] ?? 0) + 1;
    }
    return counts;
  }, []);

  const levelChipOptions = useMemo(() => {
    const counts = new Map<UnlockLevelKey, number>();
    for (const recipe of CUISINE_RECIPES) {
      const key = unlockLevelKey(recipe);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const levels = [...counts.keys()].filter((key): key is number => key !== 'other').sort((a, b) => a - b);
    return [...levels, 'other' as const].map((id) => ({ id, count: counts.get(id) ?? 0 }));
  }, []);

  const filteredRecipes = useMemo(() => {
    const base = filterRecipes({
      query,
      appliance,
      category,
      buffFamily,
      quality,
      zeroRareOnly,
    });
    return sortRecipes(base.filter(
      (recipe) =>
        matchesStatusFilters(
          statusFilters,
          statusById.get(recipe.id)!,
          cookableById.get(recipe.id) ?? null,
          owned.has(recipe.id),
          albumKnown,
        ) &&
        (levelFilter.length === 0 || levelFilter.includes(unlockLevelKey(recipe))) &&
        matchesNeighborGift(neighborGift, recipe) &&
        (!exploreOnly || explorable(statusById.get(recipe.id), recipe, collectedOrUnknown(recipe.id))) &&
        (!itemId || recipeUsesItem(recipe, itemId)),
    ), sortBy);
  }, [
    query,
    exploreOnly,
    appliance,
    category,
    buffFamily,
    quality,
    zeroRareOnly,
    statusFilters,
    levelFilter,
    neighborGift,
    statusById,
    cookableById,
    sortBy,
    owned,
    albumKnown,
    itemId,
  ]);

  // 「筛选」面板里生效的条件数，面板收起时显示在按钮上
  const advancedFilterCount = [
    appliance !== 'all',
    buffFamily !== 'all',
    quality !== 'all',
    zeroRareOnly,
    exploreOnly,
    statusFilters.cookableOnly,
    statusFilters.uncollectedOnly,
    statusFilters.uncookedOnly,
    statusFilters.unlock.length > 0,
    statusFilters.proficiency.length > 0,
    levelFilter.length > 0,
    neighborGift.neighbor !== null,
  ].filter(Boolean).length;
  const hasActiveCatalogFilter =
    Boolean(itemId) ||
    query.trim().length > 0 ||
    category !== 'all' ||
    advancedFilterCount > 0 ||
    sortBy !== 'default';

  const resetCatalogFilters = () => {
    setQuery('');
    setItemId(null);
    setAppliance('all');
    setCategory('all');
    setBuffFamily('all');
    setQuality('all');
    setZeroRareOnly(false);
    setExploreOnly(false);
    setStatusFilters(EMPTY_STATUS_FILTERS);
    setLevelFilter([]);
    setNeighborGift(EMPTY_NEIGHBOR_GIFT_FILTER);
    setSortBy('default');
  };

  const selectedBuffDef = useMemo(
    () => (buffFamily === 'all' ? null : BUFF_FAMILIES.find((b) => b.id === buffFamily) ?? null),
    [buffFamily],
  );


  const toggleCollection = () => {
    closeDetail();
    setTab('recipes');
    setShowCollection((value) => !value);
  };

  // 图鉴收集的勾选按单道菜写进当前账号的记录
  const markOwned = (ids: string[], collected: boolean) => {
    void setRecipesCollected(
      Object.fromEntries(ids.filter((id) => owned.has(id) !== collected).map((id) => [id, collected])),
    );
  };

  const toggleOwned = (id: string) => markOwned([id], !owned.has(id));

  const setCategoryOwnedAll = (catId: DishCategoryId, selectAll: boolean) => {
    markOwned(CUISINE_RECIPES.filter((r) => r.category === catId).map((r) => r.id), selectAll);
  };

  const markZeroRareOwned = () => {
    markOwned(CUISINE_RECIPES.filter(isZeroRareRecipe).map((r) => r.id), true);
  };

  const totalRecipes = CUISINE_RECIPES.length;

  const applianceStats = useMemo(
    () =>
      COOKING_APPLIANCES.map((app) => {
        const list = CUISINE_RECIPES.filter((r) => r.appliance === app.id);
        const count = list.filter((r) => owned.has(r.id)).length;
        return {
          ...app,
          owned: count,
          total: list.length,
          percent: Math.round((count / Math.max(1, list.length)) * 100),
        };
      }),
    [owned],
  );

  const categoryStats = useMemo(
    () =>
      DISH_CATEGORIES.map((cat) => {
        const list = CUISINE_RECIPES.filter((r) => r.category === cat.id);
        return {
          id: cat.id,
          label: getCategoryLabel(cat.id),
          owned: list.filter((r) => owned.has(r.id)).length,
          total: list.length,
        };
      }),
    [owned],
  );

  // 筛选芯片上的数量按全部菜谱统计，不随其他筛选变化
  const statusChipOptions = useMemo(() => {
    const infos = [...statusById.values()];
    const unlock = (['locked', 'unlocked', 'unknown'] as UnlockStatus[]).map((id) => ({
      id,
      count: infos.filter((info) => info.status === id).length,
    }));
    const proficiency = ([...PROFICIENCY_LEVELS, 'none'] as ProficiencyFilter[]).map((id) => ({
      id,
      count: infos.filter((info) => proficiencyKey(info) === id).length,
    }));
    const cookable = CUISINE_RECIPES.filter((r) =>
      isCookableNow(statusById.get(r.id)!, cookableById.get(r.id) ?? null),
    ).length;
    const uncollected = CUISINE_RECIPES.length - CUISINE_RECIPES.filter((r) => owned.has(r.id)).length;
    const uncooked = [...uncookedById.values()].filter((reason) => reason !== null).length;
    const explore = CUISINE_RECIPES.filter((r) =>
      explorable(statusById.get(r.id), r, albumKnown ? owned.has(r.id) : null),
    ).length;
    return { unlock, proficiency, cookable, uncollected, uncooked, explore };
  }, [statusById, cookableById, owned, uncookedById, albumKnown]);

  if (!open) return null;

  const autoCookCount = autoCookPlan.entries.length;
  const exploreCount = explorePlan.entries.length;
  const inventoryMaterialCount = cuisineRecord?.inventory
    ? Object.values(cuisineRecord.inventory.items).filter((counts) => counts.some((count) => count > 0)).length
    : null;

  const cookingTabs = [
    { id: 'recipes', label: t('cookingWorkbench.tabRecipes'), icon: BookOpen },
    {
      id: 'inventory',
      label: t('cookingWorkbench.tabInventory'),
      badge: inventoryMaterialCount !== null ? `${inventoryMaterialCount}` : undefined,
      icon: UtensilsCrossed,
    },
    {
      id: 'autoCook',
      label: t('cookingWorkbench.tabAutoCook'),
      badge: autoCookCount > 0 ? `${autoCookCount}` : undefined,
      icon: Flame,
    },
    {
      id: 'explore',
      label: t('cookingWorkbench.tabExplore'),
      badge: exploreCount > 0 ? `${exploreCount}` : undefined,
      icon: Compass,
    },
  ] as const;

  // 食谱收集进度，点击展开收集明细（页面放在页头，弹窗放在菜谱页顶部）
  const collectionPill = (
    <HandbookProgressPill
      label={t('handbook.recipeCollectionPill', '食谱收集')}
      current={owned.size}
      total={totalRecipes}
      expanded={showCollection}
      onClick={toggleCollection}
    />
  );

  const workbenchContent = (
    <>
      {isPage ? (
        <PageHeader
          title={t('redesign.nav.cooking')}
          backBanner={backBanner}
          navigation={
            <PageHeaderTabs
              overflowLabel={t('common.more')}
              ariaLabel={t('cookingWorkbench.title')}
              activeId={tab}
              items={cookingTabs.map((item) => ({
                id: item.id,
                content: (
                  <>
                    <span>{item.label}</span>
                    {'badge' in item && item.badge && (
                      <span className="text-xs tabular-nums opacity-75">({item.badge})</span>
                    )}
                  </>
                ),
              }))}
              layoutKey={cookingTabs.map((item) => `${item.label}${'badge' in item ? item.badge ?? '' : ''}`).join('|')}
              onSelect={(id) => {
                closeDetail();
                setTab(id);
              }}
            />
          }
          context={collectionPill}
          actions={<AlbumControls />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-bg-secondary px-6 py-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {navigationBack && <WorkbenchNavigationBack onBack={navigationBack} />}
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/15 text-accent shrink-0 border border-accent/25">
              <ChefHat className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold tracking-tight text-text-primary">
                {t('cookingWorkbench.title')}
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary truncate">
                {t('cookingWorkbench.subtitle', { count: totalRecipes })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-xl border border-border/80 bg-bg-tertiary/70 p-1">
              {cookingTabs.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => { closeDetail(); setTab(item.id); }}
                    className={clsx(
                      'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-all',
                      active
                        ? handbookSelected
                        : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                    {'badge' in item && item.badge && (
                      <span
                        className={clsx(
                          'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                          active
                            ? 'bg-[var(--mp-selected-bg)] text-text-primary'
                            : 'bg-bg-primary text-text-secondary',
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-transparent p-2 text-text-secondary hover:border-border hover:bg-bg-hover hover:text-text-primary transition-colors"
              aria-label={t('cookingWorkbench.closeAria')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      {/* 主体滚动区 */}
      <div ref={body} className={clsx(isPage ? 'grow shrink-0' : 'flex-1 min-h-0 overflow-y-auto', 'flex flex-col px-3 py-3 md:px-6 md:py-5 space-y-4 md:space-y-5')}>
        {!isPage && detailRecipe ? <div key={detailRecipe.id}>
          <div className="flex flex-wrap items-center gap-2">
            <HandbookBack onBack={closeDetail} />
            {previousDetailRecipe && (
              <div className="mb-4">
                <WorkbenchBackPill
                  label={getRecipeName(previousDetailRecipe)}
                  onClick={popDetail}
                />
              </div>
            )}
          </div>
          <CookingHandbookDetail recipe={detailRecipe} owned={owned} buff={<BuffBadge recipe={detailRecipe} />}
            onToggleOwned={() => toggleOwned(detailRecipe.id)} onRecipe={pushDetail} onNeighbor={onJumpToNeighbor}
            statusSlot={<RecipeStatusControl recipeId={detailRecipe.id} info={statusById.get(detailRecipe.id)!} cookable={cookableById.get(detailRecipe.id) ?? null} uncooked={uncookedById.get(detailRecipe.id) ?? null} />}
            actionSlot={planButton(detailRecipe)}
            onIngredient={(id) => {
              resetCatalogFilters();
              setItemId(id);
              setTab('recipes');
              closeDetail();
            }} />
        </div> : <>

        {/* ── Tab 1: 食谱与 Buff 速查 ── */}
        {tab === 'recipes' && (
          <div className="flex-1 flex flex-col gap-3">
              {/* 菜谱页顶部：账号与烹饪等级、同步烹饪台；弹窗里没有页头，食谱收集和同步万象收藏也放在这里 */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-cooking-recipes-toolbar>
                <CookingAccountBar />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {!isPage && collectionPill}
                  <SyncCookingStationButton />
                  {!isPage && <AlbumControls />}
                </div>
              </div>
              {showCollection && (
                <CookingCollectionPanel
                  owned={owned.size}
                  total={totalRecipes}
                  appliances={applianceStats.map((stat) => ({
                    id: stat.id,
                    label: getApplianceLabel(stat.id),
                    owned: stat.owned,
                    total: stat.total,
                  }))}
                  categories={categoryStats}
                  onMarkZeroRare={markZeroRareOwned}
                  onClearOwned={() => markOwned([...owned], false)}
                  onToggleCategory={(id, selectAll) => setCategoryOwnedAll(id as DishCategoryId, selectAll)}
                  onClose={() => setShowCollection(false)}
                />
              )}
              <div className="mp-card p-3 space-y-2">
                <HandbookFilterRow className="gap-2">
                  <SearchInput
                    className="min-w-[160px] flex-1 max-w-[260px]"
                    type="text"
                    value={query}
                    onChange={setQuery}
                    placeholder={t('cookingWorkbench.searchPlaceholder')}
                    clear={{ label: t('cookingWorkbench.clearSearch'), onClick: () => setQuery('') }}
                  />
                  <SortControl
                    ariaLabel={t('handbook.sortBy')}
                    value={sortBy}
                    onChange={setSortBy}
                    options={[
                      { value: 'default', label: t('cookingWorkbench.sortDefault') },
                      { value: 'stamina_desc', label: t('cookingWorkbench.sortStamina') },
                      { value: 'efficiency_desc', label: t('cookingWorkbench.sortEfficiency') },
                      { value: 'profit_desc', label: t('cookingWorkbench.sortProfit') },
                    ]}
                  />

                  <button
                    type="button"
                    className="mp-btn mp-btn-sm ml-auto"
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen((open) => !open)}
                    data-cooking-filters-toggle
                  >
                    <SlidersHorizontal className="size-3.5" />
                    {t('handbook.filters')}
                    {advancedFilterCount > 0 && <span className="text-accent">{advancedFilterCount}</span>}
                  </button>
                  {hasActiveCatalogFilter && (
                    <button
                      type="button"
                      onClick={resetCatalogFilters}
                      className="mp-btn mp-btn-sm mp-btn-ghost"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>{t('cookingWorkbench.reset')}</span>
                    </button>
                  )}

                  <HandbookLayoutToggle value={layout} onChange={setLayout} />
                </HandbookFilterRow>
                <HandbookFilterRow className="border-t border-border pt-2 text-xs">
                  <span className="font-semibold text-text-secondary mr-1">
                    {t('cookingWorkbench.category')}
                  </span>
                  <button
                    type="button"
                    aria-pressed={category === 'all'}
                    onClick={() => setCategory('all')}
                    className={clsx('mp-dex-chip sm', category === 'all' && 'active')}
                  >
                    <span>{t('cookingWorkbench.all')}</span>
                    <span className="opacity-75 tabular-nums">{totalRecipes}</span>
                  </button>
                  {DISH_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={category === cat.id}
                      onClick={() => setCategory(cat.id)}
                      data-mp-tooltip={getCategoryHint(cat.id)}
                      className={clsx('mp-dex-chip sm', category === cat.id && 'active')}
                    >
                      <span>{getCategoryLabel(cat.id)}</span>
                      <span className="opacity-75 tabular-nums">
                        {categoryCounts[cat.id] ?? 0}
                      </span>
                    </button>
                  ))}
                </HandbookFilterRow>
                {filtersOpen && (
                  <>
                    <HandbookFilterRow className="border-t border-border pt-2">
                      <button
                        type="button"
                        aria-pressed={zeroRareOnly}
                        onClick={() => setZeroRareOnly((v) => !v)}
                        className={clsx('mp-dex-chip', zeroRareOnly && 'active')}
                        data-mp-tooltip={t('cookingWorkbench.zeroRareTooltip')}
                      >
                        {t('cookingWorkbench.zeroRareOnly')}
                      </button>

                      {inventory && (
                        <button
                          type="button"
                          aria-pressed={statusFilters.cookableOnly}
                          onClick={() => setStatusFilters((prev) => ({ ...prev, cookableOnly: !prev.cookableOnly }))}
                          className={clsx('mp-dex-chip', statusFilters.cookableOnly && 'active')}
                          data-mp-tooltip={t('cookingWorkbench.statusCookableTooltip')}
                          data-cooking-toggle="cookable"
                        >
                          <span>{t('cookingWorkbench.statusCookable')}</span>
                          <span className="opacity-75 tabular-nums">{statusChipOptions.cookable}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        aria-pressed={statusFilters.uncollectedOnly}
                        onClick={() => setStatusFilters((prev) => ({ ...prev, uncollectedOnly: !prev.uncollectedOnly }))}
                        className={clsx('mp-dex-chip', statusFilters.uncollectedOnly && 'active')}
                        data-mp-tooltip={t('cookingWorkbench.statusUncollectedTooltip')}
                        data-cooking-toggle="uncollected"
                      >
                        <span>{t('cookingWorkbench.statusUncollected')}</span>
                        <span className="opacity-75 tabular-nums">{statusChipOptions.uncollected}</span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={statusFilters.uncookedOnly}
                        onClick={() => setStatusFilters((prev) => ({ ...prev, uncookedOnly: !prev.uncookedOnly }))}
                        className={clsx('mp-dex-chip', statusFilters.uncookedOnly && 'active')}
                        data-mp-tooltip={t(
                          albumKnown
                            ? 'cookingWorkbench.statusUncookedFilterTooltip'
                            : 'cookingWorkbench.statusUncookedFilterNoAlbumTooltip',
                        )}
                        data-cooking-toggle="uncooked"
                      >
                        <span>{t('cookingWorkbench.statusUncooked')}</span>
                        <span className="opacity-75 tabular-nums">{statusChipOptions.uncooked}</span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={exploreOnly}
                        onClick={() => setExploreOnly((value) => !value)}
                        className={clsx('mp-dex-chip', exploreOnly && 'active')}
                        data-mp-tooltip={t('cookingWorkbench.exploreOnlyTooltip')}
                        data-cooking-toggle="explore"
                      >
                        <span>{t('cookingWorkbench.exploreOnly')}</span>
                        <span className="opacity-75 tabular-nums">{statusChipOptions.explore}</span>
                      </button>
                    </HandbookFilterRow>

                    <StatusFilterRow
                      unlock={statusFilters.unlock}
                      proficiency={statusFilters.proficiency}
                      unlockOptions={statusChipOptions.unlock}
                      proficiencyOptions={statusChipOptions.proficiency}
                      onUnlockChange={(unlock) => setStatusFilters((prev) => ({ ...prev, unlock }))}
                      onProficiencyChange={(proficiency) => setStatusFilters((prev) => ({ ...prev, proficiency }))}
                    />

                    {/* 厨具 + 品质（品质对应卡片图框底色：蓝 / 紫 / 金） */}
                    <HandbookFilterRow className="gap-x-4 border-t border-border pt-2 text-xs">
                      <div className="flex items-center gap-1">
                        <span className="font-semibold text-text-muted mr-1">
                          {t('cookingWorkbench.appliance')}
                        </span>
                        <button
                          type="button"
                          aria-pressed={appliance === 'all'}
                          onClick={() => setAppliance('all')}
                          className={clsx('mp-dex-chip sm', appliance === 'all' && 'active')}
                        >
                          {t('cookingWorkbench.all')}
                        </button>
                        {COOKING_APPLIANCES.map((app) => (
                          <button
                            key={app.id}
                            type="button"
                            aria-pressed={appliance === app.id}
                            onClick={() => setAppliance(app.id)}
                            className={clsx('mp-dex-chip sm', appliance === app.id && 'active')}
                          >
                            {getApplianceLabel(app.id)}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="font-semibold text-text-muted mr-1">
                          {t('cookingWorkbench.quality')}
                        </span>
                        <button
                          type="button"
                          aria-pressed={quality === 'all'}
                          onClick={() => setQuality('all')}
                          className={clsx('mp-dex-chip sm', quality === 'all' && 'active')}
                        >
                          {t('cookingWorkbench.all')}
                        </button>
                        {DISH_QUALITIES.map((q) => (
                          <button
                            key={q.id}
                            type="button"
                            aria-pressed={quality === q.id}
                            onClick={() => setQuality(q.id)}
                            className={clsx('mp-dex-chip sm', quality === q.id && 'active')}
                          >
                            {getQualityLabel(q.id)}
                          </button>
                        ))}
                      </div>
                    </HandbookFilterRow>

                    {/* 解锁等级（多选）：按烹饪能力等级解锁的菜，其余归入「其他途径」 */}
                    <HandbookFilterRow className="border-t border-border pt-2 text-xs">
                      <MultiChipGroup
                        title={t('cookingWorkbench.levelFilter')}
                        options={levelChipOptions}
                        selected={levelFilter}
                        label={(id) => (id === 'other' ? t('cookingWorkbench.levelOther') : `Lv.${id}`)}
                        onChange={setLevelFilter}
                      />
                    </HandbookFilterRow>

                    {/* 友邻（单选）+ 送礼反应（多选）：看某位友邻最喜爱、喜欢或不喜欢哪些菜 */}
                    <HandbookFilterRow className="border-t border-border pt-2 text-xs">
                      <NeighborGiftFilterRow value={neighborGift} onChange={setNeighborGift} />
                    </HandbookFilterRow>

                    <HandbookFilterRow className="border-t border-border pt-2 text-xs">
                      <span className="font-semibold text-text-muted mr-1">
                        {t('cookingWorkbench.buff')}
                      </span>
                      <button
                        type="button"
                        aria-pressed={buffFamily === 'all'}
                        onClick={() => setBuffFamily('all')}
                        className={clsx('mp-dex-chip sm', buffFamily === 'all' && 'active')}
                      >
                        {t('cookingWorkbench.allBuffs')}
                      </button>
                      {BUFF_FAMILIES.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          aria-pressed={buffFamily === b.id}
                          onClick={() => setBuffFamily(b.id)}
                          data-mp-tooltip={getBuffFamilySummary(b.id)}
                          className={clsx(
                            'mp-dex-chip sm',
                            buffFamily === b.id && 'active',
                          )}
                        >
                          {getBuffFamilyLabel(b.id)}
                        </button>
                      ))}
                    </HandbookFilterRow>
                    {selectedBuffDef && (
                      <p className="rounded-md border border-accent/25 bg-[var(--mp-accent-soft)] px-3 py-1.5 text-xs text-text-secondary">
                        <span className="font-semibold text-text-primary">
                          {getBuffFamilyLabel(selectedBuffDef.id)}:{' '}
                        </span>
                        {getBuffFamilySummary(selectedBuffDef.id)}
                      </p>
                    )}
                  </>
                )}
              </div>

              {itemId && (
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setItemId(null)} className="mp-dex-chip active">
                    <span>{cookingMaterialName(itemId, cookingItems[itemId]?.name ?? itemId, i18n.language)} ×</span>
                  </button>
                </div>
              )}

              {exploreOnly && filteredRecipes.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-caption text-text-secondary" data-explore-add-all>
                  <button
                    type="button"
                    onClick={() => useExplorePlanStore.getState().addMany(filteredRecipes.map((recipe) => recipe.id), 'unlock')}
                    className="mp-btn mp-btn-sm"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    {t('cookingWorkbench.exploreAddAll', { count: filteredRecipes.length })}
                  </button>
                  <span>{t('cookingWorkbench.exploreAddAllHint', { max: AUTO_COOK_MAX_DISHES })}</span>
                </div>
              )}

              {filteredRecipes.length > 0 ? (
                layout === 'grid' ? (
                  <div
                    data-cooking-grid="true"
                    className="grid grid-cols-[repeat(auto-fill,minmax(285px,1fr))] gap-4 pt-2 pr-2 items-stretch"
                  >
                    {filteredRecipes.map((recipe) => {
                      return (
                        <CookingCatalogGridCard
                          key={recipe.id}
                          recipe={recipe}
                          onOpen={() => openDetail(recipe.id)}
                          locked={isLocked(recipe.id)}
                          statusSlot={
                            <RecipeStatusControl
                              recipeId={recipe.id}
                              info={statusById.get(recipe.id)!}
                              cookable={cookableById.get(recipe.id) ?? null}
                              uncooked={uncookedById.get(recipe.id) ?? null}
                              compact
                            />
                          }
                          actionSlot={planButton(recipe)}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <CookingCatalogList
                    recipes={filteredRecipes}
                    onOpen={openDetail}
                    isLocked={isLocked}
                    renderStatus={(recipeId) => (
                      <>
                        <RecipeStatusControl
                          recipeId={recipeId}
                          info={statusById.get(recipeId)!}
                          cookable={cookableById.get(recipeId) ?? null}
                          uncooked={uncookedById.get(recipeId) ?? null}
                          compact
                        />
                        {cuisineById.get(recipeId) && planButton(cuisineById.get(recipeId)!)}
                      </>
                    )}
                  />
                )
              ) : (
                <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-border bg-bg-elevated p-8 text-center">
                  <p className="text-sm font-medium text-text-secondary">
                    {t('cookingWorkbench.noMatch')}
                  </p>
                  <button
                    type="button"
                    onClick={resetCatalogFilters}
                    className="mp-btn mp-btn-sm"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t('cookingWorkbench.clearFilters')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ── Tab 2: 库存（只列库存材料） ── */}
          {tab === 'inventory' && <CookingInventoryPanel inventory={cuisineRecord?.inventory ?? null} />}

          {/* ── Tab 3: 自动做菜（只在这里发起时用这里的方案） ── */}
          {tab === 'autoCook' && (
            <CookingAutoCookPanel key="cook" statusById={statusById} inventory={cuisineRecord?.inventory ?? null} collected={albumKnown ? owned : null} />
          )}

          {/* ── Tab 4: 自动探索（只放还没学会的菜，每道只探索；菜谱页卡片右下角的「+自动探索」也加到这里） ── */}
          {tab === 'explore' && (
            <CookingAutoCookPanel key="explore" mode="explore" statusById={statusById} inventory={cuisineRecord?.inventory ?? null} collected={albumKnown ? owned : null} />
          )}

          </>}
      </div>
      {isPage && detailRecipe && (
        <DialogFrame
          open
          onClose={closeDetail}
          title={getRecipeName(detailRecipe)}
          headerMeta={
            previousDetailRecipe ? (
              <WorkbenchBackPill
                label={getRecipeName(previousDetailRecipe)}
                onClick={popDetail}
              />
            ) : undefined
          }
          width={780}
          closeLabel={t('common.close')}
        >
          <CookingHandbookDetail
            key={detailRecipe.id}
            recipe={detailRecipe}
            owned={owned}
            buff={<BuffBadge recipe={detailRecipe} />}
            onToggleOwned={() => toggleOwned(detailRecipe.id)}
            statusSlot={
              <RecipeStatusControl
                recipeId={detailRecipe.id}
                info={statusById.get(detailRecipe.id)!}
                cookable={cookableById.get(detailRecipe.id) ?? null}
                uncooked={uncookedById.get(detailRecipe.id) ?? null}
              />
            }
            actionSlot={planButton(detailRecipe)}
            onRecipe={pushDetail}
            onNeighbor={onJumpToNeighbor}
            onIngredient={(id) => {
              resetCatalogFilters();
              setItemId(id);
              setTab('recipes');
              closeDetail();
            }}
          />
        </DialogFrame>
      )}
    </>
  );

  if (isPage) {
    return (
      <PageFrame scrollKey={tab}>
        {workbenchContent}
      </PageFrame>
    );
  }

  return (
    <WorkbenchModalShell
      title={t('cookingWorkbench.title')}
      onClose={onClose}
      dialogRef={dialog}
    >
      {workbenchContent}
    </WorkbenchModalShell>
  );
}
