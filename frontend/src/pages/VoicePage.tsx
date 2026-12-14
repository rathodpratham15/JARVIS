import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  History,
  Mic,
  Play,
  Send,
  Settings2,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { VoiceOrb, type OrbState } from '../components/voice/VoiceOrb';
import { useWakeWord } from '../hooks/useWakeWord';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { speakServer, transcribeAudio, voiceChat } from '../lib/apiChatExtras';
import { formatRelativeTime } from '../lib/utils';
import type { VoiceInteraction } from '../types';

type VoiceOpt = 'serverStt' | 'serverTts' | 'nonStream';
const OPT_KEY = 'jarvis_voice_opts';
const WAKE_RE = /\bhey[, ]+(?:sakha|sakhaa|saka|jarvis)\b[, ]*/;

function loadOpts(): Record<VoiceOpt, boolean> {
  try {
    return { serverStt: false, serverTts: false, nonStream: false, ...JSON.parse(localStorage.getItem(OPT_KEY) || '{}') };
  } catch {
    return { serverStt: false, serverTts: false, nonStream: false };
  }
}

const OPT_LABELS: Record<VoiceOpt, { label: string; hint: string }> = {
  serverStt: { label: 'Server transcription', hint: 'Record audio and transcribe on the server' },
  serverTts: { label: 'Server voice', hint: 'Speak replies using the server TTS voice' },
  nonStream: { label: 'Non-streaming replies', hint: 'Use the single-shot voice endpoint' },
};

export function VoicePage() {
  const navigate = useNavigate();
  const {
    authConfig,
    settings,
    updateSettings,
    wearableMode,
    hideVoiceTranscript,
    setHideVoiceTranscript,
  } = useAppContext();

  const [orbState, setOrbState] = useState<OrbState>('idle');
  const [liveUserText, setLiveUserText] = useState('');
  const [liveAssistantText, setLiveAssistantText] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [interactions, setInteractions] = useState<VoiceInteraction[]>([]);
  const [opts, setOpts] = useState(loadOpts);
  const [optsOpen, setOptsOpen] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [waveBars, setWaveBars] = useState<number[]>(Array(20).fill(18));

  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const toggleOpt = (k: VoiceOpt) => {
    setOpts((prev) => {
      const next = { ...prev, [k]: !prev[k] };
      try {
        localStorage.setItem(OPT_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const picovoiceKey = import.meta.env.VITE_PICOVOICE_ACCESS_KEY as string | undefined;

  // Animate waveform bars smoothly based on orbState
  useEffect(() => {
    const interval = setInterval(() => {
      setWaveBars((prev) =>
        prev.map((_, i) => {
          if (orbState === 'idle') return 14 + Math.round(Math.sin(Date.now() / 600 + i) * 6);
          if (orbState === 'thinking') return 22 + Math.round(Math.sin(Date.now() / 220 + i * 0.7) * 16);
          return 18 + Math.round(Math.random() * 58);
        })
      );
    }, 110);
    return () => clearInterval(interval);
  }, [orbState]);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakReply = useCallback(
    async (rawText: string) => {
      const clean = rawText.replace(/[#*`_>|\-]/g, ' ').replace(/\s+/g, ' ').trim();
      const truncated = clean.length > 300 ? clean.slice(0, 297) + '...' : clean;
      setOrbState('speaking');

      const playBlobUrl = async (url: string) => {
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => {
          URL.revokeObjectURL(url);
          setOrbState('idle');
        };
        audio.onerror = () => setOrbState('idle');
        await audio.play();
      };

      if (optsRef.current.serverTts) {
        try {
          const url = await speakServer(truncated, settings.language === 'auto' ? 'en' : settings.language);
          await playBlobUrl(url);
          return;
        } catch {
          // Fall through to default TTS
        }
      }

      if (authConfig?.tts_backend_enabled) {
        try {
          const blob = await api.synthesizeTts(truncated, settings.tts_voice);
          if (blob) {
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audioRef.current = audio;
            audio.onended = () => {
              URL.revokeObjectURL(url);
              setOrbState('idle');
            };
            audio.onerror = () => setOrbState('idle');
            await audio.play();
            return;
          }
        } catch {
          // Fall through to speechSynthesis
        }
      }

      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(truncated);
        utterance.rate = 1.03;
        utterance.onend = () => setOrbState('idle');
        utterance.onerror = () => setOrbState('idle');
        window.speechSynthesis.speak(utterance);
      } else {
        setTimeout(() => setOrbState('idle'), 2000);
      }
    },
    [authConfig?.tts_backend_enabled, settings.language, settings.tts_voice]
  );

  const sendVoiceCommand = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      stopAudio();
      setLiveUserText(clean);
      setLiveAssistantText('');
      setOrbState('thinking');

      const controller = new AbortController();
      abortRef.current = controller;
      let fullReply = '';

      const runNonStreaming = async () => {
        const r = await voiceChat(clean, wearableMode);
        fullReply = r.response || '';
        setLiveAssistantText(fullReply);
      };

      try {
        if (optsRef.current.nonStream) {
          await runNonStreaming();
        } else {
          try {
            await api.streamChat(
              {
                message: clean,
                wearable_mode: wearableMode,
                personality: settings.personality,
                signal: controller.signal,
              },
              (ev) => {
                if (ev.token) {
                  fullReply += ev.token;
                  setLiveAssistantText(fullReply);
                }
              }
            );
          } catch (streamErr) {
            if (controller.signal.aborted || fullReply) throw streamErr;
            await runNonStreaming();
          }
        }

        const entry: VoiceInteraction = {
          id: 'vi_' + Date.now().toString(36),
          userText: clean,
          assistantText: fullReply,
          timestamp: new Date().toISOString(),
        };
        setInteractions((prev) => [entry, ...prev].slice(0, 20));
        await speakReply(fullReply);
      } catch {
        setOrbState('idle');
        toast.error('Apologies, Sir. Communication disruption.');
      } finally {
        abortRef.current = null;
      }
    },
    [settings.personality, speakReply, stopAudio, wearableMode]
  );

  const startServerRecording = useCallback(async () => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setOrbState('listening');
      toast.info('Recording is unavailable here. Type a voice command below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recorderRef.current = null;
        if (!chunks.length) {
          setOrbState('idle');
          return;
        }
        setOrbState('thinking');
        setTranscribing(true);
        try {
          const text = await transcribeAudio(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
          if (text) {
            sendVoiceCommandRef.current?.(text);
          } else {
            setOrbState('idle');
            toast.info('No speech detected.');
          }
        } catch (err) {
          setOrbState('idle');
          toast.error(err instanceof Error ? err.message : 'Transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setOrbState('listening');
    } catch {
      setOrbState('idle');
      toast.error('Could not access microphone.');
    }
  }, []);

  const sendVoiceCommandRef = useRef<((t: string) => void) | null>(null);
  sendVoiceCommandRef.current = sendVoiceCommand;

  const startListening = useCallback(() => {
    stopAudio();
    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRecognition || optsRef.current.serverStt) {
      void startServerRecording();
      return;
    }

    try {
      const rec = new SpeechRecognition() as {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: (ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = settings.language === 'auto' ? 'en-US' : settings.language;
      rec.onresult = (ev) => {
        const lastIdx = ev.results.length - 1;
        const transcript = ev.results[lastIdx]?.[0]?.transcript || '';
        setLiveUserText(transcript);
        if (ev.results[lastIdx]?.isFinal && transcript.trim()) {
          rec.stop();
          sendVoiceCommand(transcript);
        }
      };
      rec.onerror = () => {
        setOrbState('idle');
      };
      rec.onend = () => {
        setOrbState((prev) => (prev === 'listening' ? 'idle' : prev));
      };
      recognitionRef.current = rec;
      rec.start();
      setOrbState('listening');
    } catch {
      setOrbState('idle');
      toast.error('Could not access microphone.');
    }
  }, [sendVoiceCommand, settings.language, startServerRecording, stopAudio]);

  const handleOrbTap = () => {
    if (orbState === 'idle') {
      startListening();
    } else if (orbState === 'listening') {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
        return;
      }
      recognitionRef.current?.stop();
      setOrbState('idle');
    } else if (orbState === 'thinking') {
      abortRef.current?.abort();
      setOrbState('idle');
    } else if (orbState === 'speaking') {
      stopAudio();
      startListening();
    }
  };

  // Preferred: on-device Porcupine wake word (needs VITE_PICOVOICE_ACCESS_KEY).
  const { porcupineActive } = useWakeWord({
    enabled: settings.wake_word_enabled,
    onDetected: () => {
      toast.info('Wake word detected');
      startListening();
    },
  });

  // Fallback: Web Speech API continuous listener ("Hey Sakha")
  useEffect(() => {
    if (!settings.wake_word_enabled || porcupineActive) return;
    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRecognition) return;
    let active = true;
    const rec = new SpeechRecognition() as {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: (ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      const idx = ev.results.length - 1;
      const text = (ev.results[idx]?.[0]?.transcript || '').toLowerCase();
      if (WAKE_RE.test(text)) {
        const after = text.split(WAKE_RE).pop()?.trim();
        if (after && after.length > 3) {
          sendVoiceCommand(after);
        } else {
          startListening();
        }
      }
    };
    rec.onend = () => {
      if (active && settings.wake_word_enabled) {
        try {
          rec.start();
        } catch {
          // Ignore restart race
        }
      }
    };
    try {
      rec.start();
    } catch {
      // Ignore permission errors
    }
    return () => {
      active = false;
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    };
  }, [settings.wake_word_enabled, porcupineActive, sendVoiceCommand, startListening]);

  useEffect(() => {
    return () => {
      stopAudio();
      abortRef.current?.abort();
      recognitionRef.current?.stop();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    };
  }, [stopAudio]);

  const statusLabel =
    orbState === 'idle'
      ? 'Tap the orb or speak to start'
      : orbState === 'listening'
        ? opts.serverStt || recorderRef.current
          ? 'Recording… tap to finish'
          : 'Listening…'
        : orbState === 'thinking'
          ? transcribing
            ? 'Transcribing…'
            : 'Thinking…'
          : 'Speaking… (tap orb to interrupt)';

  return (
    <div className="relative h-full w-full flex flex-col justify-between bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec] px-4 sm:px-8 py-5 overflow-hidden">
      {/* Top controls */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={settings.wake_word_enabled}
            onClick={() => {
              const next = !settings.wake_word_enabled;
              updateSettings({ wake_word_enabled: next });
              toast.info(
                next
                  ? picovoiceKey
                    ? 'Wake word enabled (Picovoice — still responds to “Jarvis” until a custom Sakha model is added).'
                    : 'Wake word “Hey Sakha” enabled (Web Speech).'
                  : 'Wake word disabled.'
              );
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-medium border ${
              settings.wake_word_enabled
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-black/10 dark:border-white/15 text-[#676767] dark:text-[#9b9b9b]'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>Hey Sakha: {settings.wake_word_enabled ? 'On' : 'Off'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setOptsOpen((v) => !v)}
              aria-label="Voice options"
              aria-expanded={optsOpen}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border ${
                optsOpen || opts.serverStt || opts.serverTts || opts.nonStream
                  ? 'border-accent text-accent'
                  : 'border-black/10 dark:border-white/15 text-[#676767] dark:text-[#9b9b9b]'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Options</span>
            </button>
            {optsOpen && (
              <div className="absolute right-0 top-10 w-72 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-2 z-30 shadow-lg">
                {(Object.keys(OPT_LABELS) as VoiceOpt[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="switch"
                    aria-checked={opts[k]}
                    onClick={() => toggleOpt(k)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <span>
                      <span className="block text-sm font-medium">{OPT_LABELS[k].label}</span>
                      <span className="block text-[11px] text-[#676767] dark:text-[#9b9b9b]">{OPT_LABELS[k].hint}</span>
                    </span>
                    <span
                      className={`shrink-0 w-8 h-5 rounded-full p-0.5 transition-colors ${opts[k] ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'}`}
                    >
                      <span className={`block w-4 h-4 rounded-full bg-white transition-transform ${opts[k] ? 'translate-x-3' : ''}`} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setHideVoiceTranscript(!hideVoiceTranscript)}
            aria-label={hideVoiceTranscript ? 'Show transcript' : 'Hide transcript'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border border-black/10 dark:border-white/15 text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
          >
            {hideVoiceTranscript ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">
              {hideVoiceTranscript ? 'Show transcript' : 'Hide transcript'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            aria-label="Recent voice interactions"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border ${
              historyOpen
                ? 'border-accent text-accent'
                : 'border-black/10 dark:border-white/15 text-[#676767] dark:text-[#9b9b9b]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Recent</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/chat')}
            aria-label="Close voice mode"
            className="p-2 rounded-full border border-black/10 dark:border-white/15 text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Center Orb + Waveform + Transcript */}
      <div className="flex-1 flex flex-col items-center justify-center gap-6 min-h-0">
        <VoiceOrb state={orbState} size={236} onClick={handleOrbTap} />

        {/* Live waveform bars */}
        <div className="flex items-center justify-center gap-1 h-12" aria-hidden="true">
          {waveBars.map((h, i) => (
            <span
              key={i}
              style={{ height: `${Math.max(6, Math.min(44, h * 0.65))}px` }}
              className={`w-1 rounded-full transition-[height] duration-100 ${
                orbState === 'speaking'
                  ? 'bg-emerald-500'
                  : orbState === 'thinking'
                    ? 'bg-amber-500'
                    : orbState === 'listening'
                      ? 'bg-[#0d0d0d] dark:bg-white'
                      : 'bg-accent/50'
              }`}
            />
          ))}
        </div>

        <p className="text-sm font-medium text-[#676767] dark:text-[#9b9b9b]">{statusLabel}</p>

        {!hideVoiceTranscript && (liveUserText || liveAssistantText) && (
          <div className="max-w-xl w-full text-center space-y-2 px-4">
            {liveUserText && (
              <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">“{liveUserText}”</p>
            )}
            {liveAssistantText && (
              <p className="text-base text-[#0d0d0d] dark:text-[#ececec] leading-relaxed">
                {liveAssistantText}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls: Big Mic/Stop + quick text-to-voice command fallback */}
      <div className="flex flex-col items-center gap-4 pb-2">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={handleOrbTap}
            aria-label={orbState === 'idle' ? 'Start listening' : 'Stop voice session'}
            className={`w-16 h-16 rounded-full flex items-center justify-center text-white ${
              orbState === 'idle'
                ? 'bg-accent hover:bg-accent-hover'
                : 'bg-red-600 hover:bg-red-500'
            }`}
          >
            {orbState === 'idle' ? (
              <Mic className="w-7 h-7" />
            ) : (
              <Square className="w-6 h-6 fill-current" />
            )}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!manualInput.trim()) return;
            sendVoiceCommand(manualInput);
            setManualInput('');
          }}
          className="w-full max-w-md flex items-center gap-2 rounded-full bg-[#f4f4f4] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 pl-4 pr-1.5 py-1.5"
        >
          <input
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Or type a voice prompt to test…"
            className="flex-1 bg-transparent text-xs text-[#0d0d0d] dark:text-[#ececec] placeholder:text-[#676767] dark:placeholder:text-[#9b9b9b] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!manualInput.trim()}
            aria-label="Send voice prompt"
            className="w-7 h-7 rounded-full bg-accent text-white flex items-center justify-center disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>

      {/* Recent Voice Interactions Slide-over */}
      {historyOpen && (
        <aside className="absolute right-0 top-0 bottom-0 w-80 max-w-full bg-white dark:bg-[#212121] border-l border-black/10 dark:border-white/10 p-5 flex flex-col z-20 shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold">Recent voice interactions</h2>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              aria-label="Close history"
              className="p-1 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3">
            {interactions.length === 0 ? (
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b] text-center py-8">
                No recent voice turns yet.
              </p>
            ) : (
              interactions.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/5 dark:border-white/10 space-y-2"
                >
                  <p className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                    You: “{item.userText}”
                  </p>
                  <p className="text-xs text-[#0d0d0d] dark:text-[#ececec] leading-relaxed">
                    {item.assistantText}
                  </p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                      {formatRelativeTime(item.timestamp)}
                    </span>
                    <button
                      type="button"
                      onClick={() => speakReply(item.assistantText)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <Play className="w-3 h-3" />
                      <span>Replay</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
