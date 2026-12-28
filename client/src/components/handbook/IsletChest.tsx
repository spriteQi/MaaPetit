/**
 * 星屿的丰饶宝箱：每座岛只能开一次，由玩家自己标开过没有。
 * 和「去过」分开记，去过的岛不一定开过箱。
 */
import { Check } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { uiLanguage } from '@/i18n';
import { marketItemName } from '@/components/aggregator/aggregatorLocale';

export interface ChestMark {
  opened: boolean;
  onToggle: () => void;
  /** 丰饶宝箱内含的创想卡（简体中文标准名）；该岛宝箱不含创想卡时为 null */
  card?: string | null;
}

/** 详情里的一行：名称、内含创想卡与标记按钮 */
export function IsletChestRow({ opened, onToggle, card }: ChestMark) {
  const { t, i18n } = useTranslation();
  const locale = uiLanguage(i18n.resolvedLanguage ?? i18n.language);
  const displayCard = card ? marketItemName(card, locale) : null;
  return (
    <div className="flex items-center justify-between gap-2" data-islet-chest={opened ? 'opened' : 'unopened'}>
      <div className="min-w-0 flex flex-col gap-0.5">
        <span className="text-xs font-semibold text-text-secondary">{t('handbook.chest.name')}</span>
        {card !== undefined && (
          <span
            className={clsx(
              'text-xs truncate',
              displayCard ? 'font-medium text-text-primary' : 'text-text-muted',
            )}
            data-islet-chest-card={card ?? ''}
          >
            {displayCard ? t('handbook.chest.card', { name: displayCard }) : t('handbook.chest.noCard')}
          </span>
        )}
      </div>
      <button
        type="button"
        aria-pressed={opened}
        onClick={onToggle}
        className={clsx('mp-btn mp-btn-sm shrink-0', opened && '!border-success/45 !bg-success/12 !text-success font-semibold')}
      >
        {opened && <Check className="w-3.5 h-3.5 shrink-0" />}
        <span>{t(opened ? 'handbook.chest.opened' : 'handbook.chest.mark')}</span>
      </button>
    </div>
  );
}

/** 网格卡片与列表行复用的丰饶宝箱创想卡标签 */
export function IsletChestCardLabel({ card }: { card: string }) {
  const { t, i18n } = useTranslation();
  const locale = uiLanguage(i18n.resolvedLanguage ?? i18n.language);
  const displayCard = marketItemName(card, locale);
  return (
    <span
      className="text-caption text-text-secondary truncate"
      data-islet-chest-card={card}
    >
      {t('handbook.chest.card', { name: displayCard })}
    </span>
  );
}

/** 卡片上的小标签，只在开过箱时出现 */
export function IsletChestBadge() {
  const { t } = useTranslation();
  return (
    <span className="mp-badge shrink-0 bg-success/15 text-success font-semibold" data-islet-chest-badge>
      {t('handbook.chest.opened')}
    </span>
  );
}

/** 「没开过箱的」筛选开关 */
export function IsletChestFilter({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={active}
      data-islet-chest-filter
      onClick={onToggle}
      className={clsx('mp-btn mp-btn-sm', active && 'mp-btn-selected')}
    >
      {t('handbook.chest.unopenedOnly')}
    </button>
  );
}
