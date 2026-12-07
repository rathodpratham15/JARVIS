import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  MessageSquare,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../hooks/useAppContext';
import { api } from '../lib/api';
import { ProfilePanel, WebSearchPanel } from '../components/ops/ResearchPanels';
import { formatRelativeTime } from '../lib/utils';
import type { ResearchDossier } from '../types';

type ResearchKind = 'person' | 'company' | 'topic';
type ResearchMode = 'dossier' | 'web' | 'profile';

export function ResearchPage() {
  const navigate = useNavigate();
  const { recentDossiers, addRecentDossier, setPendingChatPrompt } = useAppContext();

  const [mode, setMode] = useState<ResearchMode>('dossier');
  const [kind, setKind] = useState<ResearchKind>('person');
  const [subject, setSubject] = useState('');
  const [company, setCompany] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeDossier, setActiveDossier] = useState<ResearchDossier | null>(
    recentDossiers[0] || null,
  );
  const [sourcesOpen, setSourcesOpen] = useState(true);

  const handleCompile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const result = await api.compileResearch({
        subject: subject.trim(),
        kind,
        company: kind === 'person' && company.trim() ? company.trim() : undefined,
      });
      setActiveDossier(result);
      addRecentDossier(result);
    } catch {
      setError('Unable to compile research dossier. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveNote = async (d: ResearchDossier) => {
    try {
      const body = [
        d.summary,
        ...Object.entries(d.sections).map(
          ([k, v]) => `\n${k}:\n${Array.isArray(v) ? v.join('\n- ') : v}`,
        ),
      ].join('\n');
      await api.createNote({
        title: `Research: ${d.subject}`,
        content: body,
        priority: 'medium',
        tags: ['research', d.kind],
      });
      toast.success('Dossier saved to Notes.');
    } catch {
      toast.error('Failed to save note.');
    }
  };

  const handleAskJarvis = (d: ResearchDossier) => {
    setPendingChatPrompt(
      `Let's discuss this research dossier on ${d.subject} (${d.kind}):\n\n${d.summary}`,
    );
    navigate('/chat');
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          <div>
            <h1 className="text-xl font-semibold">Research</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Compile structured intelligence dossiers on people, companies, or technical topics.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#f4f4f4] dark:bg-[#2a2a2a]">
            {(
              [
                { id: 'dossier', label: 'Dossier' },
                { id: 'web', label: 'Web search' },
                { id: 'profile', label: 'Profiles' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMode(t.id)}
                className={`px-3.5 py-1.5 text-sm font-medium rounded-lg whitespace-nowrap ${
                  mode === t.id
                    ? 'bg-white dark:bg-[#171717] text-[#0d0d0d] dark:text-[#ececec]'
                    : 'text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {mode === 'web' && <WebSearchPanel />}
          {mode === 'profile' && <ProfilePanel />}

          {mode === 'dossier' && (
            <>
              <form
                onSubmit={handleCompile}
                className="p-5 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4"
              >
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/5 dark:bg-[#171717]">
                  {(
                    [
                      { id: 'person', label: 'Person' },
                      { id: 'company', label: 'Company' },
                      { id: 'topic', label: 'Topic' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setKind(item.id)}
                      className={`px-4 py-1.5 text-sm font-medium rounded-lg whitespace-nowrap ${
                        kind === item.id
                          ? 'bg-white dark:bg-[#2f2f2f] text-[#0d0d0d] dark:text-[#ececec]'
                          : 'text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder={
                      kind === 'person'
                        ? 'Full name (e.g. Elena Vance)'
                        : kind === 'company'
                          ? 'Company name (e.g. Helios Robotics)'
                          : 'Topic (e.g. Sub-4-bit KV cache quantization)'
                    }
                    className={`px-4 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6] ${
                      kind !== 'person' ? 'sm:col-span-2' : ''
                    }`}
                  />
                  {kind === 'person' && (
                    <input
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Company (optional)"
                      className="px-4 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
                    />
                  )}
                </div>

                <div className="flex items-center justify-end">
                  <button
                    type="submit"
                    disabled={loading || !subject.trim()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Search className="w-4 h-4" />
                    )}
                    <span>{loading ? 'Compiling dossier…' : 'Compile dossier'}</span>
                  </button>
                </div>
              </form>

              {error && (
                <div className="p-4 rounded-2xl border border-red-500/30 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
                  {error}
                </div>
              )}

              {loading && (
                <div className="p-6 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4">
                  <div className="h-5 w-48 rounded bg-black/10 dark:bg-white/10 animate-pulse" />
                  <div className="h-16 w-full rounded bg-black/10 dark:bg-white/10 animate-pulse" />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="h-28 rounded-xl bg-black/10 dark:bg-white/10 animate-pulse" />
                    <div className="h-28 rounded-xl bg-black/10 dark:bg-white/10 animate-pulse" />
                  </div>
                </div>
              )}

              {!loading && activeDossier && (
                <div className="p-6 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-semibold">{activeDossier.subject}</h2>
                      <p className="text-xs text-[#676767] dark:text-[#9b9b9b] capitalize">
                        {activeDossier.kind}
                        {activeDossier.company ? ` · ${activeDossier.company}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveNote(activeDossier)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Save as note</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAskJarvis(activeDossier)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white whitespace-nowrap"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Ask JARVIS about this</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold text-[#676767] dark:text-[#9b9b9b] mb-1">
                      Executive summary
                    </h3>
                    <p className="text-sm leading-relaxed text-[#0d0d0d] dark:text-[#ececec]">
                      {activeDossier.summary}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 pt-2">
                    {Object.entries(activeDossier.sections).map(([title, content]) => (
                      <div
                        key={title}
                        className="p-4 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 space-y-1.5"
                      >
                        <h4 className="text-sm font-semibold">{title}</h4>
                        {Array.isArray(content) ? (
                          <ul className="list-disc pl-5 text-sm space-y-1 text-[#404040] dark:text-[#d4d4d4]">
                            {content.map((line, i) => (
                              <li key={i}>{line}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-sm leading-relaxed text-[#404040] dark:text-[#d4d4d4]">
                            {content}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  {activeDossier.sources.length > 0 && (
                    <div className="pt-2 border-t border-black/10 dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => setSourcesOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#404040] dark:text-[#d4d4d4]"
                      >
                        {sourcesOpen ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                        <span>Sources ({activeDossier.sources.length})</span>
                      </button>
                      {sourcesOpen && (
                        <div className="mt-3 space-y-2.5">
                          {activeDossier.sources.map((s, idx) => (
                            <a
                              key={idx}
                              href={s.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 hover:border-[#3b82f6]"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-[#3b82f6] truncate">
                                  {s.title}
                                </p>
                                <p className="text-xs text-[#676767] dark:text-[#9b9b9b] mt-0.5">
                                  {s.snippet}
                                </p>
                              </div>
                              <ExternalLink className="w-3.5 h-3.5 text-[#676767] shrink-0 mt-1" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!loading && !activeDossier && (
                <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
                  <p className="text-sm font-medium">Ready to investigate</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
                    Enter a person, company, or topic above to generate a structured brief with
                    sources.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        <aside className="lg:col-span-4 p-5 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3">
          <h2 className="text-sm font-semibold">Recent dossiers</h2>
          {recentDossiers.length === 0 ? (
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b] py-4">
              Compiled dossiers from this session will appear here (up to 10).
            </p>
          ) : (
            <div className="space-y-1.5">
              {recentDossiers.map((d, i) => (
                <button
                  key={(d.id || d.subject) + i}
                  type="button"
                  onClick={() => setActiveDossier(d)}
                  className={`w-full text-left p-3 rounded-xl border ${
                    activeDossier?.subject === d.subject
                      ? 'border-[#3b82f6] bg-[#3b82f6]/10'
                      : 'border-transparent hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <p className="text-sm font-medium truncate">{d.subject}</p>
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b] capitalize tabular-nums">
                    {d.kind} · {formatRelativeTime(d.created_at)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
