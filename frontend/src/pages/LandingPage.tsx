import React from 'react';
import { Link } from 'react-router-dom';
import {
  AudioLines,
  Bot,
  CalendarClock,
  Eye,
  Home,
  Mail,
  MessageCircle,
  Monitor,
} from 'lucide-react';
import { VoiceOrb } from '../components/voice/VoiceOrb';

const CAPABILITIES = [
  {
    icon: AudioLines,
    title: 'Voice',
    desc: 'Hands-free calm voice mode with “Hey Jarvis” wake word, barge-in interruption, and natural TTS.',
  },
  {
    icon: Eye,
    title: 'Vision & OSINT',
    desc: 'Live camera face recognition, scene analysis, reverse search, and time-limited event scanner links.',
  },
  {
    icon: Bot,
    title: 'Agents',
    desc: 'Dispatch asynchronous multi-step background agents with transparent step logs and markdown reports.',
  },
  {
    icon: Mail,
    title: 'Gmail, Calendar & Drive',
    desc: 'Summarize priority emails, check schedules, and draft replies with human-in-the-loop confirmation.',
  },
  {
    icon: Home,
    title: 'Spotify + Smart Home',
    desc: 'Control music playback and Home Assistant entities directly from chat or voice commands.',
  },
  {
    icon: MessageCircle,
    title: 'SMS & WhatsApp',
    desc: 'Resolve contacts by name and send confirmed SMS or WhatsApp messages effortlessly.',
  },
  {
    icon: Monitor,
    title: 'Computer Use',
    desc: 'Permission-gated desktop vision and GUI automation with live frame streaming and action logs.',
  },
  {
    icon: CalendarClock,
    title: 'Scheduling',
    desc: 'Run autonomous morning briefings and recurring monitors with instant completion alerts.',
  },
];

export function LandingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#212121] text-[#0d0d0d] dark:text-[#ececec]">
      {/* Clean 3-zone top bar */}
      <header className="w-full max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        <Link to="/" className="text-lg font-semibold tracking-tight whitespace-nowrap shrink-0">
          JARVIS
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-sm text-[#676767] dark:text-[#9b9b9b]">
          <a href="#capabilities" className="hover:text-[#0d0d0d] dark:hover:text-[#ececec] whitespace-nowrap">
            Capabilities
          </a>
          <Link to="/chat" className="hover:text-[#0d0d0d] dark:hover:text-[#ececec] whitespace-nowrap">
            Workspace
          </Link>
          <Link to="/privacy-policy" className="hover:text-[#0d0d0d] dark:hover:text-[#ececec] whitespace-nowrap">
            Privacy
          </Link>
        </nav>

        <Link
          to="/login"
          className="px-4 py-2 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white whitespace-nowrap shrink-0"
        >
          Log in
        </Link>
      </header>

      {/* Hero with Orb */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-12 sm:py-20 space-y-20">
        <section className="flex flex-col items-center text-center max-w-2xl mx-auto space-y-6">
          <VoiceOrb state="idle" size={184} interactive={false} />
          <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-balance">
            Your personal AI operating system.
          </h1>
          <p className="text-base sm:text-lg text-[#676767] dark:text-[#9b9b9b] leading-relaxed">
            Chat, voice, live vision, OSINT research, autonomous agents, and desktop automation —
            unified inside one calm, privacy-first interface.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to="/login"
              className="px-6 py-3 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white whitespace-nowrap"
            >
              Get started
            </Link>
            <Link
              to="/signup"
              className="px-6 py-3 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
            >
              Create account
            </Link>
          </div>
        </section>

        {/* 8 Capability Cards */}
        <section id="capabilities" className="space-y-6">
          <div className="text-center space-y-1.5">
            <h2 className="text-2xl font-semibold">Eight integrated capabilities</h2>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Everything starts from a single conversation and expands when you need specialized tools.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.title}
                  className="p-5 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
                >
                  <div className="w-9 h-9 rounded-xl bg-[#3b82f6]/15 text-[#3b82f6] flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-semibold">{cap.title}</h3>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b] leading-relaxed">
                    {cap.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-8 border-t border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-[#676767] dark:text-[#9b9b9b]">
        <span>JARVIS Personal AI OS</span>
        <div className="flex items-center gap-5">
          <Link to="/privacy-policy" className="hover:underline">
            Privacy Policy
          </Link>
          <Link to="/login" className="hover:underline">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
