import { expect, it, vi } from 'vitest';
import { command } from '@/services/hostClient';
import { testExternalNotification } from '@/utils/sendExternalNotification';

vi.mock('@/services/hostClient', async original => ({
  ...await original<typeof import('@/services/hostClient')>(),
  command: vi.fn(),
}));
import { useAppStore } from '@/stores/appStore';
import { setWeixinSession } from '@/utils/weixinSession';
import { receiptFor } from '@/notifications/receipts';
import { channelKey } from '@/notifications/delivery';

const hook = { type: 'customWebhook', id: 'hook', url: 'https://example.org', headers: 'X-Key: private', body: '{}' } as const;
const qq = { type: 'qqBot', id: 'qq', appId: 'app', userOpenid: 'recipient', appSecret: 'private' } as const;
const store = useAppStore.getState;
const history = () => store().notificationDeliveryHistory;
const start = (target: { type: string; id: string }) => store().beginNotificationDispatch([target], 'test');
const finish = (generation: number, { type, id }: { type: string; id: string }) =>
  store().finishNotificationDispatch(generation, [receiptFor({ type, id }, { type, id, success: true })], 'test');

it.each([
  [hook, { ...hook, url: 'https://other.example.org' }],
  [hook, { ...hook, headers: 'X-Key: new' }],
  [hook, { ...hook, body: '{"changed":true}' }],
  [qq, { ...qq, appId: 'other' }],
  [qq, { ...qq, appSecret: 'new' }],
  [qq, { ...qq, userOpenid: 'other' }],
  [qq, { ...qq, format: 'markdown' as const }],
] as const)('invalidates edits before and after replies for %o', (original, changed) => {
  const key = channelKey(original);
  const edit = store().updateExternalNotificationConfig;
  useAppStore.setState({ externalNotification: { ...store().externalNotification, configs: [original] } });
  finish(start(original), original);
  const renamed = { ...original, enabled: false, name: 'renamed' };
  edit(original.id, renamed);
  expect(history().manual.get(key)?.result?.success).toBe(true);
  edit(original.id, changed);
  expect(history().manual.has(key)).toBe(false);
  edit(original.id, original);
  const old = start(original);
  edit(original.id, changed);
  edit(original.id, original);
  expect(history().manual.has(key)).toBe(false);
  const current = start(original);
  finish(old, original);
  expect(history().manual.get(key)).toMatchObject({ generation: current, result: null });
  finish(current, original);
  finish(old, original);
  expect(history().manual.get(key)).toMatchObject({ generation: current, result: { success: true } });
  expect(JSON.stringify([...history().manual])).not.toMatch(/private|example.org|recipient/);
  store().removeExternalNotificationConfig(original.id, 0);
  expect(history().manual.has(key)).toBe(false);
});

it('does not resurrect a receipt when an opaque Weixin handle returns', () => {
  const target = { id: 'first', type: 'clawbotLive' };
  setWeixinSession('first');
  const generation = start(target);
  setWeixinSession('next');
  setWeixinSession('first');
  finish(generation, target);
  expect(history().manual.has(channelKey(target))).toBe(false);
  setWeixinSession('');
});

it('invalidates on lock, even when the unlocked values are equal', () => {
  store().addExternalNotificationConfig(hook);
  finish(start(hook), hook);
  store().setLockedSecretStatus({
    lockedSecrets: [{ field: 'headers', reason: 'keyMissing',
      scope: { kind: 'externalNotification', channelId: hook.id, index: 0 } }],
    storeError: null,
  });
  store().setLockedSecretStatus({ lockedSecrets: [], storeError: null });
  expect(history().manual.has(channelKey(hook))).toBe(false);
  store().removeExternalNotificationConfig(hook.id, 0);
});

it('separates draft changes from the click window and keeps the newer request pending', async () => {
  const key = channelKey(hook);
  const changed = { ...hook, headers: 'X-Key: rotated' };
  const old = Promise.withResolvers<unknown>();
  const next = Promise.withResolvers<unknown>();
  const reply = { type: hook.type, id: hook.id, success: true };
  vi.mocked(command).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  store().addExternalNotificationConfig(hook);
  const first = testExternalNotification(hook);
  store().updateExternalNotificationConfig(hook.id, changed);
  await testExternalNotification(hook);
  const second = testExternalNotification(changed);
  expect(command).toHaveBeenCalledTimes(2);
  old.resolve(reply);
  await first;
  expect(history().manual.get(key)?.result).toBeNull();
  next.resolve({ ...reply, success: false });
  await second;
  expect(history().manual.get(key)?.result?.success).toBe(false);
  store().removeExternalNotificationConfig(hook.id, 0);
});

it.each([{ type: qq.type, id: hook.id }, { type: hook.type, id: 'other' }])(
  'treats a manual receipt for a different $type/$id as unknown for the original channel', async ({ id, type }) => {
    store().addExternalNotificationConfig(hook);
    try {
      vi.mocked(command).mockResolvedValueOnce({ id, type, success: true });
      const calls = vi.mocked(command).mock.calls.length;
      await testExternalNotification(hook);
      expect(command).toHaveBeenCalledTimes(calls + 1);
      const result = history().manual.get(channelKey(hook))?.result;
      expect(result).toMatchObject({ id: hook.id, type: hook.type, success: false, status: 'unknown' });
      expect(history().latest?.results).toEqual([result]);
      expect(JSON.stringify(result)).not.toMatch(/private|example.org|recipient/);
    } finally {
      store().removeExternalNotificationConfig(hook.id, 0);
    }
  },
);

it('reports a failed add without changing the saved channels or delivery switch', () => {
  const original = store().externalNotification;
  const full = { ...original, delivery: { ...original.delivery, enable: false },
    configs: Array.from({ length: 64 }, (_, i) => ({ ...hook, id: String(i) })) };
  useAppStore.setState({ externalNotification: full });
  try {
    expect(store().addExternalNotificationConfig(qq)).toBe(false);
    expect(store().externalNotification).toBe(full);
  } finally {
    useAppStore.setState({ externalNotification: original });
  }
});
