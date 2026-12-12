import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BookmarkPlus,
  Brain,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Mail,
  MoreHorizontal,
  RefreshCw,
  Search,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  X,
  Download,
  NotebookPen,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../hooks/useAppContext';
import { api, ApiError } from '../lib/api';
import { getToolMeta } from '../lib/tools';
import type {
  CalendarEvent,
  ChatAttachment,
  ChatMessage,
  DriveFile,
  GmailMessage,
  ToolConfirmationRequest,
} from '../types';
import { ChatComposer } from '../components/chat/ChatComposer';
import { MarkdownRenderer } from '../components/chat/MarkdownRenderer';
import { OpenAllLinks } from '../components/chat/OpenAllLinks';
import { ToolConfirmModal } from '../components/chat/ToolConfirmModal';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { formatDateTime } from '../lib/utils';
import { SentimentChip, useSentimentEnabled } from '../components/extras/Sentiment';

const SUGGESTIONS = [
  {
    icon: Search,
    label: 'Research a person or company',
    prompt: 'Research this person or company and prepare a concise dossier: ',
  },
  {
    icon: Calendar,
    label: 'Check my schedule and email',
    prompt: "What's on my calendar today?",
  },
  {
    icon: Camera,
    label: 'Identify someone with the camera',
    route: '/vision',
  },
];

async function attachmentsToWire(
  attachments: ChatAttachment[]
): Promise<{ name: string; mime_type: string; data_url: string }[]> {
  const MAX_BYTES = 5 * 1024 * 1024;
  const out: { name: string; mime_type: string; data_url: string }[] = [];
  for (const att of attachments) {
    if (att.type !== 'image') continue;
    try {
      const blob = await (await fetch(att.url)).blob();
      if (blob.size > MAX_BYTES) continue;
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      out.push({ name: att.name, mime_type: blob.type || 'image/jpeg', data_url: dataUrl });
    } catch {
      // Skip attachments that cannot be read
    }
  }
  return out;
}

export function ChatPage() {
  const { id } = useParams<{ id?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    user,
    threads,
    createThread,
    bindThreadConversationId,
    appendMessage,
    updateMessage,
    clearThreadMessages,
    refreshMemoryCount,
    refreshBadges,
    refreshGoogleStatus,
    settings,
    updateSettings,
    wearableMode,
    temporaryChat,
    contextDrawerOpen,
    setContextDrawerOpen,
    googleStatus,
    bannerDismissed,
    dismissBanner,
    openSettingsModal,
    pendingChatPrompt,
    setPendingChatPrompt,
  } = useAppContext();

  const [input, setInput] = useState('');
  const [tempMessages, setTempMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [errorPrompt, setErrorPrompt] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [toolDataPreview, setToolDataPreview] = useState<{
    tool: string;
    gmail?: GmailMessage[];
    calendar?: CalendarEvent[];
    drive?: DriveFile[];
  } | null>(null);
  const sentimentOn = useSentimentEnabled();
  const [pendingConfirm, setPendingConfirm] = useState<ToolConfirmationRequest | null>(null);
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeThread = id
    ? threads.find((t) => t.id === id || t.conversation_id === id) || null
    : null;
  const messages = temporaryChat ? tempMessages : activeThread?.messages || [];

  // Handle OAuth redirect return (?google=connected or ?spotify=connected)
  useEffect(() => {
    const googleParam = searchParams.get('google');
    const spotifyParam = searchParams.get('spotify');
    if (googleParam || spotifyParam) {
      openSettingsModal('integrations');
      if (googleParam) {
        refreshGoogleStatus();
        if (googleParam === 'connected') toast.success('Google Workspace connected.');
        else toast.error(`Google connection status: ${googleParam}`);
      }
      if (spotifyParam) {
        if (spotifyParam === 'connected') toast.success('Spotify connected.');
        else toast.error(`Spotify connection status: ${spotifyParam}`);
      }
      const next = new URLSearchParams(searchParams);
      next.delete('google');
      next.delete('spotify');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, openSettingsModal, refreshGoogleStatus]);

  // Consume prompt passed from Research ("Ask JARVIS about this")
  useEffect(() => {
    if (pendingChatPrompt) {
      setInput(pendingChatPrompt);
      setPendingChatPrompt(null);
    }
  }, [pendingChatPrompt, setPendingChatPrompt]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isStreaming]);

  /**
   * A chat turn can hand a long job to the background agent. Poll it and, when it
   * finishes, post the result into the same conversation as a normal assistant message.
   */
  const watchBackgroundTask = (taskId: string, threadId: string | undefined, temp: boolean) => {
    const startedAt = Date.now();
    const deliver = (content: string, failed: boolean) => {
      const msg: ChatMessage = {
        id: `bg_${taskId}`,
        role: 'assistant',
        content,
        createdAt: new Date().toISOString(),
        tool_used: 'start_background_task',
        intent: 'background_agent',
        error: failed || undefined,
      };
      if (temp) setTempMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      else if (threadId) appendMessage(threadId, msg);
      toast.success(failed ? 'Background task ended.' : 'Background task finished.');
      void refreshBadges();
    };
    const tick = async () => {
      if (Date.now() - startedAt > 15 * 60_000) return;
      try {
        const task = await api.getTask(taskId);
        if (task.status === 'done') {
          deliver(task.final_answer || 'The background task finished without an answer.', false);
          return;
        }
        if (task.status === 'failed' || task.status === 'cancelled') {
          deliver(
            task.status === 'cancelled'
              ? 'The background task was cancelled.'
              : `The background task could not be completed${task.error ? `: ${task.error}` : '.'}`,
            true
          );
          return;
        }
      } catch (err) {
        // Task gone (server restarted) - stop quietly; otherwise retry on the next tick.
        if (err instanceof ApiError && err.status === 404) return;
      }
      setTimeout(tick, 3000);
    };
    setTimeout(tick, 3000);
  };

  const sendMessage = async (textToSend: string, attachments: ChatAttachment[] = []) => {
    const clean = textToSend.trim();
    if (!clean && attachments.length === 0) return;

    setErrorPrompt(null);
    let targetThreadId = activeThread?.id;
    let currentConversationId = activeThread?.conversation_id;

    if (!temporaryChat && !targetThreadId) {
      const created = createThread(clean.slice(0, 46) || 'New chat');
      targetThreadId = created.id;
      navigate(`/c/${created.id}`, { replace: true });
    }

    const userMsg: ChatMessage = {
      id: 'u_' + Date.now().toString(36),
      role: 'user',
      content: clean || 'Analyze attached media',
      createdAt: new Date().toISOString(),
      attachments: attachments.length > 0 ? attachments : undefined,
    };

    const assistantId = 'a_' + Date.now().toString(36) + '_s';
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };

    if (temporaryChat) {
      setTempMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    } else if (targetThreadId) {
      appendMessage(targetThreadId, userMsg);
      appendMessage(targetThreadId, assistantPlaceholder);
    }

    setInput('');
    setIsStreaming(true);
    setStreamingMsgId(assistantId);
    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = '';
    let resolvedThreadId = targetThreadId;

    try {
      const wireAttachments = await attachmentsToWire(attachments);
      await api.streamChat(
        {
          message: userMsg.content,
          wearable_mode: wearableMode,
          attachments: wireAttachments.length > 0 ? wireAttachments : undefined,
          conversation_id: temporaryChat ? undefined : currentConversationId,
          personality: settings.personality,
          signal: controller.signal,
        },
        (ev) => {
          if (ev.token) {
            accumulated += ev.token;
            if (temporaryChat) {
              setTempMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, content: accumulated } : m))
              );
            } else if (resolvedThreadId) {
              updateMessage(resolvedThreadId, assistantId, (m) => ({
                ...m,
                content: accumulated,
              }));
            }
          }

          if (ev.confirm && ev.action_id && ev.tool) {
            const placeholderText = 'I need your confirmation before proceeding.';
            accumulated = placeholderText;
            if (temporaryChat) {
              setTempMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: placeholderText, awaitingConfirmation: true }
                    : m
                )
              );
            } else if (resolvedThreadId) {
              updateMessage(resolvedThreadId, assistantId, (m) => ({
                ...m,
                content: placeholderText,
                awaitingConfirmation: true,
              }));
            }
            setPendingConfirm({
              action_id: ev.action_id,
              tool: ev.tool,
              description: ev.description || 'Confirm action execution.',
              messageId: assistantId,
              threadId: resolvedThreadId,
            });
          }

          if (ev.done) {
            if (!temporaryChat && ev.conversation_id && resolvedThreadId) {
              const prevId = resolvedThreadId;
              if (ev.conversation_id !== currentConversationId) {
                currentConversationId = ev.conversation_id;
                bindThreadConversationId(prevId, ev.conversation_id);
                resolvedThreadId = ev.conversation_id;
                navigate(`/c/${ev.conversation_id}`, { replace: true });
                setPendingConfirm((prev) =>
                  prev && prev.threadId === prevId
                    ? { ...prev, threadId: ev.conversation_id }
                    : prev
                );
              }
            }

            if (temporaryChat) {
              setTempMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        intent: ev.intent,
                        tool_used: ev.tool_used,
                        memory_recalled: ev.memory_recalled,
                      }
                    : m
                )
              );
            } else if (resolvedThreadId) {
              updateMessage(resolvedThreadId, assistantId, (m) => ({
                ...m,
                intent: ev.intent,
                tool_used: ev.tool_used,
                memory_recalled: ev.memory_recalled,
              }));
            }

            if (ev.background_task_id) {
              watchBackgroundTask(ev.background_task_id, resolvedThreadId, temporaryChat);
            }
            // A tool may have created a reminder / task / note: update the sidebar counts now
            // instead of waiting for the next poll.
            if (ev.tool_used || ev.background_task_id) void refreshBadges();

            if (settings.speak_replies && accumulated) {
              speakText(accumulated);
            }

            // Poll /api/memories 3s after each completed turn to detect auto-saved memories
            setTimeout(() => {
              refreshMemoryCount(true);
            }, 3000);
          }
        }
      );
    } catch {
      setErrorPrompt(userMsg.content);
      if (temporaryChat) {
        setTempMessages((prev) => prev.filter((m) => m.id !== assistantId));
      } else if (resolvedThreadId) {
        updateMessage(resolvedThreadId, assistantId, (m) => ({
          ...m,
          content: 'Apologies, Sir. Communication disruption.',
          error: true,
        }));
      }
    } finally {
      setIsStreaming(false);
      setStreamingMsgId(null);
      abortRef.current = null;
    }
  };

  const handleStopStream = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setStreamingMsgId(null);
  };

  const handleConfirmDecision = async (confirmed: boolean) => {
    if (!pendingConfirm) return;
    setConfirmSubmitting(true);
    const targetMsgId = pendingConfirm.messageId;
    const targetThreadId = pendingConfirm.threadId || activeThread?.id;

    const replacePlaceholder = (content: string, toolUsed?: string) => {
      if (temporaryChat) {
        setTempMessages((prev) => {
          if (targetMsgId && prev.some((m) => m.id === targetMsgId)) {
            return prev.map((m) =>
              m.id === targetMsgId
                ? { ...m, content, tool_used: toolUsed || m.tool_used, awaitingConfirmation: false }
                : m
            );
          }
          return [
            ...prev,
            {
              id: 'cf_' + Date.now().toString(36),
              role: 'assistant',
              content,
              createdAt: new Date().toISOString(),
              tool_used: toolUsed,
            },
          ];
        });
      } else if (targetThreadId) {
        if (targetMsgId) {
          updateMessage(targetThreadId, targetMsgId, (m) => ({
            ...m,
            content,
            tool_used: toolUsed || m.tool_used,
            awaitingConfirmation: false,
          }));
        } else {
          appendMessage(targetThreadId, {
            id: 'cf_' + Date.now().toString(36),
            role: 'assistant',
            content,
            createdAt: new Date().toISOString(),
            tool_used: toolUsed,
          });
        }
      }
    };

    try {
      const res = await api.confirmTool(pendingConfirm.action_id, confirmed);
      const replyText = res.response || (confirmed ? 'Action completed.' : 'Action cancelled.');
      replacePlaceholder(replyText, res.tool_used || pendingConfirm.tool);
      toast[confirmed ? 'success' : 'info'](
        confirmed ? `Executed ${pendingConfirm.tool}` : 'Action cancelled.'
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        const expiredMsg = 'This request already expired or was handled.';
        replacePlaceholder(expiredMsg, pendingConfirm.tool);
        toast.error(expiredMsg);
      } else {
        toast.error('Failed to transmit confirmation decision.');
      }
    } finally {
      setConfirmSubmitting(false);
      setPendingConfirm(null);
    }
  };

  const speakText = async (text: string) => {
    const truncated = text.replace(/[#*`_]/g, '').slice(0, 300);
    try {
      const audioBlob = await api.synthesizeTts(truncated, settings.tts_voice);
      if (audioBlob) {
        const url = URL.createObjectURL(audioBlob);
        const audio = new Audio(url);
        audio.play();
        return;
      }
    } catch {
      // Fallback to SpeechSynthesis
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(truncated);
      window.speechSynthesis.speak(u);
    }
  };

  const handleSaveToMemory = async (msg: ChatMessage) => {
    try {
      const saved = await api.storeMemory({
        title: activeThread?.title || 'Saved from Chat',
        content: msg.content.slice(0, 500),
        category: 'Personal',
        importance: 'Medium',
        tags: ['chat'],
      });
      await refreshMemoryCount(false);
      toast.success(`Saved to memory: ${saved.title}`);
    } catch {
      toast.error('Unable to save memory.');
    }
  };

  const handleSaveToNote = async (msg: ChatMessage) => {
    try {
      const first = msg.content.replace(/[#*`_]/g, '').split('\n').find((l) => l.trim()) || 'Chat note';
      await api.createNote({
        title: first.trim().slice(0, 60),
        content: msg.content,
        tags: ['chat'],
      });
      toast.success('Saved to Notes');
    } catch {
      toast.error('Unable to save note.');
    }
  };

  const handleExportChat = () => {
    if (messages.length === 0) {
      toast.info('Nothing to export yet.');
      return;
    }
    const title = activeThread?.title || 'JARVIS conversation';
    const body = messages
      .map((m) => `**${m.role === 'user' ? 'You' : 'JARVIS'}**\n\n${m.content}`)
      .join('\n\n---\n\n');
    const blob = new Blob([`# ${title}\n\n${body}\n`], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^\w-]+/g, '_').slice(0, 50) || 'chat'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = (msg: ChatMessage) => {
    navigator.clipboard.writeText(msg.content).then(() => {
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1600);
    });
  };

  const handleFeedback = (msgId: string, dir: 'up' | 'down') => {
    if (temporaryChat) {
      setTempMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, feedback: m.feedback === dir ? null : dir } : m))
      );
    } else if (activeThread) {
      updateMessage(activeThread.id, msgId, (m) => ({
        ...m,
        feedback: m.feedback === dir ? null : dir,
      }));
    }
  };

  const handleRegenerate = (index: number) => {
    const prevUser = [...messages.slice(0, index)].reverse().find((m) => m.role === 'user');
    if (prevUser) {
      sendMessage(prevUser.content);
    }
  };

  const toggleToolDetail = async (msgId: string, toolName: string) => {
    const nextOpen = !expandedTools[msgId];
    setExpandedTools((prev) => ({ ...prev, [msgId]: nextOpen }));
    if (nextOpen) {
      try {
        if (toolName.includes('gmail')) {
          const gmail = await api.getGmailMessages();
          setToolDataPreview({ tool: toolName, gmail });
        } else if (toolName.includes('calendar')) {
          const calendar = await api.getCalendarEvents();
          setToolDataPreview({ tool: toolName, calendar });
        } else if (toolName.includes('drive')) {
          const drive = await api.getDriveFiles();
          setToolDataPreview({ tool: toolName, drive });
        }
      } catch {
        // Ignore tool preview failure
      }
    }
  };

  const handleClearHistory = () => {
    if (temporaryChat) {
      setTempMessages([]);
    } else if (activeThread) {
      clearThreadMessages(activeThread.id);
    }
    setClearConfirmOpen(false);
    setChatMenuOpen(false);
    toast.success('Conversation history cleared.');
  };

  const isEmpty = messages.length === 0;
  const greetingName = user?.display_name || user?.username || 'there';

  return (
    <div className="relative flex h-full min-h-0">
      {/* Main chat column */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Sub-toolbar for active chat actions (menu) */}
        {!isEmpty && (
          <div className="flex items-center justify-between px-4 sm:px-6 py-2 border-b border-black/5 dark:border-white/5">
            <div className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
              {temporaryChat ? 'Temporary chat — not saved to history' : activeThread?.title || 'Chat'}
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() => setChatMenuOpen((v) => !v)}
                aria-label="Conversation options"
                className="p-1.5 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              {chatMenuOpen && (
                <div className="absolute right-0 mt-1 w-48 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-1.5 z-30 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setContextDrawerOpen(!contextDrawerOpen);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Brain className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                    <span>{contextDrawerOpen ? 'Hide context' : 'Show context'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChatMenuOpen(false);
                      handleExportChat();
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Download className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                    <span>Export chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setClearConfirmOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Clear history</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Empty Home State (exact ChatGPT layout; '+' menu opens downward) */}
        {isEmpty ? (
          <div className="flex-1 flex flex-col items-center justify-center px-4 pb-10">
            <div className="w-full max-w-3xl flex flex-col items-center">
              <h1 className="text-3xl sm:text-5xl font-medium tracking-tight text-center text-[#0d0d0d] dark:text-[#ececec] mb-7 text-balance">
                Good to see you, {greetingName}.
              </h1>

              {temporaryChat && (
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b] mb-4">
                  Temporary chat is active. Messages won’t appear in history or update memory.
                </p>
              )}

              <ChatComposer
                value={input}
                onChange={setInput}
                onSubmit={(atts) => sendMessage(input, atts)}
                isStreaming={isStreaming}
                onStopStream={handleStopStream}
                isNewChat
              />

              {/* 3 suggestion rows beneath composer (icon + text, no borders) */}
              <div className="mt-6 w-full max-w-xl flex flex-col divide-y divide-black/5 dark:divide-white/5">
                {SUGGESTIONS.map((s) => {
                  const Icon = s.icon;
                  return (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => {
                        if (s.route) navigate(s.route);
                        else if (s.prompt) sendMessage(s.prompt);
                      }}
                      className="flex items-center gap-3.5 py-3 px-3 rounded-xl text-left text-sm text-[#404040] dark:text-[#c9c9c9] hover:bg-black/5 dark:hover:bg-[#2a2a2a] transition-colors"
                    >
                      <Icon className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b] shrink-0" />
                      <span>{s.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Dismissible bottom contextual nudge banner */}
              {!googleStatus.connected && !bannerDismissed && (
                <div className="mt-10 w-full max-w-xl rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 px-4 py-3.5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                      <Mail className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#0d0d0d] dark:text-[#ececec] truncate">
                        Connect Google Workspace
                      </p>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                        Let JARVIS read your mail, calendar, Drive, and contacts.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openSettingsModal('integrations')}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
                    >
                      Connect
                    </button>
                    <button
                      type="button"
                      onClick={dismissBanner}
                      aria-label="Dismiss banner"
                      className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/10 dark:hover:bg-white/10"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Scrollable message thread */}
            <div className="flex-1 overflow-y-auto px-4 py-6">
              <div className="max-w-3xl mx-auto space-y-6">
                {messages.map((msg, idx) => {
                  const isUser = msg.role === 'user';
                  const isCurrentlyStreaming = isStreaming && streamingMsgId === msg.id;

                  if (isUser) {
                    return (
                      <div key={msg.id} className="flex flex-col items-end gap-2">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap justify-end gap-2">
                            {msg.attachments.map((a) =>
                              a.type === 'image' ? (
                                <img
                                  key={a.id}
                                  src={a.url}
                                  alt={a.name}
                                  className="w-40 h-28 object-cover rounded-2xl border border-black/10 dark:border-white/10"
                                />
                              ) : (
                                <span
                                  key={a.id}
                                  className="text-xs px-3 py-1.5 rounded-xl bg-[#f4f4f4] dark:bg-[#2f2f2f]"
                                >
                                  {a.name}
                                </span>
                              )
                            )}
                          </div>
                        )}
                        <div className="max-w-[82%] rounded-3xl px-4 py-2.5 text-[15px] leading-relaxed bg-[#f4f4f4] dark:bg-[#2f2f2f] text-[#0d0d0d] dark:text-[#ececec] whitespace-pre-wrap">
                          {msg.content}
                        </div>
                        {sentimentOn && msg.content.trim() && <SentimentChip text={msg.content} />}
                      </div>
                    );
                  }

                  const toolMeta = msg.tool_used ? getToolMeta(msg.tool_used) : null;
                  const ToolIcon = toolMeta?.icon;

                  return (
                    <div key={msg.id} className="group flex flex-col gap-2">
                      {/* Memory recalled inline indicator */}
                      {msg.memory_recalled && (
                        <div className="flex items-center gap-1.5 text-xs text-[#676767] dark:text-[#9b9b9b]">
                          <Brain className="w-3.5 h-3.5 text-accent" />
                          <span>Memory recalled</span>
                        </div>
                      )}

                      {/* Assistant message body */}
                      <div className="text-[#0d0d0d] dark:text-[#ececec]">
                        {msg.error ? (
                          <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 flex items-center justify-between gap-4">
                            <span className="text-sm text-red-600 dark:text-red-300">
                              {msg.content}
                            </span>
                            {errorPrompt && (
                              <button
                                type="button"
                                onClick={() => sendMessage(errorPrompt)}
                                className="px-3 py-1.5 text-xs font-medium rounded-full bg-red-600 text-white hover:bg-red-500 whitespace-nowrap"
                              >
                                Retry
                              </button>
                            )}
                          </div>
                        ) : msg.awaitingConfirmation ? (
                          <div className="inline-flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-700 dark:text-amber-300">
                            <span className="relative flex h-2 w-2">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
                              <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                            </span>
                            <span>Waiting for your approval to continue...</span>
                          </div>
                        ) : (
                          <>
                            <MarkdownRenderer content={msg.content} streaming={isCurrentlyStreaming} />
                            {!isCurrentlyStreaming && <OpenAllLinks content={msg.content} />}
                          </>
                        )}
                      </div>

                      {/* Collapsible "Used tool: {tool_used}" chip under assistant message */}
                      {msg.tool_used && toolMeta && ToolIcon && (
                        <div className="space-y-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => toggleToolDetail(msg.id, msg.tool_used!)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-[#f4f4f4] dark:bg-[#2a2a2a] hover:bg-[#e8e8e8] dark:hover:bg-[#333333] text-[#404040] dark:text-[#d4d4d4]"
                          >
                            <ToolIcon className="w-3.5 h-3.5 text-accent" />
                            <span>
                              Used tool: {toolMeta.label}{' '}
                              <span className="text-[#676767] dark:text-[#9b9b9b] font-mono text-[11px]">
                                ({msg.tool_used})
                              </span>
                            </span>
                            {expandedTools[msg.id] ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                          </button>

                          {expandedTools[msg.id] && (
                            <div className="rounded-xl bg-white shadow-sm dark:bg-[#1b1b1b] border border-black/10 dark:border-white/10 p-3 text-xs space-y-2">
                              <div className="flex items-center justify-between font-mono text-[#676767] dark:text-[#9b9b9b]">
                                <span>Tool: {msg.tool_used}</span>
                                <span>Category: {toolMeta.category}</span>
                              </div>
                              {toolDataPreview?.tool === msg.tool_used && toolDataPreview.gmail && (
                                <div className="space-y-1.5">
                                  {toolDataPreview.gmail.map((m) => (
                                    <div key={m.id} className="flex items-center justify-between gap-2">
                                      <span className="truncate font-medium">{m.subject}</span>
                                      <span className="text-[#676767] dark:text-[#9b9b9b] shrink-0">
                                        {m.from.split('<')[0].trim()}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {toolDataPreview?.tool === msg.tool_used && toolDataPreview.calendar && (
                                <div className="space-y-1.5">
                                  {toolDataPreview.calendar.map((e) => (
                                    <div key={e.id} className="flex items-center justify-between gap-2">
                                      <span className="truncate font-medium">{e.title}</span>
                                      <span className="text-[#676767] dark:text-[#9b9b9b] shrink-0 tabular-nums">
                                        {formatDateTime(e.start)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {toolDataPreview?.tool === msg.tool_used && toolDataPreview.drive && (
                                <div className="space-y-1.5">
                                  {toolDataPreview.drive.map((f) => (
                                    <div key={f.id} className="flex items-center justify-between gap-2">
                                      <span className="truncate font-medium">{f.name}</span>
                                      <span className="text-[#676767] dark:text-[#9b9b9b] shrink-0">
                                        {formatDateTime(f.modifiedTime)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Assistant action row */}
                      {!isCurrentlyStreaming && !msg.error && msg.content && (
                        <div className="flex items-center gap-1 text-[#676767] dark:text-[#9b9b9b]">
                          <button
                            type="button"
                            onClick={() => handleCopy(msg)}
                            aria-label="Copy message"
                            title="Copy"
                            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
                          >
                            {copiedId === msg.id ? (
                              <Check className="w-4 h-4 text-emerald-500" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => speakText(msg.content)}
                            aria-label="Speak response"
                            title="Speak (TTS)"
                            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
                          >
                            <Volume2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveToMemory(msg)}
                            aria-label="Save to memory"
                            title="Save to memory"
                            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
                          >
                            <BookmarkPlus className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveToNote(msg)}
                            aria-label="Save to notes"
                            title="Save to notes"
                            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
                          >
                            <NotebookPen className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRegenerate(idx)}
                            aria-label="Regenerate response"
                            title="Regenerate"
                            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
                          >
                            <RefreshCw className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFeedback(msg.id, 'up')}
                            aria-label="Good response"
                            title="Good response"
                            className={`p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 ${
                              msg.feedback === 'up' ? 'text-emerald-500' : ''
                            }`}
                          >
                            <ThumbsUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFeedback(msg.id, 'down')}
                            aria-label="Bad response"
                            title="Bad response"
                            className={`p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 ${
                              msg.feedback === 'down' ? 'text-red-500' : ''
                            }`}
                          >
                            <ThumbsDown className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>
            </div>

            {/* Bottom-safe pinned composer ('+' menu opens upward) */}
            <div className="px-4 pt-2 pb-4 sm:pb-5 bg-white dark:bg-[#212121]">
              <ChatComposer
                value={input}
                onChange={setInput}
                onSubmit={(atts) => sendMessage(input, atts)}
                isStreaming={isStreaming}
                onStopStream={handleStopStream}
                isNewChat={false}
              />
              <p className="mt-2 text-center text-[11px] text-[#676767] dark:text-[#9b9b9b]">
                JARVIS can make mistakes. Verify sensitive tool confirmations before approving.
              </p>
            </div>
          </>
        )}
      </div>

      {/* Collapsible Right-hand Context Drawer */}
      {contextDrawerOpen && (
        <aside className="w-72 shrink-0 border-l border-black/10 dark:border-white/10 bg-[#f9f9f9] dark:bg-[#1a1a1a] p-5 flex flex-col gap-5 overflow-y-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Context</h2>
            <button
              type="button"
              onClick={() => setContextDrawerOpen(false)}
              aria-label="Close context drawer"
              className="p-1 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="font-medium">Semantic memory</p>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Recall relevant saved context
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.semantic_memory_enabled}
                onClick={() =>
                  updateSettings({ semantic_memory_enabled: !settings.semantic_memory_enabled })
                }
                className={`w-10 h-6 rounded-full p-0.5 transition-colors ${
                  settings.semantic_memory_enabled
                    ? 'bg-accent'
                    : 'bg-black/20 dark:bg-white/20'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                    settings.semantic_memory_enabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="border-t border-black/10 dark:border-white/10 pt-4">
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Active personality</p>
              <p className="mt-1 font-medium">{settings.personality}</p>
            </div>

            <div className="border-t border-black/10 dark:border-white/10 pt-4">
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Session messages</p>
              <p className="mt-1 font-medium tabular-nums">{messages.length}</p>
            </div>

            <div className="border-t border-black/10 dark:border-white/10 pt-4">
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Wearable brevity mode</p>
              <p className="mt-1 text-xs">{wearableMode ? 'Enabled (1–2 sentences)' : 'Off'}</p>
            </div>
          </div>
        </aside>
      )}

      <ToolConfirmModal
        request={pendingConfirm}
        submitting={confirmSubmitting}
        onDecision={handleConfirmDecision}
      />

      <ConfirmDialog
        open={clearConfirmOpen}
        title="Clear conversation history?"
        description="All messages in this conversation will be permanently removed from the current session."
        confirmLabel="Clear history"
        destructive
        onConfirm={handleClearHistory}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}
