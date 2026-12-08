import { ExternalLink, Loader2 } from 'lucide-react';
import type { ResearchDossier } from '../../types';

interface Props {
  subject: string;
  dossier: ResearchDossier | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

/** Compact dossier view: loading, error (with retry), or the compiled summary, sections and sources. */
export function DossierCard({ subject, dossier, loading, error, onRetry }: Props) {
  if (loading) {
    return (
      <div className="flex items-center gap-2.5 text-sm text-[#676767] dark:text-[#9b9b9b]">
        <Loader2 className="w-4 h-4 text-[#3b82f6] animate-spin" />
        <span>Researching public sources for {subject}…</span>
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 flex items-center justify-between gap-3">
        <p className="text-xs text-red-600 dark:text-red-400">Couldn’t compile a dossier: {error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-medium rounded-full bg-[#3b82f6] hover:bg-[#2563eb] text-white shrink-0"
        >
          Retry
        </button>
      </div>
    );
  }
  if (!dossier) return null;
  return (
    <div className="space-y-3">
      {dossier.linkedin_url && (
        <a
          href={dossier.linkedin_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-[#3b82f6] hover:underline"
        >
          <span>LinkedIn</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      )}
      <p className="text-sm text-[#404040] dark:text-[#d4d4d4] leading-relaxed">{dossier.summary}</p>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {Object.entries(dossier.sections).map(([title, content]) => (
          <div
            key={title}
            className="p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 space-y-1"
          >
            <h5 className="text-xs font-semibold text-[#676767] dark:text-[#9b9b9b]">{title}</h5>
            {Array.isArray(content) ? (
              <ul className="list-disc pl-4 text-xs space-y-0.5">
                {content.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs leading-relaxed">{content}</p>
            )}
          </div>
        ))}
      </div>
      {dossier.sources.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-[#676767] dark:text-[#9b9b9b]">
            Sources ({dossier.sources.length})
          </summary>
          <ul className="mt-2 space-y-1.5">
            {dossier.sources.map((src, i) => (
              <li key={i}>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#3b82f6] hover:underline"
                >
                  {src.title || src.url}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
