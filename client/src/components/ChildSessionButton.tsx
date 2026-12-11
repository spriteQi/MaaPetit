import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorPlay } from 'lucide-react';

import { childSessionService, type ChildSessionStatus } from '@/services/childSessionService';
import { isTauri } from '@/utils/paths';

/**
 * 标题栏里的桌面分身入口（本功能对主界面的唯一改动）。
 *
 * 与 BGI 一致：主窗口只放一个入口按钮加状态点，所有开关与说明都收在唤起的
 * 桌面分身窗口里，避免把新界面塞进主 shell。状态点含义：绿=已连接、
 * 黄=有子会话但未连接、灰=未启动。系统不支持 Child Session 时整块隐藏。
 */
export function ChildSessionButton() {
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

  const dotClass =
    status.connectedState === 1
      ? 'bg-success'
      : status.childSessionId !== null
        ? 'bg-warning'
        : 'bg-text-muted';

  return (
    <button
      type="button"
      onClick={() => {
        void childSessionService.open().catch(() => undefined);
      }}
      className="relative w-10 h-full flex items-center justify-center text-text-secondary hover:bg-bg-hover transition-colors"
      title={status.statusText || t('childSession.title')}
    >
      <MonitorPlay className="w-4 h-4" />
      <span className={`absolute right-2 bottom-2 w-1.5 h-1.5 rounded-full ${dotClass}`} />
    </button>
  );
}
