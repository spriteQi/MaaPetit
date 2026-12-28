import { useCallback, useEffect, useRef, useState } from 'react';
import type { InstrumentPlayback } from '@/utils/music/instrumentPlayback';
import { MAX_SCALE_FILE_BYTES, PREVIEW_RATE, type RecorderBank } from '@/utils/music/instrumentSound';

export function useInstrumentSound() {
  const [bank, setBank] = useState<RecorderBank>();
  const [busy, setBusy] = useState<'preview' | 'calibrate'>();
  const [error, setError] = useState<'previewError' | 'scaleError'>();
  const active = useRef<{ worker: Worker; ctx: AudioContext } | null>(null);

  const release = useCallback(() => {
    const session = active.current;
    active.current = null;
    session?.worker.terminate();
    if (session) void session.ctx.close().catch(() => {});
  }, []);

  const stop = useCallback(() => {
    release();
    setBusy(undefined);
  }, [release]);
  useEffect(() => release, [release]);

  const start = async (input: File | InstrumentPlayback) => {
    stop();
    setError(undefined);
    const calibration = input instanceof File;
    const fail = () => {
      setError(calibration ? 'scaleError' : 'previewError');
      stop();
    };
    let ctx: AudioContext | undefined;
    try {
      ctx = new AudioContext({ sampleRate: PREVIEW_RATE });
      const worker = new Worker(new URL('../workers/instrumentSound.worker.ts', import.meta.url), { type: 'module' });
      active.current = { worker, ctx };
      setBusy(calibration ? 'calibrate' : 'preview');
      worker.onerror = () => { if (active.current?.worker === worker) fail(); };
      worker.onmessage = ({ data }) => {
        if (active.current?.worker !== worker || !ctx) return;
        if (data.failed) { fail(); return; }
        if (data.bank) {
          setBank(data.bank);
          stop();
          return;
        }
        try {
          const audio = ctx.createBuffer(1, data.pcm.length, PREVIEW_RATE);
          audio.copyToChannel(data.pcm, 0);
          const source = ctx.createBufferSource();
          source.buffer = audio;
          source.connect(ctx.destination);
          source.onended = () => { if (active.current?.worker === worker) stop(); };
          source.start();
        } catch { fail(); }
      };
      if (input instanceof File) {
        if (input.size > MAX_SCALE_FILE_BYTES) throw new Error('File too large');
        const decoded = await ctx.decodeAudioData(await input.arrayBuffer());
        if (active.current?.worker !== worker) return;
        if (decoded.duration > 30) throw new Error('Clip too long');
        // Use the louder channel to avoid phase cancellation.
        let pcm = decoded.getChannelData(0), max = -1;
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          const samples = decoded.getChannelData(ch);
          let energy = 0;
          for (const v of samples) energy += v * v;
          if (energy > max) { max = energy; pcm = samples; }
        }
        worker.postMessage({ pcm });
      } else {
        await ctx.resume();
        if (active.current?.worker === worker) {
          worker.postMessage({ playback: input, bank: input.instrument === 'recorder' ? bank : undefined });
        }
      }
    } catch {
      if (active.current?.ctx === ctx || (!active.current && !ctx)) fail();
      else if (!active.current) {
        void ctx?.close().catch(() => {});
        if (ctx?.state !== 'closed') fail();
      }
    }
  };

  return { busy, bank, error, start, stop, clear: () => { stop(); setBank(undefined); setError(undefined); } };
}
