import { useLayoutEffect, useState } from 'react';
import { command } from '@/services/hostClient';
import { commitPairedChannel, useAppStore } from '@/stores/appStore';
import { getApiBase } from '@/utils/backendApi';
import { isTauri } from '@/utils/paths';
import type { QqBotNotificationConfig } from '@/types/config';
import { hasLockedSecrets } from '@/utils/lockedSecrets';
import type { Credentials } from './credentials';

type Start = { state: 'connecting'; sessionId: string; code: string }
  | { state: 'invalid' | 'busy' | 'conflict' };
type Reply = { state: 'connecting' | 'auth' | 'network' | 'conflict' | 'expired' | 'cancelled' }
  | { state: 'waiting'; remainingMs: number }
  | { state: 'bound'; userOpenid: string };
function requestFailure(error: unknown) {
  const forbidden = (error as { status?: number } | null)?.status === 403
    || (error instanceof Error && error.message.includes('failed (403)'));
  return forbidden ? 'forbidden' as const : 'network' as const;
}

type View = { state: 'forbidden' | 'idle' | 'connecting' | 'auth' | 'network' | 'conflict' | 'expired' | 'cancelled' | 'invalid' | 'busy' | 'saving' | 'saveFailed' | 'bound' }
  | { state: 'waiting'; code: string; seconds: number };

const path = '/notifications/qq/botkey/';
// A card can be remounted while its previous start or cancel is still in flight.
const cancellations = new Map<string, Promise<void>>();

function cancelRemote(appId: string, request: Promise<Start>) {
  const release = request.then(async task => {
    if (task?.state === 'connecting') {
      await command('qq_botkey_cancel', path + 'cancel', { sessionId: task.sessionId });
    }
  }).catch(() => {});
  cancellations.set(appId, release);
  const forget = () => {
    if (cancellations.get(appId) === release) cancellations.delete(appId);
  };
  // A lost response must not permanently block subsequent attempts.
  const timer = setTimeout(forget, 45000);
  void release.then(() => { clearTimeout(timer); forget(); });
}

export function createBotKeyBinding(show: (view: View) => void) {
  let dispose: (() => void) | undefined;

  function stop() {
    dispose?.();
    dispose = undefined;
  }

  async function start(draft: QqBotNotificationConfig, input: Credentials) {
    stop();
    const index = useAppStore.getState().externalNotification.configs.indexOf(draft);
    function current() {
      const { externalNotification: { configs }, lockedSecrets } = useAppStore.getState();
      return draft.id && configs[index] === draft && !hasLockedSecrets(lockedSecrets)
        && configs.filter(item => item.id === draft.id).length === 1;
    }
    if (!current()) return show({ state: 'cancelled' });

    let request: Promise<Start> | undefined;
    let sessionId: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let deadline = setTimeout(() => finish({ state: 'network' }), 45000);
    const unsubscribe = useAppStore.subscribe(() => {
      if (!current()) finish({ state: 'cancelled' });
    });
    function pageHidden() {
      if (sessionId && !isTauri()) {
        const body = new Blob([JSON.stringify({ sessionId })], { type: 'application/json' });
        try {
          if (navigator.sendBeacon?.(getApiBase() + path + 'cancel', body)) request = undefined;
        } catch {
          // Fall back to the regular cancellation request when beacons are blocked.
        }
      }
      finish({ state: 'cancelled' });
    }
    if (typeof window !== 'undefined') window.addEventListener('pagehide', pageHidden);
    function cleanup() {
      clearTimeout(timer);
      clearTimeout(deadline);
      unsubscribe();
      if (typeof window !== 'undefined') window.removeEventListener('pagehide', pageHidden);
      if (request) cancelRemote(input.appId, request);
    }
    dispose = cleanup;
    function finish(view: View) {
      if (dispose !== cleanup) return;
      stop();
      show(view);
    }
    show({ state: 'connecting' });
    let task: Start;
    try {
      const previous = cancellations.get(input.appId);
      if (previous) await previous;
      if (dispose !== cleanup) return;
      request = command<Start>('qq_botkey_start', path + 'start', { credentials: input });
      task = await request;
    } catch (error) {
      request = undefined;
      return finish({ state: requestFailure(error) });
    }
    if (dispose !== cleanup) return;
    if (task?.state !== 'connecting') {
      request = undefined;
      const state = task?.state;
      return finish({ state: state === 'busy' || state === 'conflict' || state === 'invalid' ? state : 'network' });
    }
    sessionId = task.sessionId;
    const { code } = task;
    if (!sessionId || typeof code !== 'string' || !/^[0-9]{8}$/.test(code)) return finish({ state: 'network' });
    async function poll() {
      if (dispose !== cleanup) return;
      try {
        const reply = await command<Reply>('qq_botkey_poll', path + 'poll', { sessionId });
        if (dispose !== cleanup) return;
        switch (reply.state) {
          case 'connecting':
            break;
          case 'waiting':
            clearTimeout(deadline);
            deadline = setTimeout(() => finish({ state: 'expired' }), reply.remainingMs + 2000);
            show({ state: 'waiting', code, seconds: Math.ceil(reply.remainingMs / 1000) });
            break;
          case 'bound': {
            if (!current() || !reply.userOpenid?.trim()) return finish({ state: 'cancelled' });
            request = undefined;
            cleanup();
            show({ state: 'saving' });
            const next = { ...draft, ...input, userOpenid: reply.userOpenid };
            const saved = await commitPairedChannel(draft, next, () => dispose === cleanup && !!current())
              .catch(() => false);
            if (dispose === cleanup) {
              dispose = undefined;
              show({ state: saved ? 'bound' : 'saveFailed' });
            }
            return;
          }
          case 'auth': case 'conflict': case 'expired': case 'cancelled': case 'network':
            request = undefined;
            return finish({ state: reply.state });
          default:
            return finish({ state: 'network' });
        }
        timer = setTimeout(poll, 1000);
      } catch (error) {
        finish({ state: requestFailure(error) });
      }
    }
    await poll();
  }
  return { start, stop };
}

export function useQqBotKeyBinding() {
  const [view, show] = useState<View>({ state: 'idle' });
  const [binding] = useState(() => createBotKeyBinding(show));
  useLayoutEffect(() => binding.stop, [binding]);
  function reset(cancelled = false) {
    binding.stop();
    show({ state: cancelled ? 'cancelled' : 'idle' });
  }
  return { view, start: binding.start, reset };
}
