import { isLocalManagementClient } from '@/utils/localManagement';
import { useEffect, useState, type ClipboardEvent, type ReactNode } from 'react';
import { Eye, EyeOff, KeyRound, QrCode } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SegmentedButton } from '@/components/ui/Segmented';
import type { QqBotNotificationConfig } from '@/types/config';
import { combinedCredentials, credentials } from './credentials';
import { useQqBotKeyBinding } from './useQqBotKeyBinding';

interface Props {
  config: QqBotNotificationConfig;
  disabled: boolean;
  onSelect: () => void;
  children: ReactNode;
}

export function QqBotKeyPanel({ config, disabled, onSelect, children }: Props) {
  const { t } = useTranslation();
  const local = isLocalManagementClient();
  const [manual, setManual] = useState(false);
  return (
    <div className="space-y-3">
      <div className="mp-segmented flex-wrap" role="group" aria-label={t('notification.qqBindMethod')}>
        <SegmentedButton active={!manual} onClick={() => setManual(false)}>
          <QrCode className="size-3.5" />{t('notification.qqBindButton')}
        </SegmentedButton>
        <SegmentedButton active={manual} disabled={disabled || !local} onClick={() => { onSelect(); setManual(true); }}>
          <KeyRound className="size-3.5" />{t('notification.qqKeyTab')}
        </SegmentedButton>
      </div>
      {!local && <p className="text-xs text-text-muted">{t('notification.botRemoteLocalOnlyHint')}</p>}
      {local && manual && !disabled
        ? <PairingForm config={config} />
        : children}
    </div>
  );
}

const messages = {
  forbidden: 'notification.botRemoteLocalOnlyHint',
  connecting: 'notification.qqKeyConnecting', auth: 'notification.qqKeyAuth',
  conflict: 'notification.qqKeyConflict', busy: 'notification.qqKeyBusy',
  invalid: 'notification.qqKeyInvalid', network: 'notification.qqKeyNetwork',
  expired: 'notification.qqKeyExpired', cancelled: 'notification.qqKeyCancelled',
  saving: 'notification.qqKeySaving', saveFailed: 'notification.qqKeySaveFailed',
} as const;

function PairingForm({ config }: { config: QqBotNotificationConfig }) {
  const { t } = useTranslation();
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  const [visible, setVisible] = useState(false);
  const [pasteError, setPasteError] = useState(false);
  const { view, start, reset } = useQqBotKeyBinding();
  const pairing = view.state === 'connecting' || view.state === 'waiting';
  const saving = view.state === 'saving';
  const input = credentials(id, secret);
  const invalid = (!!id && !/^[0-9]{1,32}$/.test(id.trim())) || (!!id && !!secret && !input);
  useEffect(() => {
    if (view.state === 'bound') {
      setId('');
      setSecret('');
    }
  }, [view.state]);

  if (view.state === 'bound' && config.appSecret && config.userOpenid) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="text-xs font-medium text-success">
          {t('notification.qqBoundInfo', { appId: config.appId, tail: config.userOpenid.slice(-6) })}
        </span>
        <button type="button" className="mp-btn mp-btn-sm" onClick={() => reset()}>
          {t('notification.qqKeyRetry')}
        </button>
      </div>
    );
  }

  function paste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData('text');
    if (!text.includes(':')) return;
    event.preventDefault();
    const both = combinedCredentials(text);
    setPasteError(!both);
    if (!both) return;
    reset();
    setVisible(false);
    setId(both.appId);
    setSecret(both.appSecret);
  }

  return (
    <div className="space-y-3 text-xs text-text-secondary">
      <p className="leading-5">{t('notification.qqKeyHint')}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex min-w-0 flex-col gap-1 font-semibold">
          AppID
          <input className="mp-input w-full font-mono font-normal" inputMode="numeric" autoComplete="off"
            disabled={saving} value={id} onPaste={paste} onChange={event => { reset(); setPasteError(false); setId(event.target.value); }} />
        </label>
        <div className="relative min-w-0 sm:col-span-2">
          <label className="flex flex-col gap-1 font-semibold">
            AppSecret
            <input className="mp-input mp-input-with-action w-full font-mono font-normal"
              type={visible ? 'text' : 'password'} autoComplete="off" spellCheck={false}
              disabled={saving} value={secret} onPaste={paste} onChange={event => { reset(); setPasteError(false); setSecret(event.target.value); }} />
          </label>
          <button type="button" aria-label={t('notification.qqKeyShow')} aria-pressed={visible}
            className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center hover:text-text-primary"
            onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      </div>
      {(invalid || pasteError) && <p role="alert" className="text-error">{t('notification.qqKeyInvalid')}</p>}
      {view.state === 'waiting' && (
        <div className="rounded-md border border-border bg-bg-elevated px-4 py-3">
          <p role="status" className="leading-5">{t('notification.qqKeySend')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-4">
            <code className="select-all text-xl font-bold tracking-widest text-text-primary">{view.code}</code>
            <span className="tabular-nums">{Math.floor(view.seconds / 60)}:{String(view.seconds % 60).padStart(2, '0')}</span>
          </div>
        </div>
      )}
      {view.state !== 'idle' && view.state !== 'waiting' && view.state !== 'bound' && (
        <p role="status" className={pairing || saving || view.state === 'cancelled' ? '' : 'text-error'}>{t(messages[view.state])}</p>
      )}
      {pairing ? (
        <button type="button" className="mp-btn mp-btn-sm" onClick={() => reset(true)}>{t('common.cancel')}</button>
      ) : !saving && (
        <button type="button" className="mp-btn mp-btn-sm disabled:opacity-50" disabled={!input}
          onClick={() => { setVisible(false); setPasteError(false); if (input) void start(config, input); }}>
          <KeyRound className="size-3.5" />
          {t(view.state === 'idle' ? 'notification.qqKeyStart' : 'notification.qqKeyRetry')}
        </button>
      )}
    </div>
  );
}
