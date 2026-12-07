import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, clearAuthSession, getStoredUser, STORAGE_KEYS, USE_MOCKS } from '../lib/api';
import { createMockUserJwt, mockState } from '../lib/mockStore';
import type {
  AppNotification,
  AuthConfig,
  ChatMessage,
  ChatThread,
  GoogleStatus,
  HistoryInteraction,
  JarvisSettings,
  JarvisUser,
  Personality,
  ResearchDossier,
  ThemeMode,
} from '../types';
import { useTheme } from './useTheme';

function groupHistoryIntoThreads(interactions: HistoryInteraction[]): ChatThread[] {
  const byConv = new Map<string, HistoryInteraction[]>();
  for (const item of interactions) {
    const cid = item.conversation_id || item.id;
    const list = byConv.get(cid) || [];
    list.push(item);
    byConv.set(cid, list);
  }

  const threads: ChatThread[] = [];
  for (const [cid, items] of byConv.entries()) {
    const sorted = [...items].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const messages: ChatMessage[] = [];
    for (const inter of sorted) {
      messages.push({
        id: `${inter.id}_u`,
        role: 'user',
        content: inter.user_input,
        createdAt: inter.timestamp,
      });
      messages.push({
        id: `${inter.id}_a`,
        role: 'assistant',
        content: inter.response,
        createdAt: inter.timestamp,
        intent: inter.intent_type,
        tool_used: inter.tool_used,
      });
    }
    const firstUser = sorted[0]?.user_input || 'Conversation';
    const lastTs = sorted[sorted.length - 1]?.timestamp || new Date().toISOString();
    threads.push({
      id: cid,
      conversation_id: cid,
      title: firstUser.slice(0, 46).trim() + (firstUser.length > 46 ? '…' : ''),
      pinned: cid === 'conv-briefing',
      updatedAt: lastTs,
      messages,
    });
  }

  return threads.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

const INITIAL_NOTIFICATIONS: AppNotification[] = [
  {
    id: 'not_1',
    type: 'success',
    title: 'Morning Briefing completed',
    body: '3 calendar events and 2 priority emails summarized.',
    timestamp: new Date(Date.now() - 28 * 60_000).toISOString(),
    read: false,
    route: '/schedules',
  },
  {
    id: 'not_2',
    type: 'info',
    title: 'Agent task running',
    body: 'Quantum Error Correction Survey is synthesizing sources (60%).',
    timestamp: new Date(Date.now() - 8 * 60_000).toISOString(),
    read: false,
    route: '/tasks',
  },
  {
    id: 'not_3',
    type: 'info',
    title: 'Upcoming reminder',
    body: 'Sync with Elena Vance (Helios Robotics) in 42 minutes.',
    timestamp: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    read: true,
    route: '/reminders',
  },
];

export type SettingsTab =
  | 'general'
  | 'appearance'
  | 'voice'
  | 'integrations'
  | 'notifications'
  | 'data'
  | 'account';

interface BadgeCounts {
  runningTasks: number;
  activeSchedules: number;
  dueReminders: number;
}

interface AppContextValue {
  user: JarvisUser | null;
  setUser: (u: JarvisUser | null) => void;
  authConfig: AuthConfig | null;
  logout: () => Promise<void>;

  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  toggleTheme: () => void;

  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  toggleSidebar: () => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (v: boolean) => void;

  settings: JarvisSettings;
  updateSettings: (patch: Partial<JarvisSettings>) => Promise<void>;
  wearableMode: boolean;
  setWearableMode: (v: boolean) => void;
  hideVoiceTranscript: boolean;
  setHideVoiceTranscript: (v: boolean) => void;

  temporaryChat: boolean;
  setTemporaryChat: (v: boolean) => void;
  contextDrawerOpen: boolean;
  setContextDrawerOpen: (v: boolean) => void;

  threads: ChatThread[];
  createThread: (initialTitle?: string) => ChatThread;
  bindThreadConversationId: (localThreadId: string, conversationId: string) => void;
  appendMessage: (threadId: string, msg: ChatMessage) => void;
  updateMessage: (threadId: string, msgId: string, updater: (m: ChatMessage) => ChatMessage) => void;
  renameThread: (threadId: string, title: string) => void;
  togglePinThread: (threadId: string) => void;
  deleteThread: (threadId: string) => Promise<void>;
  clearThreadMessages: (threadId: string) => void;
  clearAllThreads: () => Promise<void>;
  refreshHistory: () => Promise<void>;

  memoryCount: number;
  refreshMemoryCount: (notifyNew?: boolean) => Promise<void>;

  googleStatus: GoogleStatus;
  refreshGoogleStatus: () => Promise<void>;
  bannerDismissed: boolean;
  dismissBanner: () => void;

  notifications: AppNotification[];
  unreadCount: number;
  addNotification: (n: Omit<AppNotification, 'id' | 'timestamp' | 'read'>) => void;
  markAllNotificationsRead: () => void;
  markNotificationRead: (id: string) => void;

  badges: BadgeCounts;
  refreshBadges: () => Promise<void>;

  settingsModalOpen: boolean;
  settingsTab: SettingsTab;
  openSettingsModal: (tab?: SettingsTab) => void;
  closeSettingsModal: () => void;

  searchModalOpen: boolean;
  setSearchModalOpen: (v: boolean) => void;

  quickResearchOpen: boolean;
  setQuickResearchOpen: (v: boolean) => void;

  quickTaskOpen: boolean;
  setQuickTaskOpen: (v: boolean) => void;

  onboardingOpen: boolean;
  setOnboardingOpen: (v: boolean) => void;

  recentDossiers: ResearchDossier[];
  addRecentDossier: (d: ResearchDossier) => void;

  pendingChatPrompt: string | null;
  setPendingChatPrompt: (prompt: string | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { theme, setTheme, toggleTheme } = useTheme();

  const [user, setUser] = useState<JarvisUser | null>(() => {
    const stored = getStoredUser();
    if (stored) return stored;
    if (USE_MOCKS) {
      localStorage.setItem(STORAGE_KEYS.ACCESS_TOKEN, createMockUserJwt(mockState.user));
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(mockState.user));
      return mockState.user;
    }
    return null;
  });

  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);

  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(() => {
    return localStorage.getItem(STORAGE_KEYS.SIDEBAR_COLLAPSED) === 'true';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<JarvisSettings>(mockState.settings);
  const [wearableMode, setWearableModeState] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.WEARABLE_MODE) === 'true'
  );
  const [hideVoiceTranscript, setHideVoiceTranscriptState] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.HIDE_VOICE_TRANSCRIPT) === 'true'
  );

  const [temporaryChat, setTemporaryChat] = useState(false);
  const [contextDrawerOpen, setContextDrawerOpen] = useState(false);

  const [threads, setThreads] = useState<ChatThread[]>(() =>
    USE_MOCKS ? groupHistoryIntoThreads(mockState.historyInteractions) : []
  );
  const [memoryCount, setMemoryCount] = useState<number>(USE_MOCKS ? mockState.memories.length : 0);
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus>(mockState.googleStatus);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const [notifications, setNotifications] = useState<AppNotification[]>(INITIAL_NOTIFICATIONS);
  const [badges, setBadges] = useState<BadgeCounts>({
    runningTasks: 1,
    activeSchedules: 2,
    dueReminders: 2,
  });

  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [quickResearchOpen, setQuickResearchOpen] = useState(false);
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [recentDossiers, setRecentDossiers] = useState<ResearchDossier[]>([]);
  const [pendingChatPrompt, setPendingChatPrompt] = useState<string | null>(null);

  const prevScheduleStatusesRef = useRef<Map<string, string>>(new Map());
  const prevTaskStatusesRef = useRef<Map<string, string>>(new Map());
  const knownMemoryIdsRef = useRef<Set<string>>(new Set());
  const memoryInitializedRef = useRef(false);

  const setSidebarCollapsed = useCallback((v: boolean) => {
    setSidebarCollapsedState(v);
    localStorage.setItem(STORAGE_KEYS.SIDEBAR_COLLAPSED, String(v));
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsedState((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEYS.SIDEBAR_COLLAPSED, String(next));
      return next;
    });
  }, []);

  const setWearableMode = useCallback((v: boolean) => {
    setWearableModeState(v);
    localStorage.setItem(STORAGE_KEYS.WEARABLE_MODE, String(v));
  }, []);

  const setHideVoiceTranscript = useCallback((v: boolean) => {
    setHideVoiceTranscriptState(v);
    localStorage.setItem(STORAGE_KEYS.HIDE_VOICE_TRANSCRIPT, String(v));
  }, []);

  const fireBrowserNotification = useCallback((title: string, body: string) => {
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(title, { body });
      } catch {
        // Ignore browser notification failure
      }
    }
  }, []);

  const addNotification = useCallback(
    (n: Omit<AppNotification, 'id' | 'timestamp' | 'read'>) => {
      const entry: AppNotification = {
        ...n,
        id: 'not_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        timestamp: new Date().toISOString(),
        read: false,
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 30));
    },
    []
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const refreshGoogleStatus = useCallback(async () => {
    try {
      const status = await api.getGoogleStatus();
      setGoogleStatus(status);
    } catch {
      // Ignore silent status error
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const res = await api.getHistory(200);
      if (res.interactions && res.interactions.length > 0) {
        const grouped = groupHistoryIntoThreads(res.interactions);
        setThreads((prev) => {
          const pinnedMap = new Map(prev.map((t) => [t.id, t.pinned]));
          return grouped.map((g) => ({
            ...g,
            pinned: pinnedMap.has(g.id) ? pinnedMap.get(g.id) : g.pinned,
          }));
        });
      }
    } catch {
      // Ignore history sync error
    }
  }, []);

  const refreshMemoryCount = useCallback(async (notifyNew = false) => {
    try {
      const list = await api.listMemories();
      setMemoryCount(list.length);
      if (memoryInitializedRef.current && notifyNew) {
        const newlyAdded = list.filter((m) => !knownMemoryIdsRef.current.has(m.id));
        if (newlyAdded.length > 0) {
          toast.success(`Saved to memory: ${newlyAdded[0].title}`);
        }
      }
      knownMemoryIdsRef.current = new Set(list.map((m) => m.id));
      memoryInitializedRef.current = true;
    } catch {
      // Ignore memory count refresh error
    }
  }, []);

  const refreshBadges = useCallback(async () => {
    try {
      const [tasks, schedRes, reminders] = await Promise.all([
        api.listTasks(),
        api.listSchedules(),
        api.listReminders(),
      ]);
      const runningTasks = tasks.filter(
        (t) => t.status === 'running' || t.status === 'pending'
      ).length;
      const activeSchedules = schedRes.jobs.filter((j) => j.enabled).length;
      const dueReminders = reminders.filter((r) => !r.dismissed).length;
      setBadges({ runningTasks, activeSchedules, dueReminders });

      // Detect schedule running -> done/failed transitions
      const prevSchedMap = prevScheduleStatusesRef.current;
      for (const job of schedRes.jobs) {
        const prevStatus = prevSchedMap.get(job.id);
        if (
          (prevStatus === 'running' || prevStatus === 'idle') &&
          prevSchedMap.has(job.id) &&
          (job.status === 'done' || job.status === 'failed') &&
          (prevStatus === 'running' || Boolean(job.last_run))
        ) {
          const title =
            job.status === 'done'
              ? `Scheduled job finished: ${job.name}`
              : `Scheduled job failed: ${job.name}`;
          const body = job.last_result || job.goal;
          addNotification({
            type: job.status === 'done' ? 'success' : 'error',
            title,
            body,
            route: '/schedules',
          });
          if (job.status === 'done') toast.success(title);
          else toast.error(title);
          fireBrowserNotification(title, body);
        }
        prevSchedMap.set(job.id, job.status);
      }

      // Detect agent task pending/running -> done/failed transitions
      const prevTaskMap = prevTaskStatusesRef.current;
      for (const task of tasks) {
        const prevStatus = prevTaskMap.get(task.id);
        if (
          (prevStatus === 'running' || prevStatus === 'pending') &&
          (task.status === 'done' || task.status === 'failed' || task.status === 'cancelled')
        ) {
          const title =
            task.status === 'done'
              ? `Agent task finished: ${task.label}`
              : task.status === 'cancelled'
                ? `Agent task cancelled: ${task.label}`
                : `Agent task failed: ${task.label}`;
          const body = task.goal;
          addNotification({
            type: task.status === 'done' ? 'success' : 'error',
            title,
            body,
            route: '/tasks',
          });
          if (task.status === 'done') toast.success(title);
          else toast.error(title);
          fireBrowserNotification(title, body);
        }
        prevTaskMap.set(task.id, task.status);
      }
    } catch {
      // Ignore background refresh error
    }
  }, [addNotification, fireBrowserNotification]);

  useEffect(() => {
    api.getAuthConfig().then(setAuthConfig).catch(() => {});
  }, []);

  const userId = user?.id;
  useEffect(() => {
    // Authenticated data only loads once a session exists (re-runs after login).
    if (!userId) return;
    api.getSettings().then(setSettings).catch(() => {});
    refreshGoogleStatus();
    refreshHistory();
    refreshMemoryCount(false);
    refreshBadges();

    const interval = setInterval(refreshBadges, 30_000);
    return () => clearInterval(interval);
  }, [userId, refreshBadges, refreshGoogleStatus, refreshHistory, refreshMemoryCount]);

  // Resume onboarding once per session for accounts that have not finished it.
  const onboardingPromptedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user || user.onboarding_complete !== false) return;
    if (onboardingPromptedRef.current === user.id) return;
    onboardingPromptedRef.current = user.id;
    setOnboardingOpen(true);
  }, [user]);

  useEffect(() => {
    const handleUnauth = () => {
      clearAuthSession();
      setUser(null);
      toast.error('Session expired. Please sign in again.');
    };
    window.addEventListener('jarvis:unauthenticated', handleUnauth);
    return () => window.removeEventListener('jarvis:unauthenticated', handleUnauth);
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    toast.success('Signed out of JARVIS.');
  }, []);

  const updateSettings = useCallback(async (patch: Partial<JarvisSettings>) => {
    const normalized: Partial<JarvisSettings> = { ...patch };
    if (patch.llm_model && !patch.model) normalized.model = patch.llm_model;
    if (patch.model && !patch.llm_model) normalized.llm_model = patch.model;
    setSettings((prev) => ({ ...prev, ...normalized }));
    try {
      const updated = await api.saveSettings(normalized);
      setSettings(updated);
    } catch {
      toast.error('Unable to sync settings with backend.');
    }
  }, []);

  const createThread = useCallback((initialTitle = 'New chat') => {
    const t: ChatThread = {
      id: 'chat-' + Date.now().toString(36),
      title: initialTitle,
      pinned: false,
      updatedAt: new Date().toISOString(),
      messages: [],
    };
    setThreads((prev) => [t, ...prev]);
    return t;
  }, []);

  const bindThreadConversationId = useCallback(
    (localThreadId: string, conversationId: string) => {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === localThreadId || t.conversation_id === localThreadId
            ? { ...t, id: conversationId, conversation_id: conversationId }
            : t
        )
      );
    },
    []
  );

  const appendMessage = useCallback((threadId: string, msg: ChatMessage) => {
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== threadId && t.conversation_id !== threadId) return t;
        const shouldAutoTitle = t.messages.length === 0 && msg.role === 'user';
        const title = shouldAutoTitle
          ? msg.content.slice(0, 46).trim() + (msg.content.length > 46 ? '…' : '')
          : t.title;
        return {
          ...t,
          title: title || t.title,
          updatedAt: new Date().toISOString(),
          messages: [...t.messages, msg],
        };
      })
    );
  }, []);

  const updateMessage = useCallback(
    (threadId: string, msgId: string, updater: (m: ChatMessage) => ChatMessage) => {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId || t.conversation_id === threadId
            ? {
                ...t,
                updatedAt: new Date().toISOString(),
                messages: t.messages.map((m) => (m.id === msgId ? updater(m) : m)),
              }
            : t
        )
      );
    },
    []
  );

  const renameThread = useCallback((threadId: string, title: string) => {
    const clean = title.trim();
    if (!clean) return;
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId || t.conversation_id === threadId ? { ...t, title: clean } : t
      )
    );
  }, []);

  const togglePinThread = useCallback((threadId: string) => {
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId || t.conversation_id === threadId ? { ...t, pinned: !t.pinned } : t
      )
    );
  }, []);

  const deleteThread = useCallback(async (threadId: string) => {
    setThreads((prev) =>
      prev.filter((t) => t.id !== threadId && t.conversation_id !== threadId)
    );
    try {
      await api.deleteConversation(threadId);
    } catch {
      // Non-fatal if conversation was only local
    }
  }, []);

  const clearThreadMessages = useCallback((threadId: string) => {
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId || t.conversation_id === threadId
          ? { ...t, messages: [], updatedAt: new Date().toISOString() }
          : t
      )
    );
  }, []);

  const clearAllThreads = useCallback(async () => {
    const ids = threads.map((t) => t.conversation_id || t.id);
    setThreads([]);
    await Promise.allSettled(ids.map((cid) => api.deleteConversation(cid)));
  }, [threads]);

  const openSettingsModal = useCallback((tab: SettingsTab = 'general') => {
    setSettingsTab(tab);
    setSettingsModalOpen(true);
  }, []);

  const closeSettingsModal = useCallback(() => {
    setSettingsModalOpen(false);
  }, []);

  const addRecentDossier = useCallback((d: ResearchDossier) => {
    setRecentDossiers((prev) => [d, ...prev.filter((x) => x.subject !== d.subject)].slice(0, 10));
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <AppContext.Provider
      value={{
        user,
        setUser,
        authConfig,
        logout,
        theme,
        setTheme,
        toggleTheme,
        sidebarCollapsed,
        setSidebarCollapsed,
        toggleSidebar,
        mobileMenuOpen,
        setMobileMenuOpen,
        settings,
        updateSettings,
        wearableMode,
        setWearableMode,
        hideVoiceTranscript,
        setHideVoiceTranscript,
        temporaryChat,
        setTemporaryChat,
        contextDrawerOpen,
        setContextDrawerOpen,
        threads,
        createThread,
        bindThreadConversationId,
        appendMessage,
        updateMessage,
        renameThread,
        togglePinThread,
        deleteThread,
        clearThreadMessages,
        clearAllThreads,
        refreshHistory,
        memoryCount,
        refreshMemoryCount,
        googleStatus,
        refreshGoogleStatus,
        bannerDismissed,
        dismissBanner: () => setBannerDismissed(true),
        notifications,
        unreadCount,
        addNotification,
        markAllNotificationsRead,
        markNotificationRead,
        badges,
        refreshBadges,
        settingsModalOpen,
        settingsTab,
        openSettingsModal,
        closeSettingsModal,
        searchModalOpen,
        setSearchModalOpen,
        quickResearchOpen,
        setQuickResearchOpen,
        quickTaskOpen,
        setQuickTaskOpen,
        onboardingOpen,
        setOnboardingOpen,
        recentDossiers,
        addRecentDossier,
        pendingChatPrompt,
        setPendingChatPrompt,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used inside AppProvider');
  return ctx;
}

export const PERSONALITIES: Personality[] = ['Standard', 'Tactical', 'Formal', 'Concise'];
