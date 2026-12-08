import { useCallback, useState } from 'react';
import { api } from '../lib/api';
import type { ResearchDossier } from '../types';

export interface DossierTarget {
  subject: string;
  kind?: 'person' | 'company' | 'topic';
  company?: string;
}

/** Compile a research dossier for anyone (scanned or not) via POST /api/research. */
export function useDossier() {
  const [dossier, setDossier] = useState<ResearchDossier | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const compile = useCallback(async (target: DossierTarget) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.compileResearch({
        subject: target.subject,
        kind: target.kind ?? 'person',
        company: target.company || undefined,
      });
      setDossier(data);
      return data;
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Research failed.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  return { dossier, loading, error, compile, setDossier };
}
