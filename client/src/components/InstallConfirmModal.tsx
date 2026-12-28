import { useCallback, useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { clearUpdateCompleteInfo, setLastSeenAppVersion } from '@/services/updateService';
import { simpleMarkdownToHtml } from '@/services/contentResolver';
import { ModalPortal, useModalFocusTrap } from './ui/Modal';
import { DialogFrame } from './ui/DialogFrame';

/** Shows non-dismissible installing overlay during auto-update and release notes after restart. */
export function InstallConfirmModal() {
  const { t } = useTranslation();
  const info = useAppStore(state => state.justUpdatedInfo);
  const open = useAppStore(state => state.showInstallConfirmModal);
  const installStatus = useAppStore(state => state.installStatus);
  const updateInfo = useAppStore(state => state.updateInfo);
  const installingRef = useRef<HTMLDivElement>(null);
  const isInstalling = installStatus === 'installing' && Boolean(updateInfo);

  useModalFocusTrap({
    active: isInstalling,
    containerRef: installingRef,
    initialFocusRef: installingRef,
    onEscape: () => {},
  });

  const close = useCallback(() => {
    if (info) setLastSeenAppVersion(info.newVersion);
    useAppStore.getState().setShowInstallConfirmModal(false);
    useAppStore.getState().setJustUpdatedInfo(null);
  }, [info]);

  useEffect(() => {
    if (info && open) {
      clearUpdateCompleteInfo();
      setLastSeenAppVersion(info.newVersion);
    }
  }, [info, open]);

  if (isInstalling && updateInfo) {
    return (
      <ModalPortal>
        <div
          data-mp-blocking-modal="true"
          className="fixed inset-x-0 bottom-0 top-[var(--mp-titlebar-height,0px)] z-[160] flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--color-backdrop, rgba(15, 23, 42, 0.36))' }}
        >
          <div
            ref={installingRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="update-installing-title"
            data-testid="update-installing"
            className="mxu-overlay-surface w-full max-w-md rounded-xl border border-border bg-bg-elevated text-text-primary shadow-[var(--mp-shadow-dialog)] p-6 flex flex-col items-center gap-4 text-center outline-none focus:outline-none"
          >
            <Loader2 className="w-10 h-10 text-accent animate-spin" aria-hidden="true" />
            <div className="space-y-1.5">
              <h2 id="update-installing-title" className="text-base font-semibold">
                {t('silentUpdate.applying')}
              </h2>
              <p className="text-xs font-mono text-accent font-medium">
                {updateInfo.versionName}
              </p>
            </div>
          </div>
        </div>
      </ModalPortal>
    );
  }

  if (!info || !open) return null;

  return (
    <DialogFrame
      open
      onClose={close}
      width={560}
      title={t('silentUpdate.updated', { version: info.newVersion })}
      closeLabel={t('common.close')}
      footer={
        <button type="button" onClick={close} className="mp-btn mp-btn-sm mp-btn-primary">
          {t('silentUpdate.gotIt')}
        </button>
      }
    >
      <div data-testid="update-changelog" className="space-y-3 text-sm leading-relaxed">
        <div className="inline-flex items-center rounded-full border border-border bg-bg-panel px-2.5 py-0.5 text-xs font-mono text-text-secondary">
          {info.previousVersion} → {info.newVersion}
        </div>
        {info.releaseNote ? (
          <div
            className="prose prose-sm max-w-none text-text-secondary"
            dangerouslySetInnerHTML={{ __html: simpleMarkdownToHtml(info.releaseNote) }}
          />
        ) : (
          <p className="text-text-muted">{t('mirrorChyan.noReleaseNotes')}</p>
        )}
      </div>
    </DialogFrame>
  );
}
