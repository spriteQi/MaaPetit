import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorPlay } from 'lucide-react';

import { childSessionService, type ChildSessionStatus } from '@/services/childSessionService';
import { isTauri } from '@/utils/paths';

/**
 * 标题栏里的桌面分身入口。
 *
 * 与 BGI 在主窗口标题栏展示「在线子实例」的位置一致：状态点表示 RDP 连接状态
 * （绿=已连接、黄=有子会话但未连、灰=未启动），点击打开桌面分身窗口。
 * 系统不支持 Child Session（Windows 10 1803 之前）时整块隐藏。
 */
export function ChildSessionIndicator() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ChildSessionStatus | null>(null);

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

  if (!isTauri() || !status?.apiAvailable) return null;

  const color =
    status.connectedState === 1
      ? '#4ade80'
      : status.childSessionId !== null
        ? '#facc15'
        : '#9ca3af';

  return (
    <button
      type="button"
      onClick={() => {
        void childSessionService.open().catch(() => undefined);
      }}
      className="flex h-full items-center gap-1 px-2 text-text-secondary transition-colors hover:bg-bg-hover"
      title={status.statusText}
    >
      <MonitorPlay className="h-3.5 w-3.5" />
      <span className="text-[11px]">{t('childSession.title')}</span>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
    </button>
  );
}
