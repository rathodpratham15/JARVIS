import React, { useCallback, useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, FileText, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { SafeImage } from '../components/common/SafeImage';
import { api } from '../lib/api';
import { faceImageUrl, resolveAssetUrl } from '../lib/apiOps';
import { DossierCard } from '../components/ops/DossierCard';
import { DossierLookup } from '../components/ops/DossierLookup';
import { PeopleTools } from '../components/ops/PeopleTools';
import { formatDateTime, formatRelativeTime } from '../lib/utils';
import type { DiscoveriesResponse, DiscoveryPerson, ResearchDossier } from '../types';

interface DossierState {
  open: boolean;
  loading: boolean;
  error: string | null;
  data: ResearchDossier | null;
}

export function PeoplePage() {
  const [data, setData] = useState<DiscoveriesResponse>({
    grouped: {},
    events: [],
    total: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DiscoveryPerson | null>(null);
  const [dossiers, setDossiers] = useState<Record<string, DossierState>>({});

  const compileDossier = async (person: DiscoveryPerson) => {
    setDossiers((d) => ({ ...d, [person.id]: { open: true, loading: true, error: null, data: d[person.id]?.data ?? null } }));
    try {
      const data = await api.compileResearch({
        subject: person.name,
        kind: 'person',
        company: person.organization || undefined,
      });
      setDossiers((d) => ({ ...d, [person.id]: { open: true, loading: false, error: null, data } }));
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Research failed.';
      setDossiers((d) => ({ ...d, [person.id]: { open: true, loading: false, error: message, data: null } }));
    }
  };

  const toggleDossier = (person: DiscoveryPerson) => {
    const cur = dossiers[person.id];
    if (cur?.open) {
      setDossiers((d) => ({ ...d, [person.id]: { ...cur, open: false } }));
    } else if (cur?.data) {
      setDossiers((d) => ({ ...d, [person.id]: { ...cur, open: true } }));
    } else {
      void compileDossier(person);
    }
  };

  const loadDiscoveries = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDiscoveries();
      setData(res);
      const drafts: Record<string, string> = {};
      Object.values(res.grouped)
        .flat()
        .forEach((p) => {
          drafts[p.id] = p.notes || '';
        });
      setNoteDrafts(drafts);
    } catch {
      setError('Failed to load scanned people.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDiscoveries();
  }, [loadDiscoveries]);

  const handleSaveNote = async (person: DiscoveryPerson) => {
    setSavingNoteId(person.id);
    try {
      await api.updateDiscoveryNotes(person.id, noteDrafts[person.id] || '');
      toast.success(`Saved note for ${person.name}.`);
    } catch {
      toast.error('Failed to update note.');
    } finally {
      setSavingNoteId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredEvents = data.events
    .map((eventName) => {
      const members = (data.grouped[eventName] || []).filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.profession.toLowerCase().includes(q) ||
          eventName.toLowerCase().includes(q) ||
          (p.notes || '').toLowerCase().includes(q),
      );
      return { eventName, members };
    })
    .filter((g) => g.members.length > 0);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">My Contacts</h1>
          <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
            People discovered and saved via Vision scans, grouped by event.
          </p>
        </div>

        <DossierLookup />

        <PeopleTools onImported={loadDiscoveries} />

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search people, events, professions, or notes…"
            className="w-full pl-10 pr-4 py-2.5 text-sm rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
          />
        </div>

        {loading ? (
          <div className="space-y-4">
            {[1, 2].map((k) => (
              <div
                key={k}
                className="h-44 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
            <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
            <button
              type="button"
              onClick={loadDiscoveries}
              className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
            >
              Retry
            </button>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
            <p className="text-sm font-medium">No scanned people found</p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
              Identify someone on the Vision page and save them to an event to populate this list.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredEvents.map(({ eventName, members }) => {
              const isCollapsed = Boolean(collapsed[eventName]);
              const latestScan = members
                .map((m) => m.scanned_at)
                .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0];

              return (
                <section
                  key={eventName}
                  className="rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsed((prev) => ({
                        ...prev,
                        [eventName]: !prev[eventName],
                      }))
                    }
                    className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-[#676767] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#676767] shrink-0" />
                      )}
                      <h2 className="text-sm font-semibold truncate">{eventName}</h2>
                    </div>
                    <div className="text-xs text-[#676767] dark:text-[#9b9b9b] shrink-0 tabular-nums">
                      {members.length} {members.length === 1 ? 'person' : 'people'} · Last scanned{' '}
                      {formatRelativeTime(latestScan)}
                    </div>
                  </button>

                  {!isCollapsed && (
                    <div className="divide-y divide-black/5 dark:divide-white/5 border-t border-black/10 dark:border-white/10">
                      {members.map((person) => (
                        <div
                          key={person.id}
                          className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center gap-4"
                        >
                          <div className="flex items-center gap-3.5 min-w-0 sm:w-72 shrink-0">
                            <SafeImage
                              src={resolveAssetUrl(person.image_url) || faceImageUrl(person.name)}
                              alt={person.name}
                              className="w-12 h-12 rounded-xl object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold truncate">{person.name}</p>
                              <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate">
                                {person.profession}
                              </p>
                              <p className="text-[11px] text-[#676767] dark:text-[#9b9b9b] tabular-nums">
                                {formatDateTime(person.scanned_at)}
                              </p>
                            </div>
                          </div>

                          <div className="flex-1 flex items-center gap-2">
                            <input
                              value={noteDrafts[person.id] ?? ''}
                              onChange={(e) =>
                                setNoteDrafts((prev) => ({
                                  ...prev,
                                  [person.id]: e.target.value,
                                }))
                              }
                              placeholder="Add a follow-up note…"
                              className="flex-1 px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
                            />
                            <button
                              type="button"
                              disabled={savingNoteId === person.id}
                              onClick={() => handleSaveNote(person)}
                              aria-label={`Save note for ${person.name}`}
                              className="px-3 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent-hover text-white inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleDossier(person)}
                              aria-label={`Dossier for ${person.name}`}
                              className="px-3 py-2 rounded-xl text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>Dossier</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(person)}
                              aria-label={`Delete ${person.name}`}
                              className="p-2 rounded-xl text-[#676767] hover:text-red-500 hover:bg-red-500/10"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                          {dossiers[person.id]?.open && (
                            <div className="sm:basis-full w-full pt-1">
                              <DossierCard
                                subject={person.name}
                                dossier={dossiers[person.id].data}
                                loading={dossiers[person.id].loading}
                                error={dossiers[person.id].error}
                                onRetry={() => void compileDossier(person)}
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove ${deleteTarget?.name}?`}
        description="This removes this scanned person from your event history."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.deleteDiscovery(deleteTarget.id);
          await loadDiscoveries();
          setDeleteTarget(null);
          toast.success('Removed entry.');
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
