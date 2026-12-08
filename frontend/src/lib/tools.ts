import type { LucideIcon } from 'lucide-react';
import {
  AppWindow,
  Bell,
  BookUser,
  Building2,
  Calculator,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  Clock,
  CloudSun,
  Cpu,
  FilePlus,
  FolderOpen,
  Globe,
  HardDrive,
  Home,
  Mail,
  MailSearch,
  MapPin,
  MessageCircle,
  MessageSquare,
  Music,
  Send,
  StickyNote,
  Terminal,
  Timer,
  Trash2,
  UserSearch,
  Wind,
  Wrench,
} from 'lucide-react';

export interface ToolMeta {
  id: string;
  label: string;
  icon: LucideIcon;
  category: string;
}

export const CHAT_TOOLS: Record<string, ToolMeta> = {
  get_weather: { id: 'get_weather', label: 'Weather', icon: CloudSun, category: 'Environment' },
  get_aqi: { id: 'get_aqi', label: 'Air Quality (AQI)', icon: Wind, category: 'Environment' },
  search_google_contacts: {
    id: 'search_google_contacts',
    label: 'Google Contacts',
    icon: BookUser,
    category: 'Contacts',
  },
  get_time_or_date: { id: 'get_time_or_date', label: 'Date & Time', icon: Clock, category: 'Utility' },
  calculate: { id: 'calculate', label: 'Calculator', icon: Calculator, category: 'Utility' },
  set_reminder: { id: 'set_reminder', label: 'Set Reminder', icon: Bell, category: 'Schedule' },
  set_timer: { id: 'set_timer', label: 'Set Timer', icon: Timer, category: 'Schedule' },
  save_note: { id: 'save_note', label: 'Save Note', icon: StickyNote, category: 'Library' },
  open_application: {
    id: 'open_application',
    label: 'Open Application',
    icon: AppWindow,
    category: 'System',
  },
  search_web: { id: 'search_web', label: 'Web Search', icon: Globe, category: 'Research' },
  get_directions: { id: 'get_directions', label: 'Directions', icon: MapPin, category: 'Navigation' },
  control_smart_home: {
    id: 'control_smart_home',
    label: 'Smart Home',
    icon: Home,
    category: 'Home Assistant',
  },
  research_person: {
    id: 'research_person',
    label: 'Person Research',
    icon: UserSearch,
    category: 'Research',
  },
  research_company: {
    id: 'research_company',
    label: 'Company Research',
    icon: Building2,
    category: 'Research',
  },
  control_app: { id: 'control_app', label: 'App Control', icon: AppWindow, category: 'System' },
  os_control: { id: 'os_control', label: 'OS Control', icon: Terminal, category: 'System' },
  create_schedule: {
    id: 'create_schedule',
    label: 'Create Schedule',
    icon: CalendarPlus,
    category: 'Schedule',
  },
  list_schedules: {
    id: 'list_schedules',
    label: 'List Schedules',
    icon: CalendarClock,
    category: 'Schedule',
  },
  delete_schedule: {
    id: 'delete_schedule',
    label: 'Delete Schedule',
    icon: Trash2,
    category: 'Schedule',
  },
  gmail_list: { id: 'gmail_list', label: 'List Gmail', icon: Mail, category: 'Google' },
  gmail_send: { id: 'gmail_send', label: 'Send Gmail', icon: Send, category: 'Google' },
  gmail_search: { id: 'gmail_search', label: 'Search Gmail', icon: MailSearch, category: 'Google' },
  calendar_list: {
    id: 'calendar_list',
    label: 'List Calendar',
    icon: Calendar,
    category: 'Google',
  },
  calendar_create: {
    id: 'calendar_create',
    label: 'Create Calendar Event',
    icon: CalendarPlus,
    category: 'Google',
  },
  calendar_update: {
    id: 'calendar_update',
    label: 'Update Calendar Event',
    icon: CalendarCheck,
    category: 'Google',
  },
  calendar_delete: {
    id: 'calendar_delete',
    label: 'Delete Calendar Event',
    icon: CalendarX,
    category: 'Google',
  },
  drive_list: { id: 'drive_list', label: 'List Drive Files', icon: HardDrive, category: 'Google' },
  drive_create: { id: 'drive_create', label: 'Create Drive File', icon: FilePlus, category: 'Google' },
  send_sms: { id: 'send_sms', label: 'Send SMS', icon: MessageSquare, category: 'Messaging' },
  send_whatsapp: {
    id: 'send_whatsapp',
    label: 'Send WhatsApp',
    icon: MessageCircle,
    category: 'Messaging',
  },
  control_spotify: { id: 'control_spotify', label: 'Spotify Control', icon: Music, category: 'Media' },
  list_ha_devices: {
    id: 'list_ha_devices',
    label: 'Home Assistant Devices',
    icon: Home,
    category: 'Home Assistant',
  },
  system_api: { id: 'system_api', label: 'System API', icon: Cpu, category: 'System' },
};

export function getToolMeta(toolId: string): ToolMeta {
  if (CHAT_TOOLS[toolId]) return CHAT_TOOLS[toolId];
  return {
    id: toolId,
    label: toolId
      .split('_')
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(' '),
    icon: toolId.includes('file') ? FolderOpen : Wrench,
    category: 'Tool',
  };
}
