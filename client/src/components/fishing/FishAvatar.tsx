import clsx from 'clsx';
import { Fish } from 'lucide-react';
import { HandbookItemIcon } from '@/components/handbook/HandbookItemIcon';
import { resolveFishIconName } from '@/utils/fishingDashboard';
import type { FishRarity } from '@/utils/fishRarity';

export interface FishAvatarProps {
  /** Ledger fish name (OCR variant or canonical Chinese name). */
  name: string;
  rarity?: FishRarity;
  size?: number;
  rounded?: boolean;
  className?: string;
}

const RARITY_FRAME_CLASSES: Record<FishRarity, string> = {
  gold: 'bg-[var(--color-gold-bg)] ring-1 ring-[var(--color-gold-border)]',
  purple: 'bg-[var(--color-purple-bg)] ring-1 ring-[var(--color-purple-border)]',
  normal: 'bg-[var(--mp-accent-soft)] ring-1 ring-[var(--mp-selected-border)]',
};

const RARITY_FALLBACK_COLOR: Record<FishRarity, string> = {
  gold: 'text-[var(--color-gold-text)]',
  purple: 'text-[var(--color-purple-text)]',
  normal: 'text-accent',
};

/**
 * Renders the canonical game sprite for a fish with a soft rarity-tinted frame
 * and a graceful Lucide fish fallback when offline or unmapped.
 */
export function FishAvatar({
  name,
  rarity = 'normal',
  size = 24,
  rounded = false,
  className,
}: FishAvatarProps) {
  const iconName = resolveFishIconName(name);
  const iconPadding = size <= 20 ? 'p-0.5' : 'p-1';

  return (
    <HandbookItemIcon
      name={iconName}
      size={size}
      rounded={rounded}
      className={clsx(
        'mp-fish-avatar shrink-0',
        iconPadding,
        RARITY_FRAME_CLASSES[rarity],
        className,
      )}
      fallbackIcon={
        <Fish
          className={clsx('h-3/5 w-3/5', RARITY_FALLBACK_COLOR[rarity])}
          strokeWidth={2}
        />
      }
    />
  );
}
