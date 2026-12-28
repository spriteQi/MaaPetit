import data from '@/data/handbook/starsea.json';
import { marketItemName } from '@/components/aggregator/aggregatorLocale';
import { matchesHandbookQuery, type HandbookNames } from './handbook';
import { creatureById } from './handbookCreatures';

export interface Islet {
  id: string;
  names: HandbookNames;
  region: string | null;
  galaxy: string | null;
  type: string;
  plus: boolean;
  creatures: { fish: number[]; shore: number[]; insects: number[] };
  specialties: { itemId: number; kind: string; link?: { kind: string; id: string } }[];
  levels: number[] | null;
  unlockVisits: number | null;
  neighbors: string[];
}

export interface StarMap {
  crop: [number, number, number, number];
  station: [number, number];
  verified: boolean;
  points: Record<string, [number, number]>;
  gates: { to: string; at: [number, number] }[];
}

export const islets: readonly Islet[] = data.islets as readonly Islet[];
// The source includes a few encounter-specific tables and one unverified total.
export function getIsletTiers(islet: Islet): readonly number[] {
  if (islet.levels?.reduce((sum, pct) => sum + pct, 0) === 100) return islet.levels;
  return islet.levels ? [55, 35, 10] : [];
}

/**
 * 有丰饶宝箱的星屿。友邻偶遇的星屿和三星岛「雪栈之屿」没有宝箱（按玩家整理的说法，issue #1471）。
 */
export const chestIsletIds: ReadonlySet<string> = new Set(
  islets.filter((islet) => islet.region && islet.id !== 'boardwalk-maze-luca').map((islet) => islet.id),
);

/**
 * 各星屿丰饶宝箱内含的创想卡（按玩家整理资料）。
 * 沐雪季中雪泉屿、松泉屿、雪原屿的丰饶宝箱不含创想卡（返回 null）。
 */
export const chestCardByIsletId: Readonly<Record<string, string>> = {
  // 禾夏 H83 区（12 岛）
  'lakebend-luca': '拾穗阳伞',
  goldenfields: '拾穗麦草地板',
  'ashen-ore': '拾穗方桌',
  heartsea: '拾穗黄昏秋千',
  'night-bamboo': '拾穗心形挂饰',
  garlic: '拾穗麦草桶',
  'campfire-tales': '拾穗麦草垛',
  seaside: '拾穗黄昏墙纸',
  'braided-streams': '拾穗长椅',
  'sandy-haven': '拾穗路灯',
  'wanderer-s-cabin': '拾穗椅',
  'garden-shrub': '拾穗麦草围栏',
  // 塔法 T31 区（12 岛）
  oceangaze: '向日葵躺椅',
  orevale: '向日葵水井',
  'cacti-vating': '向日葵遮阳伞',
  'fenced-yard-luca': '向日葵茶几',
  cascade: '向日葵砖火炉',
  claypot: '向日葵路灯',
  harborside: '向日葵拱门',
  'dragon-fruit-village': '向日葵花砖水池',
  'bluehole-cliffs': '向日葵流水池',
  'sunward-steps': '向日葵编织吊椅',
  'night-market': '向日葵双耳陶罐',
  'pot-garden': '向日葵彩绘陶罐',
  // 沐雪季·禾夏 H84 区（8 岛含创想卡；雪泉/松泉/雪原无创想卡，雪栈无宝箱）
  orewealth: '紫罗兰挂画',
  berry: '黄小丽花挂画',
  gardenwalk: '青风铃草挂画',
  'windmill-cove': '白风铃草挂画',
  lakeheart: '粉月季挂画',
  'night-gardenia': '琉璃小灰蝶挂画',
  nightmoor: '青带凤蝶挂画',
  fjord: '报喜斑粉蝶挂画',
};

const CHEST_CARD_SEARCH_LOCALES = ['zh-TW', 'en-US', 'ja-JP', 'ko-KR', 'vi-VN'] as const;

export function getIsletChestCard(isletId: string): string | null {
  return chestCardByIsletId[isletId] ?? null;
}

export function getLocalizedIsletChestCard(isletId: string, language: string): string | null {
  const card = chestCardByIsletId[isletId];
  return card ? marketItemName(card, language) : null;
}

function getIsletChestCardSearchNames(isletId: string): string[] {
  const card = chestCardByIsletId[isletId];
  if (!card) return [];
  return [card, ...CHEST_CARD_SEARCH_LOCALES.map((lang) => marketItemName(card, lang))];
}

export const isletById = new Map(islets.map((islet) => [islet.id, islet]));
export const regions = data.regions;
export const galaxies = data.galaxies;
export const starMaps = data.maps.regions as unknown as Readonly<Record<string, StarMap>>;
export const starItems: Readonly<Record<string, HandbookNames>> = data.items;

const creatureGroups = [
  { source: 'fish', kind: 'fish' },
  { source: 'shore', kind: 'shore' },
  { source: 'insects', kind: 'insect' },
] as const;

function getCreatureReference(id: string) {
  const creature = creatureById.get(id);
  return { id, creature, names: creature?.names ?? starItems[id] };
}

export function getIsletCreatureGroups(islet: Islet) {
  return creatureGroups.map(({ source, kind }) => ({
    kind,
    entries: islet.creatures[source].map((id) => getCreatureReference(String(id))),
  }));
}

export function getIsletCreatureCount(islet: Islet) {
  return creatureGroups.reduce((count, { source }) => count + islet.creatures[source].length, 0);
}

export function getIsletCreatureIds(islet: Islet): string[] {
  return [...new Set(Object.values(islet.creatures).flat().map(String))];
}

const creatureIdsByIslet = new Map(islets.map((islet) => [islet.id, new Set(getIsletCreatureIds(islet))]));

export function isletsForCreature(id: string) {
  return islets.filter((islet) => creatureIdsByIslet.get(islet.id)?.has(id));
}

export function filterIslets(region: string, query: string) {
  return islets.filter((islet) => (islet.region ?? 'encounter') === region && (
    matchesHandbookQuery(query, ...Object.values(islet.names)) ||
    getIsletCreatureIds(islet).some((id) => matchesHandbookQuery(query, ...Object.values(getCreatureReference(id).names ?? {}), `#${id}`)) ||
    islet.specialties.some(({ itemId }) => matchesHandbookQuery(query, ...Object.values(starItems[itemId] ?? {}))) ||
    (chestCardByIsletId[islet.id] ? matchesHandbookQuery(query, ...getIsletChestCardSearchNames(islet.id)) : false)
  ));
}

export function getSimilarIslets(islet: Islet) {
  const ids = getIsletCreatureIds(islet);
  return islets.filter((candidate) => candidate.id !== islet.id)
    .map((candidate) => ({ islet: candidate, common: ids.filter((id) => creatureIdsByIslet.get(candidate.id)?.has(id)).length }))
    .filter((candidate) => candidate.common > 0)
    .sort((a, b) => b.common - a.common)
    .slice(0, 6);
}
