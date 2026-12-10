import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AudioLines,
  Bell,
  BookOpen,
  BookUser,
  Bot,
  Brain,
  Briefcase,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Eye,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  Plug,
  ScanFace,
  Search,
  Settings,
  Shield,
  Sparkles,
  SquarePen,
  StickyNote,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { PERSONALITIES, useAppContext } from '../../hooks/useAppContext';
import { getInitials } from '../../lib/utils';
import { ConfirmDialog } from '../common/ConfirmDialog';

export function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    user,
    logout,
    theme,
    toggleTheme,
    sidebarCollapsed,
    toggleSidebar,
    mobileMenuOpen,
    setMobileMenuOpen,
    threads,
    renameThread,
    togglePinThread,
    deleteThread,
    badges,
    settings,
    updateSettings,
    openSettingsModal,
    setSearchModalOpen,
    setTemporaryChat,
  } = useAppContext();

  const [toolsOpen, setToolsOpen] = useState(true);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [openThreadMenuId, setOpenThreadMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deletingThreadId, setDeletingThreadId] = useState<string | null>(null);

  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      setOpenThreadMenuId(null);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const go = (path: string) => {
    navigate(path);
    setMobileMenuOpen(false);
  };

  const handleNewChat = () => {
    setTemporaryChat(false);
    go('/chat');
  };

  const isActive = (path: string) => {
    if (path === '/chat') return location.pathname === '/chat' || location.pathname === '/';
    return location.pathname === path || location.pathname.startsWith(path + '/');
  };

  const pinnedThreads = threads.filter((t) => t.pinned);
  const recentThreads = threads.filter((t) => !t.pinned);

  const primaryItems = [
    { label: 'Voice', path: '/voice', icon: AudioLines },
    { label: 'Vision', path: '/vision', icon: Eye },
    { label: 'Research', path: '/research', icon: Search },
    { label: 'Library', path: '/library', icon: BookOpen },
  ];

  const toolItems = [
    { label: 'Agent Tasks', path: '/tasks', icon: Bot, badge: badges.runningTasks },
    { label: 'Schedules', path: '/schedules', icon: CalendarClock, badge: badges.activeSchedules },
    { label: 'Computer Use', path: '/computer', icon: Monitor },
    { label: 'Contacts', path: '/contacts', icon: BookUser },
    { label: 'My Contacts', path: '/people', icon: ScanFace },
    { label: 'Workspace', path: '/workspace', icon: Briefcase },
    { label: 'Notes', path: '/notes', icon: StickyNote },
    { label: 'Reminders', path: '/reminders', icon: Bell, badge: badges.dueReminders },
    { label: 'Memory', path: '/memory', icon: Brain },
    { label: 'Plugins', path: '/plugins', icon: Plug },
  ];

  const renderThreadRow = (thread: (typeof threads)[number]) => {
    const threadKey = thread.conversation_id || thread.id;
    const active =
      location.pathname === `/c/${threadKey}` || location.pathname === `/chat/${threadKey}`;
    const isRenaming = renamingId === thread.id;

    return (
      <div
        key={thread.id}
        className={`group relative flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm cursor-pointer ${
          active
            ? 'bg-black/8 dark:bg-[#2a2a2a] text-[#0d0d0d] dark:text-[#ececec] font-medium'
            : 'text-[#404040] dark:text-[#c9c9c9] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
        }`}
        onClick={() => {
          if (!isRenaming) go(`/c/${threadKey}`);
        }}
      >
        <MessageSquare className="w-4 h-4 shrink-0 text-[#676767] dark:text-[#9b9b9b]" />
        {isRenaming ? (
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => {
              renameThread(thread.id, renameValue);
              setRenamingId(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                renameThread(thread.id, renameValue);
                setRenamingId(null);
              } else if (e.key === 'Escape') {
                setRenamingId(null);
              }
            }}
            className="flex-1 min-w-0 bg-white dark:bg-[#171717] px-1.5 py-0.5 rounded-md text-xs border border-accent focus:outline-none"
          />
        ) : (
          <span className="flex-1 truncate">{thread.title}</span>
        )}

        {!isRenaming && (
          <div
            className="relative shrink-0"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() =>
                setOpenThreadMenuId((prev) => (prev === thread.id ? null : thread.id))
              }
              aria-label={`Options for ${thread.title}`}
              className={`p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 ${
                openThreadMenuId === thread.id
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {openThreadMenuId === thread.id && (
              <div
                role="menu"
                className="absolute right-0 top-7 w-40 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-1 z-50 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRenamingId(thread.id);
                    setRenameValue(thread.title);
                    setOpenThreadMenuId(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    togglePinThread(thread.id);
                    setOpenThreadMenuId(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <Pin className="w-3.5 h-3.5" />
                  <span>{thread.pinned ? 'Unpin' : 'Pin'}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDeletingThreadId(threadKey);
                    setOpenThreadMenuId(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-red-600 dark:text-red-400 hover:bg-red-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const displayName = user?.display_name || user?.username || 'Guest';

  const sidebarContent = (
    <div className="flex flex-col h-full w-[260px] bg-white dark:bg-[#171717] border-r border-black/10 dark:border-white/10 select-none">
      {/* Top Row: JARVIS wordmark + search + collapse */}
      <div className="flex items-center justify-between px-3.5 h-14 shrink-0">
        <button
          type="button"
          onClick={handleNewChat}
          className="text-base font-semibold tracking-tight text-[#0d0d0d] dark:text-[#ececec] px-1.5 whitespace-nowrap"
        >
          <span className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-black text-white text-sm font-bold dark:bg-white dark:text-black">J</span>
            <span className="text-lg font-semibold tracking-tight lowercase">jarvis</span>
          </span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setSearchModalOpen(true)}
            aria-label="Search chats (Cmd+K)"
            title="Search chats (Cmd+K)"
            className="p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a] hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (mobileMenuOpen) setMobileMenuOpen(false);
              else toggleSidebar();
            }}
            aria-label="Collapse sidebar (Cmd+B)"
            title="Collapse sidebar (Cmd+B)"
            className="p-2 rounded-xl text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-[#2a2a2a] hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Scrollable Nav + History */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-4">
        {/* Primary entries (including Library directly above Tools) */}
        <nav aria-label="Primary navigation" className="space-y-0.5">
          <button
            type="button"
            onClick={handleNewChat}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-medium ${
              isActive('/chat')
                ? 'bg-black/8 dark:bg-[#2a2a2a] text-[#0d0d0d] dark:text-[#ececec]'
                : 'bg-black/5 dark:bg-[#242424] text-[#0d0d0d] dark:text-[#ececec] hover:bg-black/10 dark:hover:bg-[#2f2f2f]'
            }`}
          >
            <SquarePen className="w-4 h-4 shrink-0" />
            <span className="truncate">New chat</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setSearchModalOpen(true);
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm text-[#404040] dark:text-[#d4d4d4] hover:bg-black/5 dark:hover:bg-[#2a2a2a]"
          >
            <Search className="w-4 h-4 shrink-0 text-[#676767] dark:text-[#9b9b9b]" />
            <span className="truncate">Search chats</span>
          </button>

          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => go(item.path)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm ${
                  active
                    ? 'bg-black/8 dark:bg-[#2a2a2a] text-[#0d0d0d] dark:text-[#ececec] font-medium'
                    : 'text-[#404040] dark:text-[#d4d4d4] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 text-[#676767] dark:text-[#9b9b9b]" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Collapsible Tools Section (below Library) */}
        <div>
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-medium text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
          >
            <span>Tools</span>
            {toolsOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>

          {toolsOpen && (
            <div className="mt-0.5 space-y-0.5">
              {toolItems.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => go(item.path)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-sm ${
                      active
                        ? 'bg-black/8 dark:bg-[#2a2a2a] text-[#0d0d0d] dark:text-[#ececec] font-medium'
                        : 'text-[#404040] dark:text-[#d4d4d4] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 text-[#676767] dark:text-[#9b9b9b]" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="text-xs font-medium tabular-nums text-accent shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Pinned Chats */}
        {pinnedThreads.length > 0 && (
          <div>
            <div className="px-2.5 py-1 text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
              Pinned
            </div>
            <div className="mt-0.5 space-y-0.5">{pinnedThreads.map(renderThreadRow)}</div>
          </div>
        )}

        {/* Recent Chats */}
        <div>
          <div className="px-2.5 py-1 text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
            Recent chats
          </div>
          {recentThreads.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
              No recent conversations yet.
            </p>
          ) : (
            <div className="mt-0.5 space-y-0.5">{recentThreads.map(renderThreadRow)}</div>
          )}
        </div>

        {/* Footer area links: Permissions & Settings */}
        <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-0.5">
          <button
            type="button"
            onClick={() => go('/permissions')}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm ${
              isActive('/permissions')
                ? 'bg-black/8 dark:bg-[#2a2a2a] text-[#0d0d0d] dark:text-[#ececec] font-medium'
                : 'text-[#404040] dark:text-[#d4d4d4] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
            }`}
          >
            <Shield className="w-4 h-4 shrink-0 text-[#676767] dark:text-[#9b9b9b]" />
            <span>Permissions</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              openSettingsModal('general');
            }}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm ${
              isActive('/settings')
                ? 'bg-black/8 dark:bg-[#2a2a2a] text-[#0d0d0d] dark:text-[#ececec] font-medium'
                : 'text-[#404040] dark:text-[#d4d4d4] hover:bg-black/5 dark:hover:bg-[#2a2a2a]'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0 text-[#676767] dark:text-[#9b9b9b]" />
            <span>Settings</span>
          </button>
        </div>
      </div>

      {/* Bottom-pinned User Row */}
      <div
        className="relative p-2.5 border-t border-black/10 dark:border-white/10 shrink-0"
        ref={userMenuRef}
      >
        <button
          type="button"
          onClick={() => setUserMenuOpen((v) => !v)}
          className="w-full flex items-center gap-3 px-2 py-2 rounded-xl hover:bg-black/5 dark:hover:bg-[#2a2a2a] text-left"
        >
          <div className="w-8 h-8 rounded-full bg-accent text-white text-xs font-semibold flex items-center justify-center shrink-0">
            {getInitials(displayName)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[#0d0d0d] dark:text-[#ececec] truncate">
              {displayName}
            </p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
              {[user?.role, user?.plan].filter(Boolean).join(' · ')}
            </p>
          </div>
        </button>

        {userMenuOpen && (
          <div
            role="menu"
            className="absolute bottom-16 left-2.5 right-2.5 rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 py-1.5 z-50 shadow-xl"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setUserMenuOpen(false);
                go('/dashboard');
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
            >
              <LayoutDashboard className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setUserMenuOpen(false);
                openSettingsModal('general');
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
            >
              <Settings className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
              <span>Settings</span>
            </button>
            <div className="px-3.5 py-2">
              <div className="flex items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b] mb-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Personality</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {PERSONALITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      updateSettings({ personality: p });
                      toast.success(`Personality: ${p}`);
                    }}
                    className={`px-2 py-1 rounded-lg text-xs text-center ${
                      settings.personality === p
                        ? 'bg-accent text-white font-medium'
                        : 'bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => toggleTheme()}
              className="w-full flex items-center justify-between px-3.5 py-2 text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
            >
              <span className="flex items-center gap-2.5">
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                ) : (
                  <Moon className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b]" />
                )}
                <span>Theme</span>
              </span>
              <span className="text-xs text-[#676767] dark:text-[#9b9b9b] capitalize">
                {theme}
              </span>
            </button>
            <div className="my-1 border-t border-black/10 dark:border-white/10" />
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                setUserMenuOpen(false);
                await logout();
                navigate('/');
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-500/10"
            >
              <LogOut className="w-4 h-4" />
              <span>Log out</span>
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingThreadId)}
        title="Delete chat?"
        description="This will permanently remove the conversation from your history."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deletingThreadId) {
            await deleteThread(deletingThreadId);
            if (
              location.pathname === `/c/${deletingThreadId}` ||
              location.pathname === `/chat/${deletingThreadId}`
            ) {
              navigate('/chat');
            }
            toast.success('Chat deleted.');
          }
          setDeletingThreadId(null);
        }}
        onCancel={() => setDeletingThreadId(null)}
      />
    </div>
  );

  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden md:block shrink-0 transition-[width] duration-150 overflow-hidden ${
          sidebarCollapsed ? 'w-0' : 'w-[260px]'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex bg-black/60"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()}>{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
