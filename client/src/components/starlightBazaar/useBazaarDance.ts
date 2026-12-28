import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { setExplorationEnabled, useExplorationStore } from '@/services/explorationService';
import { explorationFeatures } from '@/types/exploration';

/** Format the Resident Assist hotkey consistently across Bazaar views. */
export function formatDialogueHotkey(rawHotkey: string, t: TFunction): string {
  if (rawHotkey === 'MouseX1') return t('mouseKey.x1');
  if (rawHotkey === 'MouseX2') return t('mouseKey.x2');
  if (rawHotkey === 'MouseMiddle') return t('mouseKey.middle');
  return rawHotkey;
}

/** Toggle `AssistRhythm` in `appStore` and auto-stop Resident Assist if no features remain active. */
export function toggleBazaarDance(next: boolean): void {
  const store = useAppStore.getState();
  store.setExplorationFeature('AssistRhythm', next);
  if (!next && useExplorationStore.getState().enabled) {
    const stillAny = explorationFeatures.some(
      ({ key }) => key !== 'AssistRhythm' && !!store.explorationSettings[key],
    );
    if (!stillAny) {
      setExplorationEnabled(false);
    }
  }
}

/** Toggle `AssistRhythmAudio` in `appStore.globalOptionValues`. */
export function toggleBazaarRhythmAudio(next: boolean): void {
  useAppStore.getState().setGlobalOptionValue('AssistRhythmAudio', {
    type: 'switch',
    value: next,
  });
}

/** Toggle Resident Assist master switch; enables `AssistRhythm` automatically when starting. */
export function toggleBazaarResidentMaster(): void {
  const { enabled } = useExplorationStore.getState();
  if (enabled) {
    setExplorationEnabled(false);
    return;
  }
  const store = useAppStore.getState();
  if (!store.explorationSettings.AssistRhythm) {
    store.setExplorationFeature('AssistRhythm', true);
  }
  setExplorationEnabled(true);
}

/** Shared hook for Alai Stage Dance settings synchronized with F9 Resident Assist. */
export function useBazaarDance() {
  const { t } = useTranslation();
  const danceEnabled = useAppStore((s) => !!s.explorationSettings.AssistRhythm);
  const rhythmAudioOption = useAppStore((s) => s.globalOptionValues.AssistRhythmAudio);
  const rawHotkey = useAppStore((s) => s.hotkeys?.toggleDialogue || 'F9');
  const {
    enabled: assistEnabled,
    status: assistStatus,
    error: assistError,
  } = useExplorationStore();

  // AssistRhythmAudio defaults to on (default_case "Yes").
  const rhythmAudio = rhythmAudioOption?.type === 'switch' ? rhythmAudioOption.value : true;
  const hotkeyLabel = formatDialogueHotkey(rawHotkey, t);

  return {
    danceEnabled,
    rhythmAudio,
    assistEnabled,
    assistStatus,
    assistError,
    hotkeyLabel,
    toggleDance: toggleBazaarDance,
    toggleRhythmAudio: toggleBazaarRhythmAudio,
    toggleResidentMaster: toggleBazaarResidentMaster,
  };
}
