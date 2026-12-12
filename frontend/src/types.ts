export type ThemeMode = 'dark' | 'light' | 'system';

export type Personality = 'Standard' | 'Tactical' | 'Formal' | 'Concise';

export interface JwtUserPayload {
  sub?: string;
  username?: string;
  email?: string;
  role?: string;
  display_name?: string;
  onboarding_complete?: boolean;
  use_case?: string;
  onboarding_step?: number;
  exp?: number;
}

export interface JarvisUser {
  id: string;
  username: string;
  display_name?: string;
  email?: string;
  role: string;
  plan?: string;
  onboarding_complete?: boolean;
  onboarding_step?: number;
  use_case?: string;
}

export interface AuthConfig {
  auth_enabled: boolean;
  google_enabled: boolean;
  google_client_id: string;
  password_enabled: boolean;
  microsoft_enabled: boolean;
  saml_enabled: boolean;
  tts_backend_enabled: boolean;
}

export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  user: JarvisUser;
}

export interface ChatAttachment {
  id: string;
  name: string;
  type: 'image' | 'file';
  url: string;
  size?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  tool_used?: string;
  memory_recalled?: boolean;
  intent?: string;
  attachments?: ChatAttachment[];
  feedback?: 'up' | 'down' | null;
  error?: boolean;
  awaitingConfirmation?: boolean;
}

export interface ChatThread {
  id: string;
  conversation_id?: string;
  title: string;
  pinned?: boolean;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface HistoryInteraction {
  id: string;
  conversation_id: string;
  user_input: string;
  response: string;
  timestamp: string;
  intent_type?: string;
  tool_used?: string;
}

export interface ToolConfirmationRequest {
  action_id: string;
  tool: string;
  description: string;
  messageId?: string;
  threadId?: string;
}

export interface StreamEvent {
  token?: string;
  confirm?: boolean;
  action_id?: string;
  tool?: string;
  description?: string;
  done?: boolean;
  intent?: string;
  id?: string;
  tool_used?: string;
  memory_recalled?: boolean;
  conversation_id?: string;
  /** Set when this turn started a background agent task whose result will arrive later. */
  background_task_id?: string;
}

export interface VoiceInteraction {
  id: string;
  userText: string;
  assistantText: string;
  timestamp: string;
}

export interface DossierSource {
  title: string;
  url: string;
  snippet: string;
}

export interface ResearchDossier {
  id?: string;
  subject: string;
  kind: 'person' | 'company' | 'topic';
  company?: string;
  summary: string;
  linkedin_url?: string;
  /** true when linkedin_url was verified against name/company (older cached dossiers lack this) */
  linkedin_checked?: boolean;
  sections: Record<string, string | string[]>;
  sources: DossierSource[];
  created_at?: string;
}

export interface FacePerson {
  id?: string;
  name: string;
  role: string;
  image_url: string;
  age?: number;
  additional_data?: {
    organization?: string;
    linkedin_url?: string;
    dossier?: ResearchDossier;
  };
}

export interface FaceIdentifyResponse {
  matched: boolean;
  person?: FacePerson;
  confidence?: number;
  saved_to_db?: boolean;
}

export interface VisionSceneAnalysis {
  description: string;
  scene_type: string;
  environment: string;
  threat_level: 'low' | 'moderate' | 'elevated';
  objects?: string[];
}

export interface ReverseSearchCandidate {
  name: string;
  score: number;
  company?: string;
  role?: string;
  source?: string;
}

export interface ReverseSearchResponse {
  available: boolean;
  candidates: ReverseSearchCandidate[];
}

export interface ScannerTokenResponse {
  token: string;
  scan_url: string;
  expires_at: string;
}

export interface VisionSnapshot {
  id: string;
  image_url: string;
  label: string;
  matched: boolean;
  timestamp: string;
  scene_type?: string;
}

export interface DiscoveryPerson {
  id: string;
  name: string;
  profession: string;
  organization?: string;
  event_name: string;
  image_url: string;
  photo_url?: string;
  scanned_at: string;
  notes: string;
  confidence?: number;
}

export interface DiscoveriesResponse {
  grouped: Record<string, DiscoveryPerson[]>;
  events: string[];
  total: number;
}

export interface AddressContact {
  id: string;
  name: string;
  phone_sms: string;
  whatsapp: string;
  email: string;
  notes: string;
  updated_at?: string;
}

export type TaskStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled';

export interface AgentTaskStep {
  step: number;
  tool: string;
  args: Record<string, unknown>;
  result: string;
}

export interface AgentTask {
  id: string;
  label: string;
  goal: string;
  status: TaskStatus;
  progress?: number;
  max_steps?: number;
  steps: AgentTaskStep[];
  final_answer: string;
  error?: string;
  created_at: string;
  updated_at?: string;
}

export interface ScheduledJob {
  id: string;
  name: string;
  goal: string;
  schedule_expr: string;
  enabled: boolean;
  status: 'running' | 'done' | 'failed' | 'idle';
  last_run?: string | null;
  next_run?: string | null;
  last_result?: string;
}

export type RiskLevel = 'low' | 'medium' | 'high';

export interface PermissionItem {
  id: string;
  label: string;
  desc: string;
  risk: RiskLevel;
  granted: boolean;
}

export interface PermissionLedgerEntry {
  id: string;
  permission_id: string;
  action: string;
  decision: 'allowed' | 'denied';
  timestamp: string;
}

export type ComputerUseStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirmation'
  | 'done'
  | 'failed'
  | 'cancelled';

export type ComputerUseActionType =
  | 'click'
  | 'double_click'
  | 'type'
  | 'key'
  | 'hotkey'
  | 'scroll'
  | 'screenshot'
  | 'done'
  | 'fail';

export interface ComputerUseActionPayload {
  action: ComputerUseActionType;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  keys?: string[];
  direction?: 'up' | 'down' | 'left' | 'right';
  reason?: string;
  result?: string;
}

export interface ComputerUseStep {
  step: number;
  action: ComputerUseActionPayload;
  result?: string;
  screenshot?: string;
  timestamp?: string;
}

export interface ComputerUsePendingConfirmation {
  action: string;
  reason: string;
  x?: number;
  y?: number;
  text?: string;
  keys?: string[];
  expires_in_seconds?: number;
  requested_at?: string;
}

export interface ComputerUseAction {
  step: number;
  type: ComputerUseActionType;
  detail: string;
  result?: string;
  reason?: string;
  timestamp: string;
}

export interface ComputerUseTask {
  id: string;
  goal: string;
  status: ComputerUseStatus;
  step_count: number;
  screenshot_url?: string;
  steps?: ComputerUseStep[];
  actions: ComputerUseAction[];
  pending_confirmation?: ComputerUsePendingConfirmation | null;
  final_result?: string;
  error?: string | null;
  created_at: string;
}

export type PriorityLevel = 'low' | 'medium' | 'high' | 'critical';

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  priority: PriorityLevel;
  tags: string[];
  completed: boolean;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeEntry {
  id: string;
  title: string;
  source: string;
  summary: string;
  chunks: number;
  created_at: string;
}

export type ChimeSound = 'Default' | 'Siren' | 'Pulse';

export interface ReminderItem {
  id: string;
  title: string;
  target_time: string;
  priority: PriorityLevel;
  chime: ChimeSound;
  dismissed: boolean;
  created_at: string;
}

export interface TimerItem {
  id: string;
  label: string;
  remaining_seconds: number;
  total_seconds: number;
  status: 'running' | 'paused' | 'done';
}

export type MemoryCategory = 'Personal' | 'Work' | 'Project' | 'Health' | 'System' | 'Security';

export type MemoryImportance = 'High' | 'Medium' | 'Low';

export interface MemoryItem {
  id: string;
  title: string;
  content: string;
  category: MemoryCategory;
  importance: MemoryImportance;
  tags?: string[];
  createdAt: string;
  created_at?: string;
  score?: number;
}

export interface PluginItem {
  name: string;
  version: string;
  author: string;
  description: string;
  keywords: string[];
  priority: number;
  enabled: boolean;
}

export interface JarvisSettings {
  model: string;
  llm_model?: string;
  language: string;
  personality: Personality;
  speak_replies: boolean;
  tts_voice: string;
  wake_word_enabled: boolean;
  semantic_memory_enabled: boolean;
  accent: string;
  browser_notifications: boolean;
  web_push_enabled?: boolean;
}

export interface GoogleStatus {
  connected: boolean;
  gmail: boolean;
  calendar: boolean;
  drive: boolean;
  contacts: boolean;
  email?: string;
  scopes?: string[];
}

export interface SpotifyStatus {
  connected: boolean;
  account?: string;
  current_track?: {
    title: string;
    artist: string;
    album: string;
    playing: boolean;
  } | null;
}

export interface HomeAssistantDevice {
  id: string;
  name: string;
  state: string;
  domain: string;
}

export interface HomeAssistantStatus {
  connected: boolean;
  url?: string;
  entity_count: number;
  devices?: HomeAssistantDevice[];
}

export interface HealthSubsystem {
  name: string;
  status: 'ok' | 'degraded' | 'down';
  detail?: string;
  latency_ms?: number;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  version?: string;
  uptime_seconds?: number;
  subsystems: HealthSubsystem[];
}

export interface AppNotification {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  body: string;
  timestamp: string;
  read: boolean;
  route?: string;
}

export interface GmailMessage {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  date: string;
  unread: boolean;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location?: string;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
}
