import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  AudioLines,
  Bot,
  Volume2,
  VolumeX,
  CheckCircle2,
  Eye,
  Home,
  Mail,
  Music,
  Search,
} from 'lucide-react';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { getDashboardHistory } from '../lib/apiOps';
import { DashboardKpis, QuickCommandBox, SystemInfoPanel } from '../components/ops/DashboardOps';
import { formatRelativeTime } from '../lib/utils';
import type { HealthResponse, HomeAssistantStatus, SpotifyStatus } from '../types';

export function DashboardPage() {
  const navigate = useNavigate();
  const {
    user,
    threads,
    googleStatus,
    openSettingsModal,
    settings,
    updateSettings,
    setQuickResearchOpen,
    setQuickTaskOpen,
  } = useAppContext();

  const [stats, setStats] = useState({
    messages: 0,
    tasksDone: 0,
    notes: 0,
    reminders: 0,
  });
  const [spotify, setSpotify] = useState<SpotifyStatus>({ connected: false });
  const [ha, setHa] = useState<HomeAssistantStatus>({
    connected: false,
    entity_count: 0,
  });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [activity, setActivity] = useState<
    {
      id: string;
      title: string;
      subtitle: string;
      timestamp: string;
      route: string;
    }[]
  >([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [tasks, notes, reminders, sp, haRes, healthRes, historyRes, dashHistory] =
          await Promise.all([
            api.listTasks(),
            api.listNotes(),
            api.listReminders(),
            api.getSpotifyStatus(),
            api.getHomeAssistantStatus(),
            api.getHealth().catch(() => null),
            api.getHistory(20).catch(() => ({ interactions: [] })),
            getDashboardHistory(20).catch(() => []),
          ]);
        if (!active) return;

        const msgCount = Math.max(
          threads.reduce((acc, t) => acc + t.messages.length, 0),
          historyRes.interactions.length * 2,
        );
        setStats({
          messages: msgCount,
          tasksDone: tasks.filter((t) => t.status === 'done').length,
          notes: notes.length,
          reminders: reminders.filter((r) => !r.dismissed).length,
        });
        setSpotify(sp);
        setHa(haRes);
        if (healthRes) setHealth(healthRes);

        const sourceHistory = (
          dashHistory.length > 0 ? dashHistory : historyRes.interactions
        ) as typeof historyRes.interactions;
        const historyItems = sourceHistory.map((h) => ({
          id: 'hist_' + h.id,
          title: h.user_input,
          subtitle: h.tool_used
            ? `Tool: ${h.tool_used} · ${h.response.slice(0, 72)}`
            : h.intent_type
              ? `${h.intent_type} · ${h.response.slice(0, 72)}`
              : h.response.slice(0, 88),
          timestamp: h.timestamp,
          route: h.conversation_id ? `/c/${h.conversation_id}` : '/chat',
        }));

        const items =
          historyItems.length > 0
            ? historyItems
                .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                .slice(0, 8)
            : [
                ...tasks.map((t) => ({
                  id: 't_' + t.id,
                  title: t.label,
                  subtitle: `Agent task · ${t.status}`,
                  timestamp: t.created_at,
                  route: '/tasks',
                })),
                ...notes.map((n) => ({
                  id: 'n_' + n.id,
                  title: n.title,
                  subtitle: `Note · ${n.priority} priority`,
                  timestamp: n.updated_at,
                  route: '/notes',
                })),
              ]
                .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                .slice(0, 8);

        setActivity(items);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [threads]);

  const quickActions = [
    {
      label: 'Voice mode',
      desc: 'Talk hands-free',
      icon: AudioLines,
      route: '/voice',
    },
    {
      label: 'Vision scan',
      desc: 'Camera & face intel',
      icon: Eye,
      route: '/vision',
    },
    {
      label: 'Research',
      desc: 'Compile a dossier',
      icon: Search,
      route: '/research',
    },
    {
      label: 'Launch task',
      desc: 'Autonomous agent',
      icon: Bot,
      route: '/tasks',
    },
  ];

  const subsystems = health?.subsystems ?? [
    {
      name: 'Streaming Chat Engine',
      detail: 'SSE & confirmation hooks',
      status: 'ok' as const,
    },
    {
      name: 'Semantic Memory Store',
      detail: 'Vector recall enabled',
      status: 'ok' as const,
    },
    {
      name: 'Background Scheduler',
      detail: '30s heartbeat active',
      status: 'ok' as const,
    },
    {
      name: 'Vision & Face DB',
      detail: 'Local embeddings ready',
      status: 'ok' as const,
    },
  ];

  const displayName = user?.display_name || user?.username || 'there';

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Greeting + status */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Welcome back, {displayName}</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Overview of your personal AI operating system, connected services, and activity.
            </p>
          </div>
          <div
            className={`inline-flex items-center gap-2 text-xs font-medium ${
              health?.status === 'degraded'
                ? 'text-amber-500'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {health?.status === 'degraded' ? (
              <AlertTriangle className="w-4 h-4" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>
              {health?.status === 'degraded'
                ? 'Some subsystems degraded'
                : 'All core systems operational'}
              {health?.version ? ` · v${health.version}` : ''}
            </span>
          </div>
        </div>

        {/* Quick actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setQuickResearchOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Search className="w-4 h-4" />
            <span>Quick research</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickTaskOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Bot className="w-4 h-4" />
            <span>New agent task</span>
          </button>
          <button
            type="button"
            onClick={() => updateSettings({ speak_replies: !settings.speak_replies })}
            aria-pressed={settings.speak_replies}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
          >
            {settings.speak_replies ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span>Voice replies {settings.speak_replies ? 'on' : 'off'}</span>
          </button>
        </div>

        {/* Stat cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Messages', value: stats.messages, route: '/chat' },
            {
              label: 'Tasks completed',
              value: stats.tasksDone,
              route: '/tasks',
            },
            { label: 'Notes', value: stats.notes, route: '/library' },
            {
              label: 'Active reminders',
              value: stats.reminders,
              route: '/schedules',
            },
          ].map((card) => (
            <button
              key={card.label}
              type="button"
              onClick={() => navigate(card.route)}
              className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-left hover:border-accent"
            >
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">{card.label}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums">
                {loading ? '—' : card.value}
              </p>
            </button>
          ))}
        </div>

        {/* Backend totals + quick command */}
        <div className="space-y-3">
          <h2 className="text-base font-semibold">Workspace totals</h2>
          <DashboardKpis />
        </div>
        <QuickCommandBox />

        {/* Quick Actions */}
        <div className="space-y-3">
          <h2 className="text-base font-semibold">Quick actions</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {quickActions.map((qa) => {
              const Icon = qa.icon;
              return (
                <button
                  key={qa.label}
                  type="button"
                  onClick={() => navigate(qa.route)}
                  className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-left hover:border-accent space-y-2"
                >
                  <Icon className="w-5 h-5 text-accent" />
                  <div>
                    <p className="text-sm font-medium">{qa.label}</p>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">{qa.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Service Tiles */}
        <div className="space-y-3">
          <h2 className="text-base font-semibold">Connected services</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => openSettingsModal('integrations')}
              className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-left hover:border-accent space-y-2"
            >
              <div className="flex items-center justify-between">
                <Mail className="w-4 h-4 text-accent" />
                <span
                  className={`text-xs font-medium ${
                    googleStatus.connected
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-500'
                  }`}
                >
                  {googleStatus.connected ? 'Connected' : 'Not linked'}
                </span>
              </div>
              <p className="text-sm font-semibold">Google Workspace</p>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Gmail, Calendar & Drive</p>
            </button>

            <button
              type="button"
              onClick={() => openSettingsModal('integrations')}
              className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-left hover:border-accent space-y-2"
            >
              <div className="flex items-center justify-between">
                <Music className="w-4 h-4 text-emerald-500" />
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  {spotify.connected ? 'Connected' : 'Offline'}
                </span>
              </div>
              <p className="text-sm font-semibold">Spotify</p>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                {spotify.current_track
                  ? `${spotify.current_track.title} — ${spotify.current_track.artist}`
                  : 'Ready to play'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => openSettingsModal('integrations')}
              className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-left hover:border-accent space-y-2"
            >
              <div className="flex items-center justify-between">
                <Home className="w-4 h-4 text-amber-500" />
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {ha.connected ? `${ha.entity_count} entities` : 'Offline'}
                </span>
              </div>
              <p className="text-sm font-semibold">Home Assistant</p>
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">Smart home bridge</p>
            </button>
          </div>
        </div>

        <SystemInfoPanel />

        {/* Subsystem Health & Recent Activity */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
            <h2 className="text-base font-semibold">Subsystem health</h2>
            <div className="divide-y divide-black/5 dark:divide-white/5">
              {subsystems.map((sub) => {
                const isOk = sub.status === 'ok';
                const isDown = sub.status === 'down';
                return (
                  <div key={sub.name} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">{sub.name}</p>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                        {sub.detail || 'Operational'}
                        {'latency_ms' in sub && typeof sub.latency_ms === 'number'
                          ? ` · ${sub.latency_ms}ms`
                          : ''}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        isOk
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : isDown
                            ? 'text-red-500'
                            : 'text-amber-500'
                      }`}
                    >
                      {isOk ? 'Healthy' : isDown ? 'Down' : 'Degraded'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-7 p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
            <h2 className="text-base font-semibold">Recent activity</h2>
            {activity.length === 0 ? (
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b] py-6 text-center">
                No recent activity yet.
              </p>
            ) : (
              <div className="divide-y divide-black/5 dark:divide-white/5">
                {activity.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.route)}
                    className="w-full py-3 flex items-center justify-between gap-4 text-left hover:opacity-80"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{item.title}</p>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                        {item.subtitle}
                      </p>
                    </div>
                    <span className="text-xs text-[#676767] dark:text-[#9b9b9b] shrink-0 tabular-nums">
                      {formatRelativeTime(item.timestamp)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
