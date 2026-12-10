import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Circle,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { formatRelativeTime } from '../lib/utils';
import type { NoteItem, PriorityLevel } from '../types';

type NoteFilter = 'all' | 'critical' | 'high' | 'completed';
type NoteSort = 'newest' | 'priority' | 'title';

const PRIORITY_RANK: Record<PriorityLevel, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export function NotesPage() {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [sortBy, setSortBy] = useState<NoteSort>('newest');
  const [search, setSearch] = useState('');

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [tagsInput, setTagsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineContent, setInlineContent] = useState('');

  const { syncVersion } = useAppContext();
  const loadNotes = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listNotes();
      setNotes(list);
    } catch {
      setError('Unable to load notes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    if (syncVersion.notes > 0) void loadNotes();
  }, [syncVersion.notes, loadNotes]);

  const openCompose = (note?: NoteItem) => {
    if (note) {
      setEditingNote(note);
      setTitle(note.title);
      setContent(note.content);
      setPriority(note.priority);
      setTagsInput((note.tags || []).join(', '));
    } else {
      setEditingNote(null);
      setTitle('');
      setContent('');
      setPriority('medium');
      setTagsInput('');
    }
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    try {
      if (editingNote) {
        const updated = await api.updateNote(editingNote.id, {
          title: title.trim(),
          content: content.trim(),
          priority,
          tags,
        });
        setNotes((prev) => prev.map((n) => (n.id === editingNote.id ? updated : n)));
        toast.success('Note updated.');
      } else {
        const created = await api.createNote({
          title: title.trim(),
          content: content.trim(),
          priority,
          tags,
        });
        setNotes((prev) => [created, ...prev]);
        toast.success('Note created.');
      }
      setSheetOpen(false);
    } catch {
      toast.error('Failed to save note.');
    } finally {
      setSaving(false);
    }
  };

  const toggleComplete = async (note: NoteItem) => {
    try {
      const updated = await api.updateNote(note.id, { completed: !note.completed });
      // Keep round-tripped fields even if the backend omits some in its reply
      setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, ...updated, tags: updated.tags ?? n.tags } : n)));
    } catch {
      toast.error('Unable to update note.');
    }
  };

  const q = search.trim().toLowerCase();
  const filtered = notes
    .filter((n) => {
      if (filter === 'critical' && n.priority !== 'critical') return false;
      if (filter === 'high' && n.priority !== 'high') return false;
      if (filter === 'completed' && !n.completed) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        (n.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      if (sortBy === 'priority') return (PRIORITY_RANK[b.priority] || 2) - (PRIORITY_RANK[a.priority] || 2);
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });

  const priorityTone = (p: PriorityLevel) => {
    if (p === 'critical') return 'text-red-500';
    if (p === 'high') return 'text-amber-500';
    if (p === 'medium') return 'text-accent';
    return 'text-[#676767] dark:text-[#9b9b9b]';
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Notes</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Action items, saved research briefs, and daily checklists. Priority &amp; tags are client-side only.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openCompose()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New note</span>
          </button>
        </div>

        {/* Controls: Filter tabs, Search, Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'critical', label: 'Critical' },
                { id: 'high', label: 'High' },
                { id: 'completed', label: 'Completed' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                    : 'text-[#676767] dark:text-[#9b9b9b]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-4 h-4 text-[#676767] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notes…"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as NoteSort)}
              aria-label="Sort notes"
              className="px-3 py-2 text-xs rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10"
            >
              <option value="newest">Newest</option>
              <option value="priority">Priority</option>
              <option value="title">Title</option>
            </select>
          </div>
        </div>

        {/* Notes List */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
            <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
            <button
              type="button"
              onClick={loadNotes}
              className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
            >
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
            <p className="text-sm font-medium">No notes match your filter</p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
              Create a new note or adjust your filter selection.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((note) => (
              <div
                key={note.id}
                className="p-4 sm:p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex items-start gap-3.5"
              >
                <button
                  type="button"
                  onClick={() => toggleComplete(note)}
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
                  {inlineEditId === note.id ? (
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
                          onClick={async () => {
                            if (!inlineTitle.trim()) return;
                            const updated = await api.updateNote(note.id, {
                              title: inlineTitle.trim(),
                              content: inlineContent.trim(),
                            });
                            setNotes((prev) =>
                              prev.map((n) => (n.id === note.id ? { ...n, ...updated } : n))
                            );
                            setInlineEditId(null);
                            toast.success('Note updated.');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium bg-accent text-white"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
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
                        <span className={`font-medium capitalize ${priorityTone(note.priority)}`}>
                          {note.priority}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatRelativeTime(note.updated_at)}</span>
                        {(note.tags || []).length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{(note.tags || []).join(' / ')}</span>
                          </>
                        )}
                      </div>
                      <h2
                        onDoubleClick={() => {
                          setInlineEditId(note.id);
                          setInlineTitle(note.title);
                          setInlineContent(note.content);
                        }}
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

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setInlineEditId(note.id);
                      setInlineTitle(note.title);
                      setInlineContent(note.content);
                    }}
                    aria-label={`Inline edit ${note.title}`}
                    className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteId(note.id)}
                    aria-label={`Delete ${note.title}`}
                    className="p-2 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compose / Edit Side Sheet */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={editingNote ? 'Edit note' : 'New note'}
          onClick={() => setSheetOpen(false)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-white dark:bg-[#212121] border-l border-black/10 dark:border-white/10 p-6 flex flex-col justify-between overflow-y-auto"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">
                  {editingNote ? 'Edit note' : 'New note'}
                </h2>
                <button
                  type="button"
                  onClick={() => setSheetOpen(false)}
                  aria-label="Close note sheet"
                  className="p-1.5 rounded-full text-[#676767] hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Title
                </label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Note title"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Details
                </label>
                <textarea
                  rows={6}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Write details, takeaways, or checklists…"
                  className="w-full resize-none px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Priority
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Tags (comma-separated)
                </label>
                <input
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="work, follow-up, engineering"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="pt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium rounded-full bg-accent hover:bg-accent-hover text-white"
              >
                {saving ? 'Saving…' : editingNote ? 'Save changes' : 'Create note'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete note?"
        description="This note will be permanently removed."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          await api.deleteNote(deleteId);
          setNotes((prev) => prev.filter((n) => n.id !== deleteId));
          setDeleteId(null);
          toast.success('Note deleted.');
        }}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
