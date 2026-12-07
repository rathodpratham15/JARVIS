import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  Brain,
  CheckCircle2,
  ChevronDown,
  Ghost,
  Info,
  Menu,
  PanelLeftOpen,
  Sparkles,
  SquarePen,
} from 'lucide-react';
import { toast } from 'sonner';
import { PERSONALITIES, useAppContext } from '../../hooks/useAppContext';
import { formatRelativeTime } from '../../lib/utils';

export const MODEL_GROUPS = [
  {
    provider: 'Groq',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'llama-3.3-70b-versatile', desc: 'Ultra-low latency 70B' },
      { id: 'llama-3.1-8b-instant', label: 'llama-3.1-8b-instant', desc: 'Instant lightweight replies' },
    ],
  },
  {
    provider: 'Gemini',
    models: [
      { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro', desc: 'Deep reasoning & tools' },
      { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash', desc: 'Fast daily assistant' },
    ],
  },
  {
    provider: 'OpenAI',
    models: [
      { id: 'gpt-4o', label: 'gpt-4o', desc: 'Multimodal & general purpose' },
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini', desc: 'Compact fast assistant' },
    ],
  },
  {
    provider: 'Meta',
    models: [
      { id: 'Llama-3.3-70B-Instruct', label: 'Llama-3.3-70B-Instruct', desc: 'Open-weight flagship' },
    ],
  },
];

export function TopBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    sidebarCollapsed,
    toggleSidebar,
    setMobileMenuOpen,
    settings,
    updateSettings,
    temporaryChat,
    setTemporaryChat,
    contextDrawerOpen,
    setContextDrawerOpen,
    memoryCount,
    notifications,
    unreadCount,
    markAllNotificationsRead,
    markNotificationRead,
  } = useAppContext();

  const [modelOpen, setModelOpen] = useState(false);
  const [personalityOpen, setPersonalityOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const modelRef = useRef<HTMLDivElement>(null);
  const personalityRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (modelRef.current && !modelRef.current.contains(e.target as Node)) setModelOpen(false);
      if (personalityRef.current && !personalityRef.current.contains(e.target as Node)) {
        setPersonalityOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModelOpen(false);
        setPersonalityOpen(false);
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const activeModelId = settings.llm_model || settings.model;
  const currentModel =
    MODEL_GROUPS.flatMap((g) => g.models).find((m) => m.id === activeModelId) ||
    MODEL_GROUPS[1].models[0];

  const isChatRoute =
    location.pathname === '/' ||
    location.pathname === '/chat' ||
    location.pathname.startsWith('/chat/') ||
    location.pathname.startsWith('/c/');

  return (
    <header className="h-14 shrink-0 px-3 sm:px-4 flex items-center justify-between gap-3 bg-white dark:bg-[#212121] border-b border-transparent">
      {/* Left zone: mobile hamburger / collapsed expand + model selector + personality dropdown */}
      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          className="md:hidden p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a]"
        >
          <Menu className="w-5 h-5" />
        </button>

        {sidebarCollapsed && (
          <div className="hidden md:flex items-center gap-1">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Open sidebar (Cmd+B)"
              title="Open sidebar (Cmd+B)"
              className="p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a]"
            >
              <PanelLeftOpen className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setTemporaryChat(false);
                navigate('/chat');
              }}
              aria-label="New chat (Cmd+Shift+O)"
              title="New chat"
              className="p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a]"
            >
              <SquarePen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Model Selector Dropdown (ChatGPT style) */}
        <div className="relative" ref={modelRef}>
          <button
            type="button"
            onClick={() => setModelOpen((v) => !v)}
            aria-expanded={modelOpen}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-semibold text-[#0d0d0d] dark:text-[#ececec] hover:bg-black/5 dark:hover:bg-[#2a2a2a] whitespace-nowrap"
          >
            <span>JARVIS</span>
            <span className="font-normal text-[#676767] dark:text-[#9b9b9b] hidden sm:inline">
              {currentModel.label}
            </span>
            <ChevronDown className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
          </button>

          {modelOpen && (
            <div
              role="menu"
              className="absolute left-0 mt-1.5 w-72 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-2 z-40 shadow-xl max-h-[75vh] overflow-y-auto"
            >
              {MODEL_GROUPS.map((group) => (
                <div key={group.provider} className="mb-1.5 last:mb-0">
                  <div className="px-3.5 py-1 text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                    {group.provider}
                  </div>
                  {group.models.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={activeModelId === m.id}
                      onClick={() => {
                        updateSettings({ model: m.id, llm_model: m.id });
                        setModelOpen(false);
                        toast.success(`Switched model to ${m.label}`);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left hover:bg-black/5 dark:hover:bg-white/10 ${
                        activeModelId === m.id ? 'bg-black/5 dark:bg-white/10' : ''
                      }`}
                    >
                      <div>
                        <div className="text-sm font-medium text-[#0d0d0d] dark:text-[#ececec]">
                          {m.label}
                        </div>
                        <div className="text-xs text-[#676767] dark:text-[#9b9b9b]">{m.desc}</div>
                      </div>
                      {activeModelId === m.id && (
                        <span className="text-xs font-medium text-[#3b82f6] shrink-0">Active</span>
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Personality Dropdown (synced with composer chip) */}
        <div className="relative hidden md:block" ref={personalityRef}>
          <button
            type="button"
            onClick={() => setPersonalityOpen((v) => !v)}
            aria-expanded={personalityOpen}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a] hover:text-[#0d0d0d] dark:hover:text-[#ececec] whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#3b82f6]" />
            <span>{settings.personality}</span>
            <ChevronDown className="w-3 h-3" />
          </button>

          {personalityOpen && (
            <div
              role="menu"
              className="absolute left-0 mt-1.5 w-44 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-1.5 z-40 shadow-xl"
            >
              {PERSONALITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="menuitemradio"
                  aria-checked={settings.personality === p}
                  onClick={() => {
                    updateSettings({ personality: p });
                    setPersonalityOpen(false);
                    toast.success(`Personality set to ${p}`);
                  }}
                  className={`w-full flex items-center justify-between px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10 ${
                    settings.personality === p ? 'font-medium text-[#3b82f6]' : ''
                  }`}
                >
                  <span>{p}</span>
                  {settings.personality === p && (
                    <span className="text-xs text-[#3b82f6]">Active</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right zone: Memory count chip, temporary chat ghost icon, context toggle, notification bell */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => navigate('/memory')}
          title="Semantic memory count"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium bg-[#f4f4f4] dark:bg-[#2a2a2a] hover:bg-[#e8e8e8] dark:hover:bg-[#333333] text-[#404040] dark:text-[#d4d4d4] tabular-nums whitespace-nowrap"
        >
          <Brain className="w-3.5 h-3.5 text-[#3b82f6]" />
          <span className="hidden sm:inline">Memory</span>
          <span className="text-[#3b82f6] font-semibold">{memoryCount}</span>
        </button>

        {isChatRoute && (
          <>
            <button
              type="button"
              onClick={() => {
                setTemporaryChat(!temporaryChat);
                toast.info(
                  !temporaryChat
                    ? 'Temporary chat enabled (not saved to history).'
                    : 'Returned to standard chat.'
                );
              }}
              aria-label="Toggle temporary chat"
              title="Temporary chat"
              className={`p-2 rounded-xl ${
                temporaryChat
                  ? 'bg-[#3b82f6]/15 text-[#3b82f6]'
                  : 'text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
              }`}
            >
              <Ghost className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setContextDrawerOpen(!contextDrawerOpen)}
              aria-label="Toggle context drawer"
              title="Context"
              className={`p-2 rounded-xl text-xs font-medium ${
                contextDrawerOpen
                  ? 'bg-[#3b82f6]/15 text-[#3b82f6]'
                  : 'text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
              }`}
            >
              <Info className="w-4 h-4" />
            </button>
          </>
        )}

        {/* Notification Bell + Popover */}
        <div className="relative" ref={notifRef}>
          <button
            type="button"
            onClick={() => setNotifOpen((v) => !v)}
            aria-label={`Notifications (${unreadCount} unread)`}
            aria-expanded={notifOpen}
            className="relative p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a]"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#3b82f6]" />
            )}
          </button>

          {notifOpen && (
            <div
              role="dialog"
              aria-label="Notifications"
              className="absolute right-0 mt-1.5 w-80 sm:w-96 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 z-50 shadow-xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-black/10 dark:border-white/10">
                <h2 className="text-sm font-semibold">Notifications</h2>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={markAllNotificationsRead}
                    className="text-xs font-medium text-[#3b82f6] hover:underline"
                  >
                    Mark all read
                  </button>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-black/5 dark:divide-white/5">
                {notifications.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-[#676767] dark:text-[#9b9b9b]">
                    You’re all caught up.
                  </p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        markNotificationRead(n.id);
                        setNotifOpen(false);
                        if (n.route) navigate(n.route);
                      }}
                      className="w-full flex items-start gap-3 px-4 py-3 text-left hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <div className="mt-0.5 shrink-0">
                        {n.type === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                        ) : n.type === 'error' ? (
                          <AlertCircle className="w-4 h-4 text-red-500" />
                        ) : (
                          <Info className="w-4 h-4 text-[#3b82f6]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-[#0d0d0d] dark:text-[#ececec] truncate">
                            {n.title}
                          </p>
                          {!n.read && (
                            <span className="w-2 h-2 rounded-full bg-[#3b82f6] shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b] line-clamp-2 mt-0.5">
                          {n.body}
                        </p>
                        <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b] mt-1 tabular-nums">
                          {formatRelativeTime(n.timestamp)}
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
