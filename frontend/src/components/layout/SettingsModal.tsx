import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AudioLines,
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Home,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  Music,
  Palette,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PERSONALITIES, type SettingsTab, useAppContext } from '../../hooks/useAppContext';
import { subscribeToPush } from '../../lib/push';
import { api } from '../../lib/api';
import {
  type SyncStatus,
  getHaDevices,
  getHaStatus,
  getSpotifyConnectUrl,
  getSyncStatus,
  makeAdmin,
} from '../../lib/apiWorkspace';
import {
  type IntegrationSettings,
  getIntegrationSettings,
  getTwilioStatus,
  saveIntegrationSettings,
  type TwilioStatus,
} from '../../lib/apiOps';
import { CredentialsForm } from '../ops/CredentialsForm';
import { formatRelativeTime } from '../../lib/utils';
import type {
  HomeAssistantDevice,
  HomeAssistantStatus,
  Personality,
  SpotifyStatus,
  ThemeMode,
} from '../../types';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { MODEL_GROUPS } from './TopBar';

const LANGUAGES = [
  { code: 'auto', label: 'Auto-detect' },
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ar', label: 'Arabic' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ko', label: 'Korean' },
  { code: 'ru', label: 'Russian' },
  { code: 'it', label: 'Italian' },
];

const TTS_VOICES = ['Atlas (Natural)', 'Nova (Warm)', 'Orion (Crisp)', 'Browser Default'];

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'general', label: 'General', icon: Sliders },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'voice', label: 'Voice', icon: AudioLines },
  { id: 'integrations', label: 'Integrations', icon: Link2 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'data', label: 'Data', icon: Database },
  { id: 'account', label: 'Account', icon: User },
];

interface SettingsModalProps {
  embedded?: boolean;
}

export function SettingsModal({ embedded = false }: SettingsModalProps) {
  const navigate = useNavigate();
  const {
    user,
    setUser,
    logout,
    theme,
    setTheme,
    settings,
    updateSettings,
    wearableMode,
    setWearableMode,
    hideVoiceTranscript,
    setHideVoiceTranscript,
    googleStatus,
    refreshGoogleStatus,
    refreshMemoryCount,
    addNotification,
    clearAllThreads,
    settingsModalOpen,
    settingsTab,
    closeSettingsModal,
    setOnboardingOpen,
    threads,
  } = useAppContext();

  const [activeTab, setActiveTab] = useState<SettingsTab>(settingsTab);
  const [spotify, setSpotify] = useState<SpotifyStatus>({ connected: false });
  const [ha, setHa] = useState<HomeAssistantStatus>({ connected: false, entity_count: 0 });
  const [twilio, setTwilio] = useState<TwilioStatus | null>(null);
  const [integ, setInteg] = useState<IntegrationSettings | null>(null);
  const loadInteg = React.useCallback(() => {
    getIntegrationSettings().then(setInteg).catch(() => setInteg(null));
  }, []);
  const [haDevices, setHaDevices] = useState<HomeAssistantDevice[]>([]);
  const [googleExpanded, setGoogleExpanded] = useState(true);
  const [googleTesting, setGoogleTesting] = useState(false);
  const [googleDiag, setGoogleDiag] = useState<{ ok: boolean; steps: { step: string; ok: boolean; detail: string }[] } | null>(null);
  const [haExpanded, setHaExpanded] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [clearChatsOpen, setClearChatsOpen] = useState(false);
  const [clearMemoriesOpen, setClearMemoriesOpen] = useState(false);
  const [haRefreshing, setHaRefreshing] = useState(false);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [syncLoading, setSyncLoading] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  // Admin-only: notes/reminders saved with no owner (older agent runs); null = none / not admin.
  const [unowned, setUnowned] = useState<{ notes: number; reminders: number } | null>(null);
  const [assigningUnowned, setAssigningUnowned] = useState(false);
  const [adminSecret, setAdminSecret] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminResult, setAdminResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadHa = React.useCallback(async () => {
    setHaRefreshing(true);
    try {
      const [status, devices] = await Promise.all([
        getHaStatus().catch(() => null),
        getHaDevices().catch(() => []),
      ]);
      if (status) setHa({ connected: status.connected, entity_count: status.entityCount, url: status.url });
      setHaDevices(devices);
    } finally {
      setHaRefreshing(false);
    }
  }, []);

  const loadSync = React.useCallback(async () => {
    setSyncLoading(true);
    try {
      setSync(await getSyncStatus());
    } catch {
      toast.error('Unable to fetch sync status.');
    } finally {
      setSyncLoading(false);
    }
  }, []);

  // Account display name edit
  const [displayNameInput, setDisplayNameInput] = useState(
    user?.display_name || user?.username || ''
  );
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    setActiveTab(settingsTab);
  }, [settingsTab]);

  useEffect(() => {
    setDisplayNameInput(user?.display_name || user?.username || '');
  }, [user?.display_name, user?.username]);

  useEffect(() => {
    if (!embedded && !settingsModalOpen) return;
    api.getSpotifyStatus().then(setSpotify).catch(() => {});
    getTwilioStatus().then(setTwilio).catch(() => setTwilio(null));
    loadInteg();
    loadHa();
    loadSync();
    refreshGoogleStatus();
  }, [embedded, settingsModalOpen, refreshGoogleStatus, loadHa, loadSync, loadInteg]);

  useEffect(() => {
    if (activeTab !== 'account' || user?.role !== 'admin') return;
    if (!embedded && !settingsModalOpen) return;
    api
      .getUnownedData()
      .then((d) => setUnowned(d.notes + d.reminders > 0 ? d : null))
      .catch(() => setUnowned(null));
  }, [activeTab, user?.role, embedded, settingsModalOpen]);

  useEffect(() => {
    if (embedded || !settingsModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSettingsModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [embedded, settingsModalOpen, closeSettingsModal]);

  if (!embedded && !settingsModalOpen) return null;

  const handleExportDiagnostics = () => {
    const payload = {
      exported_at: new Date().toISOString(),
      user: user
        ? {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
            role: user.role,
          }
        : null,
      settings,
      wearableMode,
      hideVoiceTranscript,
      theme,
      threadCount: threads.length,
      integrations: {
        google: googleStatus,
        spotify: spotify.connected,
        ha: { connected: ha.connected, entity_count: ha.entity_count },
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jarvis-diagnostics-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Exported diagnostics JSON.');
  };

  const handleToggleBrowserNotifications = async () => {
    if (settings.browser_notifications) {
      updateSettings({ browser_notifications: false });
      toast.info('Browser notifications disabled.');
      return;
    }
    if (!('Notification' in window)) {
      toast.error('Browser notifications are not supported in this environment.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      updateSettings({ browser_notifications: true });
      toast.success('Browser notifications enabled.');
    } else {
      toast.error('Notification permission was not granted.');
    }
  };

  const handleToggleWebPush = async () => {
    setPushBusy(true);
    try {
      if (settings.web_push_enabled) {
        await api.unregisterPush();
        await updateSettings({ web_push_enabled: false });
        toast.info('Web Push unregistered.');
      } else {
        const ok = await subscribeToPush();
        if (!ok) {
          toast.error('Push could not be enabled. Check browser permission and that the server has VAPID keys.');
          return;
        }
        await updateSettings({ web_push_enabled: true });
        toast.success('Web Push subscription registered.');
      }
    } catch {
      toast.error('Unable to update Web Push registration.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestNotification = () => {
    const title = 'JARVIS test notification';
    const body = 'Notifications are configured and delivering properly.';
    addNotification({ type: 'info', title, body, route: '/chat' });
    toast.success(title);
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
  };

  const handleSaveDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayNameInput.trim()) return;
    setSavingProfile(true);
    try {
      const res = await api.updateUserProfile({ display_name: displayNameInput.trim() });
      setUser(res.user);
      toast.success('Updated display name.');
    } catch {
      toast.error('Failed to update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const googleServices = [
    { key: 'gmail', label: 'Gmail', ok: googleStatus.gmail },
    { key: 'calendar', label: 'Calendar', ok: googleStatus.calendar },
    { key: 'drive', label: 'Drive', ok: googleStatus.drive },
    { key: 'contacts', label: 'Contacts', ok: googleStatus.contacts },
  ];
  const hasMissingGoogleScope = googleStatus.connected && googleServices.some((s) => !s.ok);

  // "Skip"/X marks onboarding complete (so the popup stops nagging) but keeps the
  // step the user reached, so a step below 3 means it was skipped, not finished.
  const onboardingSkipped =
    !!user?.onboarding_complete && (user?.onboarding_step ?? 3) < 3;
  const onboardingPct =
    user?.onboarding_complete && !onboardingSkipped
      ? 100
      : Math.min(95, Math.round((Math.max(1, user?.onboarding_step ?? 1) / 3) * 100));

  const panel = (
    <div
      className={`w-full ${
        embedded
          ? 'max-w-4xl mx-auto my-6 rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#2a2a2a]'
          : 'sm:max-w-3xl rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 max-h-[86vh] shadow-2xl'
      } flex flex-col overflow-hidden text-[#0d0d0d] dark:text-[#ececec]`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-black/10 dark:border-white/10 shrink-0">
        <h2 className="text-base font-semibold">Settings</h2>
        {!embedded && (
          <button
            type="button"
            onClick={closeSettingsModal}
            aria-label="Close settings"
            className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Body: Left tab rail + Right content */}
      <div className="flex-1 flex flex-col sm:flex-row min-h-0 overflow-hidden">
        <nav
          aria-label="Settings sections"
          className="sm:w-52 shrink-0 p-3 flex sm:flex-col gap-1 overflow-x-auto border-b sm:border-b-0 sm:border-r border-black/10 dark:border-white/10"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm whitespace-nowrap shrink-0 text-left ${
                  active
                    ? 'bg-black/8 dark:bg-white/10 font-medium text-[#0d0d0d] dark:text-[#ececec]'
                    : 'text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex-1 p-6 overflow-y-auto space-y-6">
          {activeTab === 'general' && (
            <>
              <div className="space-y-2">
                <label className="block text-sm font-medium">Primary model</label>
                <select
                  value={settings.llm_model || settings.model}
                  onChange={(e) =>
                    updateSettings({ llm_model: e.target.value, model: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {MODEL_GROUPS.map((g) => (
                    <optgroup key={g.provider} label={g.provider}>
                      {g.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium">Response language</label>
                <select
                  value={settings.language}
                  onChange={(e) => updateSettings({ language: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label} ({l.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium">Personality</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PERSONALITIES.map((p: Personality) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => updateSettings({ personality: p })}
                      className={`px-3 py-2 rounded-xl text-sm border ${
                        settings.personality === p
                          ? 'border-accent bg-accent/10 text-accent font-medium'
                          : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Speak replies automatically</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Read assistant responses aloud after streaming finishes.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.speak_replies}
                  onClick={() => updateSettings({ speak_replies: !settings.speak_replies })}
                  className={`w-11 h-6 rounded-full p-0.5 ${
                    settings.speak_replies ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      settings.speak_replies ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </>
          )}

          {activeTab === 'appearance' && (
            <>
              <div className="space-y-2">
                <label className="block text-sm font-medium">Theme</label>
                <div className="grid grid-cols-3 gap-2.5">
                  {(['dark', 'light', 'system'] as ThemeMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTheme(mode)}
                      className={`px-3 py-2.5 rounded-xl text-sm capitalize border ${
                        theme === mode
                          ? 'border-accent bg-accent/10 text-accent font-medium'
                          : 'border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium">Accent color</label>
                <div className="flex items-center gap-3">
                  <span className="w-6 h-6 rounded-full bg-accent ring-2 ring-accent/40 ring-offset-2 ring-offset-white dark:ring-offset-[#2f2f2f]" />
                  <span className="text-sm text-[#676767] dark:text-[#9b9b9b]">
                    Black & white — signature JARVIS look
                  </span>
                </div>
              </div>
            </>
          )}

          {activeTab === 'voice' && (
            <>
              <div className="space-y-2">
                <label className="block text-sm font-medium">TTS Voice</label>
                <select
                  value={settings.tts_voice}
                  onChange={(e) => updateSettings({ tts_voice: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Wake word (“Hey Jarvis”)</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Continuous microphone listening inside Voice mode.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.wake_word_enabled}
                  onClick={() => updateSettings({ wake_word_enabled: !settings.wake_word_enabled })}
                  className={`w-11 h-6 rounded-full p-0.5 ${
                    settings.wake_word_enabled ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      settings.wake_word_enabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Hide voice transcript</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Keep Voice mode minimal with the orb only.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hideVoiceTranscript}
                  onClick={() => setHideVoiceTranscript(!hideVoiceTranscript)}
                  className={`w-11 h-6 rounded-full p-0.5 ${
                    hideVoiceTranscript ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      hideVoiceTranscript ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Wearable mode</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Limits responses to 1–2 sentences, no markdown.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={wearableMode}
                  onClick={() => setWearableMode(!wearableMode)}
                  className={`w-11 h-6 rounded-full p-0.5 ${
                    wearableMode ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      wearableMode ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </>
          )}

          {activeTab === 'integrations' && (
            <div className="space-y-4">
              {/* Google Workspace (Expandable 4-service status) */}
              <div className="rounded-2xl border border-black/10 dark:border-white/10 overflow-hidden">
                <div className="p-4 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => setGoogleExpanded((v) => !v)}
                    className="flex items-start gap-3 text-left min-w-0 flex-1"
                  >
                    <div className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                      <Mail className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-medium">Google Workspace</p>
                        {googleExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[#676767]" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[#676767]" />
                        )}
                      </div>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                        Gmail, Calendar, Drive &amp; Contacts ·{' '}
                        {googleStatus.connected
                          ? `Connected (${googleStatus.email || 'Google'})`
                          : 'Not connected'}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    {hasMissingGoogleScope && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.connectGoogle();
                          if (res.url) {
                            window.location.href = res.url;
                          } else {
                            await refreshGoogleStatus();
                            toast.success('Reconnected Google Workspace permissions.');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-full bg-amber-600 hover:bg-amber-500 text-white whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Reconnect</span>
                      </button>
                    )}
                    {googleStatus.connected && (
                      <button
                        type="button"
                        disabled={googleTesting}
                        onClick={async () => {
                          setGoogleTesting(true);
                          try {
                            setGoogleDiag(await api.diagnoseGoogle());
                          } catch {
                            toast.error('Could not run the connection test.');
                          } finally {
                            setGoogleTesting(false);
                          }
                        }}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap disabled:opacity-50"
                      >
                        {googleTesting ? 'Testing…' : 'Test'}
                      </button>
                    )}
                    {googleStatus.connected ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.disconnectGoogle();
                          await refreshGoogleStatus();
                          toast.info('Disconnected Google Workspace.');
                        }}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
                      >
                        Disconnect
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.connectGoogle();
                          if (res.url) {
                            window.location.href = res.url;
                          } else {
                            await refreshGoogleStatus();
                            toast.success('Connected Google Workspace.');
                          }
                        }}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
                      >
                        Connect
                      </button>
                    )}
                  </div>
                </div>

                {googleDiag && (
                  <div className="mt-2 rounded-xl border border-black/10 dark:border-white/10 p-3 space-y-1.5 text-xs">
                    {googleDiag.steps.map((st) => (
                      <div key={st.step} className="flex gap-2">
                        <span className={st.ok ? 'text-emerald-600' : 'text-red-500'}>{st.ok ? '✓' : '✗'}</span>
                        <div className="min-w-0">
                          <span className="font-medium">{st.step}</span>
                          {st.detail && (
                            <p className="text-[#676767] dark:text-[#9b9b9b] break-words">{st.detail}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {googleExpanded && (
                  <div className="px-4 pb-4 pt-2 border-t border-black/10 dark:border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-2 bg-black/[0.02] dark:bg-white/[0.02]">
                    {googleServices.map((svc) => (
                      <div
                        key={svc.key}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-xs"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              svc.ok ? 'bg-emerald-500' : 'bg-[#9b9b9b]/60'
                            }`}
                          />
                          <span>{svc.label}</span>
                        </span>
                        <span
                          className={
                            svc.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : googleStatus.connected
                                ? 'text-amber-500 text-[11px]'
                                : 'text-[#676767] dark:text-[#9b9b9b]'
                          }
                        >
                          {svc.ok
                            ? 'Granted'
                            : googleStatus.connected
                              ? 'Permission not granted — reconnect'
                              : 'Not connected'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Spotify */}
              <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                    <Music className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Spotify</p>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                      {spotify.connected && spotify.current_track
                        ? `Playing: ${spotify.current_track.title} — ${spotify.current_track.artist}`
                        : spotify.connected
                          ? `Connected (${spotify.account || 'Spotify'})`
                          : 'Not connected'}
                    </p>
                  </div>
                </div>
                {spotify.connected ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.disconnectSpotify();
                      setSpotify({ connected: false, current_track: null });
                      toast.info('Disconnected Spotify.');
                    }}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
                  >
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.connectSpotify();
                        if (res.url) {
                          // Browser navigation lacks the Bearer token, so resolve the OAuth URL via JSON first.
                          window.location.href = await getSpotifyConnectUrl();
                        } else {
                          const updated = await api.getSpotifyStatus();
                          setSpotify(updated);
                          toast.success('Connected Spotify.');
                        }
                      } catch (err) {
                        toast.error(err instanceof Error && err.message ? err.message : 'Unable to start Spotify connect.');
                      }
                    }}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
                  >
                    Connect
                  </button>
                )}
              </div>

              {/* Home Assistant (expandable device list) */}
              <div className="rounded-2xl border border-black/10 dark:border-white/10 overflow-hidden">
                <div className="p-4 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => setHaExpanded((v) => !v)}
                    className="flex items-start gap-3 text-left min-w-0 flex-1"
                  >
                    <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                      <Home className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-medium">Home Assistant</p>
                        {haExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[#676767]" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[#676767]" />
                        )}
                      </div>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                        {ha.connected
                          ? `Connected · ${ha.entity_count} entities available`
                          : 'Offline'}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={loadHa}
                      disabled={haRefreshing}
                      aria-label="Refresh Home Assistant devices"
                      className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${haRefreshing ? 'animate-spin' : ''}`} />
                    </button>
                    <span
                      className={`text-xs font-medium whitespace-nowrap ${
                        ha.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#676767]'
                      }`}
                    >
                      {ha.connected ? 'Healthy' : 'Unreachable'}
                    </span>
                  </div>
                </div>

                {haExpanded && (
                  <div className="px-4 pb-4 pt-2 border-t border-black/10 dark:border-white/10 space-y-1.5 bg-black/[0.02] dark:bg-white/[0.02]">
                    <div className="pb-3 mb-2 border-b border-black/10 dark:border-white/10">
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] mb-2">
                        Your own Home Assistant. The URL and a long-lived access token are stored for your account only.
                      </p>
                      <CredentialsForm
                        fields={[
                          { key: 'ha_url', label: 'Home Assistant URL', placeholder: 'http://homeassistant.local:8123' },
                          { key: 'ha_token', label: 'Long-lived access token', secret: true, secretStored: integ?.ha_token_set },
                        ]}
                        initial={{ ha_url: integ?.ha_url ?? '' }}
                        saveLabel="Save & test connection"
                        onSave={async (patch) => {
                          await saveIntegrationSettings(patch);
                          loadInteg();
                          await loadHa();
                        }}
                      />
                    </div>
                    {haDevices.length === 0 ? (
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                        No Home Assistant devices returned.
                      </p>
                    ) : (
                      haDevices.map((dev) => (
                        <div
                          key={dev.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-medium">{dev.name}</span>
                            <span className="ml-2 font-mono text-[11px] text-[#676767] dark:text-[#9b9b9b]">
                              {dev.id}
                            </span>
                          </div>
                          <span className="text-[11px] font-medium text-accent capitalize shrink-0">
                            {dev.state}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Twilio (per user) */}
              <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-black/5 dark:bg-white/10 text-[#676767] dark:text-[#9b9b9b] flex items-center justify-center shrink-0">
                      <MessageSquare className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">Twilio (SMS &amp; WhatsApp)</p>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                        Uses your own Twilio account. Outbound messages still ask for confirmation first.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium whitespace-nowrap ${
                      twilio?.configured ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#676767] dark:text-[#9b9b9b]'
                    }`}
                  >
                    {twilio === null
                      ? 'Status unavailable'
                      : twilio.configured
                        ? `Connected${twilio.account_sid_hint ? ` (${twilio.account_sid_hint})` : ''}`
                        : 'Not connected'}
                  </span>
                </div>
                <CredentialsForm
                  fields={[
                    { key: 'twilio_account_sid', label: 'Account SID', placeholder: 'AC…' },
                    { key: 'twilio_auth_token', label: 'Auth token', secret: true, secretStored: integ?.twilio_token_set },
                    { key: 'twilio_sms_from', label: 'SMS from number', placeholder: '+15551234567' },
                    { key: 'twilio_whatsapp_from', label: 'WhatsApp from (optional)', placeholder: 'whatsapp:+14155238886' },
                  ]}
                  initial={{
                    twilio_account_sid: integ?.twilio_account_sid ?? '',
                    twilio_sms_from: integ?.twilio_sms_from ?? '',
                    twilio_whatsapp_from: integ?.twilio_whatsapp_from ?? '',
                  }}
                  onSave={async (patch) => {
                    await saveIntegrationSettings(patch);
                    loadInteg();
                    getTwilioStatus().then(setTwilio).catch(() => setTwilio(null));
                  }}
                />
              </div>
            </div>
          )}

          {activeTab === 'notifications' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Browser notifications</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Notify when scheduled agents or background tasks finish or fail.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.browser_notifications}
                  onClick={handleToggleBrowserNotifications}
                  className={`w-11 h-6 rounded-full p-0.5 shrink-0 ${
                    settings.browser_notifications
                      ? 'bg-accent'
                      : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      settings.browser_notifications ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Web Push delivery</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Register VAPID push subscription with the JARVIS backend for background alerts.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={pushBusy}
                  aria-checked={Boolean(settings.web_push_enabled)}
                  onClick={handleToggleWebPush}
                  className={`w-11 h-6 rounded-full p-0.5 shrink-0 disabled:opacity-50 ${
                    settings.web_push_enabled ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                      settings.web_push_enabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Test alert delivery</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Send a test notification to verify toast, bell inbox, and OS banner alerts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSendTestNotification}
                  className="px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
                >
                  Test notification
                </button>
              </div>
            </div>
          )}

          {activeTab === 'data' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium">Export diagnostics</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Download your local settings and integration status as JSON.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportDiagnostics}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-black/10 dark:border-white/10">
                <div className="min-w-0">
                  <p className="text-sm font-medium">Data sync</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                    {sync
                      ? ['notes', 'reminders', 'memory']
                          .filter((k) => sync[k])
                          .map((k) => `${k[0].toUpperCase()}${k.slice(1)} ${formatRelativeTime(sync[k])}`)
                          .join(' · ') || 'No sync data reported.'
                      : syncLoading
                        ? 'Checking...'
                        : 'Not checked yet.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadSync}
                  disabled={syncLoading}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Clear all memories</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Permanently erase every stored semantic memory via <code className="font-mono">DELETE /api/memories</code>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setClearMemoriesOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear memories</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-4 border-t border-black/10 dark:border-white/10">
                <div>
                  <p className="text-sm font-medium">Delete all chats</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Remove all conversations from your sidebar and backend history.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setClearChatsOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-red-600 hover:bg-red-500 text-white whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete all chats</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'account' && (
            <div className="space-y-5">
              {/* Setup Progress + Onboarding launcher */}
              <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-accent" />
                      <span>Setup progress</span>
                    </p>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                      {user?.onboarding_complete && !onboardingSkipped
                        ? 'Onboarding complete (100%)'
                        : onboardingSkipped
                        ? `Setup skipped at step ${user?.onboarding_step ?? 1} of 3 (${onboardingPct}%)`
                        : `Step ${user?.onboarding_step ?? 1} of 3 (${onboardingPct}%)`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeSettingsModal();
                      setOnboardingOpen(true);
                    }}
                    className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
                  >
                    {user?.onboarding_complete && !onboardingSkipped ? 'Review onboarding' : 'Resume onboarding'}
                  </button>
                </div>
                <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                  <div
                    style={{ width: `${onboardingPct}%` }}
                    className="h-full rounded-full bg-accent transition-[width] duration-300"
                  />
                </div>
              </div>

              {/* Display Name edit */}
              <form
                onSubmit={handleSaveDisplayName}
                className="p-4 rounded-2xl border border-black/10 dark:border-white/10 space-y-2.5"
              >
                <label className="block text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Display name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    value={displayNameInput}
                    onChange={(e) => setDisplayNameInput(e.target.value)}
                    placeholder="Your display name"
                    className="flex-1 px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                  />
                  <button
                    type="submit"
                    disabled={savingProfile || !displayNameInput.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                  >
                    {savingProfile ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Save</span>
                  </button>
                </div>
              </form>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10">
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Username</p>
                  <p className="mt-1 text-sm font-medium">{user?.username || 'Guest'}</p>
                </div>
                <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Role</p>
                    <p className="mt-1 text-sm font-medium capitalize">{user?.role || 'user'}</p>
                  </div>
                  {user?.plan && (
                    <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-accent/15 text-accent">
                      {user.plan}
                    </span>
                  )}
                </div>
              </div>

              {unowned && (
                <div className="p-4 rounded-2xl border border-black/10 dark:border-white/10 space-y-2.5">
                  <p className="text-sm font-medium">Unowned items</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    {unowned.notes} note{unowned.notes === 1 ? '' : 's'}/memories and {unowned.reminders}{' '}
                    reminder{unowned.reminders === 1 ? '' : 's'} were saved without an owner (for example by
                    older background tasks), so nobody can see them. Assign them to your account to bring
                    them back.
                  </p>
                  <button
                    type="button"
                    disabled={assigningUnowned}
                    onClick={async () => {
                      setAssigningUnowned(true);
                      try {
                        const res = await api.assignUnownedData();
                        toast.success(`Assigned ${res.notes} notes and ${res.reminders} reminders to you.`);
                        setUnowned(null);
                      } catch (err) {
                        toast.error(err instanceof Error && err.message ? err.message : 'Could not assign.');
                      } finally {
                        setAssigningUnowned(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                  >
                    {assigningUnowned ? 'Assigning…' : 'Assign to my account'}
                  </button>
                </div>
              )}

              {/* Admin access (collapsed by default) */}
              <div className="rounded-2xl border border-black/10 dark:border-white/10 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setAdminOpen((v) => !v)}
                  aria-expanded={adminOpen}
                  className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left"
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <KeyRound className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                    Admin access
                  </span>
                  {adminOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
                {adminOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!adminSecret.trim()) return;
                      setAdminBusy(true);
                      setAdminResult(null);
                      try {
                        const res = await makeAdmin(adminSecret.trim());
                        setAdminResult({ ok: true, message: res.message });
                        setAdminSecret('');
                        toast.success('Admin access granted.');
                      } catch (err) {
                        const message = err instanceof Error && err.message ? err.message : 'Request failed.';
                        setAdminResult({ ok: false, message });
                      } finally {
                        setAdminBusy(false);
                      }
                    }}
                    className="px-4 pb-4 pt-3 border-t border-black/10 dark:border-white/10 space-y-2.5"
                  >
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                      Enter the server admin secret to promote this account. Only needed for first-time setup.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="password"
                        autoComplete="off"
                        value={adminSecret}
                        onChange={(e) => setAdminSecret(e.target.value)}
                        placeholder="Admin secret"
                        aria-label="Admin secret"
                        className="flex-1 px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                      />
                      <button
                        type="submit"
                        disabled={adminBusy || !adminSecret.trim()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                      >
                        {adminBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Submit</span>
                      </button>
                    </div>
                    {adminResult && (
                      <p
                        role="status"
                        className={`text-xs ${
                          adminResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {adminResult.message}
                      </p>
                    )}
                  </form>
                )}
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    closeSettingsModal();
                    await logout();
                    navigate('/');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-full border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Log out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={clearMemoriesOpen}
        title="Clear all memories?"
        description="This permanently erases every stored semantic memory from JARVIS."
        confirmLabel="Clear all memories"
        destructive
        onConfirm={async () => {
          await api.clearAllMemories();
          await refreshMemoryCount(false);
          setClearMemoriesOpen(false);
          toast.success('All memories cleared.');
        }}
        onCancel={() => setClearMemoriesOpen(false)}
      />

      <ConfirmDialog
        open={clearChatsOpen}
        title="Delete all conversations?"
        description="This permanently removes every chat in your sidebar history."
        confirmLabel="Delete all"
        destructive
        onConfirm={async () => {
          await clearAllThreads();
          setClearChatsOpen(false);
          toast.success('All chats deleted.');
          navigate('/chat');
        }}
        onCancel={() => setClearChatsOpen(false)}
      />
    </div>
  );

  if (embedded) {
    return <div className="p-4 sm:p-6 overflow-y-auto h-full">{panel}</div>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={closeSettingsModal}
    >
      {panel}
    </div>
  );
}
