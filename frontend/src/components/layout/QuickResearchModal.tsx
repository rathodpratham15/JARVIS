import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, Loader2, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../../hooks/useAppContext';
import { api } from '../../lib/api';
import type { ResearchDossier } from '../../types';

export function QuickResearchModal() {
  const navigate = useNavigate();
  const { quickResearchOpen, setQuickResearchOpen, addRecentDossier, setPendingChatPrompt } =
    useAppContext();

  const [subject, setSubject] = useState('');
  const [company, setCompany] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ResearchDossier | null>(null);

  if (!quickResearchOpen) return null;

  const handleCompile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const dossier = await api.compileResearch({
        subject: subject.trim(),
        kind: 'person',
        company: company.trim() || undefined,
      });
      setResult(dossier);
      addRecentDossier(dossier);
    } catch {
      toast.error('Failed to compile research dossier.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick person research"
      onClick={() => setQuickResearchOpen(false)}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#2f2f2f] border border-black/10 dark:border-white/10 p-6 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Research a person</h2>
          <button
            type="button"
            onClick={() => setQuickResearchOpen(false)}
            aria-label="Close research modal"
            className="p-1.5 rounded-full text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCompile} className="mt-4 space-y-3">
          <input
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Full name (e.g. Elena Vance)"
            className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-[#f4f4f4] dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
          />
          <input
            type="text"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Company or affiliation (optional)"
            className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-[#f4f4f4] dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
          />
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setQuickResearchOpen(false);
                navigate('/research');
              }}
              className="text-xs text-[#676767] dark:text-[#9b9b9b] hover:underline"
            >
              Open full Research page
            </button>
            <button
              type="submit"
              disabled={loading || !subject.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-full bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{loading ? 'Compiling…' : 'Compile dossier'}</span>
            </button>
          </div>
        </form>

        {result && (
          <div className="mt-5 pt-4 border-t border-black/10 dark:border-white/10 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-sm">{result.subject}</h3>
              {result.linkedin_url && (
                <a
                  href={result.linkedin_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[#3b82f6] hover:underline"
                >
                  <span>LinkedIn</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <p className="text-sm text-[#404040] dark:text-[#d4d4d4] leading-relaxed">
              {result.summary}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setPendingChatPrompt(
                    `Discuss this dossier on ${result.subject}: ${result.summary}`
                  );
                  setQuickResearchOpen(false);
                  navigate('/chat');
                }}
                className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-[#3b82f6] text-white hover:bg-[#2563eb]"
              >
                Ask JARVIS about this
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.createNote({
                    title: `Dossier: ${result.subject}`,
                    content: result.summary,
                    priority: 'medium',
                    tags: ['research'],
                  });
                  toast.success('Saved dossier as note.');
                }}
                className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10"
              >
                Save as note
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
