import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  Circle,
  Database,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { formatRelativeTime } from '../lib/utils';
import { addKnowledge, listKnowledge, searchKnowledge, type KnowledgeHit } from '../lib/apiChatExtras';
import type {
  KnowledgeEntry,
  MemoryCategory,
  MemoryImportance,
  MemoryItem,
  NoteItem,
  PriorityLevel,
} from '../types';

type LibraryTab = 'notes' | 'knowledge' | 'memory';

const MEMORY_CATEGORIES: ('All' | MemoryCategory)[] = [
  'All',
  'Personal',
  'Work',
  'Project',
  'Health',
  'System',
  'Security',
];

const IMPORTANCE_LEVELS: MemoryImportance[] = ['High', 'Medium', 'Low'];

export function LibraryPage() {
  const { refreshMemoryCount } = useAppContext();
  const [tab, setTab] = useState<LibraryTab>('notes');

  // ---- Notes state ----
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesSearch, setNotesSearch] = useState('');
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteContent, setNewNoteContent] = useState('');
  const [newNotePriority, setNewNotePriority] = useState<PriorityLevel>('medium');
  const [newNoteTags, setNewNoteTags] = useState('');
  const [creatingNote, setCreatingNote] = useState(false);
  const [showNewNote, setShowNewNote] = useState(false);

  // Inline note editing
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineContent, setInlineContent] = useState('');
  const [savingInline, setSavingInline] = useState(false);
  const [deleteNoteId, setDeleteNoteId] = useState<string | null>(null);

  // ---- Knowledge Base state ----
  const [kbEntries, setKbEntries] = useState<KnowledgeEntry[]>([]);
  const [kbLoading, setKbLoading] = useState(true);
  const [kbDeleteSupported, setKbDeleteSupported] = useState(true);
  const [deleteKbId, setDeleteKbId] = useState<string | null>(null);
  const [kbHits, setKbHits] = useState<KnowledgeHit[]>([]);
  const [kbQuery, setKbQuery] = useState('');
  const [kbResults, setKbResults] = useState<KnowledgeHit[] | null>(null);
  const [kbSearching, setKbSearching] = useState(false);
  const [kbFormOpen, setKbFormOpen] = useState(false);
  const [kbTitle, setKbTitle] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [kbTags, setKbTags] = useState('');
  const [kbSaving, setKbSaving] = useState(false);

  // ---- Memory state ----
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memLoading, setMemLoading] = useState(true);
  const [memCategory, setMemCategory] = useState<'All' | MemoryCategory>('All');
  const [memQuery, setMemQuery] = useState('');
  const [semanticEnabled, setSemanticEnabled] = useState(true);
  const [memSearching, setMemSearching] = useState(false);
  const [semanticSummary, setSemanticSummary] = useState<string | null>(null);
  const [deleteMemId, setDeleteMemId] = useState<string | null>(null);

  // Store new memory modal
  const [memModalOpen, setMemModalOpen] = useState(false);
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memCat, setMemCat] = useState<MemoryCategory>('Personal');
  const [memImportance, setMemImportance] = useState<MemoryImportance>('Medium');
  const [memTags, setMemTags] = useState('');
  const [savingMem, setSavingMem] = useState(false);

  const loadAll = useCallback(async () => {
    setNotesLoading(true);
    setKbLoading(true);
    setMemLoading(true);
    const [notesRes, kbRes, memRes] = await Promise.allSettled([
      api.listNotes(),
      api.listKnowledgeBase(),
      api.listMemories(),
    ]);
    if (notesRes.status === 'fulfilled') setNotes(notesRes.value);
    if (kbRes.status === 'fulfilled') setKbEntries(kbRes.value);
    if (memRes.status === 'fulfilled') setMemories(memRes.value);
    setNotesLoading(false);
    setKbLoading(false);
    setMemLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
    listKnowledge()
      .then(setKbHits)
      .catch(() => undefined);
  }, [loadAll]);

  const handleKbSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = kbQuery.trim();
    if (!q) {
      setKbResults(null);
      return;
    }
    setKbSearching(true);
    try {
      setKbResults(await searchKnowledge(q));
    } catch {
      toast.error('Knowledge search failed.');
    } finally {
      setKbSearching(false);
    }
  };

  const handleKbAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbTitle.trim() || !kbContent.trim()) return;
    setKbSaving(true);
    try {
      const entry = await addKnowledge({
        title: kbTitle.trim(),
        content: kbContent.trim(),
        tags: kbTags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      setKbHits((prev) => [entry, ...prev.filter((h) => h.id !== entry.id)]);
      setKbTitle('');
      setKbContent('');
      setKbTags('');
      setKbFormOpen(false);
      toast.success('Added to knowledge base.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add knowledge.');
    } finally {
      setKbSaving(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteTitle.trim()) return;
    setCreatingNote(true);
    try {
      const tags = newNoteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await api.createNote({
        title: newNoteTitle.trim(),
        content: newNoteContent.trim(),
        priority: newNotePriority,
        tags,
      });
      setNotes((prev) => [created, ...prev]);
      setNewNoteTitle('');
      setNewNoteContent('');
      setNewNoteTags('');
      setNewNotePriority('medium');
      setShowNewNote(false);
      toast.success('Note created.');
    } catch {
      toast.error('Failed to create note.');
    } finally {
      setCreatingNote(false);
    }
  };

  const startInlineEdit = (note: NoteItem) => {
    setInlineEditId(note.id);
    setInlineTitle(note.title);
    setInlineContent(note.content);
  };

  const saveInlineEdit = async (note: NoteItem) => {
    if (!inlineTitle.trim()) return;
    setSavingInline(true);
    try {
      const updated = await api.updateNote(note.id, {
        title: inlineTitle.trim(),
        content: inlineContent.trim(),
      });
      setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, ...updated } : n)));
      setInlineEditId(null);
      toast.success('Note saved.');
    } catch {
      toast.error('Failed to update note.');
    } finally {
      setSavingInline(false);
    }
  };

  const handleMemorySearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memQuery.trim()) {
      setSemanticSummary(null);
      const list = await api.listMemories().catch(() => memories);
      setMemories(list);
      return;
    }
    if (!semanticEnabled) {
      setSemanticSummary(null);
      return;
    }
    setMemSearching(true);
    try {
      const res = await api.searchSemanticMemory(memQuery.trim());
      setSemanticSummary(res.summary);
      setMemories(res.results);
    } catch {
      toast.error('Semantic search failed.');
    } finally {
      setMemSearching(false);
    }
  };

  const handleStoreMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim()) return;
    setSavingMem(true);
    try {
      const created = await api.storeMemory({
        title: memTitle.trim(),
        content: memContent.trim(),
        category: memCat,
        importance: memImportance,
        tags: memTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setMemories((prev) => [created, ...prev]);
      refreshMemoryCount(false);
      setMemTitle('');
      setMemContent('');
      setMemTags('');
      setMemImportance('Medium');
      setMemModalOpen(false);
      toast.success('Stored new memory.');
    } catch {
      toast.error('Unable to store memory.');
    } finally {
      setSavingMem(false);
    }
  };

  const importanceBadgeTone = (imp: MemoryImportance) => {
    if (imp === 'High') return 'bg-red-500/15 text-red-600 dark:text-red-400';
    if (imp === 'Medium') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-black/5 dark:bg-white/10 text-[#676767] dark:text-[#9b9b9b]';
  };

  const filteredNotes = notes.filter((n) => {
    const q = notesSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      n.title.toLowerCase().includes(q) ||
      n.content.toLowerCase().includes(q) ||
      n.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  const visibleMemories = memories.filter((m) => {
    if (memCategory !== 'All' && m.category !== memCategory) return false;
    if (!semanticEnabled && memQuery.trim()) {
      const q = memQuery.trim().toLowerCase();
      return (
        m.title.toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        (m.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    }
    return true;
  });

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Library</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Your notes, indexed knowledge documents, and semantic long-term memories.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
            {(
              [
                { id: 'notes', label: `Notes (${notes.length})`, icon: FileText },
                { id: 'knowledge', label: `Knowledge Base (${Math.max(kbEntries.length, kbHits.length)})`, icon: Database },
                { id: 'memory', label: `Memory (${memories.length})`, icon: Brain },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                    tab === t.id
                      ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                      : 'text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ===================== TAB 1: NOTES ===================== */}
        {tab === 'notes' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-[#676767] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={notesSearch}
                  onChange={(e) => setNotesSearch(e.target.value)}
                  placeholder="Filter notes…"
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowNewNote((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New note</span>
              </button>
            </div>

            <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b]">
              Title and content sync with the backend via <code className="font-mono">PATCH /api/notes</code>; priority and tags are client-side only.
            </p>

            {showNewNote && (
              <form
                onSubmit={handleCreateNote}
                className="p-4 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
              >
                <input
                  required
                  value={newNoteTitle}
                  onChange={(e) => setNewNoteTitle(e.target.value)}
                  placeholder="Note title"
                  className="w-full px-3.5 py-2 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
                <textarea
                  rows={3}
                  value={newNoteContent}
                  onChange={(e) => setNewNoteContent(e.target.value)}
                  placeholder="Write details or checklists…"
                  className="w-full resize-none px-3.5 py-2 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={newNotePriority}
                    onChange={(e) => setNewNotePriority(e.target.value as PriorityLevel)}
                    className="px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
                  >
                    <option value="low">Low priority (local)</option>
                    <option value="medium">Medium priority (local)</option>
                    <option value="high">High priority (local)</option>
                    <option value="critical">Critical priority (local)</option>
                  </select>
                  <input
                    value={newNoteTags}
                    onChange={(e) => setNewNoteTags(e.target.value)}
                    placeholder="Tags (comma-separated, local)"
                    className="flex-1 min-w-[180px] px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewNote(false)}
                    className="px-3.5 py-1.5 text-xs rounded-full border border-black/15 dark:border-white/15"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingNote}
                    className="px-4 py-1.5 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white"
                  >
                    {creatingNote ? 'Saving…' : 'Create'}
                  </button>
                </div>
              </form>
            )}

            {notesLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((k) => (
                  <div
                    key={k}
                    className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                  />
                ))}
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2.5">
                <svg
                  className="w-12 h-12 mx-auto text-[#676767] dark:text-[#9b9b9b] opacity-60"
                  viewBox="0 0 48 48"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M12 8h18l8 8v24a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2Z" />
                  <path d="M16 22h16M16 28h12M16 34h8" strokeLinecap="round" />
                </svg>
                <p className="text-sm font-medium">No notes found</p>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Create a note above or ask JARVIS to save a brief from chat.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredNotes.map((note) => {
                  const isEditing = inlineEditId === note.id;
                  return (
                    <div
                      key={note.id}
                      className="p-4 sm:p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex items-start gap-3"
                    >
                      <button
                        type="button"
                        onClick={async () => {
                          const updated = await api.updateNote(note.id, {
                            completed: !note.completed,
                          });
                          setNotes((prev) =>
                            prev.map((n) => (n.id === note.id ? { ...n, ...updated } : n))
                          );
                        }}
                        aria-label={note.completed ? 'Mark incomplete' : 'Mark complete'}
                        className="mt-0.5 text-[#676767] dark:text-[#9b9b9b] hover:text-accent shrink-0"
                      >
                        {note.completed ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              value={inlineTitle}
                              onChange={(e) => setInlineTitle(e.target.value)}
                              className="w-full px-3 py-1.5 text-sm font-semibold rounded-lg bg-white dark:bg-[#212121] border border-accent focus:outline-none"
                            />
                            <textarea
                              rows={3}
                              value={inlineContent}
                              onChange={(e) => setInlineContent(e.target.value)}
                              className="w-full resize-none px-3 py-1.5 text-sm rounded-lg bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={savingInline}
                                onClick={() => saveInlineEdit(note)}
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium bg-accent text-white"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{savingInline ? 'Saving…' : 'Save'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setInlineEditId(null)}
                                className="px-3 py-1 rounded-full text-xs border border-black/15 dark:border-white/15"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
                              <span className="capitalize font-medium text-accent">
                                {note.priority}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {formatRelativeTime(note.updated_at)}
                              </span>
                              {note.tags.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{note.tags.join(' / ')}</span>
                                </>
                              )}
                            </div>
                            <h2
                              className={`text-sm font-semibold ${
                                note.completed ? 'line-through text-[#676767] dark:text-[#9b9b9b]' : ''
                              }`}
                            >
                              {note.title}
                            </h2>
                            <p className="text-sm text-[#404040] dark:text-[#d4d4d4] whitespace-pre-wrap leading-relaxed">
                              {note.content}
                            </p>
                          </>
                        )}
                      </div>

                      {!isEditing && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startInlineEdit(note)}
                            aria-label={`Edit ${note.title}`}
                            className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteNoteId(note.id)}
                            aria-label={`Delete ${note.title}`}
                            className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:text-red-500 hover:bg-red-500/10"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ===================== TAB 2: KNOWLEDGE BASE ===================== */}
        {tab === 'knowledge' && (
          <div className="space-y-4">
            {!kbDeleteSupported && (
              <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                Knowledge entry deletion is unavailable on this backend version (read-only view).
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <form onSubmit={handleKbSearch} className="flex flex-1 min-w-[220px] items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#676767] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={kbQuery}
                    onChange={(e) => {
                      setKbQuery(e.target.value);
                      if (!e.target.value.trim()) setKbResults(null);
                    }}
                    placeholder="Search knowledge base..."
                    aria-label="Search knowledge base"
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:border-accent"
                  />
                </div>
                <button
                  type="submit"
                  disabled={kbSearching}
                  className="px-4 py-2 rounded-xl text-sm font-medium bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 disabled:opacity-50"
                >
                  {kbSearching ? 'Searching...' : 'Search'}
                </button>
              </form>
              <button
                type="button"
                onClick={() => setKbFormOpen((v) => !v)}
                className="px-4 py-2 rounded-xl text-sm font-medium bg-accent hover:bg-accent-hover text-white"
              >
                {kbFormOpen ? 'Cancel' : 'Add knowledge'}
              </button>
            </div>

            {kbFormOpen && (
              <form
                onSubmit={handleKbAdd}
                className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
              >
                <input
                  value={kbTitle}
                  onChange={(e) => setKbTitle(e.target.value)}
                  placeholder="Title"
                  aria-label="Knowledge title"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:border-accent"
                />
                <textarea
                  value={kbContent}
                  onChange={(e) => setKbContent(e.target.value)}
                  rows={5}
                  placeholder="Content to remember and search later"
                  aria-label="Knowledge content"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:border-accent resize-y"
                />
                <input
                  value={kbTags}
                  onChange={(e) => setKbTags(e.target.value)}
                  placeholder="Tags (comma separated)"
                  aria-label="Knowledge tags"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-sm focus:outline-none focus:border-accent"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={kbSaving || !kbTitle.trim() || !kbContent.trim()}
                    className="px-4 py-2 rounded-xl text-sm font-medium bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
                  >
                    {kbSaving ? 'Saving...' : 'Save entry'}
                  </button>
                </div>
              </form>
            )}

            {(() => {
              type Card = { id: string; title: string; body: string; tags: string[]; meta: string[]; deletable: boolean };
              const fromHit = (h: KnowledgeHit): Card => ({
                id: h.id,
                title: h.title,
                body: h.content,
                tags: h.tags,
                meta: h.created_at ? [formatRelativeTime(h.created_at)] : [],
                deletable: false,
              });
              const cards: Card[] =
                kbResults !== null
                  ? kbResults.map(fromHit)
                  : [
                      ...kbHits.map(fromHit),
                      ...kbEntries
                        .filter((e) => !kbHits.some((h) => h.id === e.id))
                        .map<Card>((e) => ({
                          id: e.id,
                          title: e.title,
                          body: e.summary,
                          tags: [],
                          meta: [e.source, `${e.chunks} chunks`, formatRelativeTime(e.created_at)],
                          deletable: kbDeleteSupported,
                        })),
                    ];

              if (kbLoading && kbResults === null && cards.length === 0) {
                return (
                  <div className="space-y-3">
                    {[1, 2].map((k) => (
                      <div key={k} className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse" />
                    ))}
                  </div>
                );
              }
              if (cards.length === 0) {
                return (
                  <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2.5">
                    <BookOpen className="w-10 h-10 mx-auto text-[#676767] dark:text-[#9b9b9b] opacity-60" />
                    <p className="text-sm font-medium">
                      {kbResults !== null ? 'No matching knowledge entries' : 'Knowledge base is empty'}
                    </p>
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                      {kbResults !== null
                        ? 'Try a different search term.'
                        : 'Use "Add knowledge" to save reference text JARVIS can search later.'}
                    </p>
                  </div>
                );
              }
              return (
                <div className="space-y-3">
                  {cards.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex items-start justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        {entry.meta.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
                            {entry.meta.map((m, i) => (
                              <React.Fragment key={i}>
                                {i > 0 && <span aria-hidden="true">·</span>}
                                <span className="tabular-nums">{m}</span>
                              </React.Fragment>
                            ))}
                          </div>
                        )}
                        <h2 className="text-sm font-semibold">{entry.title}</h2>
                        <p className="text-xs text-[#404040] dark:text-[#d4d4d4] leading-relaxed whitespace-pre-wrap">
                          {entry.body}
                        </p>
                        {entry.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {entry.tags.map((t) => (
                              <span key={t} className="px-2 py-0.5 rounded-full text-[11px] bg-black/5 dark:bg-white/10 text-[#676767] dark:text-[#9b9b9b]">
                                #{t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      {entry.deletable && (
                        <button
                          type="button"
                          onClick={() => setDeleteKbId(entry.id)}
                          aria-label={`Delete ${entry.title}`}
                          className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:text-red-500 hover:bg-red-500/10 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        )}

        {/* ===================== TAB 3: MEMORY ===================== */}
        {tab === 'memory' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <form
                onSubmit={handleMemorySearch}
                className="flex flex-wrap items-center gap-2 flex-1"
              >
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-[#676767] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={memQuery}
                    onChange={(e) => setMemQuery(e.target.value)}
                    placeholder={
                      semanticEnabled
                        ? 'Semantic search across memories…'
                        : 'Filter memories by keyword…'
                    }
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                  />
                </div>

                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-xs cursor-pointer select-none">
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                  <span>Semantic</span>
                  <input
                    type="checkbox"
                    checked={semanticEnabled}
                    onChange={(e) => {
                      setSemanticEnabled(e.target.checked);
                      if (!e.target.checked) setSemanticSummary(null);
                    }}
                    className="accent-accent"
                  />
                </label>

                {semanticEnabled && (
                  <button
                    type="submit"
                    disabled={memSearching}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white"
                  >
                    {memSearching ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Brain className="w-3.5 h-3.5" />
                    )}
                    <span>Search</span>
                  </button>
                )}

                {semanticSummary && (
                  <button
                    type="button"
                    onClick={async () => {
                      setMemQuery('');
                      setSemanticSummary(null);
                      const list = await api.listMemories().catch(() => []);
                      setMemories(list);
                    }}
                    className="px-3 py-2 rounded-full text-xs border border-black/15 dark:border-white/15"
                  >
                    Reset
                  </button>
                )}
              </form>

              <button
                type="button"
                onClick={() => setMemModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Store new memory</span>
              </button>
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
              {MEMORY_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setMemCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                    memCategory === cat
                      ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                      : 'text-[#676767] dark:text-[#9b9b9b]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {semanticSummary && (
              <div className="p-4 rounded-2xl bg-accent/10 border border-accent/25 text-xs text-[#0d0d0d] dark:text-[#ececec]">
                {semanticSummary}
              </div>
            )}

            {memLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[1, 2, 3, 4].map((k) => (
                  <div
                    key={k}
                    className="h-32 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                  />
                ))}
              </div>
            ) : visibleMemories.length === 0 ? (
              <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2">
                <Brain className="w-10 h-10 mx-auto text-[#676767] dark:text-[#9b9b9b] opacity-60" />
                <p className="text-sm font-medium">No memories in this view</p>
                <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                  Store long-term facts or let JARVIS save preferences from chat automatically.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#404040] dark:text-[#d4d4d4] font-medium">
                              {mem.category}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full font-medium ${importanceBadgeTone(mem.importance)}`}
                            >
                              {mem.importance}
                            </span>
                            {typeof mem.score === 'number' && (
                              <span className="text-accent font-medium tabular-nums">
                                {Math.round(mem.score * 100)}% match
                              </span>
                            )}
                          </div>
                          <h2 className="text-sm font-semibold">{mem.title}</h2>
                        </div>

                        <button
                          type="button"
                          onClick={() => setDeleteMemId(mem.id)}
                          aria-label={`Delete ${mem.title}`}
                          className="p-1.5 rounded-lg text-[#676767] hover:text-red-500 hover:bg-red-500/10 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-sm text-[#404040] dark:text-[#d4d4d4] leading-relaxed">
                        {mem.content}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-black/5 dark:border-white/5 text-xs text-[#676767] dark:text-[#9b9b9b]">
                      <span className="truncate">{(mem.tags || []).join(' · ') || 'Untagged'}</span>
                      <span className="shrink-0 tabular-nums">
                        {formatRelativeTime(mem.createdAt || mem.created_at)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Store New Memory Modal */}
      {memModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Store new memory"
          onClick={() => setMemModalOpen(false)}
        >
          <form
            onSubmit={handleStoreMemory}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Store new memory</h2>
              <button
                type="button"
                onClick={() => setMemModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-full text-[#676767] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              required
              value={memTitle}
              onChange={(e) => setMemTitle(e.target.value)}
              placeholder="Memory title"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />

            <textarea
              required
              rows={4}
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder="Fact, preference, or detail for JARVIS to recall…"
              className="w-full resize-none px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#676767] dark:text-[#9b9b9b]">Category</label>
                <select
                  value={memCat}
                  onChange={(e) => setMemCat(e.target.value as MemoryCategory)}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {MEMORY_CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#676767] dark:text-[#9b9b9b]">Importance</label>
                <select
                  value={memImportance}
                  onChange={(e) => setMemImportance(e.target.value as MemoryImportance)}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {IMPORTANCE_LEVELS.map((imp) => (
                    <option key={imp} value={imp}>
                      {imp}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              value={memTags}
              onChange={(e) => setMemTags(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMemModalOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMem}
                className="px-5 py-2 text-sm font-medium rounded-full bg-accent hover:bg-accent-hover text-white"
              >
                {savingMem ? 'Storing…' : 'Store memory'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete dialogs */}
      <ConfirmDialog
        open={Boolean(deleteNoteId)}
        title="Delete note?"
        description="This note will be permanently removed."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteNoteId) return;
          await api.deleteNote(deleteNoteId);
          setNotes((prev) => prev.filter((n) => n.id !== deleteNoteId));
          setDeleteNoteId(null);
          toast.success('Note deleted.');
        }}
        onCancel={() => setDeleteNoteId(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteKbId)}
        title="Delete knowledge entry?"
        description="This removes the document from the indexed knowledge base."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteKbId) return;
          const res = await api.deleteKnowledgeEntry(deleteKbId);
          if (!res.supported) {
            setKbDeleteSupported(false);
            toast.info('Backend does not support deleting knowledge entries.');
          } else {
            setKbEntries((prev) => prev.filter((k) => k.id !== deleteKbId));
            toast.success('Knowledge entry deleted.');
          }
          setDeleteKbId(null);
        }}
        onCancel={() => setDeleteKbId(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteMemId)}
        title="Delete memory?"
        description="JARVIS will no longer recall this memory in future conversations."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteMemId) return;
          await api.deleteMemory(deleteMemId);
          setMemories((prev) => prev.filter((m) => m.id !== deleteMemId));
          refreshMemoryCount(false);
          setDeleteMemId(null);
          toast.success('Memory deleted.');
        }}
        onCancel={() => setDeleteMemId(null)}
      />
    </div>
  );
}
