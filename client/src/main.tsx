import React from 'react';
import ReactDOM from 'react-dom/client';
import { AppTooltipProvider } from './components/ui/Tooltip';
import '@fontsource-variable/noto-sans-sc';
import App from './App';
import { FishingOverlayApp } from './components/FishingOverlayApp';
import { DebugOverlayApp } from './components/DebugOverlayApp';
import { ChildSessionApp } from './components/ChildSessionApp';
import { ChildSessionDiagnosticsApp } from './components/ChildSessionDiagnosticsApp';
import { installAutoTruncateTitle } from './utils/autoTruncateTitle';
import './i18n';
import './index.css';
import './maapetit.css';

const windowParam = new URLSearchParams(window.location.search).get('window');
const isFishingOverlay = windowParam === 'fishing-overlay';
const isDebugOverlay = windowParam === 'debug-overlay';
const isChildSession = windowParam === 'child-session';
const isChildSessionDiagnostics = windowParam === 'child-session-diagnostics';

if (isFishingOverlay) {
  document.documentElement.classList.add('maapetit-overlay-window');
  document.body.classList.add('maapetit-overlay-window');
} else if (!isDebugOverlay && !isChildSession && !isChildSessionDiagnostics) {
  installAutoTruncateTitle();
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isFishingOverlay ? (
      <FishingOverlayApp />
    ) : isDebugOverlay ? (
      <DebugOverlayApp />
    ) : isChildSession ? (
      <ChildSessionApp />
    ) : isChildSessionDiagnostics ? (
      <ChildSessionDiagnosticsApp />
    ) : (
      <AppTooltipProvider delayDuration={300}>
        <App />
      </AppTooltipProvider>
    )}
  </React.StrictMode>,
);
