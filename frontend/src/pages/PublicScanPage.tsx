import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Camera, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { SafeImage } from '../components/common/SafeImage';
import { api } from '../lib/api';
import { BLANK_FRAME_MESSAGE, isBlankImage } from '../lib/frameCheck';
import { validateScannerJwt } from '../lib/utils';
import type { FaceIdentifyResponse } from '../types';

type ScanPhase = 'verifying' | 'invalid' | 'ready' | 'scanning' | 'result';

export function PublicScanPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const eventQuery = params.get('event');

  const [phase, setPhase] = useState<ScanPhase>('verifying');
  const [errorReason, setErrorReason] = useState<string>('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [eventName, setEventName] = useState(eventQuery || 'Event Scanner');
  const [result, setResult] = useState<FaceIdentifyResponse | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
    } catch {
      setCameraReady(false);
    }
  }, [stopCamera]);

  useEffect(() => {
    const check = validateScannerJwt(token);
    const timer = setTimeout(() => {
      if (!check.valid) {
        setErrorReason(check.reason || 'Invalid or expired scanner token.');
        setPhase('invalid');
      } else {
        if (check.event && !eventQuery) setEventName(check.event);
        setPhase('ready');
        startCamera();
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      stopCamera();
    };
  }, [token, eventQuery, startCamera, stopCamera]);

  const handleScanFace = async () => {
    if (!token) return;
    setPhase('scanning');
    try {
      const video = videoRef.current;
      if (!video || !cameraReady || video.videoWidth === 0) {
        setScanError('Camera is not ready. Allow camera access and try again.');
        setResult(null);
        setPhase('result');
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9)
      );
      if (!blob) {
        setScanError('Failed to capture image. Please try again.');
        setResult(null);
        setPhase('result');
        return;
      }
      if (await isBlankImage(blob)) {
        setScanError(BLANK_FRAME_MESSAGE);
        setResult(null);
        setPhase('result');
        return;
      }
      setScanError(null);
      const res = await api.identifyFace(blob, { bearerToken: token });
      setResult(res);
      setPhase('result');
    } catch (err) {
      setScanError(
        err instanceof Error && err.message
          ? err.message
          : 'Network error. Check your connection and try again.'
      );
      setResult(null);
      setPhase('result');
    }
  };

  return (
    <div className="min-h-screen w-full bg-black text-white flex flex-col items-center justify-between p-6 select-none">
      <header className="w-full max-w-md flex items-center justify-between">
        <span className="text-sm font-semibold tracking-tight text-white/90">JARVIS Scanner</span>
        <span className="text-xs text-white/60 truncate max-w-[200px]">{eventName}</span>
      </header>

      <main className="w-full max-w-md flex-1 flex flex-col items-center justify-center py-6">
        {phase === 'verifying' && (
          <div className="text-center space-y-3">
            <Loader2 className="w-7 h-7 animate-spin text-[#3b82f6] mx-auto" />
            <p className="text-sm text-white/75">Verifying scanner token…</p>
          </div>
        )}

        {phase === 'invalid' && (
          <div className="w-full p-6 rounded-2xl bg-[#141414] border border-white/10 text-center space-y-3">
            <ShieldAlert className="w-8 h-8 text-red-500 mx-auto" />
            <h1 className="text-base font-semibold">Access unavailable</h1>
            <p className="text-sm text-white/65">{errorReason}</p>
          </div>
        )}

        {(phase === 'ready' || phase === 'scanning') && (
          <div className="w-full space-y-5">
            <div className="relative aspect-[3/4] w-full rounded-3xl overflow-hidden bg-[#121212] border border-white/15">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              {!cameraReady && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-white/50 text-xs gap-2">
                  <Camera className="w-7 h-7" />
                  <span>Camera preview standby</span>
                </div>
              )}

              <div className="pointer-events-none absolute inset-8">
                <span className="absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 border-[#3b82f6] rounded-tl-lg" />
                <span className="absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 border-[#3b82f6] rounded-tr-lg" />
                <span className="absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 border-[#3b82f6] rounded-bl-lg" />
                <span className="absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 border-[#3b82f6] rounded-br-lg" />
              </div>

              {phase === 'scanning' && (
                <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2">
                  <Loader2 className="w-7 h-7 animate-spin text-[#3b82f6]" />
                  <span className="text-xs text-white/80">Matching face…</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={phase === 'scanning'}
              onClick={handleScanFace}
              className="w-full py-3.5 rounded-full text-sm font-semibold bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
            >
              {phase === 'scanning' ? 'Scanning…' : 'Scan face'}
            </button>
          </div>
        )}

        {phase === 'result' && (
          <div className="w-full p-6 rounded-3xl bg-[#141414] border border-white/10 text-center space-y-5">
            {result?.matched && result.person ? (
              <>
                <SafeImage
                  src={result.person.image_url}
                  alt={result.person.name}
                  className="w-28 h-28 rounded-full object-cover mx-auto border border-white/15"
                />
                <div className="space-y-1">
                  <h1 className="text-xl font-semibold">{result.person.name}</h1>
                  <p className="text-sm text-white/70">{result.person.role}</p>
                  <p className="text-xs text-white/50 tabular-nums">
                    {result.person.age ? `Age ~${result.person.age} · ` : ''}
                    {result.confidence
                      ? `${Math.round(result.confidence * 100)}% confidence`
                      : 'Verified match'}
                  </p>
                </div>
              </>
            ) : scanError ? (
              <div className="py-6 space-y-2">
                <ShieldAlert className="w-8 h-8 text-red-500 mx-auto" />
                <h1 className="text-lg font-semibold">Scan failed</h1>
                <p className="text-sm text-white/60">{scanError}</p>
              </div>
            ) : (
              <div className="py-6 space-y-2">
                <h1 className="text-lg font-semibold">No match found</h1>
                <p className="text-sm text-white/60">
                  This person is not currently enrolled for {eventName}.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setResult(null);
                setScanError(null);
                setPhase('ready');
              }}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-full text-sm font-medium bg-white text-black hover:bg-white/90"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Scan again</span>
            </button>
          </div>
        )}
      </main>

      <footer className="text-[11px] text-white/40">
        Camera-only event scanner · Scoped Bearer token
      </footer>
    </div>
  );
}
