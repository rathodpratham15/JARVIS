import { useCallback, useEffect, useRef } from 'react';
import type { PorcupineWorker } from '@picovoice/porcupine-web';

const ACCESS_KEY = import.meta.env.VITE_PICOVOICE_ACCESS_KEY as string | undefined;

interface UseWakeWordOptions {
  enabled: boolean;
  onDetected: () => void;
}

/**
 * On-device wake word (built-in "Jarvis" keyword; a custom "Sakha" .ppn model is needed to change it) via Picovoice Porcupine (WASM).
 * Active only when VITE_PICOVOICE_ACCESS_KEY is set; otherwise callers fall back to SpeechRecognition.
 */
export function useWakeWord({ enabled, onDetected }: UseWakeWordOptions) {
  const workerRef = useRef<PorcupineWorker | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const start = useCallback(async () => {
    if (!ACCESS_KEY || workerRef.current) return;
    try {
      const { PorcupineWorker, BuiltInKeyword } = await import('@picovoice/porcupine-web');
      const { WebVoiceProcessor } = await import('@picovoice/web-voice-processor');
      const worker = await PorcupineWorker.create(
        ACCESS_KEY,
        [BuiltInKeyword.Jarvis],
        () => onDetectedRef.current(),
        { publicPath: '/porcupine_params.pv', forceWrite: false }
      );
      workerRef.current = worker;
      await WebVoiceProcessor.subscribe(worker);
    } catch (err) {
      console.warn('[useWakeWord] Porcupine init failed:', err);
    }
  }, []);

  const stop = useCallback(async () => {
    const worker = workerRef.current;
    if (!worker) return;
    workerRef.current = null;
    try {
      const { WebVoiceProcessor } = await import('@picovoice/web-voice-processor');
      await WebVoiceProcessor.unsubscribe(worker);
      await worker.release();
    } catch (err) {
      console.warn('[useWakeWord] Porcupine release failed:', err);
    }
  }, []);

  useEffect(() => {
    if (!ACCESS_KEY) return;
    if (enabled) void start();
    else void stop();
    return () => {
      void stop();
    };
  }, [enabled, start, stop]);

  return { porcupineActive: Boolean(ACCESS_KEY) };
}
