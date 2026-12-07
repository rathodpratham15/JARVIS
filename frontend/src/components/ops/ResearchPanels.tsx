import React, { useState } from 'react';
import { ExternalLink, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  researchCompany,
  researchPerson,
  webSearch,
  type CompanyProfile,
  type PersonProfile,
  type WebSearchResponse,
} from '../../lib/apiOps';
import { BTN_PRIMARY, CARD, errMsg, INPUT, MUTED } from './ui';

export function WebSearchPanel() {
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(6);
  const [summarize, setSummarize] = useState(true);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<WebSearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    try {
      setData(await webSearch(q.trim(), limit, summarize));
    } catch (err) {
      setError(errMsg(err, 'Web search failed. Please retry.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className={`${CARD} space-y-3`}>
        <input
          required
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the live web…"
          className={`${INPUT} w-full`}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={summarize}
                onChange={(e) => setSummarize(e.target.checked)}
              />
              <span>AI summary</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <span className={MUTED}>Results</span>
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="px-2 py-1 rounded-lg bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
              >
                {[3, 5, 6, 8, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button type="submit" disabled={loading || !q.trim()} className={BTN_PRIMARY}>
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            <span>{loading ? 'Searching…' : 'Search'}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 rounded-2xl border border-red-500/30 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {loading && <div className="h-40 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse" />}

      {!loading && data && (
        <div className={`${CARD} space-y-4`}>
          {data.summary && (
            <div>
              <h3 className={`text-xs font-semibold ${MUTED} mb-1`}>Summary</h3>
              <p className="text-sm leading-relaxed whitespace-pre-wrap">{data.summary}</p>
            </div>
          )}
          <div className="space-y-2.5">
            <h3 className={`text-xs font-semibold ${MUTED}`}>Results ({data.results.length})</h3>
            {data.results.length === 0 ? (
              <p className={`text-xs ${MUTED}`}>No results found.</p>
            ) : (
              data.results.map((r, i) => (
                <a
                  key={i}
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 hover:border-[#3b82f6]"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#3b82f6] truncate">{r.title}</p>
                    <p className={`text-xs ${MUTED} mt-0.5`}>{r.snippet}</p>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-[#676767] shrink-0 mt-1" />
                </a>
              ))
            )}
          </div>
        </div>
      )}

      {!loading && !data && !error && (
        <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
          <p className="text-sm font-medium">Search the web</p>
          <p className={`text-xs ${MUTED}`}>
            Get live results with an optional AI-written summary.
          </p>
        </div>
      )}
    </div>
  );
}

function asList(v?: string[] | string | Record<string, string>): string[] {
  if (!v) return [];
  if (Array.isArray(v)) return v.filter(Boolean);
  if (typeof v === 'string') return [v];
  return Object.entries(v).map(([k, val]) => `${k}: ${val}`);
}

function Section({
  title,
  value,
}: {
  title: string;
  value?: string[] | string | Record<string, string>;
}) {
  const items = asList(value);
  if (items.length === 0) return null;
  const isUrl = (s: string) => /^https?:\/\//i.test(s);
  return (
    <div className="p-4 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 space-y-1.5">
      <h4 className="text-sm font-semibold">{title}</h4>
      <ul className="list-disc pl-5 text-sm space-y-1 text-[#404040] dark:text-[#d4d4d4] break-words">
        {items.map((it, i) => (
          <li key={i}>
            {isUrl(it) ? (
              <a
                href={it}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#3b82f6] hover:underline"
              >
                {it}
              </a>
            ) : (
              it
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProfilePanel() {
  const [kind, setKind] = useState<'person' | 'company'>('person');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [person, setPerson] = useState<PersonProfile | null>(null);
  const [companyProfile, setCompanyProfile] = useState<CompanyProfile | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    setError(null);
    try {
      if (kind === 'person') {
        setPerson(
          await researchPerson({
            name: name.trim(),
            company: company.trim() || undefined,
            role: role.trim() || undefined,
          }),
        );
      } else {
        setCompanyProfile(await researchCompany(name.trim()));
      }
      toast.success('Profile compiled.');
    } catch (err) {
      setError(errMsg(err, 'Unable to compile profile. Please retry.'));
    } finally {
      setLoading(false);
    }
  };

  const shown = kind === 'person' ? person : companyProfile;

  return (
    <div className="space-y-4">
      <form onSubmit={submit} className={`${CARD} space-y-4`}>
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/5 dark:bg-[#171717]">
          {(['person', 'company'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`px-4 py-1.5 text-sm font-medium rounded-lg capitalize ${
                kind === k
                  ? 'bg-white dark:bg-[#2f2f2f] text-[#0d0d0d] dark:text-[#ececec]'
                  : `${MUTED} hover:text-[#0d0d0d] dark:hover:text-[#ececec]`
              }`}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kind === 'person' ? 'Full name' : 'Company name'}
            className={`${INPUT} ${kind === 'company' ? 'sm:col-span-2' : ''}`}
          />
          {kind === 'person' && (
            <>
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Company (optional)"
                className={INPUT}
              />
              <input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Role (optional)"
                className={`${INPUT} sm:col-span-2`}
              />
            </>
          )}
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={loading || !name.trim()} className={BTN_PRIMARY}>
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
            <span>{loading ? 'Compiling…' : 'Compile profile'}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 rounded-2xl border border-red-500/30 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {loading && <div className="h-48 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse" />}

      {!loading && shown && kind === 'person' && person && (
        <div className={`${CARD} space-y-4`}>
          <div>
            <h2 className="text-lg font-semibold">{person.name}</h2>
            <p className={`text-xs ${MUTED}`}>
              {[person.current_role, person.company].filter(Boolean).join(' · ') ||
                'Person profile'}
            </p>
          </div>
          <p className="text-sm leading-relaxed">{person.summary}</p>
          <div className="grid grid-cols-1 gap-3">
            <Section title="Education" value={person.education} />
            <Section title="Notable work" value={person.notable_work} />
            <Section title="Public links" value={person.public_links} />
            <Section title="Sources" value={person.sources} />
          </div>
        </div>
      )}

      {!loading && shown && kind === 'company' && companyProfile && (
        <div className={`${CARD} space-y-4`}>
          <div>
            <h2 className="text-lg font-semibold">{companyProfile.name}</h2>
            <p className={`text-xs ${MUTED}`}>Company profile</p>
          </div>
          <p className="text-sm leading-relaxed">{companyProfile.summary}</p>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            {(
              [
                ['Industry', companyProfile.industry],
                ['Founded', companyProfile.founded],
                ['Headquarters', companyProfile.headquarters],
              ] as const
            )
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div
                  key={k}
                  className="p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
                >
                  <dt className={`text-xs ${MUTED}`}>{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
          </dl>
          <div className="grid grid-cols-1 gap-3">
            <Section title="Key people" value={companyProfile.key_people} />
            <Section title="Notable products" value={companyProfile.notable_products} />
            <Section title="Sources" value={companyProfile.sources} />
          </div>
        </div>
      )}

      {!loading && !shown && !error && (
        <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
          <p className="text-sm font-medium">Typed profile</p>
          <p className={`text-xs ${MUTED}`}>
            Compile a structured person or company profile from public sources.
          </p>
        </div>
      )}
    </div>
  );
}
