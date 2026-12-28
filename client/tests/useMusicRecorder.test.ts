import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookState = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  refIndex: 0,
  states: [] as unknown[],
  stateIndex: 0,
}));

vi.mock('react', () => ({
  useState: <T,>(initial: T | (() => T)) => {
    const idx = hookState.stateIndex++;
    if (!(idx in hookState.states)) {
      hookState.states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      hookState.states[idx] =
        typeof next === 'function' ? (next as (prev: T) => T)(hookState.states[idx] as T) : next;
    };
    return [hookState.states[idx] as T, setState] as const;
  },
  useRef: <T,>(initial: T) => {
    const idx = hookState.refIndex++;
    if (!(idx in hookState.refs)) {
      hookState.refs[idx] = { current: initial };
    }
    return hookState.refs[idx] as { current: T };
  },
  useEffect: () => {},
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { t: (key: string) => key },
  }),
}));

import { useMusicRecorder } from '@/components/music/useMusicRecorder';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeStream() {
  const track = {
    stop: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  return {
    track,
    stream: {
      getTracks: () => [track],
      getAudioTracks: () => [track],
    } as unknown as MediaStream,
  };
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = [];
  static isTypeSupported = vi.fn(() => true);
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm';
  onstop: (() => void) | null = null;
  ondataavailable: ((event: BlobEvent) => void) | null = null;
  start = vi.fn(() => {
    this.state = 'recording';
  });
  stop = vi.fn(() => {
    this.state = 'inactive';
    this.onstop?.();
  });

  constructor(public readonly stream: MediaStream) {
    FakeMediaRecorder.instances.push(this);
  }
}

describe('useMusicRecorder session generation guard', () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalMediaStream = globalThis.MediaStream;

  beforeEach(() => {
    hookState.refs = [];
    hookState.refIndex = 0;
    hookState.states = [];
    hookState.stateIndex = 0;
    FakeMediaRecorder.instances = [];
    (globalThis as Record<string, unknown>).MediaRecorder = FakeMediaRecorder;
    (globalThis as Record<string, unknown>).MediaStream = class {
      constructor(public readonly tracks: unknown[]) {}
    };
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    (globalThis as Record<string, unknown>).MediaRecorder = originalMediaRecorder;
    (globalThis as Record<string, unknown>).MediaStream = originalMediaStream;
  });

  function renderHook(open: boolean, onError = vi.fn()) {
    hookState.refIndex = 0;
    hookState.stateIndex = 0;
    return useMusicRecorder({
      open,
      busy: false,
      onBeforeStart: vi.fn(),
      onRecorded: vi.fn(async () => {}),
      onError,
    });
  }

  it('drops stale MediaStream when user closes and reopens during permission prompt', async () => {
    const first = deferred<MediaStream>();
    const second = deferred<MediaStream>();
    const getUserMedia = vi
      .fn<() => Promise<MediaStream>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });

    const onError = vi.fn();
    let api = renderHook(true, onError);

    // 1. User initiates first recording; permission dialog stays open.
    const firstCall = api.startRecording('mic');

    // 2. User navigates away -> abortRecording runs.
    api = renderHook(false, onError);
    api.abortRecording();

    // 3. User returns and starts a second recording.
    api = renderHook(true, onError);
    const secondCall = api.startRecording('mic');

    const stream2 = createFakeStream();
    second.resolve(stream2.stream);
    await secondCall;

    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(stream2.track.stop).not.toHaveBeenCalled();

    // 4. The stale first permission prompt finally resolves.
    // It MUST release stream1 immediately and MUST NOT start a second recorder or overwrite stream2.
    const stream1 = createFakeStream();
    first.resolve(stream1.stream);
    await firstCall;

    expect(stream1.track.stop).toHaveBeenCalledTimes(1);
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(stream2.track.stop).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('ignores stale permission rejection after a newer recording session begins', async () => {
    const first = deferred<MediaStream>();
    const second = deferred<MediaStream>();
    const getUserMedia = vi
      .fn<() => Promise<MediaStream>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });

    const onError = vi.fn();
    let api = renderHook(true, onError);
    const firstCall = api.startRecording('mic');

    api = renderHook(false, onError);
    api.abortRecording();

    api = renderHook(true, onError);
    const secondCall = api.startRecording('mic');

    const stream2 = createFakeStream();
    second.resolve(stream2.stream);
    await secondCall;

    // Stale first prompt rejects; must not clear active session or surface stale error.
    first.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await firstCall;

    expect(onError).not.toHaveBeenCalled();
    expect(FakeMediaRecorder.instances[0].onstop).not.toBeNull();
    expect(stream2.track.stop).not.toHaveBeenCalled();
  });
});
