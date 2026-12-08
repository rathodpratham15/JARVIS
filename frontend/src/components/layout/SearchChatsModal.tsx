import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Brain, MessageSquare, Search, SquarePen, X } from 'lucide-react';
import { useAppContext } from '../../hooks/useAppContext';
import { formatRelativeTime } from '../../lib/utils';
import { searchServer, type SearchHit } from '../../lib/apiChatExtras';

export function SearchChatsModal() {
  const navigate = useNavigate();
  const { searchModalOpen, setSearchModalOpen, threads, setTemporaryChat } = useAppContext();
  const [query, setQuery] = useState('');
  const [serverHits, setServerHits] = useState<SearchHit[]>([]);
  const [serverLoading, setServerLoading] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (!searchModalOpen || q.length < 2) {
      setServerHits([]);
      setServerLoading(false);
      return;
    }
    let cancelled = false;
    setServerLoading(true);
    const t = setTimeout(() => {
      searchServer(q)
        .then((r) => !cancelled && setServerHits(r.results.slice(0, 8)))
        .catch(() => !cancelled && setServerHits([]))
        .finally(() => !cancelled && setServerLoading(false));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, searchModalOpen]);

  useEffect(() => {
    if (!searchModalOpen) {
      setQuery('');
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchModalOpen, setSearchModalOpen]);

  if (!searchModalOpen) return null;

  const q = query.trim().toLowerCase();
  const filtered = threads.filter(
    (t) =>
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.messages.some((m) => m.content.toLowerCase().includes(q))
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-black/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Search chats"
      onClick={() => setSearchModalOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-black/10 dark:border-white/10">
          <Search className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats..."
            className="flex-1 bg-transparent text-sm text-[#0d0d0d] dark:text-[#ececec] placeholder:text-[#676767] dark:placeholder:text-[#9b9b9b] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchModalOpen(false)}
            aria-label="Close search"
            className="p-1 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-1">
          <button
            type="button"
            onClick={() => {
              setTemporaryChat(false);
              setSearchModalOpen(false);
              navigate('/chat');
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-left hover:bg-black/5 dark:hover:bg-white/10"
          >
            <SquarePen className="w-4 h-4 text-[#3b82f6]" />
            <span className="font-medium">New chat</span>
          </button>

          {filtered.length === 0 && serverHits.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-[#676767] dark:text-[#9b9b9b]">
              No matching conversations found.
            </p>
          ) : (
            filtered.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSearchModalOpen(false);
                  navigate(`/c/${t.conversation_id || t.id}`);
                }}
                className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-black/5 dark:hover:bg-white/10"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <MessageSquare className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b] shrink-0" />
                  <span className="text-sm truncate">{t.title}</span>
                </div>
                <span className="text-xs text-[#676767] dark:text-[#9b9b9b] shrink-0 tabular-nums">
                  {formatRelativeTime(t.updatedAt)}
                </span>
              </button>
            ))
          )}

          {q.length >= 2 && (serverLoading || serverHits.length > 0) && (
            <div className="pt-2">
              <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-[#676767] dark:text-[#9b9b9b]">
                {serverLoading && serverHits.length === 0 ? 'Searching memory...' : 'From memory and history'}
              </p>
              {serverHits.map((h) => (
                <div key={h.id} className="flex items-start gap-3 px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10">
                  <Brain className="w-4 h-4 mt-0.5 text-[#3b82f6] shrink-0" />
                  <div className="min-w-0 flex-1">
                    {h.title && <p className="text-sm font-medium truncate">{h.title}</p>}
                    <p className="text-xs text-[#676767] dark:text-[#9b9b9b] line-clamp-2">{h.text}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-black/5 dark:bg-white/10 px-2 py-0.5 text-[10px] text-[#676767] dark:text-[#9b9b9b] capitalize">
                    {h.source}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
