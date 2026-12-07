import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';

export interface CredentialField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  /** True when a secret is already stored server-side (it is never sent back). */
  secretStored?: boolean;
}

interface Props {
  fields: CredentialField[];
  initial: Record<string, string>;
  onSave: (values: Record<string, string>) => Promise<void>;
  saveLabel?: string;
}

/** Small form for per-user integration credentials. Secrets are write-only. */
export function CredentialsForm({ fields, initial, onSave, saveLabel = 'Save' }: Props) {
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setValues((prev) => ({ ...initial, ...Object.fromEntries(fields.filter((f) => f.secret).map((f) => [f.key, prev[f.key] ?? ''])) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(initial)]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const patch: Record<string, string> = {};
      for (const f of fields) {
        const v = (values[f.key] ?? '').trim();
        if (f.secret && !v) continue; // keep the stored secret
        patch[f.key] = v;
      }
      await onSave(patch);
      setValues((prev) => ({ ...prev, ...Object.fromEntries(fields.filter((f) => f.secret).map((f) => [f.key, ''])) }));
      toast.success('Saved');
    } catch {
      toast.error('Could not save these settings.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      {fields.map((f) => (
        <label key={f.key} className="block text-xs">
          <span className="text-[#676767] dark:text-[#9b9b9b]">{f.label}</span>
          <input
            type={f.secret ? 'password' : 'text'}
            autoComplete="off"
            value={values[f.key] ?? ''}
            onChange={(e) => setValues((p) => ({ ...p, [f.key]: e.target.value }))}
            placeholder={f.secret && f.secretStored ? 'Saved — leave blank to keep' : f.placeholder}
            className="mt-1 w-full rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#212121] px-3 py-1.5 text-sm outline-none focus:border-[#3b82f6]"
          />
        </label>
      ))}
      <button
        type="submit"
        disabled={busy}
        className="px-3 py-1.5 rounded-full bg-[#3b82f6] text-white text-xs font-medium disabled:opacity-50"
      >
        {busy ? 'Saving…' : saveLabel}
      </button>
    </form>
  );
}
