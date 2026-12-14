import { useEffect, useState } from 'react';

const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) || '').replace(/\/$/, '');

export type Downloads = { mac: string; windows: string };

/** Downloads load from the backend (public endpoint) so no rebuild is needed when the links change. */
export function useDownloads(): Downloads | null {
  const [links, setLinks] = useState<Downloads | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/api/desktop/agent/downloads`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && d && setLinks({ mac: d.mac || '', windows: d.windows || '' }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return links;
}

