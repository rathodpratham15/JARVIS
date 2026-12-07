import type {
  AddressContact,
  AgentTask,
  AuthConfig,
  CalendarEvent,
  ComputerUseTask,
  DiscoveryPerson,
  DriveFile,
  FacePerson,
  GmailMessage,
  GoogleStatus,
  HealthResponse,
  HistoryInteraction,
  HomeAssistantStatus,
  JarvisSettings,
  JarvisUser,
  KnowledgeEntry,
  MemoryItem,
  NoteItem,
  PermissionItem,
  PermissionLedgerEntry,
  PluginItem,
  ReminderItem,
  ResearchDossier,
  ScheduledJob,
  SpotifyStatus,
  TimerItem,
} from '../types';

export const PORTRAIT_ELENA = '/src/assets/images/portrait_elena_vance_1796571468407.jpg';
export const PORTRAIT_MARCUS = '/src/assets/images/portrait_marcus_chen_1796571467569.jpg';
export const PORTRAIT_PRIYA = '/src/assets/images/portrait_priya_sharma_1796571469875.jpg';
export const DESKTOP_SCREENSHOT = '/src/assets/images/desktop_agent_preview_1796571471162.jpg';

const now = Date.now();
const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const minsFromNow = (m: number) => new Date(now + m * 60_000).toISOString();
const hoursFromNow = (h: number) => new Date(now + h * 3_600_000).toISOString();

function toBase64Url(obj: Record<string, unknown>): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function createMockUserJwt(user: JarvisUser): string {
  const header = toBase64Url({ alg: 'HS256', typ: 'JWT' });
  const payload = toBase64Url({
    sub: user.id,
    username: user.username,
    email: user.email || `${user.username.toLowerCase()}@jarvis.local`,
    role: user.role,
    display_name: user.display_name || user.username,
    onboarding_complete: user.onboarding_complete ?? true,
    use_case: user.use_case || 'Personal productivity & engineering',
    onboarding_step: user.onboarding_step ?? 3,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 86400,
  });
  return `${header}.${payload}.mock_jarvis_user_sig`;
}

export const mockState = {
  user: {
    id: 'usr_01',
    username: 'Pratham',
    display_name: 'Pratham',
    email: 'pratham@jarvis.local',
    role: 'Owner',
    plan: 'Personal OS',
    onboarding_complete: true,
    onboarding_step: 3,
    use_case: 'Engineering & Executive Assistant',
  } as JarvisUser,

  authConfig: {
    auth_enabled: true,
    google_enabled: true,
    google_client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || 'mock-google-client-id',
    password_enabled: true,
    microsoft_enabled: true,
    saml_enabled: true,
    tts_backend_enabled: false,
  } as AuthConfig,

  settings: {
    model: 'gemini-2.5-pro',
    llm_model: 'gemini-2.5-pro',
    language: 'auto',
    personality: 'Standard',
    speak_replies: false,
    tts_voice: 'Atlas (Natural)',
    wake_word_enabled: false,
    semantic_memory_enabled: true,
    accent: '#3b82f6',
    browser_notifications: true,
    web_push_enabled: false,
  } as JarvisSettings,

  googleStatus: {
    connected: false,
    gmail: false,
    calendar: false,
    drive: false,
    contacts: false,
    email: 'pratham@gmail.com',
    scopes: ['gmail.readonly', 'calendar.events', 'drive.metadata.readonly'],
  } as GoogleStatus,

  spotifyStatus: {
    connected: true,
    account: 'pratham.audio',
    current_track: {
      title: 'Midnight Telemetry',
      artist: 'Kiasmos',
      album: 'Blurred EP',
      playing: true,
    },
  } as SpotifyStatus,

  haStatus: {
    connected: true,
    url: 'http://homeassistant.local:8123',
    entity_count: 42,
    devices: [
      { id: 'light.studio_desk', name: 'Studio Desk Lamp', state: 'on', domain: 'light' },
      { id: 'climate.office', name: 'Office Thermostat', state: '21.5°C', domain: 'climate' },
      { id: 'lock.front_door', name: 'Front Door Lock', state: 'locked', domain: 'lock' },
      {
        id: 'media_player.living_room',
        name: 'Living Room Sonos',
        state: 'idle',
        domain: 'media_player',
      },
      { id: 'sensor.office_aqi', name: 'Office Air Purifier', state: 'AQI 18 (Good)', domain: 'sensor' },
    ],
  } as HomeAssistantStatus,

  health: {
    status: 'ok',
    version: '2.4.0',
    uptime_seconds: 148320,
    subsystems: [
      { name: 'Streaming Chat Engine', status: 'ok', detail: 'SSE & tool confirmation hooks', latency_ms: 42 },
      { name: 'Semantic Memory Store', status: 'ok', detail: 'Chroma vector recall active', latency_ms: 18 },
      { name: 'Background Scheduler', status: 'ok', detail: 'APScheduler 30s heartbeat', latency_ms: 9 },
      { name: 'Vision & Face DB', status: 'ok', detail: 'Local embeddings ready', latency_ms: 31 },
      { name: 'Computer Use Sandbox', status: 'ok', detail: 'Confirmation gate enforced', latency_ms: 15 },
    ],
  } as HealthResponse,

  historyInteractions: [
    {
      id: 'int_1',
      conversation_id: 'conv-briefing',
      user_input: 'Check my schedule and email for today.',
      response:
        'Here is your current briefing across **Mail** and **Calendar**:\n\n### Today’s Schedule\n| Time | Event | Location |\n| --- | --- | --- |\n| In 50 min | Design Review — Voice Mode UX | Google Meet |\n| In 3 hours | Helios Robotics Technical Sync | San Francisco · SoMa |\n| In 6 hours | Weekly Architecture Retrospective | Studio Desk |\n\n### Priority Inbox\n1. **Elena Vance** — *Edge SDK Benchmark Numbers* (unread)\n2. **Marcus Chen** — *Friday Demo Slot Confirmed* (unread)\n\nLet me know if you would like me to draft a reply or send an email.',
      timestamp: minsAgo(45),
      intent_type: 'google_workspace',
      tool_used: 'gmail_list',
    },
    {
      id: 'int_2',
      conversation_id: 'conv-helios',
      user_input: 'Summarize what we know about Helios Robotics ahead of my sync with Elena.',
      response:
        'Recalled context from **Frontier AI Summit 2026** and public filings:\n\n- **Focus**: Dexterous warehouse manipulation with sub-10ms tactile feedback.\n- **Scale**: 4,000+ deployed autonomous units following their $180M Series C.\n- **Key Contact**: Elena Vance (VP of Autonomous Systems) — follow up on Jetson edge SDK benchmarks.',
      timestamp: hoursAgo(5),
      intent_type: 'research',
      tool_used: 'research_company',
    },
    {
      id: 'int_3',
      conversation_id: 'conv-flask-sse',
      user_input: 'Show me the Flask SSE streaming loop with tool confirmation events.',
      response:
        'Here is the SSE generator structure matching `/api/chat/stream`:\n\n```python\n@app.post("/api/chat/stream")\ndef chat_stream():\n    def generate():\n        for event in agent.stream(request.json["message"]):\n            yield f"data: {json.dumps(event)}\\n\\n"\n    return Response(stream_with_context(generate()), mimetype="text/event-stream")\n```',
      timestamp: hoursAgo(22),
      intent_type: 'coding',
    },
  ] as HistoryInteraction[],

  knowledgeEntries: [
    {
      id: 'kb_1',
      title: 'JARVIS Backend API & SSE Specification',
      source: 'docs/api-contract.md',
      summary: 'Defines JWT auth flows, SSE stream tokens, confirmation gates, and tool schema.',
      chunks: 24,
      created_at: hoursAgo(36),
    },
    {
      id: 'kb_2',
      title: 'Frontier AI Summit 2026 Speaker Notes',
      source: 'uploads/summit-notes.pdf',
      summary: 'Compiled speaker biographies, robotics benchmarks, and investor contact takeaways.',
      chunks: 18,
      created_at: hoursAgo(14),
    },
    {
      id: 'kb_3',
      title: 'Home Assistant Automation Playbook',
      source: 'uploads/ha-scenes.yaml',
      summary: 'Lighting, thermostat, and presence triggers mapped to studio and living room zones.',
      chunks: 9,
      created_at: hoursAgo(72),
    },
  ] as KnowledgeEntry[],

  enrolledPeople: [
    {
      id: 'face_1',
      name: 'Elena Vance',
      role: 'VP of Autonomous Systems',
      image_url: PORTRAIT_ELENA,
      age: 38,
      additional_data: {
        organization: 'Helios Robotics',
        linkedin_url: 'https://linkedin.com/in/elena-vance-robotics',
        dossier: {
          subject: 'Elena Vance',
          kind: 'person',
          company: 'Helios Robotics',
          linkedin_url: 'https://linkedin.com/in/elena-vance-robotics',
          summary:
            'VP of Autonomous Systems at Helios Robotics leading dexterous manipulation and edge inference. Previously Principal Systems Architect at Boston Dynamics and MIT CSAIL researcher.',
          sections: {
            Background:
              '14 years across robotic perception, real-time control loops, and industrial fleet deployment. Led Helios Series C technical roadmap ($180M).',
            'Recent Activity': [
              'Keynote speaker at ICRA 2026 on vision-language-action policies',
              'Published open-source kinematic benchmark for low-latency actuators',
              'Advisory board member at Northstar Industrial Ventures',
            ],
            'Shared Context':
              'Met at the San Francisco Frontier AI Summit; discussed edge sensor fusion and local privacy-preserving inference.',
          },
          sources: [
            {
              title: 'Helios Robotics Leadership — Elena Vance',
              url: 'https://heliosrobotics.example/team/elena-vance',
              snippet: 'Elena oversees autonomy architecture across 4,000+ deployed warehouse units.',
            },
            {
              title: 'ICRA 2026 Keynote Schedule',
              url: 'https://icra2026.example/keynotes',
              snippet: 'Closing the sim-to-real loop with sub-10ms tactile feedback.',
            },
          ],
        },
      },
    },
    {
      id: 'face_2',
      name: 'Marcus Chen',
      role: 'General Partner',
      image_url: PORTRAIT_MARCUS,
      age: 42,
      additional_data: {
        organization: 'Meridian Deep Tech',
        linkedin_url: 'https://linkedin.com/in/marcus-chen-vc',
        dossier: {
          subject: 'Marcus Chen',
          kind: 'person',
          company: 'Meridian Deep Tech',
          linkedin_url: 'https://linkedin.com/in/marcus-chen-vc',
          summary:
            'General Partner at Meridian Deep Tech focused on seed and Series A developer infrastructure, local AI systems, and silicon startups.',
          sections: {
            'Investment Thesis':
              'Backs technical founders building sovereign personal compute, inference compilers, and edge hardware.',
            'Notable Portfolio': [
              'Helios Robotics (Board Observer)',
              'Kestrel Silicon (Seed Lead)',
              'Veridian Cloud (Series A)',
            ],
          },
          sources: [
            {
              title: 'Meridian Deep Tech — Partners',
              url: 'https://meridiandeeptech.example/partners',
              snippet: 'Marcus founded Meridian in 2021 after scaling compiler teams at NVIDIA.',
            },
          ],
        },
      },
    },
    {
      id: 'face_3',
      name: 'Priya Sharma',
      role: 'Staff Research Scientist',
      image_url: PORTRAIT_PRIYA,
      age: 32,
      additional_data: {
        organization: 'Lattice AI Lab',
        linkedin_url: 'https://linkedin.com/in/priya-sharma-ml',
        dossier: {
          subject: 'Priya Sharma',
          kind: 'person',
          company: 'Lattice AI Lab',
          linkedin_url: 'https://linkedin.com/in/priya-sharma-ml',
          summary:
            'Staff Research Scientist specializing in multimodal retrieval, semantic long-term memory, and low-bit quantization.',
          sections: {
            Publications: [
              'Episodic Retrieval for Always-On Personal Assistants (NeurIPS 2025)',
              'Sub-4-bit KV Cache Compression on Consumer GPUs (ICML 2026)',
            ],
          },
          sources: [
            {
              title: 'Google Scholar — Priya Sharma',
              url: 'https://scholar.example/priya-sharma',
              snippet: '4,200+ citations across retrieval-augmented reasoning and efficient inference.',
            },
          ],
        },
      },
    },
  ] as FacePerson[],

  discoveries: [
    {
      id: 'disc_1',
      name: 'Elena Vance',
      profession: 'VP of Autonomous Systems, Helios Robotics',
      organization: 'Helios Robotics',
      event_name: 'Frontier AI Summit 2026',
      image_url: PORTRAIT_ELENA,
      photo_url: PORTRAIT_ELENA,
      scanned_at: hoursAgo(5),
      notes: 'Follow up about edge camera SDK benchmarks next Tuesday.',
      confidence: 0.96,
    },
    {
      id: 'disc_2',
      name: 'Marcus Chen',
      profession: 'General Partner, Meridian Deep Tech',
      organization: 'Meridian Deep Tech',
      event_name: 'Frontier AI Summit 2026',
      image_url: PORTRAIT_MARCUS,
      photo_url: PORTRAIT_MARCUS,
      scanned_at: hoursAgo(7),
      notes: 'Interested in local-first agent orchestration demo.',
      confidence: 0.94,
    },
    {
      id: 'disc_3',
      name: 'Priya Sharma',
      profession: 'Staff Research Scientist, Lattice AI Lab',
      organization: 'Lattice AI Lab',
      event_name: 'Bay Area Systems Salon',
      image_url: PORTRAIT_PRIYA,
      photo_url: PORTRAIT_PRIYA,
      scanned_at: hoursAgo(42),
      notes: 'Shared paper draft on episodic memory indexing.',
      confidence: 0.97,
    },
  ] as DiscoveryPerson[],

  contacts: [
    {
      id: 'cnt_1',
      name: 'Elena Vance',
      phone_sms: '+1 (415) 555-0192',
      whatsapp: '+14155550192',
      email: 'elena@heliosrobotics.example',
      notes: 'Preferred channel: WhatsApp before 6pm PT.',
      updated_at: hoursAgo(4),
    },
    {
      id: 'cnt_2',
      name: 'Marcus Chen',
      phone_sms: '+1 (650) 555-0148',
      whatsapp: '+16505550148',
      email: 'marcus@meridian.example',
      notes: 'Quarterly syncs on AI infrastructure.',
      updated_at: hoursAgo(26),
    },
    {
      id: 'cnt_3',
      name: 'Priya Sharma',
      phone_sms: '+1 (408) 555-0174',
      whatsapp: '+14085550174',
      email: 'priya@lattice.example',
      notes: 'Co-authoring retrieval benchmark.',
      updated_at: hoursAgo(50),
    },
    {
      id: 'cnt_4',
      name: 'David Morales',
      phone_sms: '+1 (212) 555-0183',
      whatsapp: '+12125550183',
      email: 'david@moralesdesign.example',
      notes: 'Industrial designer for wearable hardware.',
      updated_at: hoursAgo(96),
    },
  ] as AddressContact[],

  tasks: [
    {
      id: 'tsk_9f2a',
      label: 'Daily AI & Robotics Brief',
      goal: 'Scan top technology news sources and save a concise summary note.',
      status: 'done',
      progress: 100,
      max_steps: 3,
      created_at: hoursAgo(2),
      steps: [
        {
          step: 1,
          tool: 'web_search',
          args: { query: 'AI infrastructure & robotics announcements December 2026' },
          result: 'Found 12 relevant reports across ArXiv, Hacker News, and TechCrunch.',
        },
        {
          step: 2,
          tool: 'fetch_url',
          args: { url: 'https://news.ycombinator.com' },
          result: 'Extracted top 5 technical discussions.',
        },
        {
          step: 3,
          tool: 'save_note',
          args: { title: 'Morning Tech Digest', content: 'Key highlights from AI & robotics news...' },
          result: 'Saved note #note_digest (1,240 chars).',
        },
      ],
      final_answer:
        '### Morning Tech Digest\n\n- **Edge Inference**: New sub-4-bit quantization kernels cut local memory bandwidth by 38%.\n- **Robotics**: Open-source tactile simulation benchmark released by MIT & Helios.\n- **Developer Tools**: Vite 8 and React 19 ecosystem benchmarks show 2.1x faster cold builds.\n\nA copy has been saved to your **Notes**.',
    },
    {
      id: 'tsk_4b8c',
      label: 'Quantum Error Correction Survey',
      goal: 'Research recent breakthroughs in logical qubit error correction and compile key metrics.',
      status: 'running',
      progress: 60,
      max_steps: 4,
      created_at: minsAgo(8),
      steps: [
        {
          step: 1,
          tool: 'web_search',
          args: { query: 'fault tolerant logical qubits 2026 error rates' },
          result: 'Retrieved 8 papers from Nature and ArXiv.',
        },
        {
          step: 2,
          tool: 'synthesize_report',
          args: { focus: 'surface codes vs LDPC codes' },
          result: 'Comparing physical-to-logical qubit overhead ratios...',
        },
      ],
      final_answer: '',
    },
    {
      id: 'tsk_1d7e',
      label: 'Trending GitHub Repositories',
      goal: 'Collect today’s top trending open-source repositories in Rust and TypeScript.',
      status: 'done',
      progress: 100,
      max_steps: 2,
      created_at: hoursAgo(9),
      steps: [
        {
          step: 1,
          tool: 'web_search',
          args: { query: 'github trending rust typescript repositories' },
          result: 'Indexed 10 trending repositories.',
        },
        {
          step: 2,
          tool: 'save_note',
          args: { content: 'Top repositories list compiled cleanly.' },
          result: 'Saved summary (840 chars).',
        },
      ],
      final_answer:
        '| Repository | Language | Stars Today | Summary |\n| --- | --- | --- | --- |\n| `local-agent-os` | Rust | +640 | Sandboxed local tool runner with WASM plugins |\n| `voice-stream-kit` | TypeScript | +412 | Low-latency WebRTC audio pipeline for browsers |\n| `tiny-vlm` | Python | +388 | 2B parameter vision-language model for laptops |',
    },
  ] as AgentTask[],

  schedules: [
    {
      id: 'sch_1',
      name: 'Morning Briefing',
      goal: 'Check unread emails, today’s calendar events, and weather; save a concise briefing note.',
      schedule_expr: 'every day at 09:00',
      enabled: true,
      status: 'done',
      last_run: hoursAgo(3),
      next_run: hoursFromNow(21),
      last_result:
        '3 calendar events today (10:30 Design Review, 14:00 Helios Sync, 17:00 Gym). 2 high-priority emails summarized.',
    },
    {
      id: 'sch_2',
      name: 'GitHub Trend Radar',
      goal: 'Monitor top open-source AI and systems repositories and highlight breaking releases.',
      schedule_expr: 'every 6 hours',
      enabled: true,
      status: 'idle',
      last_run: hoursAgo(5),
      next_run: hoursFromNow(1),
      last_result: 'Indexed 14 new releases; flagged 2 critical updates for local inference stack.',
    },
    {
      id: 'sch_3',
      name: 'Weekly Security Posture Audit',
      goal: 'Review active plugins, granted high-risk permissions, and recent invocation logs.',
      schedule_expr: 'every monday at 09:00',
      enabled: false,
      status: 'idle',
      last_run: hoursAgo(120),
      next_run: null,
      last_result: 'All high-risk capabilities (camera_vision, computer_use) verified disabled by default.',
    },
  ] as ScheduledJob[],

  permissions: [
    {
      id: 'system_control',
      label: 'System Control',
      desc: 'Execute local shell utilities, adjust OS volume, brightness, and system power actions.',
      risk: 'medium',
      granted: true,
    },
    {
      id: 'file_access',
      label: 'File Access',
      desc: 'Read and write documents inside your designated JARVIS workspace folder.',
      risk: 'low',
      granted: true,
    },
    {
      id: 'web_access',
      label: 'Web Access',
      desc: 'Search live web sources, fetch public web pages, and compile research dossiers.',
      risk: 'low',
      granted: true,
    },
    {
      id: 'camera_vision',
      label: 'Camera & Vision',
      desc: 'Capture camera frames for scene analysis, facial matching, and event scanning.',
      risk: 'high',
      granted: false,
    },
    {
      id: 'scheduler',
      label: 'Background Scheduler',
      desc: 'Run autonomous prompts on recurring cron/interval schedules without live supervision.',
      risk: 'medium',
      granted: true,
    },
    {
      id: 'computer_use',
      label: 'Computer Use',
      desc: 'Observe the desktop screen and dispatch mouse clicks, keystrokes, and hotkeys.',
      risk: 'high',
      granted: false,
    },
    {
      id: 'reminders',
      label: 'Reminders & Timers',
      desc: 'Schedule audible alarms, snooze alerts, and countdown timers on your devices.',
      risk: 'low',
      granted: true,
    },
  ] as PermissionItem[],

  permissionLedger: [
    {
      id: 'led_1',
      permission_id: 'web_access',
      action: 'research_compile("Helios Robotics")',
      decision: 'allowed',
      timestamp: minsAgo(22),
    },
    {
      id: 'led_2',
      permission_id: 'scheduler',
      action: 'run_scheduled_job("Morning Briefing")',
      decision: 'allowed',
      timestamp: hoursAgo(3),
    },
    {
      id: 'led_3',
      permission_id: 'computer_use',
      action: 'desktop_session("System diagnostics")',
      decision: 'denied',
      timestamp: hoursAgo(6),
    },
  ] as PermissionLedgerEntry[],

  computerUseTasks: [
    {
      id: 'cu_01',
      goal: 'Open terminal and run system diagnostics, then check latest AI news in browser.',
      status: 'done',
      step_count: 5,
      screenshot_url: DESKTOP_SCREENSHOT,
      pending_confirmation: null,
      created_at: hoursAgo(4),
      final_result: 'System healthy: 51.2% memory usage, 0 syslog errors, 4 top AI headlines captured.',
      error: null,
      steps: [
        {
          step: 1,
          action: { action: 'screenshot', reason: 'Inspect current desktop layout' },
          result: 'Captured 1920x1080 desktop frame',
          screenshot: DESKTOP_SCREENSHOT,
          timestamp: hoursAgo(4),
        },
        {
          step: 2,
          action: { action: 'hotkey', keys: ['Command', 'Space'], reason: 'Open Spotlight launcher' },
          result: 'Spotlight opened',
          timestamp: hoursAgo(4),
        },
        {
          step: 3,
          action: { action: 'type', text: './sys-diag.sh', reason: 'Run local diagnostic script' },
          result: 'Typed command',
          timestamp: hoursAgo(4),
        },
        {
          step: 4,
          action: { action: 'key', key: 'Return', reason: 'Execute script' },
          result: 'Uptime 1d 06h, CPU load 0.15, 0 errors',
          timestamp: hoursAgo(4),
        },
        {
          step: 5,
          action: { action: 'done', result: 'All subsystems nominal' },
          result: 'Diagnostics complete and verified',
          screenshot: DESKTOP_SCREENSHOT,
          timestamp: hoursAgo(4),
        },
      ],
      actions: [
        { step: 1, type: 'screenshot', detail: 'Captured initial desktop frame (1920x1080)', timestamp: hoursAgo(4) },
        { step: 2, type: 'hotkey', detail: 'Command+Space -> Spotlight', timestamp: hoursAgo(4) },
        { step: 3, type: 'type', detail: './sys-diag.sh', timestamp: hoursAgo(4) },
        { step: 4, type: 'key', detail: 'Return', result: 'Uptime 1d 06h, CPU load 0.15, 0 errors', timestamp: hoursAgo(4) },
        { step: 5, type: 'done', detail: 'Diagnostics complete and verified', result: 'All subsystems nominal', timestamp: hoursAgo(4) },
      ],
    },
  ] as ComputerUseTask[],

  notes: [
    {
      id: 'note_1',
      title: 'Frontier AI Summit Follow-ups',
      content:
        'Send Elena Vance the quantized camera pipeline benchmarks and invite Marcus Chen to the Friday private demo.',
      priority: 'critical',
      tags: ['networking', 'helios', 'demo'],
      completed: false,
      created_at: hoursAgo(4),
      updated_at: hoursAgo(2),
    },
    {
      id: 'note_2',
      title: 'Voice Mode Latency Checklist',
      content:
        'Keep TTS chunks under 300 characters, enable barge-in cancellation on orb tap, and verify Porcupine fallback.',
      priority: 'high',
      tags: ['voice', 'engineering'],
      completed: false,
      created_at: hoursAgo(18),
      updated_at: hoursAgo(10),
    },
    {
      id: 'note_3',
      title: 'Home Assistant Evening Scene',
      content: 'Dim studio desk lamp to 35% at 21:00 and set office thermostat to 20.5°C.',
      priority: 'medium',
      tags: ['smart-home'],
      completed: true,
      created_at: hoursAgo(36),
      updated_at: hoursAgo(24),
    },
  ] as NoteItem[],

  reminders: [
    {
      id: 'rem_1',
      title: 'Sync with Elena Vance (Helios Robotics)',
      target_time: minsFromNow(42),
      priority: 'high',
      chime: 'Default',
      dismissed: false,
      created_at: hoursAgo(3),
    },
    {
      id: 'rem_2',
      title: 'Review weekly agent schedule logs',
      target_time: hoursFromNow(3),
      priority: 'medium',
      chime: 'Pulse',
      dismissed: false,
      created_at: hoursAgo(8),
    },
    {
      id: 'rem_3',
      title: 'Rotate local API signing secret',
      target_time: hoursAgo(5),
      priority: 'critical',
      chime: 'Siren',
      dismissed: true,
      created_at: hoursAgo(28),
    },
  ] as ReminderItem[],

  timers: [
    {
      id: 'tmr_1',
      label: 'Deep Work Sprint',
      remaining_seconds: 1420,
      total_seconds: 2700,
      status: 'running',
    },
    {
      id: 'tmr_2',
      label: 'Pour-over Coffee',
      remaining_seconds: 180,
      total_seconds: 180,
      status: 'paused',
    },
  ] as TimerItem[],

  memories: [
    {
      id: 'mem_1',
      title: 'Preferred Communication Style',
      content: 'Prefer concise, high-signal technical summaries with markdown tables for comparisons.',
      category: 'Personal',
      importance: 'High',
      tags: ['preferences', 'formatting'],
      createdAt: hoursAgo(72),
      created_at: hoursAgo(72),
    },
    {
      id: 'mem_2',
      title: 'JARVIS Backend Stack',
      content: 'Primary backend runs Flask with JWT auth, SSE streaming at /api/chat/stream, and local embeddings.',
      category: 'Project',
      importance: 'High',
      tags: ['flask', 'architecture', 'api'],
      createdAt: hoursAgo(48),
      created_at: hoursAgo(48),
    },
    {
      id: 'mem_3',
      title: 'High-Risk Confirmation Policy',
      content: 'Always require explicit human confirmation before sending external emails, WhatsApp messages, or deleting records.',
      category: 'Security',
      importance: 'High',
      tags: ['security', 'confirmation'],
      createdAt: hoursAgo(30),
      created_at: hoursAgo(30),
    },
    {
      id: 'mem_4',
      title: 'Q4 Engineering Milestones',
      content: 'Ship event face scanner JWT flow, autonomous scheduled agents, and wearable voice brevity mode.',
      category: 'Work',
      importance: 'Medium',
      tags: ['roadmap', 'q4'],
      createdAt: hoursAgo(12),
      created_at: hoursAgo(12),
    },
    {
      id: 'mem_5',
      title: 'Morning Running & Hydration Routine',
      content: 'Prefers 5km morning runs when AQI is under 50 and hydration reminders every 2 hours.',
      category: 'Health',
      importance: 'Medium',
      tags: ['health', 'aqi'],
      createdAt: hoursAgo(60),
      created_at: hoursAgo(60),
    },
    {
      id: 'mem_6',
      title: 'Home Lab Node Topology',
      content: 'GPU inference server on 192.168.1.40; Home Assistant hub on homeassistant.local:8123.',
      category: 'System',
      importance: 'Low',
      tags: ['homelab', 'network'],
      createdAt: hoursAgo(96),
      created_at: hoursAgo(96),
    },
  ] as MemoryItem[],

  plugins: [
    {
      name: 'weather_brief',
      version: '1.2.0',
      author: 'JARVIS Core',
      description: 'Fetches hyper-local weather conditions and air quality forecasts for morning briefings.',
      keywords: ['weather', 'forecast', 'rain', 'temperature'],
      priority: 80,
      enabled: true,
    },
    {
      name: 'github_digest',
      version: '0.9.4',
      author: 'Pratham',
      description: 'Summarizes open pull requests, CI failures, and trending repositories across watched orgs.',
      keywords: ['github', 'pr', 'repo', 'commits'],
      priority: 70,
      enabled: true,
    },
    {
      name: 'crypto_ticker',
      version: '0.4.1',
      author: 'Community',
      description: 'Streams spot market quotes and custom price threshold alerts.',
      keywords: ['btc', 'eth', 'price', 'market'],
      priority: 40,
      enabled: false,
    },
  ] as PluginItem[],

  pluginTemplate: `from jarvis.plugins import BasePlugin, PluginManifest


class MyPlugin(BasePlugin):
    """Custom server-side plugin for JARVIS."""

    def get_manifest(self) -> PluginManifest:
        return PluginManifest(
            name="my_custom_plugin",
            version="1.0.0",
            author="Your Name",
            description="Describe what this plugin automates.",
            keywords=["example", "custom"],
            priority=50,
        )

    async def run(self, query: str, context: dict) -> str:
        # Implement your custom logic here
        return f"Processed '{query}' successfully."
`,

  gmailMessages: [
    {
      id: 'gm_1',
      from: 'Elena Vance <elena@heliosrobotics.example>',
      subject: 'Edge SDK Benchmark Numbers',
      snippet: 'Great catching up at Frontier AI Summit — sharing our latest latency numbers for the Jetson run...',
      date: minsAgo(35),
      unread: true,
    },
    {
      id: 'gm_2',
      from: 'Marcus Chen <marcus@meridian.example>',
      subject: 'Friday Demo Slot Confirmed',
      snippet: 'Looking forward to seeing JARVIS autonomous scheduling and voice mode live at 2pm.',
      date: hoursAgo(3),
      unread: true,
    },
    {
      id: 'gm_3',
      from: 'GitHub <notifications@github.com>',
      subject: '[jarvis-core] PR #142 merged: SSE confirmation events',
      snippet: 'Merged into main after all 48 integration tests passed.',
      date: hoursAgo(7),
      unread: false,
    },
  ] as GmailMessage[],

  calendarEvents: [
    {
      id: 'cal_1',
      title: 'Design Review — Voice Mode UX',
      start: minsFromNow(50),
      end: minsFromNow(95),
      location: 'Google Meet',
    },
    {
      id: 'cal_2',
      title: 'Helios Robotics Technical Sync',
      start: hoursFromNow(3),
      end: hoursFromNow(4),
      location: 'San Francisco · SoMa',
    },
    {
      id: 'cal_3',
      title: 'Weekly Architecture Retrospective',
      start: hoursFromNow(6),
      end: hoursFromNow(7),
      location: 'Studio Desk',
    },
  ] as CalendarEvent[],

  driveFiles: [
    {
      id: 'drv_1',
      name: 'JARVIS_Architecture_2026.pdf',
      mimeType: 'application/pdf',
      modifiedTime: hoursAgo(6),
    },
    {
      id: 'drv_2',
      name: 'Frontier_Summit_Notes.gdoc',
      mimeType: 'application/vnd.google-apps.document',
      modifiedTime: hoursAgo(14),
    },
    {
      id: 'drv_3',
      name: 'Voice_Latency_Benchmarks.gsheet',
      mimeType: 'application/vnd.google-apps.spreadsheet',
      modifiedTime: hoursAgo(30),
    },
  ] as DriveFile[],

  recentDossiers: [] as ResearchDossier[],
};

export function createMockScannerJwt(eventName: string, durationHours: number): {
  token: string;
  expires_at: string;
} {
  const exp = Math.floor(Date.now() / 1000) + durationHours * 3600;
  const header = toBase64Url({ alg: 'HS256', typ: 'JWT' });
  const payload = toBase64Url({
    scope: 'identify',
    event: eventName,
    exp,
    iat: Math.floor(Date.now() / 1000),
  });
  const sig = 'mock_jarvis_sig_' + Math.random().toString(36).slice(2, 10);
  return {
    token: `${header}.${payload}.${sig}`,
    expires_at: new Date(exp * 1000).toISOString(),
  };
}
