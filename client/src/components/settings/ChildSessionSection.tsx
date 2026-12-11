import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorPlay } from 'lucide-react';

import { childSessionService, type ChildSessionStatus } from '@/services/childSessionService';
import { isTauri } from '@/utils/paths';

/**
 * 设置页里的桌面分身入口。
 *
 * 只放入口与状态，真正的选项（观看模式、自适应、系统组合键、密码）在
 * 桌面分身窗口的「控制中心」里，与 BGI 的交互位置一致。
 */
export function ChildSessionSection() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ChildSessionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    void childSessionService.status().then(setStatus).catch(() => undefined);
    let unlisten: (() => void) | undefined;
    void childSessionService
      .onState((next) => setStatus(next))
      .then((fn) => {
        unlisten = fn;
      });
    return () => unlisten?.();
  }, []);

  if (!isTauri()) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setStatus(await childSessionService.status());
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="section-child-session" className="space-y-4 scroll-mt-4">
      <h2 className="text-sm font-semibold text-text-primary uppercase tracking-wider flex items-center gap-2">
        <MonitorPlay className="w-4 h-4" />
        {t('childSession.title')}
      </h2>

      <div className="bg-bg-secondary rounded-xl p-4 border border-border space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs leading-relaxed text-text-muted">
              {t('childSession.settingsDescription')}
            </p>
            <p className="mt-1 text-[11px] text-text-muted opacity-75">
              {status?.statusText ?? t('childSession.statusDisconnected')}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => childSessionService.open())}
            className="shrink-0 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
          >
            {t('childSession.open')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border">
          <button
            type="button"
            disabled={busy || !status?.apiAvailable}
            onClick={() => void run(() => childSessionService.start())}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover disabled:opacity-50"
          >
            {t('childSession.start')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => childSessionService.logoff())}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover disabled:opacity-50"
          >
            {t('childSession.logoff')}
          </button>
          <button
            type="button"
            onClick={() => void childSessionService.openDiagnostics()}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover"
          >
            {t('childSession.diagnostics')}
          </button>
          {status?.hasSavedCredential && (
            <button
              type="button"
              onClick={() => void run(() => childSessionService.clearCredential())}
              className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover"
            >
              {t('childSession.clearCredential')}
            </button>
          )}
        </div>

        {message && <p className="text-[11px] text-red-400">{message}</p>}
        {status && !status.apiAvailable && (
          <p className="text-[11px] text-yellow-400">{t('childSession.apiUnavailable')}</p>
        )}
      </div>
    </section>
  );
}
