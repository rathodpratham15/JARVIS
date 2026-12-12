import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FlipHorizontal2,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { SafeImage } from '../components/common/SafeImage';
import { api } from '../lib/api';
import { BLANK_FRAME_MESSAGE, isBlankImage } from '../lib/frameCheck';
import { saveFaceDossier } from '../lib/apiOps';
import { DossierLookup } from '../components/ops/DossierLookup';
import { VisionInsights } from '../components/ops/VisionInsights';
import { formatDateTime, formatRelativeTime } from '../lib/utils';
import type {
  FaceIdentifyResponse,
  FacePerson,
  ResearchDossier,
  ReverseSearchCandidate,
  ScannerTokenResponse,
  VisionSceneAnalysis,
  VisionSnapshot,
} from '../types';

type VisionTab = 'scan' | 'enrolled' | 'event-link' | 'activity' | 'lookup';

const DOSSIER_STEPS = [
  'Searching web sources',
  'Cross-referencing profiles',
  'Synthesising dossier',
];

export function VisionPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<VisionTab>('scan');

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode] = useState<'user' | 'environment'>('user');
  // Specific camera chosen by the flip button (when the device has more than one).
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  // Mirror the preview (selfie view). Front camera: on. Rear camera: off.
  const [mirrored, setMirrored] = useState(true);
  const cameraRequestRef = useRef(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [loadingStep, setLoadingStep] = useState(0);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [identifyResult, setIdentifyResult] = useState<FaceIdentifyResponse | null>(null);
  const [sceneResult, setSceneResult] = useState<VisionSceneAnalysis | null>(null);
  const [dossier, setDossier] = useState<ResearchDossier | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const [candidates, setCandidates] = useState<ReverseSearchCandidate[]>([]);
  const [rejectedCandidates, setRejectedCandidates] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualCompany, setManualCompany] = useState('');
  const [compilingDossier, setCompilingDossier] = useState(false);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossierError, setDossierError] = useState<string | null>(null);
  const [faceNotice, setFaceNotice] = useState<string | null>(null);

  const [existingEvents, setExistingEvents] = useState<string[]>([]);
  const [saveEventName, setSaveEventName] = useState('');
  const [saveNotes, setSaveNotes] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  const [snapshots, setSnapshots] = useState<VisionSnapshot[]>([]);

  const [enrolled, setEnrolled] = useState<FacePerson[]>([]);
  const [enrolledLoading, setEnrolledLoading] = useState(true);
  const [enrollName, setEnrollName] = useState('');
  const [enrollOrg, setEnrollOrg] = useState('');
  const [enrollFiles, setEnrollFiles] = useState<File[]>([]);
  const [enrolling, setEnrolling] = useState(false);
  const [reencoding, setReencoding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const [linkEventName, setLinkEventName] = useState('');
  const [linkHours, setLinkHours] = useState(8);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [scannerLink, setScannerLink] = useState<ScannerTokenResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const stopCamera = useCallback(() => {
    cameraRequestRef.current += 1; // cancels any start still waiting on the permission prompt
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser context.');
      return;
    }
    const requestId = ++cameraRequestRef.current;
    const attempt = (video: MediaTrackConstraints) =>
      navigator.mediaDevices.getUserMedia({ video, audio: false });
    try {
      let stream: MediaStream;
      if (deviceId) {
        try {
          stream = await attempt({ deviceId: { exact: deviceId } });
        } catch {
          // The saved camera vanished (unplugged / permissions reset): fall back.
          stream = await attempt({ facingMode: { ideal: facingMode } });
        }
      } else {
        stream = await attempt({ facingMode: { ideal: facingMode } });
      }
      // A newer start/stop superseded this call while the permission prompt was open.
      if (requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const settings = stream.getVideoTracks()[0]?.getSettings();
      // Mirror only the user-facing camera; webcams that don't report it are selfie-style.
      setMirrored(settings?.facingMode !== 'environment' && !/back|rear|environment/i.test(
        stream.getVideoTracks()[0]?.label || '',
      ));
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraReady(true);
      // Labels and the full camera list are only available after permission is granted.
      navigator.mediaDevices
        .enumerateDevices()
        .then((all) => {
          if (requestId === cameraRequestRef.current) {
            setVideoInputs(all.filter((d) => d.kind === 'videoinput'));
          }
        })
        .catch(() => {});
    } catch {
      if (requestId === cameraRequestRef.current) {
        setCameraError('Unable to access camera. Check permissions or upload a frame below.');
      }
    }
  }, [facingMode, deviceId, stopCamera]);

  /** Flip: cycle through real cameras when there are several; otherwise mirror the preview. */
  const flipCamera = useCallback(() => {
    if (videoInputs.length > 1) {
      const currentId =
        deviceId || streamRef.current?.getVideoTracks()[0]?.getSettings().deviceId || '';
      const idx = videoInputs.findIndex((d) => d.deviceId === currentId);
      const next = videoInputs[(idx + 1) % videoInputs.length];
      setDeviceId(next.deviceId);
    } else {
      setMirrored((m) => !m);
    }
  }, [videoInputs, deviceId]);

  useEffect(() => {
    if (tab === 'scan') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [tab, startCamera, stopCamera]);

  const loadEnrolled = useCallback(async () => {
    setEnrolledLoading(true);
    try {
      const [faceRes, events] = await Promise.all([
        api.listEnrolledFaces(),
        api.listDiscoveryEvents(),
      ]);
      setEnrolled(faceRes.people);
      setExistingEvents(events);
    } catch {
      toast.error('Failed to load enrolled database.');
    } finally {
      setEnrolledLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEnrolled();
  }, [loadEnrolled]);

  /** Research a person and cache the result on their enrolled profile. Failures stay local to the dossier. */
  const compileDossierFor = async (subject: string, company?: string, cacheOnProfile = false) => {
    setDossierLoading(true);
    setDossierError(null);
    try {
      const compiled = await api.compileResearch({ subject, kind: 'person', company });
      setDossier(compiled);
      if (cacheOnProfile) {
        // Repeat scans of this person are then instant.
        saveFaceDossier(subject, compiled).catch(() => {
          /* non-critical: the dossier is still shown */
        });
      }
    } catch (err) {
      setDossierError(err instanceof Error && err.message ? err.message : 'Research failed.');
    } finally {
      setDossierLoading(false);
    }
  };

  const runAnalysis = async (blob: Blob, previewUrl: string) => {
    if (await isBlankImage(blob)) {
      URL.revokeObjectURL(previewUrl);
      toast.error(BLANK_FRAME_MESSAGE);
      return;
    }
    setScanning(true);
    setLoadingStep(0);
    setIdentifyResult(null);
    setSceneResult(null);
    setDossier(null);
    setDossierError(null);
    setFaceNotice(null);
    setCandidates([]);
    setRejectedCandidates(false);
    setCapturedUrl(previewUrl);
    setCapturedBlob(blob);

    const stepTimer1 = setTimeout(() => setLoadingStep(1), 350);
    const stepTimer2 = setTimeout(() => setLoadingStep(2), 700);

    try {
      // Face match and scene analysis are independent: one failing must not discard the other.
      const [idSettled, sceneSettled] = await Promise.allSettled([
        api.identifyFace(blob),
        api.analyzeScene(blob),
      ]);

      let idRes: FaceIdentifyResponse = { matched: false, saved_to_db: false };
      if (idSettled.status === 'fulfilled') {
        idRes = idSettled.value;
      } else {
        const reason = idSettled.reason instanceof Error ? idSettled.reason.message : 'unavailable';
        setFaceNotice(`Face recognition is unavailable (${reason}). You can still look the person up below.`);
      }
      const scene = sceneSettled.status === 'fulfilled' ? sceneSettled.value : null;
      if (!scene) toast.error('Scene analysis is unavailable right now.');

      setIdentifyResult(idRes);
      setSceneResult(scene);
      setScanning(false);

      if (idRes.matched && idRes.person) {
        setSnapshots((prev) =>
          [
            {
              id: 'snap_' + Date.now().toString(36),
              image_url: idRes.person?.image_url || previewUrl,
              label: idRes.person?.name || 'Matched Subject',
              matched: true,
              timestamp: new Date().toISOString(),
              scene_type: scene?.scene_type,
            },
            ...prev,
          ].slice(0, 12),
        );
        const existingDossier = idRes.person.additional_data?.dossier || null;
        // Cached dossiers from before LinkedIn verification may hold a namesake's link: rebuild those.
        if (existingDossier && existingDossier.linkedin_checked) {
          setDossier(existingDossier);
        } else {
          await compileDossierFor(
            idRes.person.name,
            idRes.person.additional_data?.organization,
            true,
          );
        }
      } else {
        setSnapshots((prev) =>
          [
            {
              id: 'snap_' + Date.now().toString(36),
              image_url: previewUrl,
              label: 'Unmatched Subject',
              matched: false,
              timestamp: new Date().toISOString(),
              scene_type: scene?.scene_type,
            },
            ...prev,
          ].slice(0, 12),
        );
        try {
          const rev = await api.reverseImageSearch(blob);
          setCandidates(rev.available ? rev.candidates : []);
        } catch {
          setCandidates([]);
        }
      }
    } catch {
      toast.error('Vision analysis failed. Please try again.');
    } finally {
      clearTimeout(stepTimer1);
      clearTimeout(stepTimer2);
      setScanning(false);
    }
  };

  const handleCapture = async () => {
    if (videoRef.current && cameraReady && videoRef.current.videoWidth > 0) {
      const canvas = document.createElement('canvas');
      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(videoRef.current, 0, 0);
      canvas.toBlob(
        (blob) => {
          if (blob) {
            runAnalysis(blob, URL.createObjectURL(blob));
          }
        },
        'image/jpeg',
        0.9,
      );
      return;
    }

    toast.error('Camera not available. Allow camera access or use "Upload frame".');
  };

  const handleUploadFrame = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    runAnalysis(file, URL.createObjectURL(file));
  };

  const handleCompileCandidate = async (name: string, company?: string) => {
    setCompilingDossier(true);
    try {
      const result = await api.compileResearch({
        subject: name,
        kind: 'person',
        company,
      });
      setDossier(result);
      setIdentifyResult({
        matched: true,
        saved_to_db: false,
        person: {
          name,
          role: company ? `Confirmed · ${company}` : 'Confirmed via OSINT',
          image_url: capturedUrl || '',
          additional_data: {
            organization: company,
            linkedin_url: result.linkedin_url,
            dossier: result,
          },
        },
      });
      toast.success(`Compiled dossier for ${name}.`);
    } catch {
      toast.error('Unable to compile dossier.');
    } finally {
      setCompilingDossier(false);
    }
  };

  const handleGoogleLens = async () => {
    try {
      if (capturedBlob && navigator.clipboard && 'ClipboardItem' in window) {
        await navigator.clipboard.write([
          new ClipboardItem({
            [capturedBlob.type || 'image/png']: capturedBlob,
          }),
        ]);
        toast.success('Frame copied to clipboard for Google Lens.');
      } else {
        toast.info('Opening Google Lens in a new tab.');
      }
    } catch {
      toast.info('Opening Google Lens.');
    }
    const link = document.createElement('a');
    link.href = 'https://lens.google.com/';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  };

  const handleSaveToMyContacts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifyResult?.person || !saveEventName.trim()) return;
    setSavingContact(true);
    try {
      await api.saveDiscovery({
        name: identifyResult.person.name,
        profession: identifyResult.person.role,
        organization: identifyResult.person.additional_data?.organization,
        event_name: saveEventName.trim(),
        image_url: identifyResult.person.image_url,
        notes: saveNotes.trim(),
      });
      if (!existingEvents.includes(saveEventName.trim())) {
        setExistingEvents((prev) => [saveEventName.trim(), ...prev]);
      }
      setSaveNotes('');
      toast.success(`Saved ${identifyResult.person.name} to My Contacts.`);
    } catch {
      toast.error('Failed to save discovery.');
    } finally {
      setSavingContact(false);
    }
  };

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollName.trim()) return;
    setEnrolling(true);
    try {
      const created = await api.enrollFace(
        enrollName.trim(),
        enrollOrg.trim(),
        enrollFiles.slice(0, 3),
      );
      setEnrolled((prev) => [created, ...prev]);
      setEnrollName('');
      setEnrollOrg('');
      setEnrollFiles([]);
      toast.success(`Enrolled ${created.name} into face DB.`);
    } catch {
      toast.error('Failed to enroll profile.');
    } finally {
      setEnrolling(false);
    }
  };

  const handleGenerateEventLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkEventName.trim()) return;
    setGeneratingLink(true);
    try {
      const res = await api.createScannerToken(linkEventName.trim(), linkHours);
      setScannerLink(res);
      toast.success('Generated temporary event scanner link.');
    } catch {
      toast.error('Failed to generate event scanner token.');
    } finally {
      setGeneratingLink(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Vision</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Live camera intelligence, enrolled face profiles, and temporary event scanner links.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
              {(
                [
                  { id: 'scan', label: 'Scan' },
                  { id: 'lookup', label: 'Look up' },
                  { id: 'enrolled', label: `Enrolled (${enrolled.length})` },
                  { id: 'event-link', label: 'Event link' },
                  { id: 'activity', label: 'Activity' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-lg whitespace-nowrap ${
                    tab === t.id
                      ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                      : 'text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => navigate('/chat')}
              aria-label="Close Vision and return to chat"
              title="Back to chat"
              className="p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {tab === 'activity' && <VisionInsights />}

        {tab === 'lookup' && <DossierLookup />}

        {tab === 'scan' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-6 space-y-3">
                <div className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-[#171717] border border-black/10 dark:border-white/10">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${mirrored ? '-scale-x-100' : ''} ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                  />
                  {!cameraReady && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-[#ececec]">
                      {capturedUrl && (
                        <SafeImage
                          src={capturedUrl}
                          alt="Captured preview"
                          className="absolute inset-0 w-full h-full object-cover opacity-65"
                        />
                      )}
                      <div className="relative z-10 max-w-xs space-y-3 bg-black/70 backdrop-blur-sm p-4 rounded-2xl border border-white/10">
                        <Camera className="w-6 h-6 mx-auto text-accent" />
                        <p className="text-xs text-[#d4d4d4]">
                          {cameraError || 'Starting live camera feed…'}
                        </p>
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={startCamera}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-white/15 hover:bg-white/25 text-white"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white cursor-pointer">
                            <Upload className="w-3.5 h-3.5" />
                            <span>Upload frame</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={handleUploadFrame}
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="absolute top-3 right-3 flex items-center gap-2 z-20">
                    <button
                      type="button"
                      onClick={flipCamera}
                      title={videoInputs.length > 1 ? 'Switch camera' : 'Mirror preview'}
                      aria-label={videoInputs.length > 1 ? 'Switch camera' : 'Mirror preview'}
                      className="p-2 rounded-full bg-black/60 text-white hover:bg-black/80"
                    >
                      <FlipHorizontal2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={handleCapture}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                  >
                    {scanning ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Camera className="w-4 h-4" />
                    )}
                    <span>{scanning ? 'Analyzing…' : 'Capture & analyze'}</span>
                  </button>

                </div>

                {sceneResult && (
                  <div className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Scene analysis</h3>
                      <span
                        className={`text-xs font-medium ${
                          sceneResult.threat_level === 'elevated'
                            ? 'text-red-500'
                            : sceneResult.threat_level === 'moderate'
                              ? 'text-amber-500'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        Threat level: {sceneResult.threat_level}
                      </span>
                    </div>
                    <p className="text-sm text-[#404040] dark:text-[#d4d4d4]">
                      {sceneResult.description}
                    </p>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                      {sceneResult.scene_type} · {sceneResult.environment}
                    </p>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-5 min-h-[380px]">
                <h2 className="text-base font-semibold">Intel</h2>

                {scanning ? (
                  <div className="space-y-4 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-14 h-14 rounded-2xl bg-black/10 dark:bg-white/10 animate-pulse" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-44 rounded bg-black/10 dark:bg-white/10 animate-pulse" />
                        <div className="h-3 w-28 rounded bg-black/10 dark:bg-white/10 animate-pulse" />
                      </div>
                    </div>
                    <div className="space-y-2 pt-2">
                      {DOSSIER_STEPS.map((step, i) => (
                        <div
                          key={step}
                          className={`flex items-center gap-2.5 text-sm ${
                            i <= loadingStep
                              ? 'text-[#0d0d0d] dark:text-[#ececec]'
                              : 'text-[#676767] dark:text-[#9b9b9b] opacity-50'
                          }`}
                        >
                          {i < loadingStep ? (
                            <Check className="w-4 h-4 text-emerald-500" />
                          ) : i === loadingStep ? (
                            <Loader2 className="w-4 h-4 text-accent animate-spin" />
                          ) : (
                            <span className="w-4 h-4 rounded-full border border-current opacity-40" />
                          )}
                          <span>{step}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : !identifyResult ? (
                  <div className="py-12 text-center space-y-2">
                    <p className="text-sm font-medium">No frame analyzed yet</p>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b] max-w-xs mx-auto">
                      Click “Capture & analyze” to identify a face, run OSINT cross-referencing, and
                      inspect the scene.
                    </p>
                    <button
                      type="button"
                      onClick={() => setTab('lookup')}
                      className="mt-3 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>No scan? Compile a dossier by name</span>
                    </button>
                  </div>
                ) : identifyResult.matched && identifyResult.person ? (
                  <div className="space-y-5">
                    <div className="flex items-start gap-4">
                      <SafeImage
                        src={identifyResult.person.image_url}
                        alt={identifyResult.person.name}
                        className="w-16 h-16 rounded-2xl object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-base font-semibold truncate">
                            {identifyResult.person.name}
                          </h3>
                          {identifyResult.confidence && (
                            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
                              {Math.round(identifyResult.confidence * 100)}% match
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
                          {identifyResult.person.role}
                        </p>
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b] mt-1">
                          {identifyResult.saved_to_db ? 'Saved to face DB' : 'OSINT identified'} ·
                          Verified
                        </p>
                      </div>
                    </div>

                    <form
                      onSubmit={handleSaveToMyContacts}
                      className="p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 space-y-2.5"
                    >
                      <p className="text-xs font-medium">Save to My Contacts</p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          list="jarvis-events-list"
                          value={saveEventName}
                          onChange={(e) => setSaveEventName(e.target.value)}
                          placeholder="Event name (e.g. Frontier AI Summit 2026)"
                          required
                          className="flex-1 px-3 py-2 text-xs rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                        />
                        <datalist id="jarvis-events-list">
                          {existingEvents.map((ev) => (
                            <option key={ev} value={ev} />
                          ))}
                        </datalist>
                        <button
                          type="submit"
                          disabled={savingContact}
                          className="px-4 py-2 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
                        >
                          {savingContact ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                      <input
                        value={saveNotes}
                        onChange={(e) => setSaveNotes(e.target.value)}
                        placeholder="Quick note (optional)"
                        className="w-full px-3 py-1.5 text-xs rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                      />
                    </form>

                    {dossierLoading && (
                      <div className="flex items-center gap-2.5 pt-2 border-t border-black/10 dark:border-white/10 text-sm text-[#676767] dark:text-[#9b9b9b]">
                        <Loader2 className="w-4 h-4 text-accent animate-spin" />
                        <span>Researching public sources for {identifyResult.person.name}…</span>
                      </div>
                    )}
                    {dossierError && !dossierLoading && (
                      <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 flex items-center justify-between gap-3">
                        <p className="text-xs text-red-600 dark:text-red-400">
                          Couldn’t compile a dossier: {dossierError}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            compileDossierFor(
                              identifyResult.person!.name,
                              identifyResult.person!.additional_data?.organization,
                              true,
                            )
                          }
                          className="px-3 py-1.5 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white shrink-0"
                        >
                          Retry
                        </button>
                      </div>
                    )}
                    {!dossier && !dossierLoading && !dossierError && (
                      <button
                        type="button"
                        onClick={() =>
                          compileDossierFor(
                            identifyResult.person!.name,
                            identifyResult.person!.additional_data?.organization,
                            true,
                          )
                        }
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Compile dossier</span>
                      </button>
                    )}
                    {dossier && !dossierLoading && (
                      <div className="space-y-4 pt-2 border-t border-black/10 dark:border-white/10">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-sm font-semibold">Dossier</h4>
                          {dossier.linkedin_url && (
                            <a
                              href={dossier.linkedin_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                            >
                              <span>LinkedIn</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        <p className="text-sm text-[#404040] dark:text-[#d4d4d4] leading-relaxed">
                          {dossier.summary}
                        </p>

                        <div className="space-y-3">
                          {Object.entries(dossier.sections).map(([title, content]) => (
                            <div
                              key={title}
                              className="p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 space-y-1.5"
                            >
                              <h5 className="text-xs font-semibold text-[#676767] dark:text-[#9b9b9b]">
                                {title}
                              </h5>
                              {Array.isArray(content) ? (
                                <ul className="list-disc pl-4 text-xs space-y-1 text-[#0d0d0d] dark:text-[#ececec]">
                                  {content.map((line, i) => (
                                    <li key={i}>{line}</li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-xs leading-relaxed text-[#0d0d0d] dark:text-[#ececec]">
                                  {content}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>

                        {dossier.sources.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() => setSourcesOpen((v) => !v)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
                            >
                              {sourcesOpen ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                              <span>Sources ({dossier.sources.length})</span>
                            </button>
                            {sourcesOpen && (
                              <div className="mt-2 space-y-2">
                                {dossier.sources.map((src, i) => (
                                  <a
                                    key={i}
                                    href={src.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 hover:border-accent"
                                  >
                                    <p className="text-xs font-medium text-accent">
                                      {src.title}
                                    </p>
                                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b] mt-0.5">
                                      {src.snippet}
                                    </p>
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {faceNotice && (
                      <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-600 dark:text-red-400">
                        {faceNotice}
                      </div>
                    )}
                    <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25">
                      <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-medium">No match in local face DB</p>
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                          Review reverse-image candidates below, open Google Lens, or enter their
                          name manually.
                        </p>
                      </div>
                    </div>

                    {!rejectedCandidates && candidates.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-[#676767] dark:text-[#9b9b9b]">
                          Possible matches — confirm
                        </p>
                        {candidates.map((c) => (
                          <div
                            key={c.name}
                            className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{c.name}</p>
                              <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                                {c.role ? `${c.role} · ` : ''}
                                {c.company || c.source} · {Math.round(c.score * 100)}%
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={compilingDossier}
                              onClick={() => handleCompileCandidate(c.name, c.company)}
                              className="px-3 py-1.5 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
                            >
                              Confirm
                            </button>
                          </div>
                        ))}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setRejectedCandidates(true)}
                            className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            None of these
                          </button>
                          <button
                            type="button"
                            onClick={handleGoogleLens}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Search Google Lens</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!manualName.trim()) return;
                        handleCompileCandidate(
                          manualName.trim(),
                          manualCompany.trim() || undefined,
                        );
                      }}
                      className="p-4 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold">Manual identification</p>
                        {rejectedCandidates && (
                          <button
                            type="button"
                            onClick={handleGoogleLens}
                            className="text-xs text-accent hover:underline"
                          >
                            Search Google Lens
                          </button>
                        )}
                      </div>
                      <input
                        required
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="Person’s full name"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                      />
                      <input
                        value={manualCompany}
                        onChange={(e) => setManualCompany(e.target.value)}
                        placeholder="Company (optional)"
                        className="w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                      />
                      <button
                        type="submit"
                        disabled={compilingDossier || !manualName.trim()}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                      >
                        {compilingDossier ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span>Compile dossier</span>
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </div>

            {snapshots.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">Snapshot history</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="rounded-2xl overflow-hidden bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10"
                  >
                    <SafeImage
                      src={snap.image_url}
                      alt={snap.label}
                      className="w-full aspect-square object-cover"
                    />
                    <div className="p-2.5">
                      <p className="text-xs font-medium truncate">{snap.label}</p>
                      <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                        {formatRelativeTime(snap.timestamp)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )}
          </div>
        )}

        {tab === 'enrolled' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-8 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                  {enrolled.length} enrolled {enrolled.length === 1 ? 'profile' : 'profiles'}
                </p>
                <button
                  type="button"
                  disabled={reencoding}
                  onClick={async () => {
                    setReencoding(true);
                    try {
                      const res = await api.reencodeAllFaces();
                      toast.success(`Re-encoded ${res.count} face profiles.`);
                    } catch {
                      toast.error('Re-encoding failed.');
                    } finally {
                      setReencoding(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reencoding ? 'animate-spin' : ''}`} />
                  <span>{reencoding ? 'Re-encoding…' : 'Re-encode all'}</span>
                </button>
              </div>

              {enrolledLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  {[1, 2, 3].map((k) => (
                    <div
                      key={k}
                      className="h-56 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                    />
                  ))}
                </div>
              ) : enrolled.length === 0 ? (
                <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2">
                  <p className="text-sm font-medium">No enrolled profiles yet</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Add 1–3 clear photos on the right to enable instant facial matching.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  {enrolled.map((person) => (
                    <div
                      key={person.id || person.name}
                      className="rounded-2xl overflow-hidden bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex flex-col"
                    >
                      <SafeImage
                        src={person.image_url}
                        alt={person.name}
                        className="w-full aspect-square object-cover"
                      />
                      <div className="p-3.5 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{person.name}</p>
                          <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                            {person.role}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(person.name)}
                          aria-label={`Delete ${person.name}`}
                          className="p-1.5 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:text-red-500 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form
              onSubmit={handleEnrollSubmit}
              className="lg:col-span-4 p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-accent" />
                <h2 className="text-base font-semibold">Enroll person</h2>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Full name
                </label>
                <input
                  required
                  value={enrollName}
                  onChange={(e) => setEnrollName(e.target.value)}
                  placeholder="e.g. Jordan Lee"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Organization
                </label>
                <input
                  value={enrollOrg}
                  onChange={(e) => setEnrollOrg(e.target.value)}
                  placeholder="e.g. Helios Robotics"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Photos (1–3 clear angles)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => setEnrollFiles(Array.from(e.target.files || []).slice(0, 3))}
                  className="w-full text-xs file:mr-3 file:px-3 file:py-1.5 file:rounded-full file:border-0 file:bg-accent/15 file:text-accent file:font-medium cursor-pointer"
                />
                {enrollFiles.length > 0 && (
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Selected {enrollFiles.length} photo
                    {enrollFiles.length > 1 ? 's' : ''}.
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={enrolling || !enrollName.trim()}
                className="w-full py-2.5 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
              >
                {enrolling ? 'Enrolling…' : 'Enroll into Face DB'}
              </button>
            </form>
          </div>
        )}

        {tab === 'event-link' && (
          <div className="max-w-xl space-y-6">
            <form
              onSubmit={handleGenerateEventLink}
              className="p-6 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-accent" />
                <h2 className="text-base font-semibold">Generate temporary event scanner</h2>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Event name
                </label>
                <input
                  required
                  value={linkEventName}
                  onChange={(e) => setLinkEventName(e.target.value)}
                  placeholder="e.g. Frontier AI Summit 2026"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Valid for
                </label>
                <select
                  value={linkHours}
                  onChange={(e) => setLinkHours(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {[2, 4, 8, 12, 24, 48, 72].map((h) => (
                    <option key={h} value={h}>
                      {h} hours
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={generatingLink || !linkEventName.trim()}
                className="px-5 py-2.5 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
              >
                {generatingLink ? 'Generating…' : 'Generate link'}
              </button>
            </form>

            {scannerLink && (
              <div className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Event scanner ready</p>
                  <span className="text-xs text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                    Expires {formatDateTime(scannerLink.expires_at)}
                  </span>
                </div>

                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-[#171717] border border-black/10 dark:border-white/10">
                  <code className="flex-1 text-xs font-mono truncate">{scannerLink.scan_url}</code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(scannerLink.scan_url);
                      setCopiedUrl(true);
                      setTimeout(() => setCopiedUrl(false), 1800);
                      toast.success('Scanner link copied.');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white whitespace-nowrap"
                  >
                    {copiedUrl ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Opens a minimal scanner — camera only, no JARVIS access.
                  </p>
                  <a
                    href={`/scan?token=${encodeURIComponent(scannerLink.token)}&event=${encodeURIComponent(linkEventName)}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline whitespace-nowrap"
                  >
                    <span>Open scanner</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove ${deleteTarget}?`}
        description="This removes their face encoding from your local face database."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await api.deleteEnrolledFace(deleteTarget);
            setEnrolled((prev) => prev.filter((p) => p.name !== deleteTarget));
            toast.success(`Removed ${deleteTarget}.`);
          } catch {
            toast.error('Failed to remove profile.');
          } finally {
            setDeleteTarget(null);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
