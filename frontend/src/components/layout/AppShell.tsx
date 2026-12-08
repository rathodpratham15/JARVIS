import React, { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAppContext } from '../../hooks/useAppContext';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { StatusBar } from './StatusBar';
import { SearchChatsModal } from './SearchChatsModal';
import { QuickResearchModal } from './QuickResearchModal';
import { QuickTaskModal } from './QuickTaskModal';
import { OnboardingModal } from './OnboardingModal';
import { SettingsModal } from './SettingsModal';
import { GlobalConfirmations } from '../ops/GlobalConfirmations';

export function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    toggleSidebar,
    setSearchModalOpen,
    setTemporaryChat,
    closeSettingsModal,
    setQuickResearchOpen,
    setQuickTaskOpen,
    setOnboardingOpen,
    setMobileMenuOpen,
    openSettingsModal,
    refreshGoogleStatus,
  } = useAppContext();

  // OAuth return handling: ?spotify=connected|error&reason= and ?google=...
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const spotify = params.get('spotify');
    const google = params.get('google');
    if (!spotify && !google) return;
    const reason = (params.get('reason') || '').replace(/_/g, ' ');
    if (spotify) {
      if (spotify === 'connected') toast.success('Spotify connected.');
      else toast.error(`Spotify connection failed${reason ? `: ${reason}` : '.'}`);
    }
    if (google) {
      if (google === 'connected' || google === 'success') {
        toast.success('Google connected.');
        refreshGoogleStatus();
      } else {
        toast.error(`Google connection failed${reason ? `: ${reason}` : '.'}`);
      }
    }
    openSettingsModal('integrations');
    // On the /settings page the panel is embedded, so do not leave the modal open on top of it.
    if (location.pathname === '/settings') closeSettingsModal();
    params.delete('spotify');
    params.delete('google');
    params.delete('reason');
    const qs = params.toString();
    navigate(`${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`, { replace: true });
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Global keyboard shortcuts: Cmd/Ctrl+K, Cmd/Ctrl+Shift+O, Cmd/Ctrl+B, Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen(true);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setTemporaryChat(false);
        navigate('/chat');
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      } else if (e.key === 'Escape') {
        setSearchModalOpen(false);
        closeSettingsModal();
        setQuickResearchOpen(false);
        setQuickTaskOpen(false);
        setOnboardingOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    navigate,
    toggleSidebar,
    setSearchModalOpen,
    setTemporaryChat,
    closeSettingsModal,
    setQuickResearchOpen,
    setQuickTaskOpen,
    setOnboardingOpen,
    setMobileMenuOpen,
  ]);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white dark:bg-[#212121] text-[#0d0d0d] dark:text-[#ececec]">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <TopBar />
        <main className="flex-1 min-h-0 overflow-hidden">
          <Outlet />
        </main>
        <StatusBar />
      </div>

      <SearchChatsModal />
      <QuickResearchModal />
      <QuickTaskModal />
      <OnboardingModal />
      <SettingsModal />
      <GlobalConfirmations />
    </div>
  );
}
