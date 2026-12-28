/**
 * 家具、服饰的轻量卡：友邻手册里看到喜欢的家具或衣服时原地弹出，和 RecipePeekCard 一样不销毁友邻手册。
 * 只答最常问的三件事：怎么获得、哪里买、收集了没有；完整资料在家具、服饰页面。
 */
import { useRef } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useHandbookProgress } from '@/hooks/useHandbookProgress';
import { livingItemName, livingLabel } from '@/utils/livingCatalog';
import type { LivingEntry } from '@/utils/livingLookup';
import { CollectIcon } from '../handbook/CollectIcon';
import { HandbookItemIcon } from '../handbook/HandbookItemIcon';
import { ModalPortal, useModalFocusTrap } from '../ui/Modal';
import { livingQualityClass } from './livingCardInfo';
import { LivingWays } from './LivingWays';

interface Props {
  /** 要看的物品；传 null 表示不显示 */
  entry: LivingEntry | null;
  onClose: () => void;
  onSearchAggregator?: (query: string) => void;
}

export function LivingPeekCard({ entry, ...props }: Props) {
  return entry && <PeekCard key={entry.item.id} entry={entry} {...props} />;
}

const chip = 'inline-flex items-center rounded-md px-2 py-0.5 text-xs';

function PeekCard({ entry: { catalog, item }, onClose, onSearchAggregator }: Props & { entry: LivingEntry }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const dialog = useRef<HTMLDivElement>(null);
  useModalFocusTrap({ containerRef: dialog, onEscape: onClose });
  const { owned, saveFailed, toggle } = useHandbookProgress(catalog.progressKey, catalog.ids, true);
  const id = String(item.id);
  const name = livingItemName(item, language);
  const text = (value: string) => livingLabel(value, language);
  const members = item.set ? catalog.sets.get(item.set) ?? [] : [];
  const traits = [
    [text(catalog.kindName(item.kind)), ...(item.sub ? [text(item.sub)] : [])].join(' · '),
    ...(item.size ? [t('handbook.living.sizeValue', { width: item.size[0], depth: item.size[1] })] : []),
    ...(item.dye ? [t('handbook.living.dye')] : []),
  ];

  return (
    <ModalPortal>
      {/* z-[165]：从礼物标签的清单（160）里点开时要压在清单上面，关掉后回到清单。 */}
      <div
        className="fixed inset-x-0 bottom-0 top-[var(--mp-titlebar-height,0px)] z-[165] grid place-items-center p-4"
        style={{ backgroundColor: 'var(--color-backdrop, rgba(15, 23, 42, 0.36))' }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-label={name}
          tabIndex={-1}
          data-living-peek={id}
          className="mxu-overlay-surface max-h-[80vh] w-full max-w-md space-y-3 overflow-y-auto rounded-xl border border-border bg-bg-elevated p-4 text-text-primary shadow-[var(--mp-shadow-dialog)] outline-none"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <CollectIcon
                checked={owned.has(id)}
                label={`${t('handbook.markOwned')} · ${name}`}
                onToggle={() => toggle(id)}
                className={clsx(
                  'inline-flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-panel border p-1',
                  livingQualityClass(item.quality),
                )}
              >
                <HandbookItemIcon name={item.name} size={48} className="!bg-transparent" />
              </CollectIcon>
              <div className="min-w-0">
                <p className="font-bold [overflow-wrap:anywhere]">{name}</p>
                <p className="text-xs text-text-secondary">
                  {t(owned.has(id) ? 'handbook.labels.owned' : 'handbook.labels.missing')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('handbook.close')}
              className="rounded-lg border border-border bg-bg-primary p-1.5 text-text-secondary hover:border-accent/60"
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className={clsx(chip, 'border font-semibold', livingQualityClass(item.quality))}>
              {t(`handbook.living.qualities.${item.quality}`)}
            </span>
            {traits.map((trait) => (
              <span key={trait} className={clsx(chip, 'bg-bg-tertiary text-text-primary')}>{trait}</span>
            ))}
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-text-secondary">{t('handbook.living.howToGet')}</p>
            <LivingWays catalog={catalog} item={item} onSearchAggregator={onSearchAggregator} />
          </div>

          {item.set && members.length > 1 && (
            <p className="text-sm text-text-secondary">
              {t('handbook.living.set')} · {text(item.set)} · {t('handbook.collectedCount', {
                count: members.filter((member) => owned.has(String(member.id))).length,
                total: members.length,
              })}
            </p>
          )}
          {saveFailed && <p role="alert" className="text-xs text-warning">{t('common.workbenchSaveFailed')}</p>}
        </div>
      </div>
    </ModalPortal>
  );
}
