import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { uiLanguage } from '@/i18n';
import { Check, ChevronRight, Map as MapIcon, MapPin, X } from 'lucide-react';
import { HandbookBatchMarkButton } from './handbook/HandbookBatchMarkButton';
import { CollectIcon, CollectIconHint } from './handbook/CollectIcon';
import { IsletChestBadge, IsletChestCardLabel, IsletChestFilter, IsletChestRow, type ChestMark } from './handbook/IsletChest';
import clsx from 'clsx';
import { useHandbookProgress } from '@/hooks/useHandbookProgress';
import { handbookName, isVietnameseLanguage, localizedItemName, neighborText } from '@/utils/handbook';
import { creatureById, creatures } from '@/utils/handbookCreatures';
import { useHandbookRecord } from '@/hooks/useHandbookRecord';
import { AlbumControls } from './handbook/AlbumControls';
import { getCompanions, neighborById } from '@/utils/handbookNeighbors';
import { flowerTargets } from '@/utils/handbookFlowers';
import type { FlowerFamilyId, FlowerColorId } from '@/utils/flowerHybrid';
import {
  chestIsletIds,
  filterIslets,
  galaxies,
  getIsletChestCard,
  getIsletCreatureCount,
  getIsletCreatureGroups,
  getIsletCreatureIds,
  getIsletTiers,
  getSimilarIslets,
  isletById,
  isletsForCreature,
  regions,
  starItems,
  starMaps,
  type Islet,
} from '@/utils/handbookStarsea';
import { DialogFrame } from './ui/DialogFrame';
import { PageHeaderTabs } from '@/components/ui/PageFrame';
import { useIsMobile } from '@/hooks/useIsMobile';
import { MobileSheet } from './shell/MobileSheet';
import {
  HandbookCard,
  HandbookChoice,
  HandbookLayoutToggle,
  HandbookLink,
  HandbookModal,
  HandbookProgressPill,
  HandbookSearch,
  HandbookSection,
  HandbookViewButton,
  handbookControl,
  handbookGrid,
} from './handbook/HandbookUI';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import { StarseaMap } from './handbook/StarseaMap';

type GalaxyLocale = 'zh-TW' | 'en' | 'ja' | 'ko' | 'vi';

const GALAXY_INFO: Readonly<Record<GalaxyLocale, Readonly<Record<string, { landform: string; tree: string; desc: string }>>>> = {
  'zh-TW': {
    hexia: {
      landform: '綠色平原',
      tree: '李子',
      desc: '星海間難以找尋的一抹清新之綠，繪成了「禾夏」。清風拂過禾夏肥沃的土壤，晨間清茶，藏著萬物風韻。\n「禾夏」物產豐饒，可能會遇見竹葉飄動的風景，或是順著稻香盈滿的浪潮，收穫水稻。',
    },
    taffeh: {
      landform: '黃色草原',
      tree: '芒果',
      desc: '星辰落下鋪成的砂礫，鋪成了「塔法」的草野。塔法的熱烈，是星辰的餘暉。金燦燦的玉米、芒果和向日葵，熱情響應著這片傳奇之地的無盡奇蹟。每個晨昏，金輝閃耀。\n「塔法」物產豐饒，可能會遇見高聳如傘的龍血樹，或許也會一不小心，一頭鑽入滋養了塔法的玉米叢中。',
    },
  },
  en: {
    hexia: {
      landform: 'Verdant Plains',
      tree: 'Plum',
      desc: 'A rare splash of refreshing green across the Starsea weaves together "Hexia". Gentle breezes sweep over its fertile soil, where morning tea holds the essence of all living things.\nBountiful "Hexia" may greet you with rustling bamboo groves, or guide you along fragrant golden waves of ripening rice.',
    },
    taffeh: {
      landform: 'Golden Savanna',
      tree: 'Mango',
      desc: 'Sands forged from fallen stardust stretch out into the grasslands of "Taffeh". Its warmth glows with the afterlight of stars—golden corn, ripe mangoes, and sunflowers answer the endless wonders of this fabled land at every dawn and dusk.\nBountiful "Taffeh" may surprise you with towering umbrella-like Dragon Trees, or lead you straight into the cornfields that nourish the land.',
    },
  },
  ja: {
    hexia: {
      landform: '緑の平原',
      tree: 'スモモ',
      desc: '星の海でも希少な爽やかな緑が織りなす「ヘシャ」。肥沃な大地をそよ風が吹き抜け、朝の清らかなお茶には万物の趣が宿っています。\n豊かな実りに恵まれた「ヘシャ」では、風にそよぐ竹林に出会ったり、稲穂の香り漂う波に導かれて米を収穫したりできます。',
    },
    taffeh: {
      landform: '黄金の草原',
      tree: 'マンゴー',
      desc: '流れ星の砂礫が敷き詰められた草原「タッファ」。その情熱は星々の余韻そのもの。黄金色のトウモロコシやマンゴー、ヒマワリがこの伝説の地の奇跡に応え、朝夕ごとに金色に輝きます。\n豊かな「タッファ」では、傘のように聳える竜血樹に出会ったり、大地を潤すトウモロコシ畑に迷い込んだりすることもあります。',
    },
  },
  ko: {
    hexia: {
      landform: '초록 평원',
      tree: '자두',
      desc: '별바다에서도 보기 드문 싱그러운 초록빛이 「헤샤」를 수놓습니다. 비옥한 대지 위로 산들바람이 불어오고, 아침 찻잔에는 만물의 운치가 담겨 있습니다.\n풍요로운 「헤샤」에서는 대나무 잎이 흩날리는 풍경을 만나거나, 벼 향기 가득한 물결을 따라 벼를 수확할 수 있습니다.',
    },
    taffeh: {
      landform: '황금 초원',
      tree: '망고',
      desc: '별이 내려앉아 이룬 모래가 「타파」의 초원을 펼쳤습니다. 타파의 열기는 별빛의 여운입니다. 황금빛 옥수수, 망고, 해바라기가 전설의 땅이 품은 기적에 화답하며 아침저녁으로 찬란히 빛납니다.\n풍요로운 「타파」에서는 우산처럼 우뚝 솟은 용혈수를 만나거나, 타파를 키워낸 옥수수밭 속으로 빠져들기도 합니다.',
    },
  },
  vi: {
    hexia: {
      landform: 'Đồng bằng xanh',
      tree: 'Mận',
      desc: 'Một sắc xanh tươi mát hiếm có giữa Biển Sao đã dệt nên 「Hexia」. Gió nhẹ lướt qua vùng đất màu mỡ của Hexia, chén trà sớm mai ẩn chứa phong vị của vạn vật.\n「Hexia」 trù phú sản vật: bạn có thể bắt gặp khung cảnh lá tre đung đưa, hoặc men theo làn sóng lúa thơm ngát để thu hoạch lúa nước.',
    },
    taffeh: {
      landform: 'Thảo nguyên vàng',
      tree: 'Xoài',
      desc: 'Những hạt cát bụi do các vì sao rơi xuống tạo thành đã trải nên thảo nguyên của 「Taffeh」. Sắc rực rỡ của Taffeh chính là ánh tà dương của tinh tú. Ngô vàng óng, xoài chín và hoa hướng dương nhiệt tình hưởng ứng vô vàn kỳ tích nơi vùng đất huyền thoại này; mỗi sớm mai hay hoàng hôn đều lấp lánh ánh vàng.\n「Taffeh」 trù phú sản vật: bạn có thể bắt gặp những cây Huyết Rồng cao vút như tán ô, hoặc vô tình lạc bước vào những rặng ngô đã nuôi dưỡng vùng đất Taffeh.',
    },
  },
};

function resolveGalaxyLocale(locale: string): GalaxyLocale | null {
  const lower = locale.toLowerCase();
  if (lower === 'zh-cn') return null;
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant') return 'zh-TW';
  if (lower.startsWith('zh')) return null;
  if (isVietnameseLanguage(locale)) return 'vi';
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('ko')) return 'ko';
  return 'en';
}

const VI_STAR_ITEM_FALLBACK: Readonly<Record<string, string>> = {
  碎石: 'Đá Chế Tác',
  石英: 'Thạch Anh',
  铁矿石: 'Quặng Sắt',
  流金石: 'Đá Lưu Kim',
  贝壳: 'Vỏ Sò',
  银杏树: 'Cây Ngân Hạnh',
  栀子花丛: 'Bụi Hoa Dành Dành',
  竹子: 'Tre',
  杜鹃花丛: 'Bụi Hoa Đỗ Quyên',
  龙血树: 'Cây Huyết Rồng',
  仙人掌: 'Xương Rồng',
  迎客松: 'Tùng Nghênh Khách',
  沙漠玫瑰丛: 'Bụi Hồng Sa Mạc',
  鹤望兰丛: 'Bụi Thiên Điểu',
};

function starItemLabel(item: { 'zh-CN': string; 'zh-TW': string; en: string }, locale: string): string {
  if (isVietnameseLanguage(locale)) {
    return VI_STAR_ITEM_FALLBACK[item['zh-CN']] ?? localizedItemName(item['zh-CN'], item.en, locale);
  }
  const lower = locale.toLowerCase();
  if (lower.startsWith('ja') || lower.startsWith('ko')) {
    return localizedItemName(item['zh-CN'], item.en, locale);
  }
  return handbookName(item, locale);
}

const IDS = new Set(isletById.keys());
type StarView = 'map' | 'grid' | 'list';

/** 地图、网格、列表切换：和别的图鉴一样只显示图标，地图放在最前面 */
function StarViewToggle({ value, withMap, onChange }: {
  value: StarView;
  withMap: boolean;
  onChange: (view: StarView) => void;
}) {
  const { t } = useTranslation();
  return (
    <HandbookLayoutToggle
      value={value === 'map' ? null : value}
      onChange={onChange}
      leading={withMap && (
        <HandbookViewButton label={t('handbook.map')} active={value === 'map'} onClick={() => onChange('map')}>
          <MapIcon size={14} />
        </HandbookViewButton>
      )}
    />
  );
}

/** 生物图鉴的收集记录：星海页只读它（万象收藏同步也写这一份），标星屿去过不会改它 */
const CREATURE_RECORD_KEY = 'maapetit-creature-owned-v1';
const CREATURE_IDS: ReadonlySet<string> = new Set(creatures.map((creature) => creature.id));

/**
 * 岛上的生物收集了几种：只算生物图鉴里有的（同一种只算一次）。星海表里还有图鉴登记不了的条目
 * （如蓝洞屿、邂逅·黄昏海滨之屿的贝壳 42016、42015），算进去就永远收不全。
 */
export function caughtProgress(ids: readonly string[], caught: ReadonlySet<string>): { caught: number; count: number } {
  const known = [...new Set(ids)].filter((id) => CREATURE_IDS.has(id));
  return { caught: known.filter((id) => caught.has(id)).length, count: known.length };
}

function caughtSuffix(ids: readonly string[], caught: ReadonlySet<string>): string {
  const progress = caughtProgress(ids, caught);
  return progress.count > 0 ? ` (${progress.caught}/${progress.count})` : '';
}

function starseaThumbClass(plus: boolean | undefined, highlighted: boolean) {
  if (highlighted) {
    return 'bg-[var(--mp-accent-soft)] border-[var(--mp-selected-border)]';
  }
  if (plus) {
    return 'mp-chip-gold';
  }
  return 'mp-chip-blue';
}

interface Props {
  open: boolean;
  onClose: () => void;
  navigationBack?: () => void;
  variant?: 'modal' | 'page';
  backBanner?: ReactNode;
  initialIsletId?: string | null;
  initialHighlightCreatureId?: string | null;
  jumpSeq?: number;
  onJumpToCreature?: (id: string) => void;
  onJumpToFlower?: (family: FlowerFamilyId, color: FlowerColorId) => void;
  onJumpToNeighbor?: (id: string) => void;
}

type DetailProps = Pick<Props, 'onJumpToCreature' | 'onJumpToFlower' | 'onJumpToNeighbor'> & {
  islet: Islet;
  visited: boolean;
  compact?: boolean;
  hideHeader?: boolean;
  getRegion: (region: string) => string;
  onVisit: () => void;
  onHighlight: (id: string) => void;
  onSelect: (islet: Islet) => void;
  onCloseDrawer?: () => void;
  /** 生物图鉴里已收集的生物，岛上生物的图标按它亮或灰 */
  caught: ReadonlySet<string>;
  /** 这座岛的丰饶宝箱；没有宝箱的岛不传 */
  chest?: ChestMark;
};

function IsletDetails({
  islet,
  visited,
  compact = false,
  hideHeader = false,
  getRegion,
  onVisit,
  onHighlight,
  onSelect,
  onCloseDrawer,
  onJumpToCreature,
  onJumpToFlower,
  onJumpToNeighbor,
  caught,
  chest,
}: DetailProps) {
  const { t, i18n } = useTranslation();
  const locale = uiLanguage(i18n.resolvedLanguage ?? i18n.language);
  const name = handbookName(islet.names, locale);
  const sectionId = useId();
  const creatureGroups = getIsletCreatureGroups(islet);
  const creatureCount = getIsletCreatureCount(islet);
  // 岛上生物的收集进度（按生物图鉴的记录），没有图鉴能登记的生物时说明一句
  const progress = caughtProgress(getIsletCreatureIds(islet), caught);
  const progressLabel = progress.count > 0 ? t('handbook.isletCaught', progress) : t('handbook.isletCaughtNone');
  const levels = getIsletTiers(islet);
  const companion = getCompanions(islet.type);
  const encounters = islet.neighbors.flatMap((id) => {
    const neighbor = neighborById.get(id);
    return neighbor ? [{ neighbor, hobby: '', rank: 0 }] : [];
  });
  const group = companion.length ? companion : encounters;
  const galaxy = galaxies.find((entry) => entry.id === islet.galaxy);
  const label = (key: string) => t(`handbook.labels.${key}`, { defaultValue: key });
  const goTo = (section: string) =>
    document.getElementById(sectionId + section)?.scrollIntoView({ block: 'nearest' });
  const summaries = [
    { id: 'creatures', label: progressLabel },
    { id: 'specialties', label: t('handbook.specialtyCount', { count: islet.specialties.length }) },
    {
      id: 'companions',
      label: group[0]
        ? handbookName(group[0].neighbor.names, locale) + (group[0].hobby ? ' · ' + neighborText(group[0].hobby, locale) : '')
        : t('handbook.companions'),
    },
  ];

  if (compact) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Sticky non-nested Drawer Header (omitted inside MobileSheet where Sheet header carries title/subtitle/action) */}
        {!hideHeader && (
          <header className="shrink-0 flex items-start justify-between gap-2 border-b border-border px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-accent">
                {getRegion(islet.region ?? 'encounter')} · {label(islet.type)}
                {islet.plus ? t('handbook.plusSuffix') : ''}
              </p>
              <h3 className="mt-1 text-base font-bold text-text-primary leading-tight truncate">
                {name}
              </h3>
              {islet.unlockVisits != null && (
                <p className="mt-0.5 text-xs text-text-secondary">
                  {t('handbook.unlockVisits', { count: islet.unlockVisits })}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-pressed={visited}
                onClick={onVisit}
                className={clsx(
                  'mp-btn mp-btn-sm',
                  visited &&
                    '!border-success/45 !bg-success/12 !text-success font-semibold',
                )}
              >
                {visited && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span>{t(visited ? 'handbook.visited' : 'handbook.markVisited')}</span>
              </button>
              {onCloseDrawer && (
                <button
                  type="button"
                  onClick={onCloseDrawer}
                  aria-label={t('common.close')}
                  className="mp-icon-btn"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </header>
        )}

        {/* Scrollable flat Drawer Body (zero nested boxes) */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-5">
          {hideHeader && islet.unlockVisits != null && (
            <p className="text-xs text-text-secondary">
              {t('handbook.unlockVisits', { count: islet.unlockVisits })}
            </p>
          )}
          {chest && <IsletChestRow {...chest} />}
          {/* 能遇到的生物 */}
          <section id={sectionId + 'creatures'} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold text-text-secondary">
                {t('handbook.isletCreatures')}
              </h4>
              <span className="text-xs text-text-muted tabular-nums" data-islet-progress>
                {progressLabel}
              </span>
            </div>
            {creatureGroups.map(
              ({ kind, entries }) =>
                entries.length > 0 && (
                  <div key={kind} className="space-y-1.5">
                    {creatureGroups.filter((g) => g.entries.length > 0).length > 1 && (
                      <div className="text-xs font-medium text-text-muted">
                        {label(kind)}{caughtSuffix(entries.map(({ id }) => id), caught)}
                      </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                      {entries.map(({ id, creature, names }, index) => (
                        <div
                          key={`${id}-${index}`}
                          data-creature-id={id}
                          data-creature-caught={caught.has(id) ? 'yes' : 'no'}
                          className="mp-dex-link-row"
                        >
                          {creature ? (
                            <>
                              <button
                                type="button"
                                onClick={onJumpToCreature ? () => onJumpToCreature(id) : undefined}
                                className="flex items-center gap-2 min-w-0 flex-1 text-left"
                              >
                                <HandbookItemIcon
                                  name={creature.names['zh-CN']}
                                  size={22}
                                  className={clsx(!caught.has(id) && 'grayscale opacity-40')}
                                />
                                <span className="font-medium text-text-primary truncate">
                                  {handbookName(creature.names, locale)}
                                </span>
                                {creature.rank === 3 && (
                                  <span className="mp-pill gold shrink-0">{label('gold')}</span>
                                )}
                                {creature.rank === 2 && (
                                  <span className="mp-pill purple shrink-0">{label('purple')}</span>
                                )}
                              </button>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => onHighlight(id)}
                                  data-mp-tooltip={`${t('handbook.highlightMap')} · ${t('handbook.otherIslets', {
                                    count: Math.max(0, isletsForCreature(id).length - 1),
                                  })}`}
                                  className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-text-secondary hover:bg-bg-panel hover:text-accent transition-colors"
                                >
                                  <MapPin className="w-3 h-3 shrink-0" />
                                  <span>{t('handbook.locateOnIslet')}</span>
                                </button>
                                {onJumpToCreature && (
                                  <button
                                    type="button"
                                    onClick={() => onJumpToCreature(id)}
                                    aria-label={handbookName(creature.names, locale)}
                                    className="p-0.5 text-text-muted hover:text-text-primary"
                                  >
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </>
                          ) : (
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {names && <HandbookItemIcon name={names['zh-CN']} size={22} />}
                              <span className="font-medium text-text-primary truncate">
                                {names ? handbookName(names, locale) : `#${id}`}
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ),
            )}
            {creatureCount === 0 && (
              <p className="text-xs text-text-muted">{t('handbook.noResults')}</p>
            )}
          </section>

          {/* 岛屿特产与花卉 */}
          {islet.specialties.length > 0 && (
            <section id={sectionId + 'specialties'} className="space-y-2 pt-3 border-t border-border">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-text-secondary">
                  {t('handbook.specialties')}
                </h4>
                <span className="text-xs text-text-muted tabular-nums">
                  {t('handbook.specialtyCount', { count: islet.specialties.length })}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {islet.specialties.map(({ itemId, kind, link }) => {
                  const item = starItems[itemId];
                  const target = link?.kind === 'flower' ? flowerTargets.get(link.id) : undefined;
                  if (!item) return null;
                  const interactive = Boolean(target && onJumpToFlower);
                  return (
                    <button
                      key={itemId}
                      type="button"
                      disabled={!interactive}
                      onClick={
                        target && onJumpToFlower
                          ? () => onJumpToFlower(target.family, target.color)
                          : undefined
                      }
                      className={clsx(
                        'mp-dex-chip',
                        interactive && 'cursor-pointer hover:border-accent/45',
                        !interactive && 'cursor-default',
                      )}
                    >
                      <HandbookItemIcon name={item['zh-CN']} size={16} />
                      <span>{starItemLabel(item, locale)}</span>
                      {!target && (
                        <span className="text-text-muted">
                          {label(kind === 'ore' ? 'mineral' : kind)}
                        </span>
                      )}
                      {interactive && <ChevronRight className="w-3.5 h-3.5 text-text-muted" />}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* 推荐同行友邻 */}
          {group.length > 0 && (
            <section id={sectionId + 'companions'} className="space-y-2 pt-3 border-t border-border">
              <h4 className="text-xs font-semibold text-text-secondary">
                {t('handbook.companions')}
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {group.map(({ neighbor, hobby, rank }) => (
                  <button
                    key={neighbor.id}
                    type="button"
                    onClick={onJumpToNeighbor ? () => onJumpToNeighbor(neighbor.id) : undefined}
                    className={clsx('mp-dex-chip', rank === 2 && 'active')}
                  >
                    <HandbookItemIcon name={neighbor.names['zh-CN']} size={16} rounded />
                    <span>
                      {handbookName(neighbor.names, locale)}
                      {hobby ? ` · ${neighborText(hobby, locale)}` : ''}
                    </span>
                    {onJumpToNeighbor && <ChevronRight className="w-3.5 h-3.5 text-text-muted" />}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 相似星屿 */}
          {getSimilarIslets(islet).length > 0 && (
            <section className="space-y-2 pt-3 border-t border-border">
              <h4 className="text-xs font-semibold text-text-secondary">
                {t('handbook.similarIslets')}
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {getSimilarIslets(islet).map(({ islet: candidate, common }) => (
                  <button
                    key={candidate.id}
                    type="button"
                    onClick={() => onSelect(candidate)}
                    className="mp-dex-chip"
                  >
                    <span>{handbookName(candidate.names, locale)}</span>
                    <span className="text-text-muted">· {common}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="space-y-3 mp-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-accent">
              {getRegion(islet.region ?? 'encounter')} · {label(islet.type)}
              {islet.plus ? ' +' : ''}
            </p>
            <h3 className={compact ? 'text-lg font-bold' : 'text-xl font-bold'}>{name}</h3>
            {locale.toLowerCase().startsWith('zh') && (
              <p className="text-xs text-text-secondary">
                {islet.names.en} · {islet.names['zh-TW']}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              className={handbookControl}
              aria-pressed={visited}
              onClick={onVisit}
            >
              {t(visited ? 'handbook.visited' : 'handbook.markVisited')}
            </button>
            {onCloseDrawer && (
              <button
                type="button"
                onClick={onCloseDrawer}
                aria-label={t('common.close')}
                className="mp-icon-btn"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
        {islet.unlockVisits != null && (
          <p className="text-xs text-text-secondary">
            {t('handbook.unlockVisits', { count: islet.unlockVisits })}
          </p>
        )}
        {chest && <IsletChestRow {...chest} />}
        <div className={compact ? 'flex flex-wrap gap-1.5' : 'grid grid-cols-1 gap-2 sm:grid-cols-3'}>
          {summaries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={handbookControl}
              onClick={() => goTo(entry.id)}
            >
              {entry.label} ↓
            </button>
          ))}
        </div>
      </section>

      <HandbookSection id={sectionId + 'creatures'} title={t('handbook.isletCreatures')}>
        {creatureGroups.map(
          ({ kind, entries }) =>
            entries.length > 0 && (
              <div key={kind} className="space-y-2">
                <h4 className="text-xs font-semibold text-text-secondary">
                  {label(kind)}{caughtSuffix(entries.map(({ id }) => id), caught)}
                </h4>
                <div className={compact ? 'grid grid-cols-1 gap-2' : 'grid gap-2 sm:grid-cols-2 lg:grid-cols-3'}>
                  {entries.map(({ id, creature, names }, index) => (
                    <article
                      key={`${id}-${index}`}
                      data-creature-id={id}
                      data-creature-caught={caught.has(id) ? 'yes' : 'no'}
                      className={clsx(
                        'min-w-0 space-y-1.5 rounded-md border border-border bg-bg-canvas p-2.5',
                        // 只有生物图鉴能登记的才分收没收集；登记不了的（如贝壳 42015、42016）照常显示
                        creature && !caught.has(id) && '[&_img]:grayscale [&_img]:opacity-40',
                      )}
                    >
                      {creature ? (
                        <>
                          <HandbookLink
                            icon={creature.names['zh-CN']}
                            onClick={onJumpToCreature && (() => onJumpToCreature(id))}
                          >
                            {handbookName(creature.names, locale)} ›
                          </HandbookLink>
                          <button
                            type="button"
                            className="block text-xs font-medium text-text-secondary hover:text-accent hover:underline"
                            onClick={() => onHighlight(id)}
                          >
                            {t('handbook.highlightMap')} ·{' '}
                            {t('handbook.otherIslets', {
                              count: Math.max(0, isletsForCreature(id).length - 1),
                            })}
                          </button>
                        </>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                            {names && <HandbookItemIcon name={names['zh-CN']} size={28} />}
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              {names ? handbookName(names, locale) : `#${id}`}
                            </span>
                          </div>
                          <p className="text-xs text-text-secondary">
                            {t('handbook.unlistedCreature', { id })}
                          </p>
                        </>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            ),
        )}
        {creatureCount === 0 && (
          <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>
        )}
      </HandbookSection>

      <HandbookSection id={sectionId + 'specialties'} title={t('handbook.specialties')}>
        <div className="flex flex-wrap gap-2">
          {islet.specialties.map(({ itemId, kind, link }) => {
            const item = starItems[itemId];
            const target = link?.kind === 'flower' ? flowerTargets.get(link.id) : undefined;
            return (
              item && (
                <HandbookLink
                  key={itemId}
                  icon={item['zh-CN']}
                  onClick={
                    target && onJumpToFlower
                      ? () => onJumpToFlower(target.family, target.color)
                      : undefined
                  }
                >
                  {starItemLabel(item, locale)} · {label(kind === 'ore' ? 'mineral' : kind)}{' '}
                  {target && ' ›'}
                </HandbookLink>
              )
            );
          })}
        </div>
        {!islet.specialties.length && (
          <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>
        )}
      </HandbookSection>

      <HandbookSection id={sectionId + 'companions'} title={t('handbook.companions')}>
        <div className="flex flex-wrap gap-2">
          {group.map(({ neighbor, hobby, rank }) => (
            <HandbookLink
              key={neighbor.id}
              icon={neighbor.names['zh-CN']}
              active={rank === 2}
              onClick={onJumpToNeighbor && (() => onJumpToNeighbor(neighbor.id))}
            >
              {handbookName(neighbor.names, locale)} {rank === 2 && '☆'} {hobby && `· ${neighborText(hobby, locale)}`}
            </HandbookLink>
          ))}
        </div>
        {!group.length && <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>}
      </HandbookSection>

      {levels.length > 0 && (
        <HandbookSection title={t('handbook.isletTiers')}>
          <div className="flex h-2 overflow-hidden rounded-full bg-bg-tertiary" aria-hidden="true">
            {levels.map((pct, index) => (
              <div
                key={index}
                style={{ width: `${pct}%` }}
                className={['bg-accent', 'bg-success', 'bg-warning', 'bg-text-secondary'][index]}
              />
            ))}
          </div>
          <p className="text-xs text-text-secondary">
            {levels.map((pct, index) => t('handbook.isletTier', { tier: index + 1, pct })).join(' · ')}
          </p>
          {islet.levels !== levels && (
            <p className="text-xs text-text-secondary">{t('handbook.isletTierEstimate')}</p>
          )}
        </HandbookSection>
      )}

      <HandbookSection title={t('handbook.similarIslets')}>
        <div className="flex flex-wrap gap-2">
          {getSimilarIslets(islet).map(({ islet: candidate, common }) => (
            <HandbookLink key={candidate.id} onClick={() => onSelect(candidate)}>
              {handbookName(candidate.names, locale)} ·{' '}
              {t('handbook.sharedCreatures', { count: common })}
            </HandbookLink>
          ))}
        </div>
      </HandbookSection>

      {galaxy && (() => {
        const gLocale = resolveGalaxyLocale(locale);
        const locGalaxy = gLocale ? GALAXY_INFO[gLocale][galaxy.id] : undefined;
        return (
          <HandbookSection title={handbookName(galaxy.names, locale)}>
            <p className="text-sm font-semibold">
              {locGalaxy ? `${locGalaxy.landform} · ${locGalaxy.tree}` : `${galaxy.landform} · ${galaxy.tree}`}
            </p>
            <p className="whitespace-pre-line text-xs text-text-secondary">
              {locGalaxy ? locGalaxy.desc : galaxy.desc}
            </p>
          </HandbookSection>
        );
      })()}
    </div>
  );
}

export function StarseaWorkbenchModal({
  open,
  onClose,
  navigationBack,
  variant = 'modal',
  backBanner,
  initialIsletId,
  initialHighlightCreatureId,
  jumpSeq,
  ...links
}: Props) {
  const { t, i18n } = useTranslation();
  const locale = uiLanguage(i18n.resolvedLanguage ?? i18n.language);
  const isPage = variant === 'page';
  const initial = initialIsletId ? isletById.get(initialIsletId) : undefined;
  const [selected, setSelected] = useState<string | null>(initial?.id ?? null);
  const [highlight, setHighlight] = useState(initialHighlightCreatureId ?? null);
  const [region, setRegion] = useState(initial ? initial.region ?? 'encounter' : regions[0].id);
  const [view, setView] = useState<StarView>(
    isPage
      ? initial && !initial.region
        ? 'grid'
        : 'map'
      : initial && !initialHighlightCreatureId
        ? 'grid'
        : 'map',
  );
  const isMobile = useIsMobile();
  const [query, setQuery] = useState('');
  const detailSectionId = useId();
  // 只记星屿去没去过；批量标记也只改这一份，不会把岛上的生物记成已收集
  const { owned, saveFailed, toggle, mark } = useHandbookProgress(
    'maapetit-starsea-visited-v1',
    IDS,
    open,
    (isletId) => {
      const islet = isletById.get(isletId);
      return islet ? handbookName(islet.names, locale) : undefined;
    },
  );
  const caught = useHandbookRecord(CREATURE_RECORD_KEY, CREATURE_IDS, open);
  const chests = useHandbookProgress('maapetit-starsea-chest-v1', chestIsletIds, open);
  const [unopenedOnly, setUnopenedOnly] = useState(false);
  const chestOf = (id: string): ChestMark | undefined =>
    chestIsletIds.has(id)
      ? { opened: chests.owned.has(id), onToggle: () => chests.toggle(id), card: getIsletChestCard(id) }
      : undefined;
  /** 卡片上岛上生物收集了几种（按生物图鉴的记录，同一种只算一次） */
  const caughtLabel = (item: Islet) => {
    const progress = caughtProgress(getIsletCreatureIds(item), caught);
    return progress.count > 0 ? t('handbook.isletCaught', progress) : t('handbook.isletCaughtNone');
  };
  /** 列表「生物」一栏窄，只写「已收集 / 总数」，没有图鉴条目写「—」；完整说明放在悬停提示里 */
  const caughtShort = (item: Islet) => {
    const progress = caughtProgress(getIsletCreatureIds(item), caught);
    return progress.count > 0 ? `${progress.caught} / ${progress.count}` : '—';
  };

  const lastAppliedJumpSeqRef = useRef<number>(0);
  const initializedModalRef = useRef(false);

  // Sync second/subsequent deep-link targets when Starsea workbench is already mounted
  useEffect(() => {
    if (!open) return;
    if (isPage && jumpSeq !== undefined) {
      if (jumpSeq === 0 || jumpSeq === lastAppliedJumpSeqRef.current) return;
      lastAppliedJumpSeqRef.current = jumpSeq;
    } else if (!isPage) {
      if (initializedModalRef.current) return;
      initializedModalRef.current = true;
    }
    if (initialIsletId) {
      const target = isletById.get(initialIsletId);
      if (target) {
        setQuery('');
        setRegion(target.region ?? 'encounter');
        setSelected(target.id);
        setView(
          isPage
            ? target.region
              ? 'map'
              : 'grid'
            : !initialHighlightCreatureId
              ? 'grid'
              : 'map',
        );
      }
    }
    if (initialHighlightCreatureId !== undefined) {
      if (initialHighlightCreatureId) setQuery('');
      setHighlight(initialHighlightCreatureId ?? null);
      if (initialHighlightCreatureId) setView('map');
    }
  }, [open, isPage, jumpSeq, initialIsletId, initialHighlightCreatureId]);

  // Escape closes non-blocking right drawer in page mode (ignored if a higher blocking modal is active)
  useEffect(() => {
    if (!open || !isPage || !selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      if (document.querySelector('[data-mp-blocking-modal="true"]')) return;
      setSelected(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isPage, selected]);

  const map = starMaps[region];
  const effectiveView = !map && view === 'map' ? 'grid' : view;
  const islet = selected ? isletById.get(selected) : undefined;
  const fullRegion = filterIslets(region, '');
  // 友邻偶遇的星屿都没有宝箱，那一页不显示这个筛选，也不受它影响
  const hasChests = fullRegion.some((item) => chestIsletIds.has(item.id));
  const visible = filterIslets(region, query).filter(
    (item) => !hasChests || !unopenedOnly || chestOf(item.id)?.opened === false,
  );
  const chestFilter = hasChests && (
    <IsletChestFilter active={unopenedOnly} onToggle={() => setUnopenedOnly((only) => !only)} />
  );
  const highlightCreature = highlight ? creatureById.get(highlight) : undefined;
  const highlighted = new Set(
    highlightCreature ? isletsForCreature(highlightCreature.id).map((item) => item.id) : [],
  );
  const detailMode = !isPage && Boolean(islet && effectiveView !== 'map');

  const getRegion = (id: string) => {
    const definition = regions.find((entry) => entry.id === id);
    return definition ? handbookName(definition.names, locale) : t('handbook.encounters');
  };
  const changeRegion = (id: string) => {
    setRegion(id);
    setSelected(null);
    setQuery('');
  };
  const selectIslet = (item: Islet) => {
    setRegion(item.region ?? 'encounter');
    setSelected(item.id);
    setQuery('');
    if (!isPage) {
      requestAnimationFrame(() =>
        document.getElementById(detailSectionId)?.scrollIntoView({ block: 'start' }),
      );
    }
  };
  const showHighlight = (id: string) => {
    setHighlight(id);
    setView('map');
    if (!map) {
      const next = isletsForCreature(id).find((entry) => entry.region);
      if (next) selectIslet(next);
    }
  };

  if (isPage) {
    const regionTabs = [...regions.map((entry) => entry.id), 'encounter'];
    const regionRailItems = regionTabs.map((id) => ({
      id,
      content: (
        <span>
          {getRegion(id)} ({filterIslets(id, '').length})
        </span>
      ),
    }));
    const regionRailLayoutKey = `${locale}|${regionRailItems
      .map((item) => `${item.id}:${filterIslets(item.id, '').length}`)
      .join('|')}`;
    return (
      <HandbookModal
        open={open}
        onClose={onClose}
        variant="page"
        backBanner={backBanner}
        tabKey={region}
        noBodyPadding
        title={t('handbook.starsea')}
        saveFailed={saveFailed || chests.saveFailed}
        navigation={
          <PageHeaderTabs
            overflowLabel={t('common.more')}
            ariaLabel={t('handbook.labels.area')}
            activeId={region}
            items={regionRailItems}
            layoutKey={regionRailLayoutKey}
            onSelect={changeRegion}
          />
        }
        context={
          <HandbookProgressPill
            label={t('handbook.isletVisitPill', '星屿探访')}
            current={owned.size}
            total={IDS.size}
          />
        }
        actions={<AlbumControls />}
      >
        <div className="grow shrink-0 flex">
          {/* Left Stage: Search + Region visited count + Option B Map (or Grid/List for encounters) */}
          <div className="flex-1 min-w-0 flex flex-col px-3 py-3 md:px-6 md:py-4 gap-3.5">
            <div className="mp-surface px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 flex-1 min-w-[200px] max-w-[360px]">
                <HandbookSearch
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    setSelected(null);
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-text-muted tabular-nums whitespace-nowrap">
                  {t('handbook.visitedCount', {
                    count: fullRegion.filter((item) => owned.has(item.id)).length,
                    total: fullRegion.length,
                  })}
                </span>
                {chestFilter}
                <HandbookBatchMarkButton ids={visible.map((item) => item.id)} owned={owned} onApply={mark} />
                <StarViewToggle
                  value={effectiveView}
                  withMap={!!map}
                  onChange={(id) => {
                    setView(id);
                    setSelected(null);
                  }}
                />
              </div>
            </div>

            {highlightCreature && (
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/35 bg-[var(--mp-accent-soft)] px-3 py-2 text-xs">
                <span>
                  {t('handbook.highlighting', {
                    name: handbookName(highlightCreature.names, locale),
                    count: highlighted.size,
                  })}
                </span>
                <button
                  type="button"
                  className={handbookControl}
                  onClick={() => setHighlight(null)}
                >
                  {t('handbook.clear')}
                </button>
              </div>
            )}

            {effectiveView !== 'map' && (
              <CollectIconHint>{t('handbook.collectIconHint', { state: t('handbook.visited') })}</CollectIconHint>
            )}

            {map && effectiveView === 'map' ? (
              <StarseaMap
                map={map}
                regionId={region}
                name={getRegion(region)}
                stationLabel={t('handbook.station')}
                islets={visible}
                selected={selected}
                visited={owned}
                highlighted={highlighted}
                getName={(item) => handbookName(item.names, locale)}
                getRegion={getRegion}
                onSelect={(id) => setSelected((prev) => (prev === id ? null : id))}
                onGate={changeRegion}
              />
            ) : visible.length ? (
              effectiveView === 'grid' ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(285px,1fr))] gap-4 pt-2 pr-2 items-stretch" data-starsea-grid="true">
                  {visible.map((item) => {
                    const displayName = handbookName(item.names, locale);
                    const iconName = starItems[item.specialties[0]?.itemId]?.['zh-CN'] ?? item.names['zh-CN'];
                    const isVisited = owned.has(item.id);
                    const isHl = highlighted.has(item.id);
                    const chestCard = getIsletChestCard(item.id);
                    const typeLabel = isHl
                      ? t('handbook.highlightMap')
                      : t(`handbook.labels.${item.type}`, { defaultValue: item.type });
                    const specialtyNames = item.specialties
                      .slice(0, 2)
                      .map((spec) => {
                        const entry = starItems[spec.itemId];
                        return entry ? handbookName(entry, locale) : '';
                      })
                      .filter(Boolean);

                    return (
                      <div key={item.id} className="relative @container min-w-0 flex flex-col">
                        <article
                          data-starsea-card={item.id}
                          className={clsx(
                            'mp-starsea-aurora flex-1 min-w-0 rounded-panel border border-border py-3.5 px-[clamp(14px,5cqi,18px)] shadow-[var(--mp-card-shadow)] flex flex-col gap-3',
                            isHl && '!border-accent ring-1 ring-accent/35',
                          )}
                          onMouseMove={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
                            e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
                          }}
                        >
                          <div className="flex items-start gap-[clamp(16px,5.5cqi,20px)] min-w-0">
                            <CollectIcon
                              checked={isVisited}
                              label={`${t('handbook.markVisited')} · ${displayName}`}
                              onToggle={() => toggle(item.id, displayName)}
                              className={clsx(
                                'w-[72px] h-[72px] rounded-panel p-1 border shrink-0 inline-flex items-center justify-center overflow-hidden',
                                starseaThumbClass(item.plus, isHl),
                              )}
                            >
                              <HandbookItemIcon name={iconName} size={64} className="!bg-transparent" />
                            </CollectIcon>
                            <div className="flex-1 min-w-0 min-h-[72px] pt-[1px] flex flex-col gap-[5px]">
                              <button
                                type="button"
                                onClick={() => setSelected(item.id)}
                                className="text-heading font-bold text-text-primary pr-3.5 truncate text-left after:absolute after:inset-0 after:rounded-panel"
                              >
                                {displayName}
                              </button>
                              <div className="flex items-center gap-1 whitespace-nowrap overflow-hidden">
                                <span
                                  className={clsx(
                                    'mp-badge shrink-0',
                                    isHl
                                      ? 'bg-[var(--mp-accent-soft)] text-accent font-semibold'
                                      : 'bg-bg-panel text-text-secondary font-medium',
                                  )}
                                >
                                  {typeLabel}
                                </span>
                                {item.plus && (
                                  <span className="mp-badge mp-chip-gold font-semibold shrink-0">
                                    {t('handbook.advancedIslet')}
                                  </span>
                                )}
                                {chests.owned.has(item.id) && <IsletChestBadge />}
                              </div>
                              <div className="flex items-center gap-1 min-h-[18px] whitespace-nowrap overflow-hidden">
                                {specialtyNames.length > 0 ? (
                                  specialtyNames.map((specName) => (
                                    <span
                                      key={specName}
                                      className="mp-badge border border-border/80 bg-bg-canvas/80 text-text-secondary truncate max-w-[110px]"
                                    >
                                      {specName}
                                    </span>
                                  ))
                                ) : (
                                  <span className="text-caption text-text-muted truncate">
                                    {getRegion(item.region ?? 'encounter')}
                                  </span>
                                )}
                              </div>
                              {chestCard && <IsletChestCardLabel card={chestCard} />}
                            </div>
                          </div>

                          <div className="mt-auto pt-1.5 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2 text-caption leading-4 text-text-secondary tabular-nums">
                              <span className="font-semibold text-text-primary">
                                {caughtLabel(item)}
                              </span>
                              <span
                                className={clsx(
                                  'inline-flex items-center h-6 px-2 rounded-xs text-caption font-semibold shrink-0',
                                  isVisited
                                    ? 'bg-success/15 text-success'
                                    : 'bg-bg-panel text-text-muted font-medium',
                                )}
                              >
                                {isVisited ? t('handbook.visited') : t('handbook.notVisited')}
                              </span>
                            </div>

                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-tertiary">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: isVisited ? '100%' : '18%',
                                  background: isVisited
                                    ? 'var(--color-success, #10b981)'
                                    : 'linear-gradient(90deg, var(--color-accent), #a855f7)',
                                }}
                              />
                            </div>
                          </div>
                        </article>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="@container w-full" data-starsea-list-stage="true">
                  <div className="hidden @[940px]:grid @[940px]:grid-cols-[262px_minmax(0,1fr)_110px_92px] @[1120px]:grid-cols-[292px_minmax(0,1fr)_124px_104px] @[1400px]:grid-cols-[332px_minmax(0,1fr)_140px_116px] items-center gap-3 @[1120px]:gap-3.5 @[1400px]:gap-5 px-3.5 @[1120px]:px-4 @[1400px]:px-5 pt-0.5 pb-1.5 text-caption font-semibold text-text-muted">
                    <span>{t('handbook.starsea')}</span>
                    <span>{t('handbook.specialties')}</span>
                    <span className="text-right">{t('handbook.creatures')}</span>
                    <span className="text-right">{t('handbook.starseaColStatus')}</span>
                  </div>
                  <div className="flex flex-col gap-3.5 @[940px]:gap-2 pt-2 pr-2 @[940px]:pt-0 @[940px]:pr-0">
                    {visible.map((item) => {
                      const displayName = handbookName(item.names, locale);
                      const iconName = starItems[item.specialties[0]?.itemId]?.['zh-CN'] ?? item.names['zh-CN'];
                      const isVisited = owned.has(item.id);
                      const isHl = highlighted.has(item.id);
                      const chestCard = getIsletChestCard(item.id);
                      const typeLabel = isHl
                        ? t('handbook.highlightMap')
                        : t(`handbook.labels.${item.type}`, { defaultValue: item.type });
                      const specialtyNames = item.specialties
                        .slice(0, 3)
                        .map((spec) => {
                          const entry = starItems[spec.itemId];
                          return entry ? handbookName(entry, locale) : '';
                        })
                        .filter(Boolean);

                      return (
                        <article
                          key={item.id}
                          data-starsea-list-row={item.id}
                          className={clsx(
                            'relative min-w-0 mp-surface hover:border-border-strong transition-colors py-3.5 px-4 @[940px]:py-2.5 @[940px]:px-3.5 @[1120px]:px-4 @[1400px]:px-5 flex flex-col gap-3 @[940px]:grid @[940px]:grid-cols-[262px_minmax(0,1fr)_110px_92px] @[1120px]:grid-cols-[292px_minmax(0,1fr)_124px_104px] @[1400px]:grid-cols-[332px_minmax(0,1fr)_140px_116px] @[940px]:items-center @[940px]:gap-3 @[1120px]:gap-3.5 @[1400px]:gap-5',
                            isHl && '!border-accent ring-1 ring-accent/35',
                          )}
                        >
                          <div className="flex items-start gap-4 @[940px]:gap-3 min-w-0">
                            <CollectIcon
                              checked={isVisited}
                              label={`${t('handbook.markVisited')} · ${displayName}`}
                              onToggle={() => toggle(item.id, displayName)}
                              className={clsx(
                                'w-[72px] h-[72px] rounded-panel p-1 @[940px]:w-[50px] @[940px]:h-[50px] @[1120px]:w-[54px] @[1120px]:h-[54px] @[1400px]:w-[58px] @[1400px]:h-[58px] @[940px]:rounded-md @[940px]:p-[3px] shrink-0 border inline-flex items-center justify-center overflow-hidden',
                                starseaThumbClass(item.plus, isHl),
                              )}
                            >
                              <HandbookItemIcon name={iconName} size={64} className="!w-full !h-full !bg-transparent" />
                            </CollectIcon>
                            <div className="flex-1 min-w-0 pt-[1px] flex flex-col gap-[5px]">
                              <button
                                type="button"
                                onClick={() => setSelected(item.id)}
                                className="text-heading @[940px]:text-heading font-bold @[940px]:leading-5 text-text-primary pr-3.5 @[940px]:pr-0 truncate text-left after:absolute after:inset-0 after:rounded-panel"
                              >
                                {displayName}
                              </button>
                              <div className="flex flex-wrap items-center gap-1">
                                <span
                                  className={clsx(
                                    'mp-badge',
                                    isHl
                                      ? 'bg-[var(--mp-accent-soft)] text-accent font-semibold'
                                      : 'bg-bg-panel text-text-secondary font-medium',
                                  )}
                                >
                                  {typeLabel}
                                </span>
                                {item.plus && (
                                  <span className="mp-badge mp-chip-gold font-semibold">
                                    {t('handbook.advancedIslet')}
                                  </span>
                                )}
                                {chests.owned.has(item.id) && <IsletChestBadge />}
                              </div>
                              {chestCard && <IsletChestCardLabel card={chestCard} />}
                              {specialtyNames.length > 0 && (
                                <div
                                  data-starsea-l2-specs={item.id}
                                  className="flex @[940px]:hidden flex-wrap items-center gap-1"
                                >
                                  {specialtyNames.slice(0, 2).map((specName) => (
                                    <span
                                      key={specName}
                                      className="mp-badge border border-border/80 bg-bg-canvas/80 text-text-secondary truncate max-w-[110px]"
                                    >
                                      {specName}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="hidden @[940px]:flex items-center flex-wrap gap-1.5 min-w-0">
                            {specialtyNames.length > 0 ? (
                              specialtyNames.map((specName) => (
                                <span
                                  key={specName}
                                  className="inline-flex items-center h-6 px-2 rounded-xs border border-border bg-bg-canvas text-caption font-medium text-text-primary whitespace-nowrap"
                                >
                                  {specName}
                                </span>
                              ))
                            ) : (
                              <span className="text-caption text-text-muted">—</span>
                            )}
                          </div>

                          <div
                            className="hidden @[940px]:block text-right text-body font-semibold text-text-primary tabular-nums whitespace-nowrap"
                            data-mp-tooltip={caughtLabel(item)}
                            data-islet-caught={item.id}
                          >
                            {caughtShort(item)}
                          </div>

                          <div className="hidden @[940px]:flex justify-end">
                            <span
                              className={clsx(
                                'inline-flex items-center h-6 px-2 rounded-xs text-caption whitespace-nowrap',
                                isVisited
                                  ? 'bg-success/15 text-success font-semibold'
                                  : 'bg-bg-panel text-text-muted font-medium',
                              )}
                            >
                              {isVisited ? t('handbook.visited') : t('handbook.notVisited')}
                            </span>
                          </div>

                          <div className="mt-auto pt-1.5 flex @[940px]:hidden items-center justify-between gap-2 text-caption leading-4 text-text-secondary tabular-nums">
                            <span className="font-semibold text-text-primary">
                              {caughtLabel(item)}
                            </span>
                            <span
                              className={clsx(
                                'inline-flex items-center h-6 px-2 rounded-xs text-caption shrink-0',
                                isVisited
                                  ? 'bg-success/15 text-success font-semibold'
                                  : 'bg-bg-panel text-text-muted font-medium',
                              )}
                            >
                              {isVisited ? t('handbook.visited') : t('handbook.notVisited')}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )
            ) : (
              <div className="flex-1 min-h-[200px] flex items-center justify-center rounded-md border border-dashed border-border bg-bg-elevated text-sm text-text-secondary">
                {t('handbook.noResults')}
              </div>
            )}
          </div>

          {/* Non-blocking right compact data-only drawer on desktop; Mobile uses bottom MobileSheet so star map stays full-width */}
          {!isMobile && map && effectiveView === 'map' && islet && (
            <aside
              aria-label={handbookName(islet.names, locale)}
              className="w-[360px] max-w-[42vw] [contain:size] shrink-0 border-l border-border bg-bg-elevated flex flex-col overflow-hidden"
            >
              <IsletDetails
                key={islet.id}
                islet={islet}
                visited={owned.has(islet.id)}
                compact
                getRegion={getRegion}
                onVisit={() => toggle(islet.id, handbookName(islet.names, locale))}
                onSelect={selectIslet}
                onHighlight={showHighlight}
                onCloseDrawer={() => setSelected(null)}
                caught={caught}
                chest={chestOf(islet.id)}
                {...links}
              />
            </aside>
          )}
        </div>

        {/* Mobile bottom sheet for all islet details (unified single-layer header + body) */}
        {isMobile && islet && (
          <MobileSheet
            open
            onClose={() => setSelected(null)}
            title={handbookName(islet.names, locale)}
            subtitle={
              <span className="font-semibold text-accent">
                {getRegion(islet.region ?? 'encounter')} ·{' '}
                {t(`handbook.labels.${islet.type}`, { defaultValue: islet.type })}
                {islet.plus ? t('handbook.plusSuffix') : ''}
              </span>
            }
            headerRight={
              <button
                type="button"
                aria-pressed={owned.has(islet.id)}
                onClick={() => toggle(islet.id, handbookName(islet.names, locale))}
                className={clsx(
                  'mp-btn mp-btn-sm',
                  owned.has(islet.id) &&
                    '!border-success/45 !bg-success/12 !text-success font-semibold',
                )}
              >
                {owned.has(islet.id) && <Check className="w-3.5 h-3.5 shrink-0" />}
                <span>{t(owned.has(islet.id) ? 'handbook.visited' : 'handbook.markVisited')}</span>
              </button>
            }
            maxHeight="72dvh"
            bodyClassName="overflow-hidden"
          >
            <IsletDetails
              key={islet.id}
              islet={islet}
              visited={owned.has(islet.id)}
              compact
              hideHeader
              getRegion={getRegion}
              onVisit={() => toggle(islet.id, handbookName(islet.names, locale))}
              onSelect={selectIslet}
              onHighlight={showHighlight}
              caught={caught}
              chest={chestOf(islet.id)}
              {...links}
            />
          </MobileSheet>
        )}

        {/* Centered DialogFrame for Desktop Grid/List/Encounter islet details */}
        {!isMobile && effectiveView !== 'map' && islet && (
          <DialogFrame
            open
            onClose={() => setSelected(null)}
            title={handbookName(islet.names, locale)}
            width={760}
            closeLabel={t('common.close')}
          >
            <IsletDetails
              key={islet.id}
              islet={islet}
              visited={owned.has(islet.id)}
              getRegion={getRegion}
              onVisit={() => toggle(islet.id, handbookName(islet.names, locale))}
              onSelect={selectIslet}
              onHighlight={showHighlight}
              caught={caught}
              chest={chestOf(islet.id)}
              {...links}
            />
          </DialogFrame>
        )}
      </HandbookModal>
    );
  }

  // Modal fallback (preserves 100% of upstream modal/test behavior)
  return (
    <HandbookModal
      open={open}
      onClose={onClose}
      navigationBack={navigationBack}
      onBack={selected ? () => setSelected(null) : undefined}
      title={t('handbook.starsea')}
      saveFailed={saveFailed || chests.saveFailed}
    >
      <div className="space-y-4">
        {!detailMode && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <HandbookSearch
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  setSelected(null);
                }}
              />
              <StarViewToggle
                value={effectiveView}
                withMap={!!map}
                onChange={(next) => {
                  setView(next);
                  setSelected(null);
                }}
              />
            </div>
            <HandbookChoice
              value={region}
              onChange={changeRegion}
              label={t('handbook.labels.area')}
              options={[...regions.map((entry) => entry.id), 'encounter'].map((id) => ({
                id,
                label: `${getRegion(id)} (${filterIslets(id, '').length})`,
              }))}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-text-secondary">
                {t('handbook.visitedCount', {
                  count: fullRegion.filter((item) => owned.has(item.id)).length,
                  total: fullRegion.length,
                })}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {chestFilter}
                <HandbookBatchMarkButton ids={visible.map((item) => item.id)} owned={owned} onApply={mark} />
              </div>
            </div>
          </>
        )}
        {highlightCreature && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-accent/10 p-3 text-sm">
            {t('handbook.highlighting', {
              name: handbookName(highlightCreature.names, locale),
              count: highlighted.size,
            })}
            <button type="button" className={handbookControl} onClick={() => setHighlight(null)}>
              {t('handbook.clear')}
            </button>
          </div>
        )}
        {!detailMode &&
          (map && effectiveView === 'map' ? (
            <>
              {!map.verified && (
                <p className="text-sm text-text-secondary">{t('handbook.coordinatesPending')}</p>
              )}
              <StarseaMap
                map={map}
                regionId={region}
                name={getRegion(region)}
                stationLabel={t('handbook.station')}
                islets={visible}
                selected={selected}
                visited={owned}
                highlighted={highlighted}
                getName={(item) => handbookName(item.names, locale)}
                getRegion={getRegion}
                onSelect={(id) => {
                  setSelected(id);
                  requestAnimationFrame(() =>
                    document.getElementById(detailSectionId)?.scrollIntoView({ block: 'nearest' }),
                  );
                }}
                onGate={changeRegion}
              />
            </>
          ) : (
            <>
              <CollectIconHint>{t('handbook.collectIconHint', { state: t('handbook.visited') })}</CollectIconHint>
              <div className={effectiveView === 'grid' ? handbookGrid : 'space-y-2'}>
                {visible.map((item) => (
                  <HandbookCard
                    key={item.id}
                    name={handbookName(item.names, locale)}
                    icon={starItems[item.specialties[0]?.itemId]?.['zh-CN'] ?? item.names['zh-CN']}
                    layout={effectiveView === 'list' ? 'list' : 'grid'}
                    badge={
                      highlighted.has(item.id)
                        ? t('handbook.highlightMap')
                        : t(`handbook.labels.${item.type}`, { defaultValue: item.type })
                    }
                    subtitle={caughtLabel(item)}
                    onOpen={() => setSelected(item.id)}
                    mark={{
                      checked: owned.has(item.id),
                      label: `${t('handbook.markVisited')} · ${handbookName(item.names, locale)}`,
                      onToggle: () => toggle(item.id, handbookName(item.names, locale)),
                    }}
                  />
                ))}
              </div>
            </>
          ))}
        {!detailMode && !visible.length && (
          <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>
        )}
        {islet && (
          <div id={detailSectionId}>
            <IsletDetails
              key={islet.id}
              islet={islet}
              visited={owned.has(islet.id)}
              getRegion={getRegion}
              onVisit={() => toggle(islet.id, handbookName(islet.names, locale))}
              onSelect={selectIslet}
              onHighlight={showHighlight}
              caught={caught}
              chest={chestOf(islet.id)}
              {...links}
            />
          </div>
        )}
      </div>
    </HandbookModal>
  );
}
