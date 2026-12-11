import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import App from './App';
import { FishingOverlayApp } from './components/FishingOverlayApp';
import { ChildSessionApp } from './components/ChildSessionApp';
import { ChildSessionDiagnosticsApp } from './components/ChildSessionDiagnosticsApp';
import './i18n';
import './index.css';
import './maapetit.css';

const windowParam = new URLSearchParams(window.location.search).get('window');
const isFishingOverlay = windowParam === 'fishing-overlay';
const isChildSession = windowParam === 'child-session';
const isChildSessionDiagnostics = windowParam === 'child-session-diagnostics';

if (isFishingOverlay) {
  document.documentElement.classList.add('maapetit-overlay-window');
  document.body.classList.add('maapetit-overlay-window');
}

/** 桌面分身的两个窗口都是独立窗口，不套主界面的壳。 */
function renderWindow() {
  if (isFishingOverlay) return <FishingOverlayApp />;
  if (isChildSession) return <ChildSessionApp />;
  if (isChildSessionDiagnostics) return <ChildSessionDiagnosticsApp />;
  return (
    <TooltipProvider delayDuration={300}>
      <App />
    </TooltipProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{renderWindow()}</React.StrictMode>,
);
