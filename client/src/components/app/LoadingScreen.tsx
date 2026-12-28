import { Suspense, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react';
import { TitleBar } from '@/components';
import type { BadPathType } from '@/components';

const LazyBadPathModal = lazy(async () => {
  const module = await import('@/components/BadPathModal');
  return { default: module.BadPathModal };
});

type LoadingState = 'loading' | 'success' | 'error';

interface LoadingScreenProps {
  loadingState: LoadingState;
  errorMessage: string;
  showBadPathModal: boolean;
  badPathType: BadPathType;
  displayTitle: string;
  displaySubtitle: string;
  onRetry: () => void;
}

export function LoadingScreen({
  loadingState,
  errorMessage,
  showBadPathModal,
  badPathType,
  displayTitle,
  displaySubtitle,
  onRetry,
}: LoadingScreenProps) {
  const { t } = useTranslation();

  return (
    <div className="h-full flex flex-col bg-bg-primary">
      <TitleBar />

      {/* 程序路径问题提示模态框 - 在加载阶段也需要能弹出 */}
      {showBadPathModal && (
        <Suspense fallback={null}>
          <LazyBadPathModal show={showBadPathModal} type={badPathType} />
        </Suspense>
      )}

      <div className="flex-1 flex flex-col items-center justify-center p-8">
        <div className="max-w-md w-full mp-surface rounded-lg p-8 space-y-6 text-center shadow-[var(--mp-shadow-island)]">
          {/* Logo/标题 */}
          <div className="space-y-2">
            <h1 className="text-3xl font-bold text-text-primary">{displayTitle}</h1>
            <p className="text-text-secondary">{displaySubtitle}</p>
          </div>

          {/* 加载状态 - 路径检查中或正常加载中 */}
          {loadingState === 'loading' && !showBadPathModal && (
            <div className="flex flex-col items-center gap-3 py-6">
              <Loader2 className="w-8 h-8 animate-spin text-accent" />
              <p className="text-text-secondary">{t('loadingScreen.loadingInterface')}</p>
            </div>
          )}

          {/* 错误状态 */}
          {loadingState === 'error' && (
            <div className="bg-[var(--color-error-bg)] border border-[var(--color-error-border)] rounded-panel p-4 space-y-3">
              <div className="flex items-center justify-center gap-2 text-error">
                <AlertCircle className="w-5 h-5" />
                <span className="font-medium">{t('loadingScreen.loadFailed')}</span>
              </div>
              <p className="text-sm text-error">{errorMessage}</p>
              <button
                type="button"
                onClick={onRetry}
                className="mp-btn mp-btn-sm"
              >
                <RefreshCw className="w-4 h-4" />
                {t('loadingScreen.retry')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
