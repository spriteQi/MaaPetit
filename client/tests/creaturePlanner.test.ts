import { describe, expect, it } from 'vitest';
import {
  creatureById,
  creatureTimeOfDay,
  creatures,
  createDefaultCreatureFilters,
  filterCreatures,
  getHabitatsForKind,
} from '@/utils/handbookCreatures';
import {
  buildPlanFromFilters,
  buildTargetPlans,
  collectUnownedCreatureIds,
  comparePlans,
  filterCreatureIdsByConditions,
  matchesPlannerConditionFilter,
  refreshPlanOwnedStats,
  summarizeCreaturePool,
} from '@/utils/creaturePlanner';
import { getIsletCreatureIds, isletById } from '@/utils/handbookStarsea';

describe('enhanced creature condition filters', () => {
  it('uses server time and valid custom sunrise/sunset with a fallback to 07:00–16:00', () => {
    const now = Date.UTC(2026, 11, 28, 8, 30);
    expect(creatureTimeOfDay(now, 'cn')).toBe('night');
    expect(creatureTimeOfDay(now, 'eu')).toBe('day');
    expect(creatureTimeOfDay(now, 'us')).toBe('night');
    const hours = { sunrise: '6', sunset: '16:31' };
    expect(creatureTimeOfDay(now, 'cn', hours)).toBe('day');
    expect(creatureTimeOfDay(now + 60_000, 'cn', hours)).toBe('night');
    expect(creatureTimeOfDay(now, 'cn', { sunrise: '13:00', sunset: '18:00' })).toBe('night');
    expect(creatureTimeOfDay(now, 'cn', { sunrise: '07:00', sunset: '16:99' })).toBe('night');
  });

  it('exposes kind-scoped habitats for fishing, shore and insect catching', () => {
    expect(getHabitatsForKind('fish')).toEqual(['sea', 'river', 'highlake', 'lowlake', 'waterfall']);
    expect(getHabitatsForKind('shore')).toEqual(['intertidal']);
    expect(getHabitatsForKind('insect')).toContain('air');
    expect(getHabitatsForKind('insect')).toContain('flowers');
    expect(getHabitatsForKind('all').length).toBeGreaterThanOrEqual(14);
  });

  it('supports area=all, habitat, clear weather and exclusive matchMode', () => {
    const base = createDefaultCreatureFilters('all');
    expect(filterCreatures(base, new Set())).toHaveLength(creatures.length);

    const waterfallFish = filterCreatures({ ...base, kind: 'fish', habitat: 'waterfall' }, new Set());
    expect(waterfallFish.length).toBeGreaterThan(0);
    expect(waterfallFish.every((item) => item.kind === 'fish' && item.habitat === 'waterfall')).toBe(true);

    const clearWeather = filterCreatures({ ...base, weather: 'clear' }, new Set());
    expect(clearWeather.every((item) => item.weather === 'all')).toBe(true);
    expect(clearWeather.length).toBeLessThan(creatures.length);

    const rainPool = filterCreatures({ ...base, weather: 'rain', matchMode: 'pool' }, new Set());
    const rainExclusive = filterCreatures({ ...base, weather: 'rain', matchMode: 'exclusive' }, new Set());
    expect(rainExclusive.length).toBeGreaterThan(0);
    expect(rainExclusive.every((item) => item.weather === 'rain')).toBe(true);
    expect(rainPool.length).toBeGreaterThan(rainExclusive.length);

    const nightExclusive = filterCreatures({ ...base, time: 'night', matchMode: 'exclusive' }, new Set());
    expect(nightExclusive.length).toBeGreaterThan(0);
    expect(nightExclusive.every((item) => item.time === 'night')).toBe(true);
  });

  it('supports starsea sub-scopes, specific islet allowlists, and deterministic sorting', () => {
    const base = createDefaultCreatureFilters('starsea');
    const snowOnly = filterCreatures({ ...base, starseaScope: 'starsea-snow' }, new Set());
    expect(snowOnly.length).toBeGreaterThan(0);
    expect(snowOnly.every((item) => item.where === 'starsea-snow' || item.regions.includes('hexia-h84'))).toBe(true);

    const islet = isletById.get('ashen-ore')!;
    const allowed = new Set(getIsletCreatureIds(islet));
    const isletFiltered = filterCreatures(base, new Set(), allowed);
    expect(isletFiltered.length).toBeGreaterThan(0);
    expect(isletFiltered.every((item) => allowed.has(item.id))).toBe(true);

    const owned = new Set([waterfallSampleId()]);
    const sortedMissing = filterCreatures(
      { ...createDefaultCreatureFilters('all'), kind: 'fish', habitat: 'waterfall', sortBy: 'missingFirst' },
      owned,
    );
    expect(sortedMissing[sortedMissing.length - 1].id).toBe(waterfallSampleId());

    const sortedPrice = filterCreatures(
      { ...createDefaultCreatureFilters('all'), kind: 'fish', sortBy: 'priceDesc' },
      new Set(),
    );
    for (let i = 1; i < sortedPrice.length; i += 1) {
      expect(sortedPrice[i - 1].price ?? -1).toBeGreaterThanOrEqual(sortedPrice[i].price ?? -1);
    }
  });
});

function waterfallSampleId(): string {
  return creatures.find((item) => item.kind === 'fish' && item.habitat === 'waterfall')!.id;
}

describe('creature planner target import and spawn-condition filters', () => {
  it('collects all unowned creatures and filters them by area, time and weather', () => {
    const owned = new Set(creatures.slice(0, 3).map((item) => item.id));
    const allUnowned = collectUnownedCreatureIds(owned);
    expect(allUnowned).toHaveLength(creatures.length - 3);
    expect(allUnowned.every((id) => !owned.has(id))).toBe(true);

    const nightHexia = collectUnownedCreatureIds(owned, { area: 'hexia', time: 'night' });
    expect(nightHexia.length).toBeGreaterThan(0);
    for (const id of nightHexia) {
      const creature = creatureById.get(id)!;
      expect(owned.has(id)).toBe(false);
      expect(matchesPlannerConditionFilter(creature, { area: 'hexia', time: 'night' })).toBe(true);
      expect(creature.time).toMatch(/^(all|night)$/);
      expect(['home', 'hexia']).toContain(creature.where);
    }

    const dayOnly = collectUnownedCreatureIds(owned, { area: 'hexia', time: 'day' });
    expect(dayOnly.every((id) => {
      const creature = creatureById.get(id)!;
      return creature.time === 'all' || creature.time === 'day';
    })).toBe(true);
    expect(dayOnly).not.toEqual(nightHexia);
  });

  it('filters selected target ids by conditions while preserving order and deduplicating', () => {
    const filtered = filterCreatureIdsByConditions(
      creatures.map((item) => item.id),
      { area: 'hexia', time: 'day', weather: 'clear' },
    );
    expect(filtered.length).toBeGreaterThan(0);
    for (const id of filtered) {
      const creature = creatureById.get(id)!;
      expect(creature.weather).toBe('all');
      expect(creature.time === 'all' || creature.time === 'day').toBe(true);
      expect(['home', 'hexia']).toContain(creature.where);
    }
    expect(filterCreatureIdsByConditions([filtered[0], filtered[0], 'missing-id'], { area: 'all' }))
      .toEqual([filtered[0]]);
  });
});

describe('creature farming planner and comparison', () => {
  it('derives deduplicated home plans with co-occurring bycatch for a target fish', () => {
    // 41009 = Fire Eel (home, lowlake, night, spring/summer)
    const plans = buildTargetPlans({
      targetIds: ['41009'],
      owned: new Set(),
      companionScope: 'same-habitat',
      sortBy: 'coverage',
    });
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      expect(plan.coveredTargetIds).toEqual(['41009']);
      expect(plan.habitat).toBe('lowlake');
      expect(plan.times).toEqual(['night']);
      expect(plan.seasons.every((s) => s === 'spring' || s === 'summer')).toBe(true);
      expect(plan.poolIds).toContain('41009');
      expect(plan.companionIds).not.toContain('41009');
      expect(plan.totalCount).toBe(plan.poolIds.length);
      expect(plan.companionIds.length).toBe(plan.totalCount - 1);
    }
  });

  it('merges identical hexia and tafa pools into home area and ranks focused vs missing plans', () => {
    const waterfallId = waterfallSampleId();
    const focused = buildTargetPlans({
      targetIds: [waterfallId],
      owned: new Set(),
      companionScope: 'same-habitat',
      sortBy: 'focused',
    });
    expect(focused.length).toBeGreaterThan(0);
    expect(focused[0].area).toBe('home');

    // Verify focused mode puts smallest pool first for a fish whose pool grows on rain/night
    const riverHomeFish = creatures.find(
      (item) => item.kind === 'fish' && item.habitat === 'river' && item.where === 'home' && item.time === 'all' && item.weather === 'all',
    )!;
    const focusedRiver = buildTargetPlans({
      targetIds: [riverHomeFish.id],
      owned: new Set(),
      area: 'hexia',
      companionScope: 'same-habitat',
      sortBy: 'focused',
    });
    const missingRiver = buildTargetPlans({
      targetIds: [riverHomeFish.id],
      owned: new Set(),
      area: 'hexia',
      companionScope: 'same-habitat',
      sortBy: 'missing',
    });
    expect(focusedRiver[0].totalCount).toBeLessThanOrEqual(missingRiver[0].totalCount);
    expect(missingRiver[0].companionMissingCount).toBeGreaterThanOrEqual(focusedRiver[0].companionMissingCount);
  });

  it('supports shore and insect targets as well as multi-target whole-location plans and starsea islets', () => {
    const shoreTarget = creatures.find((item) => item.kind === 'shore' && item.where === 'tafa')!;
    const insectTarget = creatures.find((item) => item.kind === 'insect' && item.where === 'home' && item.seasons.length === 0)!;

    const combined = buildTargetPlans({
      targetIds: [shoreTarget.id, insectTarget.id],
      owned: new Set(),
      area: 'tafa',
      companionScope: 'all-kinds',
      sortBy: 'coverage',
    });
    expect(combined.length).toBeGreaterThan(0);
    expect(combined[0].coveredTargetIds).toEqual(expect.arrayContaining([shoreTarget.id, insectTarget.id]));

    const starseaCreature = creatures.find((item) => item.where === 'starsea-hexia')!;
    const starseaPlans = buildTargetPlans({
      targetIds: [starseaCreature.id],
      owned: new Set(),
      area: 'starsea',
      companionScope: 'same-habitat',
    });
    expect(starseaPlans.length).toBeGreaterThan(0);
    expect(starseaPlans.every((plan) => plan.source === 'starsea-islet' && Boolean(plan.isletId))).toBe(true);
  });

  it('snapshots custom filter scenarios, refreshes owned metrics, and compares plans side by side', () => {
    const planA = buildPlanFromFilters(
      { ...createDefaultCreatureFilters('hexia'), kind: 'fish', habitat: 'river', season: 'spring', time: 'day', weather: 'clear' },
      new Set(),
    );
    const planB = buildPlanFromFilters(
      { ...createDefaultCreatureFilters('tafa'), kind: 'fish', habitat: 'river', season: 'spring', time: 'night', weather: 'rain' },
      new Set(),
    );

    const summaryA = summarizeCreaturePool(
      planA.poolIds.map((id) => creatureById.get(id)!),
      new Set(),
    );
    expect(summaryA.totalCount).toBe(planA.totalCount);

    const comparison = comparePlans([planA, planB]);
    expect(comparison.plans).toHaveLength(2);
    expect(comparison.smallestPoolCount).toBe(Math.min(planA.totalCount, planB.totalCount));
    expect(comparison.sharedIds.every((id) => planA.poolIds.includes(id) && planB.poolIds.includes(id))).toBe(true);
    expect(comparison.uniqueIdsByPlan[planA.id].every((id) => !planB.poolIds.includes(id))).toBe(true);
    expect(comparison.uniqueIdsByPlan[planB.id].every((id) => !planA.poolIds.includes(id))).toBe(true);

    const owned = new Set(planA.poolIds.slice(0, 3));
    const refreshed = refreshPlanOwnedStats(planA, owned, [planA.poolIds[0]]);
    expect(refreshed.missingCount).toBe(planA.totalCount - 3);
    expect(refreshed.coveredTargetIds).toEqual([planA.poolIds[0]]);
    expect(refreshed.companionMissingCount).toBe(planA.totalCount - 3);
  });
});
