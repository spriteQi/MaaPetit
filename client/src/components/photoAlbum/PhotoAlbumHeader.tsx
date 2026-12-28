import { PageHeader } from '@/components/ui/PageFrame';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  Download,
  Eye,
  EyeOff,
  FolderSearch,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { directoryDisplayName, maskUid, maskUidInPath } from '@/utils/photoAlbum';
import { useMediaQuery } from '@/hooks/useIsMobile';
import { Segmented } from '@/components/ui/Segmented';
import type { ScreenshotFolder } from '@/services/screenshotAlbum';
import type { PhotoAlbumAccount, PhotoAlbumSource } from '@/services/photoAlbumService';
import { SelectDropdown } from '@/components/ui/SelectDropdown';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';

export interface PhotoAlbumHeaderProps {
  source: PhotoAlbumSource;
  onSourceChange: (source: PhotoAlbumSource) => void;
  folders: readonly ScreenshotFolder[];
  folderKey?: string;
  onSelectFolder: (key: string) => void;
  totalCount: number;
  accounts: readonly PhotoAlbumAccount[];
  activeAccount: PhotoAlbumAccount | null;
  revealUid: boolean;
  onToggleRevealUid: () => void;
  onSelectAccount: (uid: string) => void;
  scanning: boolean;
  displayDir: string;
  onRescan: () => void;
  onPickSourceDir: () => void;
  exporting: boolean;
  selectedCount: number;
  visibleCount: number;
  onExport: () => void;
}

export function PhotoAlbumHeader({
  source,
  onSourceChange,
  folders,
  folderKey,
  onSelectFolder,
  totalCount,
  accounts,
  activeAccount,
  revealUid,
  onToggleRevealUid,
  onSelectAccount,
  scanning,
  displayDir,
  onRescan,
  onPickSourceDir,
  exporting,
  selectedCount,
  visibleCount,
  onExport,
}: PhotoAlbumHeaderProps) {
  const { t } = useTranslation();

  const activeUid = activeAccount?.uid.trim() ?? '';
  const displayedUid = revealUid ? activeUid : maskUid(activeUid);
  const accountOptions = useMemo(
    () =>
      accounts.map((acc) => ({
        value: acc.uid,
        label: `${revealUid ? acc.uid : maskUid(acc.uid)} (${acc.photoCount})`,
      })),
    [accounts, revealUid],
  );

  const compact = useMediaQuery('(max-width: 1279px)');
  const sources: { value: PhotoAlbumSource; label: string; disabled: boolean }[] = [
    { value: 'game', label: t('photoAlbum.game'), disabled: exporting },
    { value: 'fishing', label: t('photoAlbum.fishing'), disabled: exporting },
    { value: 'feast', label: t('photoAlbum.feast'), disabled: exporting },
  ];
  const exportCount = selectedCount > 0 ? selectedCount : visibleCount;
  const isScreenshot = source !== 'game';
  const pickLabel = isScreenshot ? t('photoAlbum.pickFolder') : t('photoAlbum.selectGameDir');
  const menuLabel = displayDir ? directoryDisplayName(displayDir) : pickLabel;
  const exportLabel =
    selectedCount > 0
      ? t('photoAlbum.exportSelected', { count: selectedCount })
      : t('photoAlbum.exportAll', { count: visibleCount });
  const sourceMenuItems = [
    {
      label: t('photoAlbum.rescan'),
      icon: <RefreshCw className={clsx('size-4', scanning && 'animate-spin')} />,
      onSelect: onRescan,
      disabled: scanning || exporting || !displayDir,
    },
    {
      label: pickLabel,
      disabled: exporting,
      icon: <FolderSearch className="size-4" />,
      onSelect: onPickSourceDir,
    },
  ];

  return (
    <PageHeader
      title={t('photoAlbum.title')}
      navigation={
        compact ? (
          <SelectDropdown
            value={source}
            disabled={exporting}
            options={sources}
            onChange={(value) => onSourceChange(value as PhotoAlbumSource)}
            ariaLabel={t('photoAlbum.source')}
            triggerClassName="mp-control-sm max-w-[160px]"
            align="start"
          />
        ) : (
          <Segmented
            size="sm"
            ariaLabel={t('photoAlbum.source')}
            value={source}
            onChange={onSourceChange}
            options={sources}
          />
        )
      }
      context={
        <>
          <StatusBadge
            tone="accent"
            icon={<ShieldCheck className="h-3 w-3 shrink-0" />}
            tooltip={t('photoAlbum.readOnlyTooltip')}
            className="hidden xl:inline-flex"
          >
            {t('photoAlbum.readOnlyBadge')}
          </StatusBadge>
          {accounts.length > 0 && displayedUid !== activeUid && (
            <StatusBadge
              tone="accent"
              icon={<ShieldCheck className="h-3 w-3 shrink-0" />}
              tooltip={t('photoAlbum.uidPrivacyStatus')}
            >
              {t('photoAlbum.uidMaskedStatus')}
            </StatusBadge>
          )}
          {totalCount > 0 && (
            <span className="hidden lg:inline text-xs text-text-muted tabular-nums shrink-0">
              {t('photoAlbum.photoCountPill', { count: totalCount })}
            </span>
          )}
        </>
      }
      actions={
        <>
          {isScreenshot && folders.length > 0 && (
            <SelectDropdown
              value={folderKey ?? ''}
              options={folders.map((folder) => ({
                value: folder.key,
                label: folder.labels.join(' / '),
                description: maskUidInPath(folder.path),
              }))}
              onChange={onSelectFolder}
              disabled={exporting}
              ariaLabel={t('photoAlbum.folder')}
              triggerClassName="mp-control-sm max-w-[clamp(100px,16vw,230px)]"
              minMenuWidth={320}
            />
          )}
          {accounts.length > 0 && (
            <div className="flex items-center gap-1">
              {accounts.length > 1 ? (
                <SelectDropdown
                  value={activeAccount?.uid ?? ''}
                  options={accountOptions}
                  disabled={exporting}
                  onChange={onSelectAccount}
                  ariaLabel={t('photoAlbum.accountSelectLabel')}
                  triggerLeading={<UserRound className="h-3.5 w-3.5 text-text-muted shrink-0" />}
                  triggerClassName="mp-control-sm"
                  minMenuWidth={180}
                />
              ) : (
                <span className="inline-flex items-center gap-1.5 h-[var(--mp-control-height)] px-2.5 rounded-md border border-border bg-bg-elevated text-body font-mono text-text-secondary tabular-nums">
                  <UserRound className="h-3.5 w-3.5 text-text-muted shrink-0" />
                  <span>{displayedUid}</span>
                </span>
              )}
              <Button
                variant="quiet"
                iconOnly
                icon={revealUid ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                ariaLabel={revealUid ? t('photoAlbum.hideUid') : t('photoAlbum.showUid')}
                tooltip={revealUid ? t('photoAlbum.hideUid') : t('photoAlbum.showUid')}
                onClick={onToggleRevealUid}
              />
            </div>
          )}

          {isScreenshot ? (
            <>
              <Button
                variant="quiet"
                iconOnly
                icon={<RefreshCw className={clsx('size-4', scanning && 'animate-spin')} />}
                tooltip={t('photoAlbum.rescan')}
                ariaLabel={t('photoAlbum.rescan')}
                disabled={scanning || exporting}
                onClick={onRescan}
              />
              <Button
                variant="quiet"
                iconOnly
                icon={<FolderSearch className="size-4" />}
                tooltip={pickLabel}
                ariaLabel={pickLabel}
                disabled={exporting}
                onClick={onPickSourceDir}
              />
            </>
          ) : (
            <ActionMenu
              label={menuLabel}
              tooltip={displayDir || pickLabel}
              icon={<FolderSearch className="h-3.5 w-3.5" />}
              items={sourceMenuItems}
              showLabel
              collapseLabel
            />
          )}

          <Button
            variant="primary"
            icon={exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            collapseLabel
            tooltip={exportLabel}
            ariaLabel={exportLabel}
            disabled={exporting || scanning || exportCount === 0}
            onClick={onExport}
          >
            {exportLabel}
          </Button>
        </>
      }
    />
  );
}
