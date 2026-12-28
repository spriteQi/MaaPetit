/**
 * 工作台「自动做菜」页签的做菜方案。
 *
 * 方案只保存在本机，只在这个页签发起自动做菜时传给智能体；自动流里的
 * 「自动做菜」用任务自己的选项，两边互不读取。两边用同一组编辑组件和
 * 下面这些增删改函数，交给智能体的清单和保留数量形状也相同（见 cookingPlanOption.ts）。
 */
import type { CuisineInventory, ProficiencyLevel } from '@/services/cuisineRecordService';
import { cookingDetails, cookingItems } from '@/utils/handbookCooking';
import { CUISINE_RECIPES, type CuisineRecipe, type DishCategoryId } from '@/utils/cuisineRecipes';
import type { RecipeStatusInfo } from '@/utils/cuisineRecipeStatus';
import { isPartial, mayBe, starSlots } from '@/utils/cuisineInventory';
import { getMaterialById } from '@/utils/materialPrices';
import { readPlanOption, readReserveOption } from '@/utils/cookingPlanOption';
import { isGroupRef, type GroupMembers } from '@/utils/ingredientGroups';

export type AutoCookQuality = 'white' | 'blue' | 'purple' | 'gold';
/** 指定食材最高用到几星；3 表示不限 */
export type AutoCookStars = 1 | 2 | 3;
/** 这道菜的目标：照常做，或先到自由烹饪做一份来探索（游戏还没学会的菜） */
export type AutoCookTarget = 'cook' | 'unlock';
/** 保留数量按星级填：有星级的食材 1～3，没有星级的食材只有一级，用 0（NO_STAR_LEVEL） */
export type ReserveLevel = 0 | 1 | 2 | 3;
export type ReserveLevelKey = '0' | '1' | '2' | '3';

/**
 * 一种食材的保留数量（交给智能体的格式，见 cookingPlanOption.ts）：
 * - stars：指定了这种食材的槽位只用这几个星级；没有这一项时按全局的「默认可用星级」。没有星级的食材不设。
 * - keep：每个星级做完后至少留几个，键是星级（"1"～"3"，没有星级的食材用 "0"），缺的星级按 0。
 */
export interface ReserveEntry {
  stars?: AutoCookStars[];
  keep: Partial<Record<ReserveLevelKey, number>>;
}

/**
 * 保留数量的一项：按星级填的 ReserveEntry，或旧格式的一个数（所有星级合计）。
 * 旧格式只为读作者本机已经存的设置：智能体照旧按合计遵守，编辑器标成「旧格式」，一改就换成按星级填。
 */
export type ReserveValue = ReserveEntry | number;

/**
 * 一格用什么食材：null 用默认的（游戏自动放，或自动选最便宜的）；一种写材料 id；几种写 id 数组，
 * 智能体每轮只用其中一种，用完换下一种（先品质低的，再库存多的）。
 * 材料 id 的位置也可以写食材组（`group:…`，见 ingredientGroups.ts）。
 */
export type SlotMaterials = string | string[] | null;

export interface AutoCookPlanEntry {
  recipe: string;
  /** 这道菜做几份；智能体按每轮最多 5 份分轮，最后一轮调成剩下的份数。0 跳过，-1 做到食材用完 */
  portions: number;
  /** 每个槽位指定的食材，见 SlotMaterials */
  materials: SlotMaterials[];
  /** 这些槽位持续跟随前一个候选相同的槽位。materials 始终存展开后的值。 */
  followPrevious?: number[];
  /** 'unlock' 只用在「自动探索」的清单：先探索，0 份；自动做菜只做学会了的菜，都是 'cook' */
  target?: AutoCookTarget;
}

export interface AutoCookPlan {
  entries: AutoCookPlanEntry[];
  maxQuality: AutoCookQuality;
  maxStars: AutoCookStars;
  /**
   * 每种食材的保留数量（材料 id → 按星级的保留和星级范围，见 ReserveEntry）。
   * 智能体只在指定了这种食材的槽位遵守；都是 0 也不设星级范围时不起作用，留在列表里方便再改
   */
  reserve: Record<string, ReserveValue>;
  stopWhenFull: boolean;
}

/** 算可用库存时的范围：品质上限、星级上限、每种食材的保留数量，以及清单里引用的食材组 */
export interface StockLimits {
  maxQuality?: AutoCookQuality;
  maxStars?: AutoCookStars;
  reserve?: Readonly<Record<string, ReserveValue>>;
  groups?: GroupMembers;
}

/** 一格可以用的一种食材；maxStars 是食材组给它单独设的星级上限 */
export interface SlotPick {
  id: string;
  maxStars?: AutoCookStars;
}

export const AUTO_COOK_PLAN_KEY = 'maapetit-cooking-autocook-plan-v1';
/** 工作台「自动探索」页签的方案（只放先探索的菜，0 份），和「自动做菜」分开保存 */
export const AUTO_EXPLORE_PLAN_KEY = 'maapetit-cooking-explore-plan-v1';
export const AUTO_COOK_QUALITIES: readonly AutoCookQuality[] = ['white', 'blue', 'purple', 'gold'];
export const AUTO_COOK_STARS: readonly AutoCookStars[] = [1, 2, 3];
export const AUTO_COOK_MAX_DISHES = 30;
export const AUTO_COOK_MAX_PORTIONS = 999;
export const AUTO_COOK_MAX_RESERVE = 999;
export const FOLLOW_PREVIOUS = 'follow_previous';
export const ALL_FISH = 'all_fish';
export const UNLIMITED = -1;
export const KEEP_ALL = UNLIMITED;

export function isFish(id: string): boolean {
  return getMaterialById(Number(id))?.cookingTags?.some(
    (tag) => tag === 'any_fish' || tag === 'freshwater_fish' || tag === 'sea_fish',
  ) ?? false;
}
/** 没有星级的材料（库存记录里只有一个数）在保留数量里用的星级键 */
export const NO_STAR_LEVEL = 0;
/**
 * 自动做菜能做的分类：菜谱列表四个页签的菜在灶台做；自由烹饪专属的菜（什锦类）智能体在自由烹饪里一次做一份。
 * 奇迹盛宴、神秘料理不在列表里，也不能在自由烹饪里做。
 */
export const AUTO_COOK_CATEGORIES: readonly DishCategoryId[] = ['simple', 'signature', 'banquet', 'secret', 'free'];
/** 一轮最多做的份数（烹饪界面份数条的上限） */
export const PORTIONS_PER_ROUND = 5;

export const DEFAULT_AUTO_COOK_PLAN: AutoCookPlan = {
  entries: [],
  maxQuality: 'blue',
  maxStars: 3,
  reserve: {},
  stopWhenFull: false,
};

/** 「自动探索」页签的默认：探索每道菜只做一份，食材品质默认放宽到金色及以下 */
export const DEFAULT_EXPLORE_PLAN: AutoCookPlan = { ...DEFAULT_AUTO_COOK_PLAN, maxQuality: 'gold' };

const recipeById = new Map(CUISINE_RECIPES.map((recipe) => [recipe.id, recipe]));
const QUALITY_RANK: Record<AutoCookQuality, number> = { white: 0, blue: 1, purple: 2, gold: 3 };

/** 完整扫描缺项即为 0。部分盘点缺项、旧库存和未读清的格子都无法证明没有库存。 */
function readLevel(inventory: CuisineInventory, id: string, level: ReserveLevel): boolean {
  if (isPartial(inventory) && (!inventory.items[id]?.length
      || inventory.unread_levels?.[id]?.includes(level)
      || inventory.carried?.[id]?.[Math.max(0, level - 1)])) return false;
  return !inventory.unresolved?.some((stack) =>
    (!stack.stars || stack.stars === level) && mayBe(stack, id));
}

/** 确认缺料或显示 0 才需要完整读数。已读到的正数可以直接显示。 */
export function hasStockReading(inventory: CuisineInventory | null, material: string | SlotPick, limits: StockLimits = {}): boolean {
  if (!inventory) return false;
  const pick = typeof material === 'string' ? { id: material } : material;
  const value = pickReserve(pick, limits);
  return value === null || reserveLevels(pick.id).every((level) =>
    !levelAllowed(level, value, limits.maxStars) || keepAt(pick.id, level, value, limits.reserve) === KEEP_ALL
    || readLevel(inventory, pick.id, level));
}

/** 一种食材所有星级合计的库存 */
export function totalStock(inventory: CuisineInventory | null, id: string): number {
  return (inventory?.items[id] ?? []).reduce((sum, count) => sum + count, 0);
}

/** 这种食材保留数量的星级：有星级的 1、2、3，没有星级的只有 0 */
export function reserveLevels(id: string): ReserveLevel[] {
  return id === ALL_FISH || starSlots(id) === 3 ? [1, 2, 3] : [NO_STAR_LEVEL];
}

/**
 * 一种食材在库存记录里的星级和每级的数量（只算扫描读到的）：记录按 1★、2★、3★ 存三个数，
 * 没有星级的食材只有一个数，算作星级 0。未读的星级不参与估算。
 */
function levelCounts(inventory: CuisineInventory | null, id: string): [ReserveLevel, number][] {
  const counts = inventory?.items[id] ?? [];
  if (!inventory) return [];
  if (!counts.length) return reserveLevels(id).filter((level) => readLevel(inventory, id, level))
    .map((level) => [level, 0]);
  const levels: [ReserveLevel, number][] = counts.length === 3
    ? counts.map((count, index) => [(index + 1) as ReserveLevel, count])
    : [[NO_STAR_LEVEL, counts.reduce((sum, count) => sum + count, 0)]];
  return levels.filter(([level, count]) => count > 0 || readLevel(inventory, id, level));
}

/** 这个星级能不能用：没有星级的总能用；有星级的按这种食材自己的星级范围，没设时按全局上限 */
function levelAllowed(level: ReserveLevel, value: ReserveValue | undefined, maxStars: AutoCookStars = 3): boolean {
  if (level === NO_STAR_LEVEL) return true;
  const own = value !== undefined && !isLegacyReserve(value) ? value.stars : undefined;
  return own?.length ? own.includes(level) : level <= maxStars;
}

function keepAt(id: string, level: ReserveLevel, value: ReserveValue | undefined, reserve: StockLimits['reserve']): number {
  const count = (entry?: ReserveValue) => typeof entry === 'object' ? entry.keep[level] ?? 0 : 0;
  const own = count(value);
  const shared = reserve?.[ALL_FISH] && isFish(id) ? count(reserve[ALL_FISH]) : 0;
  return own === KEEP_ALL || shared === KEEP_ALL ? KEEP_ALL : Math.max(own, shared);
}

export function isLegacyReserve(value: ReserveValue | undefined): value is number {
  return typeof value === 'number';
}

/** 这一项有没有要遵守的：旧格式大于 0，或设了星级范围、某个星级要留 */
export function reserveActive(value: ReserveValue | undefined): boolean {
  if (value === undefined) return false;
  if (isLegacyReserve(value)) return value > 0;
  return Boolean(value.stars?.length) || Object.values(value.keep).some(Boolean);
}

/** 指定了这种食材的槽位能用的星级：它自己的星级范围，没设时按全局上限；没有星级的食材只有 0 */
export function reserveStars(id: string, value: ReserveValue | undefined, maxStars: AutoCookStars = 3): ReserveLevel[] {
  return reserveLevels(id).filter((level) => levelAllowed(level, value, maxStars));
}

/** 一个星级的库存、保留和还能用的 */
export interface ReserveLevelStock {
  level: ReserveLevel;
  have: number;
  keep: number;
  /** 在这种食材能用的星级里 */
  allowed: boolean;
  /** max(0, 库存 − 保留)，不在星级范围里为 0 */
  usable: number;
  /** 能用的星级里，保留比库存多；不在星级范围里的一个都不用，留多少都不算 */
  over: boolean;
}

/** 编辑器一行要显示的：每个星级的情况、还能用几个、品质是否超出范围 */
export interface ReserveStock {
  levels: ReserveLevelStock[];
  usable: number;
  /** 品质高于「食材品质范围」：指定了它的槽位一个都用不了 */
  qualityOut: boolean;
}

/**
 * 按库存记录算一种食材还能用几个（和智能体的规则一致）：能用的星级里，每个星级取「库存 − 保留」和 0 中较大的，
 * 再加起来；品质超出范围时是 0。旧格式按原规则：不超过「所有星级合计 − 保留数量」。
 * 只算扫描读到的数量，宁可少估；没有库存记录时返回 null，不估算。
 */
export function reserveStock(
  inventory: CuisineInventory | null,
  id: string,
  value: ReserveValue | undefined,
  limits: StockLimits = {},
): ReserveStock | null {
  if (!inventory || id === ALL_FISH) return null;
  const quality = cookingItems[id]?.quality;
  const qualityOut = limits.maxQuality !== undefined && quality !== undefined && quality > QUALITY_RANK[limits.maxQuality];
  const legacy = isLegacyReserve(value) ? value : 0;
  const levels = levelCounts(inventory, id).map(([level, have]): ReserveLevelStock => {
    const keep = keepAt(id, level, value, limits.reserve);
    const inside = keep !== KEEP_ALL && levelAllowed(level, value, limits.maxStars);
    return { level, have, keep, allowed: inside, usable: inside ? Math.max(0, have - keep) : 0, over: inside && keep > have };
  });
  if (!levels.length) return null;
  let usable = levels.reduce((sum, level) => sum + level.usable, 0);
  if (legacy > 0) usable = Math.max(0, Math.min(usable, levels.reduce((sum, level) => sum + level.have, 0) - legacy));
  return { levels, usable: qualityOut ? 0 : usable, qualityOut };
}

/**
 * 范围内能用的库存：品质高于上限的食材不算；有星级的食材只算能用的星级
 * （库存记录按 1★、2★、3★ 存三个数，没有星级的食材只有一个数）。
 * 只算扫描读到的数量：没读全的格子、不在这次覆盖范围内沿用的旧数量都不算，宁可少估。
 * 设了保留数量时按 reserveStock 的规则扣掉：每个星级不碰保留线（旧格式按所有星级合计）。
 */
export function usableStock(inventory: CuisineInventory | null, id: string, limits: StockLimits = {}): number {
  return reserveStock(inventory, id, limits.reserve?.[id], limits)?.usable ?? 0;
}

/** 能用的数量按星级分开；没有星级的食材、按所有星级合计的旧格式保留数量，都记在 0 下 */
export type LevelStock = readonly (readonly [level: ReserveLevel, count: number])[];

/**
 * 一格里每个星级能用几个：食材组给这种食材设了星级上限时，和保留数量里设的星级范围两边都要满足，
 * 不再看「默认可用星级」；旧格式的保留数量不分星级，没法再限，算没有（智能体也不用它）。
 */
function pickReserve({ id, maxStars }: SlotPick, limits: StockLimits): ReserveValue | null | undefined {
  const own = limits.reserve?.[id];
  if (maxStars === undefined || reserveLevels(id)[0] === NO_STAR_LEVEL) return own;
  if (own !== undefined && isLegacyReserve(own) && own > 0) return null;
  const entry = entryOf(own);
  const stars = AUTO_COOK_STARS.filter((level) => level <= maxStars && (!entry.stars?.length || entry.stars.includes(level)));
  return stars.length ? { stars, keep: entry.keep } : null;
}

export function pickLevels(inventory: CuisineInventory | null, pick: SlotPick, limits: StockLimits = {}): LevelStock {
  const own = pickReserve(pick, limits);
  if (own === null) return [];
  const stock = reserveStock(inventory, pick.id, own, limits);
  if (!stock || stock.qualityOut) return [];
  if (own !== undefined && isLegacyReserve(own) && own > 0) return [[NO_STAR_LEVEL, stock.usable]];
  return stock.levels.map(({ level, usable }) => [level, usable] as const);
}

const sumLevels = (stock: LevelStock): number => stock.reduce((sum, [, count]) => sum + count, 0);

/** 一格里能用几个（pickLevels 各星级相加） */
export function pickStock(inventory: CuisineInventory | null, pick: SlotPick, limits: StockLimits = {}): number {
  return sumLevels(pickLevels(inventory, pick, limits));
}

/**
 * 一格选的食材展开成具体的几种：食材组换成能放进这一格的成员，同一种出现几次时按放得最宽的星级上限。
 * 没选，或选的都用不了（组删掉了、成员都放不进去）时返回 null，由游戏自动放。
 */
export function resolveSlot(
  value: SlotMaterials | undefined,
  candidates: readonly string[],
  groups?: GroupMembers,
): SlotPick[] | null {
  const picks = new Map<string, AutoCookStars | undefined>();
  const add = (id: string, maxStars?: AutoCookStars) => {
    if (!candidates.includes(id)) return;
    const known = picks.get(id);
    picks.set(id, picks.has(id) ? (known && maxStars ? (Math.max(known, maxStars) as AutoCookStars) : undefined) : maxStars);
  };
  for (const item of chosenMaterials(value)) {
    if (isGroupRef(item)) for (const member of groups?.get(item) ?? []) add(member.id, member.max_stars);
    else add(item);
  }
  return picks.size ? [...picks].map(([id, maxStars]) => (maxStars ? { id, maxStars } : { id })) : null;
}

export function plannable(recipe: CuisineRecipe): boolean {
  return AUTO_COOK_CATEGORIES.includes(recipe.category);
}

/** 「自动探索」的分类和自动做菜一样：自由烹饪专属的菜不在菜谱列表里，智能体直接到自由烹饪试做 */
export const EXPLORE_CATEGORIES: readonly DishCategoryId[] = AUTO_COOK_CATEGORIES;

export function explorePlannable(recipe: CuisineRecipe): boolean {
  return EXPLORE_CATEGORIES.includes(recipe.category);
}

export function clampPortions(value: unknown): number {
  if (value === UNLIMITED) return UNLIMITED;
  const portions = Math.trunc(Number(value));
  return Number.isFinite(portions) ? Math.min(AUTO_COOK_MAX_PORTIONS, Math.max(0, portions)) : PORTIONS_PER_ROUND;
}

/** 份数分成几轮（每轮最多 5 份）；0 份为 0 轮，做到用完返回 null */
export function roundsFor(portions: number): number | null {
  return portions === UNLIMITED ? null : Math.ceil(portions / PORTIONS_PER_ROUND);
}

/** 熟练度到「掌握」（2）才有数量条，之前一轮只做 1 份；从「入门」到「掌握」要做成 5 份 */
const BATCH_PROFICIENCY = 2;
const PORTIONS_TO_BATCH = 5;

/** 做几轮，以及这个数有多准：正好、最多，还是大约 */
export interface RoundCount {
  rounds: number;
  bound: 'exact' | 'most' | 'about';
}

/**
 * 这道菜的份数分成几轮，做到用完返回 null。自由烹饪专属的菜没有数量条，一次做一份。
 * 记录里还没到「掌握」的菜先一份一份做，能批量后每轮最多 5 份。记录里没有已经做成了几份，按从头做起算：
 * 5 份以内是最多要做的轮数；再多就只是大约，做成奇怪的料理或奇迹盛宴的那份不算熟练度，会晚一点才能批量。
 * 还不知道熟练度的菜也这样算：写成「1 轮」的话，还不能批量时就估少了。
 */
export function recipeRounds(
  recipe: CuisineRecipe,
  portions: number,
  proficiency: ProficiencyLevel | null = null,
): RoundCount | null {
  if (portions === UNLIMITED) return null;
  if (recipe.category === 'free') return { rounds: portions, bound: 'exact' };
  if ((proficiency !== null && proficiency >= BATCH_PROFICIENCY) || portions <= 1) {
    return { rounds: roundsFor(portions) ?? 0, bound: 'exact' };
  }
  const single = Math.min(portions, PORTIONS_TO_BATCH);
  const rounds = single + Math.ceil((portions - single) / PORTIONS_PER_ROUND);
  return { rounds, bound: portions > PORTIONS_TO_BATCH ? 'about' : 'most' };
}

/** 一格选了哪些食材和食材组（没选是空的） */
export function chosenMaterials(value: SlotMaterials | undefined): string[] {
  return value === null || value === undefined ? [] : [value].flat();
}

/** 选的食材按 SlotMaterials 的写法存：没有是 null，一种只写 id（和以前一样），几种写数组 */
export function slotMaterials(ids: readonly string[]): SlotMaterials {
  const unique = [...new Set(ids)];
  return unique.length === 0 ? null : unique.length === 1 ? unique[0] : unique;
}

/** 某道菜每个槽位可选的食材（材料 id），来自图鉴的槽位资料 */
export function slotCandidates(recipe: CuisineRecipe): string[][] {
  return (cookingDetails[recipe.name]?.slotItems ?? []).map((slot) => [...new Set(slot)]);
}

export function previousMatchingSlot(slots: string[][], index: number): number {
  const current = slots[index];
  if (!current?.length) return -1;
  for (let i = index - 1; i >= 0; i--) {
    const earlier = slots[i];
    if (current.length === earlier.length && current.every((id) => earlier.includes(id))) return i;
  }
  return -1;
}

/** 不够的食材：几格合起来能用 have 个，要 need 个 */
export interface MaterialShortage {
  ids: string[];
  have: number;
  need: number;
  /** 只有星级上限在这以内的格子不够 */
  maxStars?: AutoCookStars;
}

/**
 * 指定了食材的菜要做的份数超过可用库存（`stockOf`，范围内、扣掉保留数量后，按星级分开）时，列出不够的食材
 * （同一种食材用在两格要两倍；两格的星级上限不同时，限得紧的那一格也要够，`maxStars` 是不够的几格里最宽的上限）。
 * 提示库存允许的最大份数，保留用户填写的目标份数。
 * 跳过和做到用完都没有需要满足的目标份数。
 * 选了几种的格子按这几种的合计算；几格选的有重叠时，要合起来也够（和 estimateServings 同一个道理），
 * 只报格数最少的那一组。已经单独报了不够的一种食材，和不用它的格子合起来当然也不够，不再报一次。
 * `picks` 是每格展开后的食材（见 resolveSlot），清单里没有食材组时可以不给。
 */
export function materialShortages(
  entry: AutoCookPlanEntry,
  stockOf: (pick: SlotPick) => LevelStock,
  picks: readonly (readonly SlotPick[])[] = entry.materials.map((value) => chosenMaterials(value).map((id) => ({ id }))),
): MaterialShortage[] {
  if (entry.portions <= 0) return [];
  const slots = picks.filter((slot) => slot.length > 0);
  const shortOf = (subset: readonly (readonly SlotPick[])[]): MaterialShortage | null => {
    const have = pooledStock(subset, stockOf);
    const need = entry.portions * subset.length;
    return have < need ? { ids: [...new Set(subset.flat().map(({ id }) => id))], have, need } : null;
  };
  const single = new Map<string, SlotPick[][]>();
  for (const slot of slots) if (slot.length === 1) single.set(slot[0].id, [...(single.get(slot[0].id) ?? []), [slot[0]]]);
  const short = [...single.values()].flatMap((same) => {
    // 差得最多的那几格：星级上限都一样时就是全部
    let worst: MaterialShortage | null = null;
    for (const subset of subsetsOf(same)) {
      const found = shortOf(subset);
      if (!found || (worst && found.need - found.have < worst.need - worst.have)) continue;
      const caps = subset.map(([pick]) => pick.maxStars);
      worst = caps.every((stars) => stars !== undefined) ? { ...found, maxStars: Math.max(...caps) as AutoCookStars } : found;
    }
    return worst ? [worst] : [];
  });
  const subsets = subsetsOf(slots)
    .filter((subset) => subset.some((slot) => slot.length > 1))
    .filter((subset) => !short.some(({ ids: [id] }) => subset.flat().some((pick) => pick.id === id)
      && subset.every((slot) => slot.length === 1 || !slot.some((pick) => pick.id === id))))
    .sort((a, b) => a.length - b.length);
  for (const subset of subsets) {
    const found = shortOf(subset);
    if (found) return [...short, found];
  }
  return short;
}

/** 几格的所有非空组合，格数少的不一定在前 */
function subsetsOf<T>(slots: readonly T[]): T[][] {
  return Array.from({ length: (1 << slots.length) - 1 }, (_, index) => slots.filter((_slot, at) => (index + 1) & (1 << at)));
}

/** 几格合起来能用几个：按食材和星级去重，同一种在两格的星级上限不同时，共用的星级只算一次 */
function pooledStock(slots: readonly (readonly SlotPick[])[], stockOf: (pick: SlotPick) => LevelStock): number {
  const stock = new Map<string, number>();
  for (const pick of slots.flat()) for (const [level, count] of stockOf(pick)) stock.set(`${pick.id}:${level}`, count);
  return [...stock.values()].reduce((sum, count) => sum + count, 0);
}

function clampReserve(raw: unknown): number | null {
  // 只认数字和数字字符串：null、false、""、[] 不当作 0，true 不当作 1
  if (typeof raw !== 'number' && (typeof raw !== 'string' || raw.trim() === '')) return null;
  const count = Math.trunc(Number(raw));
  return Number.isFinite(count) ? Math.min(AUTO_COOK_MAX_RESERVE, Math.max(0, count)) : null;
}

/** 一种食材按星级的保留：只留它有的星级，个数取 0 到 999 的整数；星级范围只留 1～3，空的去掉（按全局） */
export function sanitizeReserveEntry(id: string, value: unknown): ReserveEntry {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const levels = reserveLevels(id);
  const keep: ReserveEntry['keep'] = {};
  const counts = raw.keep && typeof raw.keep === 'object' && !Array.isArray(raw.keep) ? (raw.keep as Record<string, unknown>) : {};
  for (const level of levels) {
    const rawCount = counts[String(level)];
    const count = rawCount === KEEP_ALL || rawCount === '-1' ? KEEP_ALL : clampReserve(rawCount);
    if (count !== null && counts[String(level)] !== undefined) keep[String(level) as ReserveLevelKey] = count;
  }
  const stars = id !== ALL_FISH && Array.isArray(raw.stars) && levels[0] !== NO_STAR_LEVEL
    ? AUTO_COOK_STARS.filter((level) => (raw.stars as unknown[]).includes(level))
    : [];
  return stars.length ? { stars, keep } : { keep };
}

/** 保留数量：只留认识的食材；旧格式的一个数保留原样（取 0 到 999 的整数），其余按 sanitizeReserveEntry */
export function sanitizeReserve(value: unknown): Record<string, ReserveValue> {
  const reserve: Record<string, ReserveValue> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return reserve;
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (id !== ALL_FISH && !cookingItems[id]) continue;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      reserve[id] = sanitizeReserveEntry(id, raw);
      continue;
    }
    if (id === ALL_FISH) continue;
    const count = clampReserve(raw);
    if (count !== null) reserve[id] = count;
  }
  return reserve;
}

function sanitizeMaterials(
  recipe: CuisineRecipe, value: unknown, links?: unknown,
): Pick<AutoCookPlanEntry, 'materials' | 'followPrevious'> {
  const slots = slotCandidates(recipe);
  const raw = Array.isArray(value) ? value : [];
  const materials = slots.map((candidates, index) =>
    // 食材组照原样留着：读方案时组可能还没加载，而且组改了、删了清单都不用跟着改（见 resolveSlot）
    slotMaterials([raw[index]].flat().filter((id): id is string =>
      typeof id === 'string' && (isGroupRef(id) || candidates.includes(id)))));
  const followPrevious: number[] = [];
  if (Array.isArray(links)) {
    // 只向前查找，按槽位顺序更新，连续跟随时一次就能传到最后一格。
    for (let index = 1; index < slots.length; index++) {
      if (!links.includes(index)) continue;
      const source = previousMatchingSlot(slots, index);
      if (source < 0) continue;
      materials[index] = materials[source];
      followPrevious.push(index);
    }
  }
  return followPrevious.length ? { materials, followPrevious } : { materials };
}

/** 校验从本机读回或外部传入的方案：去掉不认识或找不到的菜、重复的菜和越界的轮数 */
export function sanitizePlan(
  value: unknown,
  accept: (recipe: CuisineRecipe) => boolean = plannable,
  defaults: AutoCookPlan = DEFAULT_AUTO_COOK_PLAN,
  stored = false,
): AutoCookPlan {
  if (!value || typeof value !== 'object') return { ...defaults, entries: [] };
  const raw = value as Partial<Record<keyof AutoCookPlan, unknown>>;
  const entries: AutoCookPlanEntry[] = [];
  for (const item of Array.isArray(raw.entries) ? raw.entries : []) {
    if (!item || typeof item !== 'object') continue;
    const fields = item as Partial<Record<keyof AutoCookPlanEntry | 'rounds', unknown>>;
    if (typeof fields.recipe !== 'string') continue;
    const found = recipeById.get(fields.recipe);
    if (!found || !accept(found) || entries.some((entry) => entry.recipe === fields.recipe)) continue;
    // 早期开发版按轮保存，换算成份数（每轮 5 份）
    const portions = fields.portions !== undefined ? fields.portions : Number(fields.rounds ?? 1) * PORTIONS_PER_ROUND;
    entries.push({
      recipe: fields.recipe,
      // 已保存的旧方案用 0 表示做到用完。探索的 0 仍然表示只探索。
      portions: stored && portions === 0 && fields.target !== 'unlock' ? UNLIMITED
        : portions === 'skip' ? 0 : clampPortions(portions),
      ...sanitizeMaterials(found, fields.materials, fields.followPrevious),
      target: fields.target === 'unlock' ? 'unlock' : 'cook',
    });
    if (entries.length >= AUTO_COOK_MAX_DISHES) break;
  }
  const maxQuality = AUTO_COOK_QUALITIES.includes(raw.maxQuality as AutoCookQuality)
    ? (raw.maxQuality as AutoCookQuality)
    : defaults.maxQuality;
  const maxStars = AUTO_COOK_STARS.includes(raw.maxStars as AutoCookStars)
    ? (raw.maxStars as AutoCookStars)
    : defaults.maxStars;
  return { entries, maxQuality, maxStars, reserve: sanitizeReserve(raw.reserve), stopWhenFull: raw.stopWhenFull === true };
}

export function loadAutoCookPlan(
  key: string = AUTO_COOK_PLAN_KEY,
  accept: (recipe: CuisineRecipe) => boolean = plannable,
  defaults: AutoCookPlan = DEFAULT_AUTO_COOK_PLAN,
): AutoCookPlan {
  try {
    const text = localStorage.getItem(key);
    return sanitizePlan(text ? JSON.parse(text) : null, accept, defaults, true);
  } catch {
    return sanitizePlan(null, accept, defaults);
  }
}

export function saveAutoCookPlan(plan: AutoCookPlan, key: string = AUTO_COOK_PLAN_KEY): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ...plan, entries: plan.entries.map(encodeEntry) }));
  } catch {
    // 本机存储不可用时只在这次打开期间保留
  }
}

// 旧客户端会把数字 0 当成无限。显式写 skip，旧智能体遇到它会拒绝运行，避免误做。
function encodeEntry(entry: AutoCookPlanEntry) {
  return { ...entry, portions: entry.portions === 0 && entry.target !== 'unlock' ? 'skip' as const : entry.portions };
}

export function planParam(entries: readonly AutoCookPlanEntry[]) {
  return entries.map(encodeEntry).map(({ recipe, portions, materials, target }) =>
    target === 'unlock' ? { recipe, portions, materials, target } : { recipe, portions, materials },
  );
}

/** 交给智能体的保留数量：去掉不起作用的项，按星级的只带非零值（含全部保留的 -1） */
export function reserveParam(reserve: Readonly<Record<string, ReserveValue>>): Record<string, ReserveValue> {
  const sent: Record<string, ReserveValue> = {};
  for (const [id, value] of Object.entries(reserve)) {
    if (!reserveActive(value)) continue;
    if (isLegacyReserve(value)) {
      sent[id] = value;
      continue;
    }
    const keep = Object.fromEntries(Object.entries(value.keep).filter(([, count]) => count));
    sent[id] = value.stars?.length ? { stars: [...value.stars], keep } : { keep };
  }
  return sent;
}

/** 交给智能体的参数（custom_action_param 整体替换，所以每项都要给） */
/**
 * 交给智能体的参数。explore：从「自动探索」页签发起，清单里 target 为 'unlock' 的菜才按探索做；
 * 别处发起时（自动做菜页签、自动流任务选项），智能体把这样的条目当旧版「只解锁」：0 份的去掉，有份数的照常做。
 */
export function autoCookParams(plan: AutoCookPlan, explore = false): Record<string, unknown> {
  return {
    ...(explore ? { explore: true } : {}),
    plan: planParam(plan.entries),
    max_portions: 0,
    max_quality: plan.maxQuality,
    max_stars: plan.maxStars,
    reserve: reserveParam(plan.reserve),
    auto_max_batch: true,
    stop_when_daily_full: plan.stopWhenFull,
  };
}

/**
 * 按库存记录估算最多能做几份：每份给每个槽位各取一个候选食材。
 * 只算品质和星级范围内、这次读到的、扣掉保留数量后的库存（见 usableStock：每种食材按它自己的星级范围，
 * 每个星级不碰保留线）；指定了食材的槽位只用选的那几种。
 * 没有库存记录或没有槽位资料时返回 null。
 *
 * 做 k 份就是每格要 k 个、每种食材最多给出它的库存，这是一个小规模的流量问题。按 Hall 定理，
 * 做得出 k 份当且仅当任取几格，它们能用的食材库存合计都不少于 k × 格数，所以最多能做的份数是
 * 每组槽位「能用的食材库存合计 ÷ 格数」向下取整的最小值。槽位最多 4 格，只有 15 组，
 * 结果是精确的（不会像逐份贪心那样低估几格共用的食材），也不随库存和候选数指数增长。
 * 部分盘点时只用已读数估算；若做不出一份且瓶颈可能来自未读材料，则不显示估算。
 */
export function estimateServings(
  recipe: CuisineRecipe,
  inventory: CuisineInventory | null,
  limits: StockLimits = {},
  materials: readonly SlotMaterials[] = [],
  cap = 999,
  bound: 'known' | 'possible' = 'known',
): number | null {
  if (!inventory) return null;
  const detail = cookingDetails[recipe.name]?.slotItems;
  if (!detail?.length) return null;
  const stock = new Map<string, LevelStock>();
  const usable = (pick: SlotPick) => {
    const key = `${pick.id}:${pick.maxStars ?? ''}`;
    let levels = stock.get(key);
    if (levels === undefined) {
      levels = pickLevels(inventory, pick, limits);
      stock.set(key, levels);
    }
    return levels;
  };
  const missing = new Set<SlotPick[]>();
  const partial = isPartial(inventory) || inventory.unresolved?.length;
  const slots = detail.map((candidates, index) => {
    const picks = resolveSlot(materials[index], candidates, limits.groups)
      ?? [...new Set(candidates)].map((id): SlotPick => ({ id }));
    const available = picks.filter((pick) => sumLevels(usable(pick)) > 0);
    if (partial && picks.some((pick) => !hasStockReading(inventory, pick, limits))) missing.add(available);
    return available;
  });
  let servings = cap;
  for (const subset of subsetsOf(slots)) {
    const incomplete = subset.some((slot) => missing.has(slot));
    if (incomplete && bound === 'possible') continue;
    const have = pooledStock(subset, usable);
    if (have < subset.length && !incomplete) return 0;
    servings = Math.min(servings, Math.floor(have / subset.length));
  }
  return servings === 0 && missing.size > 0 ? null : servings;
}

/** 托盘最多放几份食材：自由烹饪和「探索菜肴」页一样是 4 份（菜谱的格数上限） */
export const SLOT_LIMIT = 4;

/** 智能体能不能探索这道菜：菜谱列表里的菜在它的「探索菜肴」页做，自由烹饪专属的菜在自由烹饪做，都最多 4 格 */
export function unlockable(recipe: CuisineRecipe): boolean {
  return recipe.ingredients.length <= SLOT_LIMIT;
}

/**
 * 还没学会的菜：记录为未解锁，或记录为待掌握（还没做过，游戏里显示「探索菜肴」）。自动做菜不收这些菜，
 * 要先在「自动探索」探索；待确认的菜照常做，做不了时智能体会跳过并说明。给了 recipe 时，智能体探索不了的菜不算
 * （自由烹饪专属菜超过三格；菜谱列表里的四格菜在它的「探索菜肴」页做，算在内）。
 * 自由烹饪专属菜没有解锁状态，只看图鉴收集（collected）：明确没收集才算没学会；没同步过万象收藏（null）时
 * 照常做，结算画面为准。
 */
export function needsUnlock(info: RecipeStatusInfo | undefined, recipe?: CuisineRecipe, collected?: boolean | null): boolean {
  if (recipe && !unlockable(recipe)) return false;
  if (recipe?.category === 'free') return collected === false;
  return info?.status === 'locked' || (info?.status === 'unlocked' && info.proficiency === 0);
}

/**
 * 「自动探索」页签的方案：每道菜都是只探索（target 'unlock'，0 份），智能体探索不了的菜去掉，
 * 不用「今日熟练度已满」。
 */
export function asExplorePlan(plan: AutoCookPlan): AutoCookPlan {
  const entries = plan.entries
    .filter((entry) => {
      const recipe = recipeById.get(entry.recipe);
      return recipe !== undefined && unlockable(recipe);
    })
    .map((entry) => ({ ...entry, portions: 0, target: 'unlock' as const }));
  return { ...plan, entries, stopWhenFull: false };
}

/**
 * 「自动做菜」的方案：只做学会了的菜，每道都是 'cook'。旧方案里标了先探索、份数 0（只探索）的菜直接去掉：
 * 照常读会变成「做到食材用完」；标了先探索又有份数的，按照常做那么多份。
 */
export function asCookPlan(plan: AutoCookPlan): AutoCookPlan {
  const entries = plan.entries
    .filter((entry) => !(entry.target === 'unlock' && entry.portions === 0))
    .map((entry) => ({ ...entry, target: 'cook' as const }));
  return { ...plan, entries };
}

/** 一次加进多道菜（菜谱页筛出的可探索的菜），已在清单里的跳过，加满为止 */
export function addPlanEntries(
  entries: readonly AutoCookPlanEntry[],
  recipes: readonly string[],
  target: AutoCookTarget = 'cook',
): AutoCookPlanEntry[] {
  return recipes.reduce<AutoCookPlanEntry[]>((next, recipe) => addPlanEntry(next, recipe, undefined, target), [...entries]);
}

/**
 * 能加进「自动探索」的菜：在菜谱列表的分页签里、还没学会、自由烹饪放得下；
 * 或者是自由烹饪专属的菜，图鉴里还没收集（``collected``）
 */
export function explorable(info: RecipeStatusInfo | undefined, recipe: CuisineRecipe, collected: boolean | null = false): boolean {
  // 自由烹饪专属菜只认图鉴收集：没同步过万象收藏（null）时不知道收没收集，不探索，免得每次都重做一次
  if (recipe.category === 'free') return unlockable(recipe) && collected === false;
  return plannable(recipe) && needsUnlock(info, recipe);
}

/**
 * 探索清单里还要留着的菜：记录明确是已学会的（自由烹饪专属菜是图鉴已收集）去掉，
 * 状态待确认的留着，所以记录还没读出来时不会误删。
 */
export function stillToExplore(
  entries: readonly AutoCookPlanEntry[],
  statusById: ReadonlyMap<string, RecipeStatusInfo>,
  collected: ReadonlySet<string> = new Set(),
): AutoCookPlanEntry[] {
  return entries.filter((entry) => {
    const recipe = recipeById.get(entry.recipe);
    if (!recipe) return false;
    if (recipe.category === 'free') return !collected.has(recipe.id);
    const info = statusById.get(recipe.id);
    return !(info?.status === 'unlocked' && !needsUnlock(info));
  });
}

/** 先探索的菜默认只探索（0 份），其余默认一轮 5 份 */
export function defaultPortions(target: AutoCookTarget): number {
  return target === 'unlock' ? 0 : PORTIONS_PER_ROUND;
}

/*
 * 方案里的菜和保留数量的增删改。工作台的 store 和任务选项的编辑器共用：都返回新的值，
 * 加满、重复或越界时原样返回；份数的上下限在这里取，其余的校验交给 sanitizePlan / sanitizeReserve。
 */

export function addPlanEntry(
  entries: readonly AutoCookPlanEntry[],
  recipe: string,
  portions?: number,
  target: AutoCookTarget = 'cook',
): AutoCookPlanEntry[] {
  if (entries.length >= AUTO_COOK_MAX_DISHES || entries.some((entry) => entry.recipe === recipe)) return [...entries];
  return [...entries, { recipe, portions: clampPortions(portions ?? defaultPortions(target)), materials: [], target }];
}

export function removePlanEntry(entries: readonly AutoCookPlanEntry[], recipe: string): AutoCookPlanEntry[] {
  return entries.filter((entry) => entry.recipe !== recipe);
}

export function movePlanEntry(entries: readonly AutoCookPlanEntry[], recipe: string, offset: -1 | 1): AutoCookPlanEntry[] {
  const next = [...entries];
  const from = next.findIndex((entry) => entry.recipe === recipe);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

function updateEntry(
  entries: readonly AutoCookPlanEntry[],
  recipe: string,
  change: (entry: AutoCookPlanEntry) => AutoCookPlanEntry,
): AutoCookPlanEntry[] {
  return entries.map((entry) => (entry.recipe === recipe ? change(entry) : entry));
}

export function setPlanPortions(entries: readonly AutoCookPlanEntry[], recipe: string, portions: number): AutoCookPlanEntry[] {
  return updateEntry(entries, recipe, (entry) => ({ ...entry, portions: clampPortions(portions) }));
}

export function setPlanMaterial(
  entries: readonly AutoCookPlanEntry[],
  recipe: string,
  slot: number,
  material: SlotMaterials,
): AutoCookPlanEntry[] {
  const found = recipeById.get(recipe);
  if (!found) return [...entries];
  return updateEntry(entries, recipe, ({ materials, followPrevious = [], ...entry }) => {
    const links = followPrevious.filter((index) => index !== slot);
    const next = [...materials];
    if (material === FOLLOW_PREVIOUS) links.push(slot);
    else next[slot] = material;
    return { ...entry, ...sanitizeMaterials(found, next, links) };
  });
}

/** 删掉一个食材组后，把清单里引用它的格子去掉这一项 */
export function dropPlanGroup(entries: readonly AutoCookPlanEntry[], ref: string): AutoCookPlanEntry[] {
  return entries.map((entry) => ({
    ...entry,
    materials: entry.materials.map((value) => slotMaterials(chosenMaterials(value).filter((item) => item !== ref))),
  }));
}

/** 清单里有几道菜用到这个食材组 */
export function dishesUsingGroup(entries: readonly AutoCookPlanEntry[], ref: string): number {
  return entries.filter((entry) => entry.materials.some((value) => chosenMaterials(value).includes(ref))).length;
}

/** 这一项按星级的形式：旧格式的一个数换成空的按星级（不猜怎么拆分合计数） */
function entryOf(value: ReserveValue | undefined): ReserveEntry {
  return value === undefined || isLegacyReserve(value) ? { keep: {} } : value;
}

/** 加一种要保留的食材：按星级，都先填 0，星级范围按全局；已经有了就原样返回 */
export function addReserve(reserve: Readonly<Record<string, ReserveValue>>, material: string): Record<string, ReserveValue> {
  return material in reserve ? { ...reserve } : { ...reserve, [material]: { keep: {} } };
}

export function removeReserve(reserve: Readonly<Record<string, ReserveValue>>, material: string): Record<string, ReserveValue> {
  const next = { ...reserve };
  delete next[material];
  return next;
}

/**
 * 设一种食材某个星级的保留个数（个数的取整和上下限交给 sanitizeReserve）。
 * 旧格式的一项一改就换成按星级：只填这一级，其余为 0，不自动拆分原来的合计数。
 */
export function setReserveKeep(
  reserve: Readonly<Record<string, ReserveValue>>,
  material: string,
  level: ReserveLevel,
  count: number,
): Record<string, ReserveValue> {
  const entry = entryOf(reserve[material]);
  const keep = { ...entry.keep, [String(level)]: Number.isFinite(count) ? count : 0 };
  return { ...reserve, [material]: { ...entry, keep } };
}

/**
 * 设一种食材能用哪些星级，其余的全部保留（∞）；空数组表示不单独设，按全局的「默认可用星级」。
 * 旧格式的一项一改就换成按星级，各星级保留先填 0。
 */
export function setReserveStars(
  reserve: Readonly<Record<string, ReserveValue>>,
  material: string,
  stars: readonly AutoCookStars[],
): Record<string, ReserveValue> {
  const entry = entryOf(reserve[material]);
  const chosen = AUTO_COOK_STARS.filter((level) => stars.includes(level));
  return { ...reserve, [material]: chosen.length ? { stars: chosen, keep: entry.keep } : { keep: entry.keep } };
}

/** 输入框里填的：个数；-1 表示无限（inf、-1 或 ∞）；还没输完或认不出时是 null */
export function parseCookingCount(text: string): number | null {
  const plain = text.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  if (/^∞+$|(?:[-−]1|inf)$/.test(plain)) return UNLIMITED;
  const digits = plain.replace(/∞/g, ''); // 在 ∞ 旁边直接输入个数
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

// ∞ 是每个星级独立的保留值。手动填写有限个数时，沿用单种食材可放开默认星级的规则。
export function setReserveLevel(
  reserve: Readonly<Record<string, ReserveValue>>,
  material: string,
  level: ReserveLevel,
  count: number,
  maxStars?: AutoCookStars,
): Record<string, ReserveValue> {
  const next = setReserveKeep(reserve, material, level, Math.max(KEEP_ALL, Math.min(AUTO_COOK_MAX_RESERVE, count)));
  if (material === ALL_FISH || count === KEEP_ALL) return next;
  const allowed = reserveStars(material, reserve[material], maxStars);
  if (allowed.includes(level)) return next;
  return setReserveStars(next, material, AUTO_COOK_STARS.filter((star) => star === level || allowed.includes(star)));
}

/*
 * 自动流任务选项里的清单和保留数量（JSON 文本，形状见 cookingPlanOption.ts）和编辑组件之间的换算。
 * 读的时候按方案的规则去掉认不出的菜和食材；写回的形状和 autoCookParams 交给智能体的一样。
 */

/** 选项里的菜谱清单；不是 JSON 或形状不对时返回 null */
export function planFromOption(value: string): AutoCookPlanEntry[] | null {
  const raw = readPlanOption(value);
  return raw && asCookPlan(sanitizePlan({ entries: raw }, plannable, DEFAULT_AUTO_COOK_PLAN, true)).entries;
}

/** 选项里的保留数量；不是 JSON 或形状不对时返回 null */
export function reserveFromOption(value: string): Record<string, ReserveValue> | null {
  const raw = readReserveOption(value);
  return raw && sanitizeReserve(raw);
}

export function planOptionValue(entries: readonly AutoCookPlanEntry[]): string {
  const cooked = asCookPlan(sanitizePlan({ entries })).entries;
  return JSON.stringify(cooked.map(encodeEntry).map(({ recipe, portions, materials, followPrevious }) =>
    ({ recipe, portions, materials, followPrevious })));
}

/** 和 autoCookParams 的 reserve 一样，只是留着 0 和不起作用的项：编辑时把个数清空，这一行不会消失 */
export function reserveOptionValue(reserve: Readonly<Record<string, ReserveValue>>): string {
  return JSON.stringify(sanitizeReserve(reserve));
}
