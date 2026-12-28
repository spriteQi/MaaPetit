import { channelKey } from '@/notifications/delivery';
import { currentWeixin, subscribeWeixin } from '@/utils/weixinSession';
import {
  beginDelivery,
  finishDelivery,
  reconcileTests,
} from '@/utils/notificationDeliveryHistory';
import { defaultExternalNotificationSettings } from '@/types/config';
import { MAX_NOTIFICATION_CHANNELS } from '@/utils/notificationConfig';
import type { AppState } from '../types';
import type { AppStore } from './storeTypes';

export function createNotificationsSlice(set: AppStore['setState'], get: AppStore['getState']) {
  return {
    externalNotification: defaultExternalNotificationSettings,
    setExternalNotificationDelivery: (patch) =>
      set((state) => ({
        externalNotification: {
          ...state.externalNotification,
          delivery: { ...state.externalNotification.delivery, ...patch },
        },
      })),
    addExternalNotificationConfig: (config) => {
      const current = get().externalNotification;
      if (current.configs.length >= MAX_NOTIFICATION_CHANNELS) return false;
      set({ externalNotification: { ...current, configs: [...current.configs, config] } });
      return true;
    },
    updateExternalNotificationConfig: (id, config) => {
      if (!id || get().externalNotification.configs.filter(c => c.id === id).length !== 1) return;
      set((state) => ({
        externalNotification: {
          ...state.externalNotification,
          configs: state.externalNotification.configs.map((c) => (c.id === id ? config : c)),
        },
      }));
    },
    removeExternalNotificationConfig: (id, index) => {
      set((state) => {
        const configs = state.externalNotification.configs;
        let next: typeof configs | null = null;
        if (typeof index === 'number' && configs[index]?.id === id) {
          next = configs.filter((_, i) => i !== index);
        } else if (id && configs.filter(c => c.id === id).length === 1) {
          next = configs.filter(c => c.id !== id);
        }
        if (!next) return {};
        return { externalNotification: { ...state.externalNotification, configs: next } };
      });
    },
    notificationDeliveryHistory: { generation: 0, manual: new Map(), latest: null },
    beginNotificationDispatch: (targets, source) => {
      const history = beginDelivery(get().notificationDeliveryHistory, targets, source);
      set({ notificationDeliveryHistory: history });
      return history.generation;
    },
    finishNotificationDispatch: (generation, results, source) =>
      set((state) => ({
        notificationDeliveryHistory: finishDelivery(state.notificationDeliveryHistory, generation, results, source, Date.now()),
      })),
  } satisfies Partial<AppState>;
}

export function subscribeNotifications(store: AppStore) {
  // Observe every committed draft transition, including imports and legacy ID remaps.
  store.subscribe((state, previous) => {
    if (state.externalNotification.configs === previous.externalNotification.configs
      && state.lockedSecrets === previous.lockedSecrets) return;
    const history = reconcileTests(state.notificationDeliveryHistory, previous, state);
    if (history !== state.notificationDeliveryHistory) store.setState({ notificationDeliveryHistory: history });
  });

  let boundWeixin = currentWeixin();
  subscribeWeixin(() => {
    const old = boundWeixin;
    boundWeixin = currentWeixin();
    if (!old || old.id === boundWeixin?.id) return;
    const history = store.getState().notificationDeliveryHistory;
    const manual = new Map(history.manual);
    if (manual.delete(channelKey(old))) store.setState({ notificationDeliveryHistory: { ...history, manual } });
  });
}
