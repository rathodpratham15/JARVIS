import { useState } from 'react';
import { FileText, Loader2, NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useDossier } from '../../hooks/useDossier';
import { DossierCard } from './DossierCard';

/** "Look up anyone": compile a dossier for a person or company that has not been scanned. */
export function DossierLookup() {
  const [kind, setKind] = useState<'person' | 'company'>('person');
  const [subject, setSubject] = useState('');
  const [company, setCompany] = useState('');
  const { dossier, loading, error, compile } = useDossier();

  const run = () => {
    const s = subject.trim();
    if (!s || loading) return;
    void compile({ subject: s, kind, company: kind === 'person' ? company.trim() : undefined });
  };

  const saveAsNote = async () => {
    if (!dossier) return;
    try {
      await api.createNote({
        title: `Dossier: ${dossier.subject}`,
        content: dossier.summary,
        tags: ['research', dossier.kind],
      });
      toast.success('Saved to Notes');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save note');
    }
  };

  return (
    <section className="p-5 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold">Look up anyone</h2>
          <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
            Compile a dossier on a person or company, no scan needed.
          </p>
        </div>
        <div className="flex rounded-full border border-black/10 dark:border-white/10 overflow-hidden text-xs">
          {(['person', 'company'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`px-3 py-1.5 capitalize ${
                kind === k ? 'bg-[#3b82f6] text-white' : 'hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              {k}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
          placeholder={kind === 'person' ? 'Full name' : 'Company name'}
          className={`px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 outline-none focus:border-[#3b82f6] ${
            kind === 'company' ? 'sm:col-span-2' : ''
          }`}
        />
        {kind === 'person' && (
          <input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && run()}
            placeholder="Company (optional)"
            className="px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 outline-none focus:border-[#3b82f6]"
          />
        )}
        <button
          type="button"
          onClick={run}
          disabled={!subject.trim() || loading}
          className="px-4 py-2.5 rounded-xl text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50 inline-flex items-center justify-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
          <span>Compile dossier</span>
        </button>
      </div>
      <DossierCard
        subject={subject.trim() || dossier?.subject || 'this subject'}
        dossier={dossier}
        loading={loading}
        error={error}
        onRetry={run}
      />
      {dossier && !loading && (
        <button
          type="button"
          onClick={saveAsNote}
          className="px-3 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
        >
          <NotebookPen className="w-3.5 h-3.5" />
          <span>Save to Notes</span>
        </button>
      )}
    </section>
  );
}
