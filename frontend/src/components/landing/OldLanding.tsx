import React, { useState } from "react";

const JarvisOrb3D = React.lazy(() =>
  import("./JarvisOrb3D").then((m) => ({ default: m.JarvisOrb3D }))
);
import { DownloadSection } from "./DownloadSection";
import { useDownloads } from "./useDownloads";
import { VoiceDemo, VisionDemo, AgentDemo, ResearchDemo, ComputerDemo } from "./DemoSimulations";

interface LandingPageProps {
  onEnter: () => void;
}

const FEATURE_DATA: Record<string, {
  categoryBadge: string;
  title: string;
  subtitle: string;
  feedTitle: string;
  hudMode: string;
  hudSub: string;
  hudIcon: string;
  hudStatus: string;
  bullets: string[];
  techPipeline: string;
  videoSrc: string;
}> = {
  voice: {
    categoryBadge: "FEATURE PROTOCOL 01",
    title: "VOICE MODE",
    subtitle: "Zero-latency neural conversation loop with custom acoustic synthesis",
    feedTitle: "FEED: VOICE_SYNTHESIS_STREAM.MP4",
    hudMode: "[SUBROUTINE: VOICE_MODE_ACTIVE]",
    hudSub: "SYNTHETIC AUDIO WAVEFORM ENGINE",
    hudIcon: "🎤",
    hudStatus: '"Hey SAKHA, what is on my calendar today?"',
    bullets: [
      'Wake-word activation: <strong class="text-white">"Hey SAKHA"</strong>',
      'Speech-to-text via <strong class="text-white">Whisper</strong>',
      '<strong class="text-white">ElevenLabs</strong> neural TTS response',
      "Full hands-free conversation loop",
    ],
    techPipeline: "Whisper STT → Groq LLaMA inference → ElevenLabs TTS → Web Audio API",
    videoSrc: "",
  },
  vision: {
    categoryBadge: "FEATURE PROTOCOL 02",
    title: "VISION & OSINT",
    subtitle: "Real-time biometric facial recognition and autonomous intelligence dossier assembly",
    feedTitle: "FEED: OPTICAL_BIOMETRIC_SCAN.MP4",
    hudMode: "[SUBROUTINE: VISION_OSINT_ACTIVE]",
    hudSub: "INSIGHTFACE BIOMETRICS & GEMINI VISION",
    hudIcon: "👁️",
    hudStatus: "TARGET IDENTIFIED: LOCK ACQUIRED (99.4%)",
    bullets: [
      'Camera detects a face using <strong class="text-white">InsightFace</strong> biometrics',
      '<strong class="text-white">Gemini Vision</strong> reverse-searches the image',
      "Research pipeline builds a full public-profile dossier",
      "Dossier appears alongside the face match in real time",
    ],
    techPipeline: "InsightFace buffalo_sc → Gemini Vision → Tavily Search → LLM synthesis",
    videoSrc: "",
  },
  agent: {
    categoryBadge: "FEATURE PROTOCOL 03",
    title: "AGENT LOOP",
    subtitle: "Autonomous multi-step planning, tool orchestration, self-correction, and streaming",
    feedTitle: "FEED: AUTONOMOUS_REACT_LOOP.MP4",
    hudMode: "[SUBROUTINE: AGENT_REACT_LOOP]",
    hudSub: "RECURSIVE TASK PLANNING & TOOL DISPATCH",
    hudIcon: "🤖",
    hudStatus: "STEP 3/4: TAVILY WEB PROBE EXECUTED. ADAPTING PLAN...",
    bullets: [
      "User gives a multi-step task in natural language",
      "Agent autonomously plans the required steps",
      "Uses web search and custom tool calls to execute",
      "Self-corrects and streams the final result",
    ],
    techPipeline: "Groq LLaMA ReAct loop → Tavily → Custom tools → Streaming SSE",
    videoSrc: "",
  },
  research: {
    categoryBadge: "FEATURE PROTOCOL 04",
    title: "RESEARCH PIPELINE",
    subtitle: "Multi-threaded parallel intelligence gathering and structured profile synthesis",
    feedTitle: "FEED: DEEP_OSINT_SYNTHESIS.MP4",
    hudMode: "[SUBROUTINE: DEEP_RESEARCH_MATRIX]",
    hudSub: "5X PARALLEL OSINT WEB DISPATCH",
    hudIcon: "🔬",
    hudStatus: "5 PARALLEL WEB QUERIES COMPLETE. COMPILING PROFILE...",
    bullets: [
      "Ask about any person or company",
      "Five parallel web searches run simultaneously",
      "LLM synthesises findings into a structured dossier",
      "Sources cited alongside the generated profile",
    ],
    techPipeline: "Tavily parallel search → Dedup → Groq synthesis → JSON profile",
    videoSrc: "",
  },
  computer: {
    categoryBadge: "FEATURE PROTOCOL 05",
    title: "COMPUTER USE",
    subtitle: "Direct visual screen comprehension and automated mouse/keyboard execution",
    feedTitle: "FEED: COMPUTER_USE_AGENT.MP4",
    hudMode: "[SUBROUTINE: DESKTOP_AUTOMATION_ACTIVE]",
    hudSub: "PIL SCREENSHOT & PYAUTOGUI ACTION LOOP",
    hudIcon: "🖥️",
    hudStatus: "LOCATED BUTTON [EXPORT]. DISPATCHING SYNTHETIC CLICK...",
    bullets: [
      "SAKHA captures a screenshot of the current screen",
      '<strong class="text-white">Gemini Vision</strong> interprets what is visible',
      "Agent plans: click, type, or scroll — then executes",
      '<strong class="text-white">PyAutoGUI</strong> acts and repeats until task is done',
    ],
    techPipeline: "PIL screenshot → Gemini Vision → Action plan → PyAutoGUI execution",
    videoSrc: "",
  },
};

const TABS = ["voice", "vision", "agent", "research", "computer"] as const;
type TabKey = typeof TABS[number];
const TAB_LABELS: Record<TabKey, string> = {
  voice: "🎤 Voice mode",
  vision: "👁️ Vision & OSINT",
  agent: "🤖 Agent loop",
  research: "🔬 Research",
  computer: "🖥️ Computer use",
};

const CAPABILITIES = [
  { icon: "🎤", title: "VOICE MODE", desc: "Hands-free conversation with Picovoice wake word, Whisper STT, and ElevenLabs neural TTS.", tech: "PICOVOICE + WHISPER + ELEVENLABS" },
  { icon: "👁️", title: "VISION & OSINT", desc: "Real-time face recognition and autonomous intelligence dossier assembly.", tech: "INSIGHTFACE + GEMINI VISION" },
  { icon: "🤖", title: "AGENT LOOP", desc: "Multi-step autonomous planning, tool orchestration, and self-correction.", tech: "REACT LOOP + SSE STREAMING" },
  { icon: "📧", title: "GMAIL / CALENDAR / DRIVE", desc: "Read, send, search Gmail; create calendar events; manage Drive files.", tech: "GOOGLE WORKSPACE OAUTH" },
  { icon: "🎵", title: "SPOTIFY + SMART HOME", desc: "Control music playback and Home Assistant devices by voice or command.", tech: "SPOTIFY OAUTH + HA REST API" },
  { icon: "📱", title: "SMS & WHATSAPP", desc: "Send messages to contacts by name via the agent — runs on the server 24/7.", tech: "TWILIO + CONTACT STORE" },
  { icon: "🖥️", title: "COMPUTER USE", desc: "See and interact with the desktop — screenshot, click, type, and hotkeys.", tech: "PYAUTOGUI + GEMINI VISION" },
  { icon: "⏰", title: "AUTONOMOUS SCHEDULING", desc: "Agent tasks on interval, daily, weekly, monthly, or yearly recurrence.", tech: "BACKGROUND CRON DAEMON" },
];

const STACK = [
  "Python 3.12", "Flask", "React 18", "TypeScript", "TailwindCSS",
  "Groq LLaMA", "Meta Llama 3.3", "Gemini Vision", "OpenAI",
  "ElevenLabs TTS", "Whisper STT", "InsightFace", "Picovoice",
  "SQLite", "Tavily Search", "Google OAuth", "Twilio",
  "Spotify API", "Home Assistant", "Capacitor", "PWA",
];

const GITHUB = "https://github.com/rathodpratham15/JARVIS";

export const LandingPage: React.FC<LandingPageProps> = ({ onEnter }) => {
  const [activeTab, setActiveTab] = useState<TabKey>("voice");
  const data = FEATURE_DATA[activeTab];
  const downloads = useDownloads();
  const hasDownload = Boolean(downloads && (downloads.mac || downloads.windows));

  const navLink = "text-sm text-neutral-600 hover:text-black transition-colors";
  const pill = "inline-flex items-center gap-2 rounded-full border border-neutral-200 bg-white px-3.5 py-1.5 text-xs text-neutral-600 shadow-sm";
  const btnPrimary = "inline-flex items-center justify-center gap-2 rounded-xl bg-black px-6 py-3 text-sm font-semibold text-white hover:bg-neutral-800 transition-colors";
  const btnOutline = "inline-flex items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white px-6 py-3 text-sm font-medium text-neutral-900 hover:bg-neutral-50 transition-colors";
  const eyebrow = "font-mono text-xs uppercase tracking-widest text-neutral-500";

  return (
    <div className="min-h-screen bg-white text-neutral-950 antialiased overflow-x-hidden" style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
      <style>{`html { scroll-behavior: smooth; }`}</style>

      {/* ── NAV ── */}
      <header className="sticky top-0 z-50 w-full bg-white/80 backdrop-blur-md border-b border-neutral-100">
        <div className="max-w-6xl mx-auto px-5 h-16 flex items-center justify-between">
          <a href="#top" className="flex items-center gap-2.5">
            <img src="/logo-mark.svg" alt="" className="h-9 w-9 rounded-xl" />
            <span className="text-lg font-semibold tracking-tight">sakha</span>
          </a>
          <nav className="hidden md:flex items-center gap-8">
            <a href="#capabilities" className={navLink}>Capabilities</a>
            <a href="#demo" className={navLink}>Demo</a>
            <a href="#architecture" className={navLink}>Architecture</a>
            <a href="#download" className={navLink}>Download</a>
            <a href={GITHUB} target="_blank" rel="noopener noreferrer" className={navLink}>GitHub</a>
          </nav>
          <button onClick={onEnter} className="rounded-xl bg-black px-5 py-2 text-sm font-semibold text-white hover:bg-neutral-800 transition-colors">
            Sign in
          </button>
        </div>
      </header>

      {/* ── HERO ── */}
      <section id="top" className="px-5 pt-20 pb-16 lg:pt-28">
        <div className="max-w-4xl mx-auto text-center space-y-8">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <span className={`${pill} font-mono`}>
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              Self-hosted AI OS · <span className="font-semibold text-emerald-700">v3.0</span>
            </span>
            <span className={`${pill} font-mono`}>Voice · Vision · Agents</span>
          </div>

          <div className="flex justify-center mb-2">
            <React.Suspense fallback={<div style={{ width: 300, height: 300 }} />}>
              <JarvisOrb3D voiceState="idle" size={300} />
            </React.Suspense>
          </div>

          <h1 className="text-5xl sm:text-6xl md:text-7xl lg:text-8xl font-medium tracking-tight leading-[1.02]">
            Your personal<br />AI operating system
          </h1>

          <p className="max-w-2xl mx-auto text-lg sm:text-xl text-neutral-500 leading-relaxed">
            Talk to it, show it things, and let it act. SAKHA combines neural voice, computer vision, deep web research, and autonomous agents in one{" "}
            <span className="text-black underline decoration-emerald-500 decoration-2 underline-offset-4">self-hosted</span> assistant.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2 font-mono text-xs">
            <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-800">● Listen</span>
            <span className="text-neutral-300">→</span>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-sky-800">● Reason</span>
            <span className="text-neutral-300">→</span>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-800">● Act</span>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <button onClick={onEnter} className={btnPrimary}>Get started <span>→</span></button>
            {hasDownload && <a href="#download" className={btnOutline}>Download app</a>}
            <a href={GITHUB} target="_blank" rel="noopener noreferrer" className={btnOutline}>View on GitHub</a>
            <a href="#demo" className={btnOutline}><span className="text-emerald-600">▶</span> Watch demo</a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-8 text-left">
            {[["10+", "AI models"], ["25+", "Agent tools"], ["3", "Platforms"], ["∞", "Possibilities"]].map(([v, l]) => (
              <div key={l} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
                <div className="text-3xl font-semibold tracking-tight">{v}</div>
                <div className="text-sm text-neutral-500 mt-1">{l}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── DEMO ── */}
      <section id="demo" className="px-5 py-16 lg:py-24">
        <div className="max-w-6xl mx-auto space-y-10">
          <div className="text-center space-y-3">
            <div className={eyebrow}>Live demo</div>
            <h2 className="text-4xl sm:text-5xl font-medium tracking-tight">See it in action</h2>
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            {TABS.map(tab => (
              <button key={tab} onClick={() => setActiveTab(tab)}
                className={`rounded-full border px-4 py-2 text-sm transition-colors ${
                  activeTab === tab
                    ? "border-black bg-black text-white"
                    : "border-neutral-200 bg-white text-neutral-600 hover:border-neutral-400 hover:text-black"
                }`}>
                {TAB_LABELS[tab]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 overflow-hidden rounded-2xl bg-[#0c0e12] shadow-2xl shadow-black/20">
              <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full bg-white/15" />
                  <span className="h-3 w-3 rounded-full bg-white/15" />
                  <span className="h-3 w-3 rounded-full bg-white/15" />
                  <span className="ml-3 font-mono text-xs text-white/60">sakha-session — live capture</span>
                </div>
                <span className="hidden sm:inline font-mono text-[11px] text-emerald-400">● {activeTab}</span>
              </div>
              <div className="relative w-full aspect-video bg-[#07080b]">
                <div className="absolute inset-0">
                  {activeTab === "voice"    && <VoiceDemo />}
                  {activeTab === "vision"   && <VisionDemo />}
                  {activeTab === "agent"    && <AgentDemo />}
                  {activeTab === "research" && <ResearchDemo />}
                  {activeTab === "computer" && <ComputerDemo />}
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm space-y-5">
              <div>
                <div className={eyebrow}>{data.categoryBadge}</div>
                <h3 className="text-2xl font-semibold tracking-tight mt-1.5 capitalize">{data.title.toLowerCase()}</h3>
                <p className="text-sm text-neutral-500 mt-1.5">{data.subtitle}</p>
              </div>
              <ul className="space-y-3">
                {data.bullets.map((b, i) => (
                  <li key={i} className="flex items-start gap-3 text-sm text-neutral-700 leading-relaxed">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span dangerouslySetInnerHTML={{ __html: b.replace(/text-white/g, "text-black") }} />
                  </li>
                ))}
              </ul>
              <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-4">
                <div className={eyebrow}>How it works</div>
                <p className="mt-1.5 font-mono text-xs text-neutral-700 leading-relaxed">{data.techPipeline}</p>
              </div>
              <button onClick={onEnter} className={`${btnPrimary} w-full`}>Try it live <span>→</span></button>
            </div>
          </div>
        </div>
      </section>

      {/* ── CAPABILITIES ── */}
      <section id="capabilities" className="px-5 py-16 lg:py-24 bg-neutral-50 border-y border-neutral-100">
        <div className="max-w-6xl mx-auto space-y-12">
          <div className="text-center max-w-2xl mx-auto space-y-3">
            <div className={eyebrow}>Capabilities</div>
            <h2 className="text-4xl sm:text-5xl font-medium tracking-tight">What SAKHA can do</h2>
            <p className="text-neutral-500">Eight integrated subsystems for autonomous work.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {CAPABILITIES.map(c => (
              <div key={c.title} className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm space-y-4 hover:shadow-md hover:border-neutral-300 transition-all">
                <div className="grid h-11 w-11 place-items-center rounded-xl bg-neutral-100 text-xl">{c.icon}</div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-semibold tracking-tight">{c.title}</h3>
                  <p className="text-sm text-neutral-500 leading-relaxed">{c.desc}</p>
                </div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">{c.tech}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── ARCHITECTURE ── */}
      <section id="architecture" className="px-5 py-16 lg:py-24">
        <div className="max-w-6xl mx-auto space-y-12">
          <div className="text-center space-y-3">
            <div className={eyebrow}>System topology</div>
            <h2 className="text-4xl sm:text-5xl font-medium tracking-tight">Architecture</h2>
            <p className="text-neutral-500">Three-tier decoupled stack, local first.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                num: "01", label: "Frontend", badge: "Client layer",
                desc: "High-performance reactive interfaces with native cross-platform mobile and desktop runtime bindings.",
                items: [["React 18", "UI"], ["TypeScript", "Type safety"], ["TailwindCSS", "Styling"], ["Capacitor", "Mobile runtime"], ["Web Audio API", "Spectrum"]],
              },
              {
                num: "02", label: "Backend", badge: "Host engine",
                desc: "Asynchronous Python orchestration kernel managing background daemons, local storage, and secure OAuth tokens.",
                items: [["Python 3.12", "Core runtime"], ["Flask", "REST & dispatch"], ["SQLite", "Vector memory"], ["SSE", "Live streaming"], ["Custom agent tools", "Tool dispatch"], ["Google OAuth", "Workspace auth"]],
              },
              {
                num: "03", label: "AI layer", badge: "Cognitive suite",
                desc: "Multi-model pipeline leveraging low-latency inference, biometrics, vision reasoning, and search grounding.",
                items: [["Groq LLaMA", "Fast reasoning"], ["Meta Llama 3.3", "Open weights"], ["Gemini Vision", "Multimodal"], ["Whisper", "Speech to text"], ["ElevenLabs", "Text to speech"], ["InsightFace", "Biometrics"], ["Picovoice", "Wake word"], ["Tavily Search", "Parallel research"]],
              },
            ].map(col => (
              <div key={col.num} className="rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm space-y-5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-neutral-500">{col.num} / {col.label}</span>
                  <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] text-neutral-600">{col.badge}</span>
                </div>
                <p className="text-sm text-neutral-500 leading-relaxed">{col.desc}</p>
                <div className="space-y-2">
                  {col.items.map(([name, tag]) => (
                    <div key={name} className="flex items-center justify-between rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-sm">
                      <span className="font-medium">{name}</span>
                      <span className="text-xs text-neutral-400">{tag}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── STACK ── */}
      <section className="px-5 py-16 bg-neutral-50 border-y border-neutral-100">
        <div className="max-w-5xl mx-auto space-y-8 text-center">
          <h2 className="text-2xl sm:text-3xl font-medium tracking-tight">Powered by industry-standard tools</h2>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {STACK.map(t => (
              <span key={t} className="rounded-full border border-neutral-200 bg-white px-4 py-1.5 text-sm text-neutral-700 hover:border-black hover:text-black transition-colors cursor-default">
                {t}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── BUILDER ── */}
      <section className="px-5 py-16 lg:py-24">
        <div className="max-w-5xl mx-auto rounded-3xl bg-black text-white p-8 sm:p-12 flex flex-col md:flex-row md:items-center md:justify-between gap-10">
          <div className="space-y-5 max-w-xl">
            <div>
              <div className="font-mono text-xs uppercase tracking-widest text-white/50 mb-3">Builder</div>
              <h2 className="text-3xl sm:text-4xl font-medium tracking-tight">Pratham Rathod</h2>
            </div>
            <p className="text-white/60 leading-relaxed">
              MS Computer Science @ Northeastern University. Building AI systems that actually work — not demos. SAKHA is a full-stack, production-grade personal AI OS built entirely from scratch.
            </p>
            <div className="flex flex-wrap gap-5">
              {[
                { label: "Email ↗", href: "mailto:rathod.pr@northeastern.edu" },
                { label: "GitHub ↗", href: "https://github.com/rathodpratham15" },
                { label: "LinkedIn ↗", href: "https://www.linkedin.com/in/pratham-rathod/" },
              ].map(link => (
                <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer"
                  className="text-sm text-white/60 hover:text-white transition-colors underline-offset-4 hover:underline">
                  {link.label}
                </a>
              ))}
            </div>
          </div>
          <button onClick={onEnter} className="shrink-0 rounded-xl bg-white px-8 py-3.5 text-sm font-semibold text-black hover:bg-neutral-200 transition-colors">
            Get started →
          </button>
        </div>
      </section>

      <DownloadSection />

      {/* ── FOOTER ── */}
      <footer className="border-t border-neutral-100 px-5 py-10 text-sm">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-5 text-neutral-500">
          <div className="flex items-center gap-2.5">
            <img src="/logo-mark.svg" alt="" className="h-7 w-7 rounded-lg" />
            <span className="font-semibold text-black">sakha</span>
            <span className="text-neutral-300">|</span>
            <span>Self-hosted AI operating system</span>
          </div>
          <div className="flex items-center gap-6">
            <a href="#demo" className="hover:text-black transition-colors">Demo</a>
            <a href="#capabilities" className="hover:text-black transition-colors">Capabilities</a>
            <a href="#architecture" className="hover:text-black transition-colors">Architecture</a>
            <a href="#download" className="hover:text-black transition-colors">Download</a>
            <a href={GITHUB} target="_blank" rel="noopener noreferrer" className="hover:text-black transition-colors">Source ↗</a>
            <a href="/privacy-policy" className="hover:text-black transition-colors">Privacy</a>
          </div>
        </div>
      </footer>
    </div>
  );
};
