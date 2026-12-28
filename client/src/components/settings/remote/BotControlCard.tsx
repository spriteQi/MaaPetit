import { useSettingMatch } from '@/components/settings/settingFilter';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { useAppStore } from '@/stores/appStore';
import { SwitchButton } from '@/components/FormControls';
import { HelpTip } from '@/components/ui/HelpTip';
import { isTauri } from '@/utils/paths';

import { isLocalManagementClient } from '@/utils/localManagement';

export function BotControlCard() {
  const show = useSettingMatch();
  const { t } = useTranslation();
  const delivery = useAppStore((state) => state.externalNotification.delivery);
  const setExternalNotificationDelivery = useAppStore(
    (state) => state.setExternalNotificationDelivery,
  );
  const canEnableRemotely = isLocalManagementClient();
  const commandsOn = delivery.botCommands === true;
  const controlOn = delivery.botControl === true;
  return (
    <div className="mp-card" id="card-bot-control">
      <div className="mp-card-head flex-wrap">
        <h3 className="mp-card-title">{t('notification.botRemoteCardTitle')}</h3>
        <button
          type="button"
          className="mp-btn mp-btn-sm"
          onClick={() => useAppStore.getState().setSettingsTargetSection('notification')}
        >
          {isTauri() ? t('notification.botRemoteBindLink') : t('settings.nav.notification')} →
        </button>
      </div>
      {!canEnableRemotely && (
        <div className="px-4 pt-3 text-xs text-text-muted">
          {t('notification.botRemoteLocalOnlyHint')}
        </div>
      )}
      <div hidden={!show('notification.botRemoteCardTitle', 'notification.botCommands')} className="mp-set-row">
        <div className="mp-set-row-left">
          <div className="mp-set-row-label">
            <span>{t('notification.botCommands')}</span>
            <HelpTip alwaysVisible content={t('notification.botCommandsHint')} />
          </div>
        </div>
        <div className="mp-set-row-right">
          <SwitchButton
            ariaLabel={t('notification.botCommands')}
            value={commandsOn}
            onChange={(v) => {
              if (v && !canEnableRemotely) return;
              setExternalNotificationDelivery({ botCommands: v });
            }}
            disabled={!canEnableRemotely && !commandsOn}
          />
        </div>
      </div>
      <div hidden={!show('notification.botRemoteCardTitle', 'notification.botControl')} className="mp-set-row !pl-8">
        <div className="mp-set-row-left">
          <div
            className={clsx(
              'mp-set-row-label',
              !commandsOn && '!text-text-muted',
            )}
          >
            <span>{t('notification.botControl')}</span>
            <HelpTip alwaysVisible content={t('notification.botControlHint')} />
          </div>
        </div>
        <div className="mp-set-row-right">
          <SwitchButton
            ariaLabel={t('notification.botControl')}
            value={controlOn}
            onChange={(v) => {
              if (v && !canEnableRemotely) return;
              setExternalNotificationDelivery({ botControl: v });
            }}
            disabled={!commandsOn || (!canEnableRemotely && !controlOn)}
          />
        </div>
      </div>
    </div>
  );
}
