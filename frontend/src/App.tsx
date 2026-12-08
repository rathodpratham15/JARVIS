import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from './components/layout/AppShell';
import { AppProvider, useAppContext } from './hooks/useAppContext';
import { AuthCallbackPage, LoginPage, SignupPage } from './pages/AuthPages';
import { ChatPage } from './pages/ChatPage';
import { ComputerUsePage } from './pages/ComputerUsePage';
import { ContactsPage } from './pages/ContactsPage';
import { DashboardPage } from './pages/DashboardPage';
import { LandingPage } from './pages/LandingPage';
import { LibraryPage } from './pages/LibraryPage';
import { MemoryPage } from './pages/MemoryPage';
import { NotesPage } from './pages/NotesPage';
import { PeoplePage } from './pages/PeoplePage';
import { PermissionsPage } from './pages/PermissionsPage';
import { PluginsPage } from './pages/PluginsPage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { PublicScanPage } from './pages/PublicScanPage';
import { RemindersPage } from './pages/RemindersPage';
import { ResearchPage } from './pages/ResearchPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import { VisionPage } from './pages/VisionPage';
import { VoicePage } from './pages/VoicePage';
import { WorkspacePage } from './pages/WorkspacePage';

function RootRoute() {
  const { user } = useAppContext();
  if (user) {
    return <Navigate to="/chat" replace />;
  }
  return <LandingPage />;
}

function AppRoutes() {
  return (
    <Routes>
      {/* Standalone / Public routes */}
      <Route path="/" element={<RootRoute />} />
      <Route path="/welcome" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
      <Route path="/scan" element={<PublicScanPage />} />

      {/* Main ChatGPT-style workspace shell */}
      <Route element={<AppShell />}>
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/chat/:id" element={<ChatPage />} />
        <Route path="/c/:id" element={<ChatPage />} />
        <Route path="/voice" element={<VoicePage />} />
        <Route path="/vision" element={<VisionPage />} />
        <Route path="/research" element={<ResearchPage />} />
        <Route path="/library" element={<LibraryPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/schedules" element={<SchedulesPage />} />
        <Route path="/computer" element={<ComputerUsePage />} />
        <Route path="/contacts" element={<ContactsPage />} />
        <Route path="/people" element={<PeoplePage />} />
        <Route path="/workspace" element={<WorkspacePage />} />
        <Route path="/notes" element={<NotesPage />} />
        <Route path="/reminders" element={<RemindersPage />} />
        <Route path="/memory" element={<MemoryPage />} />
        <Route path="/plugins" element={<PluginsPage />} />
        <Route path="/permissions" element={<PermissionsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/chat" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <AppRoutes />
        <Toaster position="bottom-right" richColors closeButton />
      </AppProvider>
    </BrowserRouter>
  );
}
