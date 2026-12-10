import React, { useCallback, useEffect, useState } from 'react';
import { Brain, Loader2, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { searchServer } from '../lib/apiChatExtras';
import { formatRelativeTime } from '../lib/utils';
import type { MemoryCategory, MemoryImportance, MemoryItem } from '../types';

const CATEGORIES: ('All' | MemoryCategory)[] = [
  'All',
  'Personal',
  'Work',
  'Project',
  'Health',
  'System',
  'Security',
];

const IMPORTANCES: MemoryImportance[] = ['High', 'Medium', 'Low'];

export function MemoryPage() {
  const { refreshMemoryCount, syncVersion } = useAppContext();

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<'All' | MemoryCategory>('All');
  const [query, setQuery] = useState('');
  const [semanticMode, setSemanticMode] = useState(true);
  const [searching, setSearching] = useState(false);
  const [semanticSummary, setSemanticSummary] = useState<string | null>(null);

  // Store new memory modal
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('Personal');
  const [importance, setImportance] = useState<MemoryImportance>('Medium');
  const [tagsInput, setTagsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSemanticSummary(null);
    try {
      const list = await api.listMemories();
      setMemories(list);
    } catch {
      setError('Unable to load semantic memories.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMemories();
  }, [loadMemories]);

  useEffect(() => {
    if (syncVersion.memory > 0) void loadMemories();
  }, [syncVersion.memory, loadMemories]);

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) {
      loadMemories();
      return;
    }
    if (!semanticMode) {
      setSemanticSummary(null);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchSemanticMemory(query.trim());
      setSemanticSummary(res.summary);
      setMemories(res.results);
    } catch {
      // Semantic endpoint may be unavailable (503) -> fall back to plain /api/search
      try {
        const fb = await searchServer(query.trim());
        const items: MemoryItem[] = fb.results.map((h, i) => ({
          id: `search_${h.id}_${i}`,
          title: h.title || h.text.slice(0, 60),
          content: h.text,
          category: 'Personal',
          importance: 'Medium',
          createdAt: h.created_at || new Date().toISOString(),
          score: h.score,
        }));
        setSemanticSummary(
          `Semantic search is unavailable, showing ${fb.mode} matches (${items.length}).`
        );
        setMemories(items);
      } catch {
        toast.error('Semantic search failed.');
      }
    } finally {
      setSearching(false);
    }
  };

  const handleStoreMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    try {
      const created = await api.storeMemory({
        title: title.trim(),
        content: content.trim(),
        category: newCategory,
        importance,
        tags: tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setMemories((prev) => [created, ...prev]);
      refreshMemoryCount(false);
      setTitle('');
      setContent('');
      setTagsInput('');
      setImportance('Medium');
      setModalOpen(false);
      toast.success('Stored new memory.');
    } catch {
      toast.error('Unable to store memory.');
    } finally {
      setSaving(false);
    }
  };

  const importanceTone = (imp: MemoryImportance) => {
    if (imp === 'High') return 'bg-red-500/15 text-red-600 dark:text-red-400';
    if (imp === 'Medium') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400';
    return 'bg-black/5 dark:bg-white/10 text-[#676767] dark:text-[#9b9b9b]';
  };

  const visible = memories.filter((m) => {
    if (category !== 'All' && m.category !== category) return false;
    if (!semanticMode && query.trim()) {
      const q = query.trim().toLowerCase();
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
            <h1 className="text-3xl font-medium tracking-tight">Memory</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Long-term semantic facts recalled automatically during JARVIS conversations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Store new memory</span>
          </button>
        </div>

        {/* Search & Semantic Toggle Bar */}
        <form onSubmit={handleSemanticSearch} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#676767] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                semanticMode
                  ? 'Semantic query (e.g. backend confirmation policy or homelab IP)…'
                  : 'Filter memories by keyword…'
              }
              className="w-full pl-10 pr-4 py-2.5 text-sm rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 text-xs font-medium cursor-pointer select-none whitespace-nowrap">
              <Sparkles className="w-3.5 h-3.5 text-accent" />
              <span>Semantic</span>
              <input
                type="checkbox"
                checked={semanticMode}
                onChange={(e) => {
                  setSemanticMode(e.target.checked);
                  if (!e.target.checked) setSemanticSummary(null);
                }}
                className="accent-accent"
              />
            </label>

            {semanticMode && (
              <button
                type="submit"
                disabled={searching}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
              >
                {searching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Brain className="w-4 h-4" />
                )}
                <span>Semantic query</span>
              </button>
            )}

            {semanticSummary && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  loadMemories();
                }}
                className="px-4 py-2.5 rounded-full text-xs font-medium border border-black/15 dark:border-white/15"
              >
                Reset
              </button>
            )}
          </div>
        </form>

        {/* Category filter tabs */}
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                category === cat
                  ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                  : 'text-[#676767] dark:text-[#9b9b9b]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Semantic Summary Box */}
        {semanticSummary && (
          <div className="p-4 rounded-2xl bg-accent/10 border border-accent/25 text-sm text-[#0d0d0d] dark:text-[#ececec]">
            {semanticSummary}
          </div>
        )}

        {/* Memory Card Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((k) => (
              <div
                key={k}
                className="h-36 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
            <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
            <button
              type="button"
              onClick={loadMemories}
              className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
            >
              Retry
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-2">
            <Brain className="w-10 h-10 mx-auto text-[#676767] dark:text-[#9b9b9b] opacity-60" />
            <p className="text-sm font-medium">No memories stored in this category</p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
              Store facts, preferences, or architecture details so JARVIS recalls them automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visible.map((mem) => (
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
                          className={`px-2 py-0.5 rounded-full font-medium ${importanceTone(mem.importance)}`}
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
                      onClick={() => setDeleteId(mem.id)}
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

      {/* Store New Memory Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Store new memory"
          onClick={() => setModalOpen(false)}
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
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-full text-[#676767] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Memory title"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />

            <textarea
              required
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Fact, preference, or operational detail to remember…"
              className="w-full resize-none px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[#676767] dark:text-[#9b9b9b]">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#676767] dark:text-[#9b9b9b]">Importance</label>
                <select
                  value={importance}
                  onChange={(e) => setImportance(e.target.value as MemoryImportance)}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  {IMPORTANCES.map((imp) => (
                    <option key={imp} value={imp}>
                      {imp}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white shadow-sm dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium rounded-full bg-accent hover:bg-accent-hover text-white"
              >
                {saving ? 'Storing…' : 'Store memory'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete memory?"
        description="JARVIS will no longer recall this memory in future conversations."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          await api.deleteMemory(deleteId);
          setMemories((prev) => prev.filter((m) => m.id !== deleteId));
          refreshMemoryCount(false);
          setDeleteId(null);
          toast.success('Memory deleted.');
        }}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
