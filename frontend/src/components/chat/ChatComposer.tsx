import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AudioLines,
  ArrowUp,
  Bot,
  Camera,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Smile,
  Mic,
  MicOff,
  Monitor,
  Paperclip,
  Plus,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PERSONALITIES, useAppContext } from '../../hooks/useAppContext';
import type { ChatAttachment, Personality } from '../../types';
import { setSentimentEnabled, useSentimentEnabled } from '../extras/Sentiment';
import { transcribeAudio } from '../../lib/apiChatExtras';

interface ChatComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (attachments: ChatAttachment[]) => void;
  isStreaming: boolean;
  onStopStream: () => void;
  placeholder?: string;
  isNewChat?: boolean;
}

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  isStreaming,
  onStopStream,
  placeholder = 'Ask anything',
  isNewChat = false,
}: ChatComposerProps) {
  const navigate = useNavigate();
  const { settings, updateSettings, setQuickResearchOpen, setQuickTaskOpen } = useAppContext();

  const [plusOpen, setPlusOpen] = useState(false);
  const [personalityOpen, setPersonalityOpen] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const sentimentOn = useSentimentEnabled();
  const recorderRef = useRef<MediaRecorder | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const personalityMenuRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // Auto-grow textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  // Close popovers on outside click / Esc
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setPlusOpen(false);
      }
      if (personalityMenuRef.current && !personalityMenuRef.current.contains(e.target as Node)) {
        setPersonalityOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlusOpen(false);
        setPersonalityOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const handleFiles = (files: FileList | null, type: 'image' | 'file') => {
    if (!files || files.length === 0) return;
    const next: ChatAttachment[] = Array.from(files).map((f) => ({
      id: 'att_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: f.name,
      type,
      url: URL.createObjectURL(f),
      size: f.size,
    }));
    setAttachments((prev) => [...prev, ...next]);
    setPlusOpen(false);
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  // Fallback dictation: record with MediaRecorder, transcribe on the server.
  const serverDictation = async () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
      return;
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.info('Dictation is unavailable in this browser. Try Voice mode.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setListening(false);
        if (!chunks.length) return;
        setTranscribing(true);
        try {
          const text = await transcribeAudio(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
          if (text) onChange(value ? `${value} ${text}` : text);
          else toast.info('No speech detected.');
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      toast.error('Microphone permission denied or unavailable.');
    }
  };

  const toggleDictation = () => {
    if (listening && recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const SpeechRecognition =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      void serverDictation();
      return;
    }

    try {
      const rec = new SpeechRecognition() as {
        continuous: boolean;
        interimResults: boolean;
        lang: string;
        onresult: (ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          onChange(value ? `${value} ${transcript}` : transcript);
        }
      };
      rec.onerror = () => {
        setListening(false);
        toast.error('Microphone permission denied or unavailable.');
      };
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      toast.error('Unable to start dictation.');
    }
  };

  const canSend = value.trim().length > 0 || attachments.length > 0;

  const triggerSend = () => {
    if (!canSend || isStreaming) return;
    onSubmit(attachments);
    setAttachments([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      triggerSend();
    }
  };

  const handlePersonalitySelect = (p: Personality) => {
    updateSettings({ personality: p });
    setPersonalityOpen(false);
    toast.success(`Personality set to ${p}`);
  };

  const popoverPosition = isNewChat ? 'top-12' : 'bottom-12';
  const personalityPosition = isNewChat ? 'top-11' : 'bottom-11';

  return (
    <div className="w-full max-w-3xl mx-auto">
      {/* Hidden file inputs */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files, 'image')}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files, 'file')}
      />

      {/* Image / file attachment previews */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2.5 px-2">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="group relative flex items-center gap-2 rounded-2xl bg-white shadow-sm dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-1.5 pr-2.5"
            >
              {att.type === 'image' ? (
                <img
                  src={att.url}
                  alt={att.name}
                  className="w-10 h-10 rounded-xl object-cover"
                />
              ) : (
                <div className="w-10 h-10 rounded-xl bg-black/5 dark:bg-white/10 flex items-center justify-center">
                  <FileText className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                </div>
              )}
              <span className="text-xs max-w-[140px] truncate">{att.name}</span>
              <button
                type="button"
                onClick={() => removeAttachment(att.id)}
                aria-label={`Remove ${att.name}`}
                className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/15"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Signature ChatGPT pill composer */}
      <div className="relative rounded-3xl bg-white shadow-sm dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 px-3 py-2.5">
        <div className="flex items-end gap-2">
          {/* "+" Popover Menu (opens downward on new chat, upward on existing chat) */}
          <div className="relative shrink-0" ref={plusMenuRef}>
            <button
              type="button"
              onClick={() => setPlusOpen((v) => !v)}
              aria-label="Add attachment or open tool"
              aria-expanded={plusOpen}
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#0d0d0d] dark:text-[#ececec] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <Plus className="w-5 h-5" />
            </button>

            {plusOpen && (
              <div
                role="menu"
                className={`absolute ${popoverPosition} left-0 w-64 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-1.5 z-40 shadow-lg`}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => imageInputRef.current?.click()}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <ImageIcon className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span>Attach image</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Paperclip className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span>Upload file</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    navigate('/vision');
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Camera className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span>Camera capture</span>
                </button>
                <div className="my-1 border-t border-black/10 dark:border-white/10" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    setQuickResearchOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Search className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span>Research a person or company</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    setQuickTaskOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Bot className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span>Launch background agent</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusOpen(false);
                    navigate('/computer');
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Monitor className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span>Computer use</span>
                </button>
                <div className="my-1 border-t border-black/10 dark:border-white/10" />
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={sentimentOn}
                  onClick={() => setSentimentEnabled(!sentimentOn)}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Smile className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                  <span className="flex-1">Show message sentiment</span>
                  <span className={`text-xs ${sentimentOn ? 'text-accent' : 'text-[#676767] dark:text-[#9b9b9b]'}`}>
                    {sentimentOn ? 'On' : 'Off'}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Auto-growing textarea */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Message JARVIS"
            className="flex-1 resize-none bg-transparent py-1.5 text-[15px] leading-6 text-[#0d0d0d] dark:text-[#ececec] placeholder:text-[#676767] dark:placeholder:text-[#9b9b9b] focus:outline-none max-h-44"
          />

          {/* Right cluster: Personality chip (left of mic), Mic dictation, Send / Voice button */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative" ref={personalityMenuRef}>
              <button
                type="button"
                onClick={() => setPersonalityOpen((v) => !v)}
                aria-label={`Personality: ${settings.personality}`}
                aria-expanded={personalityOpen}
                className="flex items-center gap-1.5 h-9 px-3 rounded-full text-xs font-medium text-[#404040] dark:text-[#d4d4d4] bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-accent" />
                <span className="hidden sm:inline">{settings.personality}</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {personalityOpen && (
                <div
                  role="menu"
                  className={`absolute ${personalityPosition} right-0 w-44 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-1.5 z-40 shadow-lg`}
                >
                  {PERSONALITIES.map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="menuitemradio"
                      aria-checked={settings.personality === p}
                      onClick={() => handlePersonalitySelect(p)}
                      className={`w-full flex items-center justify-between px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10 ${
                        settings.personality === p ? 'font-medium text-accent' : ''
                      }`}
                    >
                      <span>{p}</span>
                      {settings.personality === p && (
                        <span className="text-xs text-accent">Active</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleDictation}
              aria-label={listening ? 'Stop dictation' : 'Dictate message'}
              disabled={transcribing}
              title={transcribing ? 'Transcribing...' : undefined}
              className={`w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-50 ${
                listening
                  ? 'bg-red-500/15 text-red-500'
                  : 'text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#0d0d0d] dark:hover:text-[#ececec]'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStream}
                aria-label="Stop generating"
                className="w-9 h-9 rounded-full flex items-center justify-center bg-[#0d0d0d] dark:bg-[#ececec] text-white dark:text-[#0d0d0d] hover:opacity-90"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : canSend ? (
              <button
                type="button"
                onClick={triggerSend}
                aria-label="Send message"
                className="w-9 h-9 rounded-full flex items-center justify-center bg-accent hover:bg-accent-hover text-white"
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/voice')}
                aria-label="Open voice mode"
                title="Voice mode"
                className="w-9 h-9 rounded-full flex items-center justify-center bg-accent hover:bg-accent-hover text-white"
              >
                <AudioLines className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
