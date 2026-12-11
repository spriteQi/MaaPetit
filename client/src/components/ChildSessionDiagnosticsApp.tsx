import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, Info, Loader2 } from 'lucide-react';

import {
  childSessionService,
  type ChildSessionIssue,
} from '@/services/childSessionService';

/**
 * 诊断与修复窗口。
 *
 * 桌面分身依赖「Child Session 接口 + 远程桌面服务 + 未被接管的 termsrv.dll」三件事，
 * 任何一项坏掉，症状都只是「连不上」。这里把每一项单独查出来并给出可执行的修复。
 */
export function ChildSessionDiagnosticsApp() {
  const { t } = useTranslation();
  const [issues, setIssues] = useState<ChildSessionIssue[] | null>(null);
  const [checking, setChecking] = useState(true);
  const [fixing, setFixing] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const recheck = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      setIssues(await childSessionService.environmentCheck());
    } catch (err) {
      setError(String(err));
      setIssues([]);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void recheck();
  }, [recheck]);

  const warnings = useMemo(
    () => (issues ?? []).filter((issue) => issue.severity === 'warning'),
    [issues],
  );
  const notices = useMemo(
    () => (issues ?? []).filter((issue) => issue.severity === 'notice'),
    [issues],
  );
  const normals = useMemo(
    () => (issues ?? []).filter((issue) => issue.severity === 'normal'),
    [issues],
  );

  const statusText = useMemo(() => {
    if (checking) return t('childSession.checking');
    if (error) return t('childSession.checkFailed', { error });
    if (warnings.length === 0 && notices.length === 0) return t('childSession.allGood');
    return t('childSession.checkSummary', {
      warnings: warnings.length,
      notices: notices.length,
    });
  }, [checking, error, notices.length, t, warnings.length]);

  const handleFix = async (issue: ChildSessionIssue) => {
    const confirmed = window.confirm(
      `${t('childSession.fixConfirmTitle')}\n\n${issue.title}\n\n${issue.fixHint}`,
    );
    if (!confirmed) return;

    setFixing(issue.id);
    setLastResult(null);
    try {
      const result = await childSessionService.environmentFix(issue.id);
      setLastResult(result.message);
      await recheck();
    } catch (err) {
      setLastResult(String(err));
    } finally {
      setFixing(null);
    }
  };

  const copyReport = async () => {
    try {
      // 文本由 Rust 侧生成：含检查时间与「是否管理员」，与上游的复制格式一致。
      const report = await childSessionService.environmentReport();
      await navigator.clipboard.writeText(report);
      setLastResult(t('childSession.copied'));
    } catch (err) {
      setLastResult(String(err));
    }
  };

  return (
    <div className="flex h-screen flex-col bg-bg-primary text-text-primary">
      <div className="flex-1 overflow-auto p-5">
        <h1 className="text-base font-semibold">{t('childSession.diagnosticsTitle')}</h1>
        <p className="mt-1 text-xs leading-relaxed text-text-muted">
          {t('childSession.diagnosticsIntro')}
        </p>

        {checking ? (
          <div className="mt-10 flex flex-col items-center gap-3 text-sm text-text-muted">
            <Loader2 className="h-6 w-6 animate-spin text-accent" />
            {t('childSession.checking')}
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {warnings.length > 0 && (
              <IssueGroup
                title={t('childSession.needAction')}
                issues={warnings}
                fixing={fixing}
                expanded={expanded}
                onToggle={(id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))}
                onFix={handleFix}
              />
            )}
            {notices.length > 0 && (
              <IssueGroup
                title={t('childSession.suggestAction')}
                issues={notices}
                fixing={fixing}
                expanded={expanded}
                onToggle={(id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))}
                onFix={handleFix}
              />
            )}
            {/* 检查失败时 issues 为空，但绝不能因此显示「没有发现问题」 */}
            {!error && warnings.length === 0 && notices.length === 0 && (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-bg-secondary p-4 text-sm">
                <CheckCircle2 className="h-4 w-4 text-green-400" />
                {t('childSession.allGood')}
              </div>
            )}

            {normals.length > 0 && (
              <details className="rounded-lg border border-border bg-bg-secondary p-3">
                <summary className="cursor-pointer text-xs font-medium text-text-muted">
                  {t('childSession.notTriggered')}（{normals.length}）
                </summary>
                <div className="mt-2 space-y-1">
                  {normals.map((issue) => (
                    <div key={issue.id} className="flex items-start gap-2 text-[11px] text-text-muted">
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        {issue.title}：{issue.summary}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>

      <footer className="shrink-0 border-t border-border bg-bg-secondary px-4 py-2">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 text-[11px] text-text-muted">
            <div className="truncate">{statusText}</div>
            {lastResult && <div className="mt-0.5 truncate opacity-75">{lastResult}</div>}
          </div>
          <button
            type="button"
            onClick={() => void copyReport()}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover"
          >
            {t('childSession.copyInfo')}
          </button>
          <button
            type="button"
            // 修复进行中不允许重检：否则列表会在用户点「是」之后换成另一批项。
            disabled={checking || fixing !== null}
            onClick={() => void recheck()}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-bg-hover disabled:opacity-60"
          >
            {t('childSession.recheck')}
          </button>
          <button
            type="button"
            onClick={() => window.close()}
            className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            {t('childSession.close')}
          </button>
        </div>
      </footer>
    </div>
  );
}

function IssueGroup({
  title,
  issues,
  fixing,
  expanded,
  onToggle,
  onFix,
}: {
  title: string;
  issues: ChildSessionIssue[];
  fixing: string | null;
  expanded: Record<string, boolean>;
  onToggle: (id: string) => void;
  onFix: (issue: ChildSessionIssue) => void;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <h2 className="text-xs font-semibold uppercase tracking-wider text-text-muted">{title}</h2>
      <div className="mt-2 space-y-2">
        {issues.map((issue) => {
          const isOpen = expanded[issue.id] ?? false;
          const Icon = issue.severity === 'notice' ? Info : AlertCircle;
          return (
            <div key={issue.id} className="rounded-lg border border-border bg-bg-secondary">
              <button
                type="button"
                onClick={() => onToggle(issue.id)}
                className="flex w-full items-start gap-2 p-3 text-left"
              >
                <Icon
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    issue.severity === 'notice' ? 'text-yellow-400' : 'text-red-400'
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{issue.title}</span>
                  <span className="mt-0.5 block text-[11px] text-text-muted opacity-75">
                    {issue.summary}
                  </span>
                </span>
              </button>
              {isOpen && (
                <div className="border-t border-border p-3">
                  <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-text-muted">
                    {issue.detail}
                  </p>
                  {issue.canAutoFix && (
                    <button
                      type="button"
                      disabled={fixing !== null}
                      onClick={() => onFix(issue)}
                      className="mt-3 flex items-center gap-2 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-60"
                    >
                      {fixing === issue.id && <Loader2 className="h-3 w-3 animate-spin" />}
                      {t('childSession.fix')}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
