import { evidence } from './deliveryEvidence';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, expect, it, vi } from 'vitest';
import { beginSubscriptionNotification, createSubscriptionService } from '@/services/subscriptionNotification';
import { automaticWeixin, currentWeixin, setWeixinSession } from '@/utils/weixinSession';

const { begin, finish } = vi.hoisted(() => ({ begin: vi.fn(() => 1), finish: vi.fn() }));
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  invoke: vi.fn(),
}));
vi.mock('@/stores/appStore', () => ({
  useAppStore: {
    getState: () => ({
      beginNotificationDispatch: begin,
      finishNotificationDispatch: finish,
    }),
  },
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  setWeixinSession('');
});

it.each([
  ['weixin_revoked', 'shopping'],
  ['weixin_changed', 'vegetablePrice'],
  ['weixin_revoked', 'starOrder'],
] as const)('clears the matching WeChat session on %s', async (safeErrorCode, kind) => {
  vi.stubEnv('VITE_CLAWBOT_LAB', '0');
  setWeixinSession('bound', true);
  expect(automaticWeixin()?.id).toBe('bound');

  const recipient = { id: 'bound', type: 'clawbotLive' };
  const receipt = { ...evidence(false), ...recipient, safeErrorCode, success: false, status: 'failed', error: null };
  vi.mocked(invoke)
    .mockResolvedValueOnce({ token: 'plan', recipients: [recipient] })
    .mockResolvedValueOnce([receipt]);

  const plan = await beginSubscriptionNotification(kind);
  expect(await plan?.submit('title', 'body')).toMatchObject({ outcome: 'notAccepted', receipts: [receipt] });
  expect(currentWeixin()).toBeNull();
  expect(automaticWeixin()).toBeNull();
  expect(finish).toHaveBeenCalledWith(1, [receipt], 'run');
});

it('settles an old plan without suspending a resumed WeChat recipient with the same ID', async () => {
  const recipient = { id: 'bound', type: 'clawbotLive' };
  const receipt = { ...evidence(false), ...recipient, safeErrorCode: 'weixin_revoked', success: false, status: 'failed', error: null };
  setWeixinSession(recipient.id, true);
  vi.mocked(invoke)
    .mockResolvedValueOnce({ token: 'old', recipients: [recipient] })
    .mockResolvedValueOnce([receipt]);
  const plan = await beginSubscriptionNotification('shopping');
  setWeixinSession(recipient.id, false);
  setWeixinSession(recipient.id, true);
  expect(await plan?.submit('title', 'body')).toMatchObject({ outcome: 'notAccepted', receipts: [receipt] });
  expect(finish).toHaveBeenCalledExactlyOnceWith(1, [receipt], 'run');
  expect(automaticWeixin()).toEqual(recipient);
});

it('keeps recorded outcomes in host history when the plan has a request ID', async () => {
  const recipient = { id: 'test-hook', type: 'customWebhook' };
  const receipt = { ...evidence(false), ...recipient, success: false, status: 'unknown', error: null };
  vi.mocked(invoke)
    .mockResolvedValueOnce({ token: 'plan', requestId: 'host-request', recipients: [recipient] })
    .mockResolvedValueOnce([receipt]);
  const plan = await beginSubscriptionNotification('shopping');
  expect(await plan?.submit('title', 'body')).toEqual({
    requestId: 'host-request', outcome: 'unconfirmed', receipts: [receipt],
  });
  expect(begin).not.toHaveBeenCalled();
  expect(finish).not.toHaveBeenCalled();
});

it.each([false, true])('settles mixed receipts independently of reply order (reverse %s)', async reverse => {
  const recipients = ['__legacy_channel_idx_0__', '__explicit__:__legacy_channel_idx_0__']
    .map(id => ({ id, type: 'customWebhook' }));
  const replies = recipients.map((r, i) => ({ ...evidence(i === 1), ...r, success: i === 1, status: i ? 'accepted' : 'failed' }));
  vi.mocked(invoke).mockResolvedValueOnce({ token: 'p', recipients })
    .mockResolvedValueOnce(reverse ? [...replies].reverse() : replies);
  const plan = await beginSubscriptionNotification('shopping');
  expect(await plan?.submit('title', 'body')).toMatchObject({ outcome: 'accepted', receipts: replies });
  expect(finish).toHaveBeenCalledTimes(1);
});

it('leaves ambiguous old-host receipts unconfirmed', async () => {
  const r = { id: '__legacy_channel_idx_0__', type: 'customWebhook' };
  vi.mocked(invoke).mockResolvedValueOnce({ token: 'p', recipients: [r, r] })
    .mockResolvedValueOnce([{ ...evidence(false), ...r, success: false, status: 'failed' }, { ...r, success: true }]);
  const plan = await beginSubscriptionNotification('shopping');
  expect(await plan?.submit('title', 'body')).toMatchObject({
    outcome: 'unconfirmed', receipts: [{ status: 'unknown' }, { status: 'unknown' }],
  });
});

it.each([
  { label: 'invalid collection', reply: {} },
  { label: 'malformed item', reply: [null] },
  { label: 'foreign ID', reply: [{ type: 'qqBot', id: 'other', success: true }] },
  { label: 'wrong channel', reply: [{ type: 'customWebhook', id: 'q', success: true }] },
  { label: 'unknown status', reply: [{ type: 'qqBot', id: 'q', success: true, status: 'future' }] },
])('keeps the original subscription unconfirmed on $label', async ({ reply }) => {
  const recipient = { type: 'qqBot', id: 'q' };
  const ipc = vi.fn().mockResolvedValueOnce({ token: 'plan', requestId: 'request', recipients: [recipient] })
    .mockResolvedValueOnce(reply);
  const plan = await createSubscriptionService(ipc)('shopping');
  expect(await plan?.submit('title', 'body')).toMatchObject({
    outcome: 'unconfirmed', receipts: [{ ...recipient, success: false, status: 'unknown' }],
  });
  expect(ipc).toHaveBeenCalledTimes(2);
});

it.each([false, true])('keeps a missing reply unconfirmed when another target repeats (reverse %s)', async reverse => {
  const repeated = { id: 'same', type: 'qqBot' };
  const missing = { id: 'missing', type: 'customWebhook' };
  const accepted = { id: 'same', type: 'customWebhook' };
  const reply = { ...repeated, success: true };
  const results = [reply, reply, { ...accepted, success: true }];
  const ipc = vi.fn()
    .mockResolvedValueOnce({ token: 'plan', recipients: [missing, repeated, accepted] })
    .mockResolvedValueOnce(reverse ? [...results].reverse() : results);
  const plan = await createSubscriptionService(ipc)('shopping');
  const result = await plan?.submit('title', 'body');
  expect(result).toMatchObject({
    outcome: 'accepted',
    receipts: [
      { ...missing, status: 'unknown', success: false },
      { ...repeated, status: 'unknown', success: false },
      { ...accepted, status: 'accepted', success: true },
    ],
  });
  expect(finish).toHaveBeenCalledWith(expect.any(Number), result?.receipts, 'run');
  expect(ipc).toHaveBeenCalledTimes(2);
});

it('keeps both targets unconfirmed when conflicting replies omit one target', async () => {
  const a = { id: 'a', type: 'qqBot' };
  const b = { id: 'b', type: 'customWebhook' };
  const ipc = vi.fn()
    .mockResolvedValueOnce({ token: 'plan', requestId: 'batch', recipients: [a, b] })
    .mockResolvedValueOnce([{ ...evidence(false), ...a, success: false, status: 'failed' }, { ...a, success: true }]);
  const plan = await createSubscriptionService(ipc)('vegetablePrice');
  expect(await plan?.submit('title', 'body')).toMatchObject({
    requestId: 'batch', outcome: 'unconfirmed',
    receipts: [{ ...a, status: 'unknown' }, { ...b, status: 'unknown' }],
  });
  expect(ipc).toHaveBeenCalledTimes(2);
});

it('keeps accepted evidence in a damaged reply and distinguishes a valid empty result', async () => {
  const a = { id: 'a', type: 'qqBot' };
  const b = { id: 'b', type: 'customWebhook' };
  const begin = createSubscriptionService(vi.fn()
    .mockResolvedValueOnce({ token: 'one', requestId: '1', recipients: [a, b] })
    .mockResolvedValueOnce([null, { ...a, success: true }])
    .mockResolvedValueOnce({ token: 'two', requestId: '2', recipients: [a] })
    .mockResolvedValueOnce([]));
  const first = await begin('shopping');
  expect(await first?.submit('title', 'body')).toMatchObject({
    outcome: 'accepted', receipts: [{ ...a, status: 'accepted' }, { ...b, status: 'unknown' }],
  });
  const next = await begin('vegetablePrice');
  expect(await next?.submit('title', 'body')).toMatchObject({
    outcome: 'notAccepted', receipts: [{ ...a, status: 'not_attempted' }],
  });
});

it('keeps a new host recipient independent of the subscription producer', async () => {
  const recipient = { type: 'fixture', id: 'isolated' };
  const ipc = vi.fn()
    .mockResolvedValueOnce({ token: 'plan', requestId: 'request', recipients: [recipient] })
    .mockResolvedValueOnce([{ ...recipient, success: true }]);
  const plan = await createSubscriptionService(ipc)('shopping');
  expect(await plan?.submit('title', 'message')).toMatchObject({
    requestId: 'request', outcome: 'accepted', receipts: [{ ...recipient, status: 'accepted' }],
  });
  expect(ipc).toHaveBeenLastCalledWith('submit_subscription_notification', {
    token: 'plan', title: 'title', body: 'message',
  });
});

it.each(['shopping', 'vegetablePrice', 'starOrder'] as const)(
  'settles one %s request even if the original WeChat grant was revoked',
  async kind => {
    vi.stubEnv('VITE_CLAWBOT_LAB', '0');
    setWeixinSession('original', true);
    const chat = { id: 'original', type: 'clawbotLive' };
    const hook = { id: 'hook', type: 'customWebhook' };
    const receipts = [
      { ...evidence(false), ...chat, success: false, status: 'failed', safeErrorCode: 'weixin_revoked' },
      { ...evidence(true), ...hook, success: true, status: 'accepted' },
    ];
    vi.mocked(invoke).mockResolvedValueOnce({ token: 'old', requestId: 'r', recipients: [chat, hook] })
      .mockResolvedValueOnce(receipts);
    const plan = await beginSubscriptionNotification(kind);
    setWeixinSession('replacement', true);
    expect(await plan?.submit('title', 'line 1\nline 2')).toMatchObject({
      requestId: 'r', outcome: 'accepted', receipts,
    });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['begin_subscription_notification', { kind }],
      ['submit_subscription_notification', { token: 'old', title: 'title', body: 'line 1\nline 2' }],
    ]);
    expect(automaticWeixin()?.id).toBe('replacement');
    expect(begin).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  },
);

it('logs sanitized diagnostic counters when any subscription channel fails', async () => {
  const { loggers } = await import('@/utils/logger');
  const warn = vi.spyOn(loggers.app, 'warn').mockImplementation(() => {});
  const qq = { id: 'qq-1', type: 'qqBot' };
  const ipc = vi.fn()
    .mockResolvedValueOnce({ token: 'plan', requestId: 'req-fail', recipients: [qq] })
    .mockResolvedValueOnce([{ ...evidence(false), ...qq, success: false, status: 'failed', safeErrorCode: 'qq_rejected' }]);
  const plan = await createSubscriptionService(ipc)('shopping');
  const result = await plan?.submit('title', 'body');
  expect(result?.outcome).toBe('notAccepted');
  expect(warn).toHaveBeenCalledWith('notification_batch', {
    accepted: 0,
    failed: 1,
    partial: 0,
    unknown: 0,
    not_attempted: 0,
  });
  warn.mockRestore();
});
