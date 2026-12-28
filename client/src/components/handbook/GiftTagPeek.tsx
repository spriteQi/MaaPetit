/**
 * 友邻礼物 #标签的物品清单浮层。
 *
 * 和 RecipePeekCard 一样原地弹出，不销毁友邻手册上下文。清单来自 giftTagItems：
 * 本地图鉴能归类的直接列出；家具/服饰类来自 BWIKI 玩家整理，浮层里写明出处和「可能不全」。
 * 颜色标签按花色推测的花单独成组，标注「推测」。
 */
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

import { giftTagItems } from '@/utils/handbookGiftTags';
import type { LivingEntries } from '@/utils/livingLookup';
import { marketItemName } from '../aggregator/aggregatorLocale';
import { ModalPortal, useModalFocusTrap } from '../ui/Modal';
import { HandbookItemIcon } from './HandbookItemIcon';

const SOURCE_NOTES = {
  local: 'handbook.giftTagLocal',
  wiki: 'handbook.giftTagWiki',
  recipe: 'handbook.giftTagRecipe',
} as const;

interface Props {
  /** 要展开的标签；传 null 表示不显示 */
  tag: { name: string; itemCount?: number } | null;
  /** 把中文名转成当前界面语言 */
  label: (zhText: string) => string;
  onClose: () => void;
  /** 能点开小卡的家具和服饰，按中文名 */
  living: LivingEntries;
  onOpenLiving: (name: string) => void;
}

export function GiftTagPeek({ tag, label, onClose, living, onOpenLiving }: Props) {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);
  // 没有清单的标签不弹浮层，焦点也不该被困住
  const list = tag ? giftTagItems(tag.name, living) : null;
  useModalFocusTrap({ active: Boolean(list), containerRef: dialog, onEscape: onClose });
  if (!tag || !list) return null;
  // 友邻资料的译名只覆盖一部分物品；没有的用聚合站的物品译名
  const itemName = (zhText: string) => {
    const text = label(zhText);
    return text !== zhText ? text : marketItemName(zhText, i18n.resolvedLanguage ?? i18n.language);
  };
  const title = `#${label(tag.name.replace(/^#/, ''))}`;
  const total = tag.itemCount ?? list.items.length;

  return (
    <ModalPortal>
      {/* z-[160]：与 RecipePeekCard 一样压在 HandbookModal(130) 与 DialogFrame(150) 之上。 */}
      <div
        className="fixed inset-x-0 bottom-0 top-[var(--mp-titlebar-height,0px)] z-[160] grid place-items-center p-4"
        style={{ backgroundColor: 'var(--color-backdrop, rgba(15, 23, 42, 0.36))' }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          data-gift-tag-peek={tag.name}
          className="mxu-overlay-surface flex max-h-[80vh] w-full max-w-xl flex-col gap-3 rounded-xl border border-border bg-bg-elevated p-4 text-text-primary shadow-[var(--mp-shadow-dialog)] outline-none"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-bold">{title}</p>
              <p className="text-xs text-text-secondary" data-gift-tag-source={list.source}>
                {t(SOURCE_NOTES[list.source], {
                  count: list.items.length,
                  total,
                })}
              </p>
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
          {[...list.items, ...list.inferred].some((item) => living.has(item)) && (
            <p className="text-xs text-text-secondary" data-gift-tag-hint>{t('handbook.giftTagItemsOpen')}</p>
          )}
          <div className="min-h-0 space-y-2 overflow-y-auto pr-1">
            <ItemGrid items={list.items} label={itemName} living={living} onOpenLiving={onOpenLiving} />
            {list.inferred.length > 0 && (
              <>
                <p className="text-xs font-semibold text-text-secondary" data-gift-tag-inferred>
                  {t('handbook.giftTagInferred', { count: list.inferred.length })}
                </p>
                <ItemGrid items={list.inferred} label={itemName} living={living} onOpenLiving={onOpenLiving} />
              </>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

function ItemGrid({ items, label, living, onOpenLiving }: Pick<Props, 'label' | 'living' | 'onOpenLiving'> & {
  items: readonly string[];
}) {
  const box = 'flex w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-bg-elevated px-2 py-1 text-left text-xs';
  return (
    <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {items.map((item) => {
        const content = (
          <>
            <HandbookItemIcon name={item} size={24} />
            <span className="truncate" data-mp-tooltip={label(item)}>{label(item)}</span>
          </>
        );
        return (
          <li key={item} className="min-w-0">
            {living.has(item) ? (
              <button type="button" onClick={() => onOpenLiving(item)} className={`${box} transition-colors hover:border-accent/60`}>
                {content}
                <span aria-hidden="true" className="ml-auto shrink-0 text-text-secondary">›</span>
              </button>
            ) : (
              <span className={box}>{content}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
