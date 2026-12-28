import { cookingMaterialName } from '@/utils/cookingMaterialName';
import { DisclosureChevron } from '@/components/ui/Disclosure';
import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { uiLanguage } from '@/i18n';
import {
  getApplianceLabel,
  getCategoryLabel,
  getQualityLabel,
  getRecipeDetailNote,
  getRecipeName,
  getRecipeNote,
  getRecipeTagLabel,
  getSlotLabel,
  type CuisineRecipe,
} from '@/utils/cuisineRecipes';
import { handbookName, handbookRecipeDescription } from '@/utils/handbook';
import {
  MIRACLE_FEAST_TOP_COUNT,
  cookingDetails,
  cookingItems,
  miracleFeastForRecipe,
  miracleFeastSourceRecipes,
  relatedRecipes,
} from '@/utils/handbookCooking';
import { neighborById, neighbors } from '@/utils/handbookNeighbors';
import { CookingSale } from './CookingSale';
import { HandbookItemIcon } from './HandbookItemIcon';
import { HandbookHero, HandbookLink, HandbookSection, handbookControl } from './HandbookUI';

interface Props {
  recipe: CuisineRecipe;
  owned: ReadonlySet<string>;
  buff: ReactNode;
  onToggleOwned: () => void;
  onRecipe: (id: string) => void;
  onIngredient: (id: string) => void;
  onNeighbor?: (id: string) => void;
  /** 当前账号下的菜谱状态，可点击修改 */
  statusSlot?: ReactNode;
  /** 状态旁的「+自动做菜」等按钮 */
  actionSlot?: ReactNode;
}

export function CookingHandbookDetail({
  recipe,
  owned,
  buff,
  onToggleOwned,
  onRecipe,
  onIngredient,
  onNeighbor,
  statusSlot,
  actionSlot,
}: Props) {
  const { t, i18n } = useTranslation();
  const language = uiLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [expandedMiracleId, setExpandedMiracleId] = useState<string | null>(null);
  const detail = cookingDetails[recipe.name];
  const similar = useMemo(() => relatedRecipes(recipe), [recipe]);
  const miracleSources = useMemo(() => miracleFeastSourceRecipes(recipe), [recipe]);
  const miracleTarget = useMemo(() => miracleFeastForRecipe(recipe), [recipe]);
  const showAllMiracleSources = expandedMiracleId === recipe.id;
  const visibleMiracleSources = showAllMiracleSources
    ? miracleSources
    : miracleSources.slice(0, MIRACLE_FEAST_TOP_COUNT);
  const miracleStyleTag = recipe.category === 'miracle' ? recipe.tags[0] : undefined;
  const learned = owned.has(recipe.id);
  const category = getCategoryLabel(recipe.category);
  const quality = getQualityLabel(recipe.quality);
  const name = getRecipeName(recipe);
  const level = detail?.level ? t('handbook.cookingLevel', { level: detail.level }) : null;
  // unlockSource is a neighbor's Chinese name; show it in the UI language.
  const unlockNeighbor = detail?.unlockSource
    ? neighbors.find((neighbor) => neighbor.names['zh-CN'] === detail.unlockSource)
    : undefined;
  const unlockSource = unlockNeighbor ? handbookName(unlockNeighbor.names, language) : detail?.unlockSource;
  const unlock =
    unlockSource ||
    level ||
    (detail?.unlockKind === 'freeCooking' ? t('handbook.freeCooking') : getRecipeNote(recipe)) ||
    t('handbook.recipeSource');

  return (
    <div className="space-y-4">
      <HandbookHero
        name={name}
        icon={recipe.name}
        caption={
          detail && language.toLowerCase().startsWith('zh')
            ? [detail.enName, detail.twName].filter(Boolean).join(' · ')
            : undefined
        }
      >
        <p className="text-sm font-semibold text-text-primary">
          {category} · {quality}
        </p>
        {detail?.description && (
          <p className="text-sm text-text-secondary">
            {handbookRecipeDescription(recipe.name, detail.description, language)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
          {recipe.stamina !== null && <span>{t('handbook.stamina', { value: recipe.stamina })}</span>}
          {buff}
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="rounded-md bg-bg-panel border border-border px-2.5 py-1 text-xs">
            {getApplianceLabel(recipe.appliance)}
          </span>
          <span className="rounded-md bg-bg-panel border border-border px-2.5 py-1 text-xs">
            {level || unlock}
          </span>
          {statusSlot}
          <button
            type="button"
            aria-pressed={learned}
            onClick={onToggleOwned}
            className={handbookControl}
          >
            {t(learned ? 'handbook.unlocked' : 'handbook.markUnlocked')}
          </button>
          {actionSlot}
        </div>
      </HandbookHero>

      <HandbookSection title={t('handbook.ingredients')}>
        <p className="text-sm font-medium">
          {recipe.ingredients.length
            ? `${recipe.ingredients.map(getSlotLabel).join(' + ')} → ${name}`
            : t('cookingWorkbench.noFixedIngredients')}
        </p>

        {recipe.ingredients.length > 0 && (
          <details className="rounded-md border border-border bg-bg-canvas p-3 space-y-2 text-xs text-text-secondary">
            <summary className="cursor-pointer font-semibold text-accent">{t('cookingWorkbench.salePreview')}</summary>
            <CookingSale key={recipe.id} recipe={recipe} />
          </details>
        )}

        {(detail?.notes ?? []).map((note) => (
          <p className="text-xs text-text-secondary" key={note}>
            {getRecipeDetailNote(note)}
          </p>
        ))}

        {detail?.slotItems.map((ids, index) => {
          if (!ids.length) return null;
          const open = expanded.includes(index);
          return (
            <div key={index} className="space-y-2 rounded-md border border-border p-3">
              <h4 className="text-xs font-semibold text-text-secondary">
                {t('handbook.ingredientSlot', { index: index + 1, count: ids.length })}
              </h4>
              <div className="flex flex-wrap gap-2">
                {(open ? ids : ids.slice(0, 8)).map((id) => {
                  const item = cookingItems[id];
                  return (
                    item && (
                      <HandbookLink key={id} icon={item.name} onClick={() => onIngredient(id)}>
                        {cookingMaterialName(id, item.name, language)}{' '}
                        · {item.price}
                      </HandbookLink>
                    )
                  );
                })}
              </div>
              {ids.length > 8 && (
                <button
                  type="button"
                  className={handbookControl}
                  aria-expanded={open}
                  onClick={() =>
                    setExpanded((previous) =>
                      open ? previous.filter((value) => value !== index) : [...previous, index],
                    )
                  }
                >
                  <DisclosureChevron expanded={open} />
                  {t(open ? 'handbook.collapse' : 'handbook.expand', { count: ids.length })}
                </button>
              )}
            </div>
          );
        })}
      </HandbookSection>

      {miracleSources.length > 0 && (
        <HandbookSection id="miracle-feast-sources" title={t('handbook.miracleFeastSources')}>
          {miracleStyleTag && (
            <p className="text-xs text-text-secondary">
              {t('handbook.miracleFeastSourcesHint', {
                tag: getRecipeTagLabel(miracleStyleTag),
                count: miracleSources.length,
              })}
            </p>
          )}
          <ul className="space-y-2" data-miracle-sources-list="">
            {visibleMiracleSources.map((item) => {
              const sourceDetail = cookingDetails[item.name];
              const sourceMeta = [
                getCategoryLabel(item.category),
                getApplianceLabel(item.appliance),
                sourceDetail?.level ? `Lv.${sourceDetail.level}` : null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onRecipe(item.id)}
                    data-miracle-source={item.id}
                    className="flex w-full items-center gap-3 rounded-md border border-border bg-bg-elevated px-3 py-2 text-left transition-colors hover:border-border-strong hover:bg-bg-hover"
                  >
                    <HandbookItemIcon name={item.name} size={36} rounded />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="break-words text-sm font-semibold text-text-primary">
                          {getRecipeName(item)}
                          {owned.has(item.id) ? ' ✓' : ''}
                        </span>
                        <span className="text-xs text-text-secondary">{sourceMeta}</span>
                      </div>
                      {item.ingredients.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {item.ingredients.map((slot, idx) => (
                            <span
                              key={`${item.id}-slot-${idx}`}
                              className={clsx(
                                'mp-cook-ing-chip',
                                slot.quality === 'gold' && 'is-gold',
                                slot.quality === 'purple' && 'is-purple',
                              )}
                            >
                              {getSlotLabel(slot)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          {miracleSources.length > MIRACLE_FEAST_TOP_COUNT && (
            <button
              type="button"
              className={clsx(handbookControl, 'inline-flex items-center gap-1.5')}
              aria-expanded={showAllMiracleSources}
              data-miracle-sources-toggle=""
              onClick={() => setExpandedMiracleId(showAllMiracleSources ? null : recipe.id)}
            >
              <DisclosureChevron expanded={showAllMiracleSources} />
              {t(
                showAllMiracleSources
                  ? 'handbook.collapseMiracleSources'
                  : 'handbook.expandMiracleSources',
                { count: showAllMiracleSources ? MIRACLE_FEAST_TOP_COUNT : miracleSources.length },
              )}
            </button>
          )}
        </HandbookSection>
      )}

      <HandbookSection title={t('handbook.recipeProgress')}>
        <p className="text-sm">{unlock}</p>
        {detail?.learnXp != null && (
          <p className="text-sm">{t('handbook.learnXp', { value: detail.learnXp })}</p>
        )}
        {detail?.cookXp != null && (
          <p className="text-sm">{t('handbook.cookXp', { value: detail.cookXp })}</p>
        )}
        {miracleTarget && (
          <div className="space-y-1.5 border-t border-border pt-3" data-miracle-feast-trigger="">
            <p className="text-xs font-semibold text-text-secondary">
              {t('handbook.miracleFeastTrigger')}
            </p>
            <div className="flex flex-wrap gap-2">
              <HandbookLink icon={miracleTarget.name} onClick={() => onRecipe(miracleTarget.id)}>
                {getRecipeName(miracleTarget)} {owned.has(miracleTarget.id) && '✓'}
              </HandbookLink>
            </div>
          </div>
        )}
      </HandbookSection>

      {detail && (
        <HandbookSection title={t('handbook.gifts')}>
          {detail.favor != null && (
            <p className="text-sm">{t('handbook.favor', { value: detail.favor })}</p>
          )}
          {(
            [
              ['喜爱', 'love'],
              ['好感', 'like'],
              ['反感', 'dislike'],
            ] as const
          ).map(([response, key]) => {
            const matches = detail.giftReactions.flatMap(({ neighborId, rules }) => {
              const neighbor = neighborById.get(neighborId);
              const applicable = rules.filter((rule) => rule.response === response);
              return neighbor && applicable.length ? [{ neighbor, applicable }] : [];
            });
            if (!matches.length) return null;
            return (
              <div key={key} className="space-y-2">
                <h4 className="text-xs font-semibold text-text-secondary">
                  {t(`handbook.${key}`)}
                </h4>
                <div className="flex flex-wrap gap-2">
                  {matches.map(({ neighbor, applicable }) => (
                    <HandbookLink
                      key={neighbor.id}
                      icon={neighbor.names['zh-CN']}
                      onClick={onNeighbor && (() => onNeighbor(neighbor.id))}
                    >
                      {handbookName(neighbor.names, language)} ·{' '}
                      {applicable.map((rule) => handbookName(rule.names, language)).join(' · ')}
                    </HandbookLink>
                  ))}
                </div>
              </div>
            );
          })}
          <p className="text-xs text-text-secondary">{t('handbook.giftTags')}</p>
        </HandbookSection>
      )}

      {similar.length > 0 && (
        <HandbookSection title={t('handbook.relatedRecipes')}>
          <div className="flex flex-wrap gap-2">
            {similar.map((item) => (
              <HandbookLink key={item.id} icon={item.name} onClick={() => onRecipe(item.id)}>
                {getRecipeName(item)} {owned.has(item.id) && '✓'}
              </HandbookLink>
            ))}
          </div>
        </HandbookSection>
      )}
    </div>
  );
}
