import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_RECORDING_SECONDS,
  readableError,
  type CaptureMode,
} from './musicWorkbenchTypes';

interface UseMusicRecorderOptions {
  open: boolean;
  busy: boolean;
  onBeforeStart: () => void;
  onRecorded: (blob: Blob, mode: CaptureMode) => Promise<void>;
  onError: (message: string) => void;
}

export function useMusicRecorder({
  open,
  busy,
  onBeforeStart,
  onRecorded,
  onError,
}: UseMusicRecorderOptions) {
  const { i18n } = useTranslation();
  const [recordingMode, setRecordingMode] = useState<CaptureMode | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingLimitReached, setRecordingLimitReached] = useState(false);

  const openRef = useRef(open);
  openRef.current = open;
  const sessionIdRef = useRef(0);
  const startingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingModeRef = useRef<CaptureMode | null>(null);

  const abortRecording = () => {
    sessionIdRef.current += 1;
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore.
        }
      }
      recorderRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    chunksRef.current = [];
    recordingModeRef.current = null;
    startingRef.current = false;
    setRecordingMode(null);
  };

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    try {
      recorder.stop();
    } catch {
      // Recorder finished while the click was being processed.
    }
  };

  const startRecording = async (mode: CaptureMode) => {
    if (startingRef.current || recordingModeRef.current || busy || !openRef.current) return;
    const session = ++sessionIdRef.current;
    startingRef.current = true;
    setRecordingLimitReached(false);
    let stream: MediaStream | null = null;
    try {
      if (mode === 'mic') {
        if (!navigator.mediaDevices?.getUserMedia) {
          onError(i18n.t('music.captureUnsupported'));
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          video: false,
        });
      } else {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          onError(i18n.t('music.systemUnsupported'));
          return;
        }
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          systemAudio: 'include',
        } as DisplayMediaStreamOptions & { systemAudio?: 'include' });
        if (stream.getAudioTracks().length === 0) {
          stream.getTracks().forEach((track) => track.stop());
          stream = null;
          if (sessionIdRef.current === session) {
            onError(i18n.t('music.systemNoAudio'));
          }
          return;
        }
      }
      // If the user closed, aborted, or started a newer capture while the permission
      // picker was open, immediately release every acquired track so nothing leaks.
      if (sessionIdRef.current !== session || !openRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (typeof MediaRecorder === 'undefined') {
        stream.getTracks().forEach((track) => track.stop());
        onError(i18n.t('music.captureUnsupported'));
        return;
      }
      let mimeType = '';
      for (const candidate of [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ]) {
        if (MediaRecorder.isTypeSupported(candidate)) {
          mimeType = candidate;
          break;
        }
      }
      const recordingStream = new MediaStream(stream.getAudioTracks());
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(recordingStream, { mimeType })
          : new MediaRecorder(recordingStream);
      } catch {
        recorder = new MediaRecorder(recordingStream);
      }
      onBeforeStart();
      const capturedStream = stream;
      recorderRef.current = recorder;
      streamRef.current = capturedStream;
      chunksRef.current = [];
      recordingModeRef.current = mode;
      setRecordingMode(mode);
      setRecordingSeconds(0);
      recorder.ondataavailable = (event: BlobEvent) => {
        if (sessionIdRef.current !== session) return;
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      const requestStop = () => {
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Already stopping.
          }
        }
      };
      recorder.onstop = () => {
        for (const track of capturedStream.getTracks()) {
          track.removeEventListener('ended', requestStop);
          track.stop();
        }
        if (sessionIdRef.current !== session) return;
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/webm',
        });
        chunksRef.current = [];
        recorderRef.current = null;
        if (streamRef.current === capturedStream) streamRef.current = null;
        recordingModeRef.current = null;
        setRecordingMode(null);
        void onRecorded(blob, mode);
      };
      for (const track of capturedStream.getTracks()) track.addEventListener('ended', requestStop);
      recorder.start(250);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (sessionIdRef.current !== session) return;
      if (streamRef.current === stream) streamRef.current = null;
      if (recorderRef.current) {
        const recorder = recorderRef.current;
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorderRef.current = null;
      }
      chunksRef.current = [];
      recordingModeRef.current = null;
      setRecordingMode(null);
      const name =
        error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        onError(i18n.t(mode === 'mic' ? 'music.micDenied' : 'music.captureCancelled'));
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        onError(i18n.t('music.micMissing'));
      } else if (name === 'NotSupportedError' || name === 'TypeError') {
        onError(i18n.t(mode === 'system' ? 'music.systemUnsupported' : 'music.captureUnsupported'));
      } else {
        onError(i18n.t('music.captureFailed', { message: readableError(error) }));
      }
    } finally {
      if (sessionIdRef.current === session) {
        startingRef.current = false;
      }
    }
  };

  useEffect(() => {
    if (!recordingMode) return;
    setRecordingSeconds(0);
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Math.min(MAX_RECORDING_SECONDS, Math.floor((Date.now() - startedAt) / 1000));
      setRecordingSeconds(elapsed);
    }, 250);
    const limitTimer = window.setTimeout(() => {
      setRecordingSeconds(MAX_RECORDING_SECONDS);
      setRecordingLimitReached(true);
      stopRecording();
    }, MAX_RECORDING_SECONDS * 1000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(limitTimer);
    };
  }, [recordingMode]);

  useEffect(() => {
    if (!open) abortRecording();
  }, [open]);

  useEffect(() => () => abortRecording(), []);

  return {
    recordingMode,
    recordingSeconds,
    recordingLimitReached,
    setRecordingLimitReached,
    startRecording,
    stopRecording,
    abortRecording,
  };
}
