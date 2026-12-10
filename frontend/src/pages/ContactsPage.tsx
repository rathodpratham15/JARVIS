import React, { useCallback, useEffect, useState } from 'react';
import {
  FileText,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DossierCard } from '../components/ops/DossierCard';
import { useDossier } from '../hooks/useDossier';
import { api } from '../lib/api';
import { searchContactsServer } from '../lib/apiChatExtras';
import { getInitials } from '../lib/utils';
import type { AddressContact } from '../types';

const EMPTY_FORM = {
  name: '',
  phone_sms: '',
  whatsapp: '',
  email: '',
  notes: '',
};

function ContactDossier({ contact }: { contact: AddressContact }) {
  const { dossier, loading, error, compile } = useDossier();
  const [started, setStarted] = useState(false);
  const run = () => {
    setStarted(true);
    void compile({ subject: contact.name, kind: 'person' });
  };
  return (
    <div className="space-y-2">
      {!started ? (
        <button
          type="button"
          onClick={run}
          className="px-3 py-1.5 text-xs font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 inline-flex items-center gap-1.5"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Dossier</span>
        </button>
      ) : (
        <DossierCard subject={contact.name} dossier={dossier} loading={loading} error={error} onRetry={run} />
      )}
    </div>
  );
}

export function ContactsPage() {
  const [contacts, setContacts] = useState<AddressContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [serverMatches, setServerMatches] = useState<AddressContact[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.listContacts();
      setContacts(list);
    } catch {
      setError('Failed to load contacts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  // Debounced server-side search; failure-silent (local filter still applies)
  useEffect(() => {
    const term = search.trim();
    if (term.length < 2) {
      setServerMatches([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      searchContactsServer(term)
        .then((rows) => {
          if (cancelled) return;
          setServerMatches(
            rows.map((r) => ({
              id: String(r.id ?? ''),
              name: String(r.name ?? ''),
              phone_sms: String(r.phone_sms ?? r.phone ?? ''),
              whatsapp: String(r.whatsapp ?? ''),
              email: String(r.email ?? ''),
              notes: String(r.notes ?? ''),
              updated_at: r.updated_at ? String(r.updated_at) : undefined,
            })).filter((c) => c.id)
          );
        })
        .catch(() => !cancelled && setServerMatches([]));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEdit = (c: AddressContact) => {
    setEditingId(c.id);
    setForm({
      name: c.name,
      phone_sms: c.phone_sms,
      whatsapp: c.whatsapp,
      email: c.email,
      notes: c.notes,
    });
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      if (editingId) {
        const updated = await api.updateContact(editingId, form);
        setContacts((prev) => prev.map((c) => (c.id === editingId ? updated : c)));
        toast.success(`Updated ${updated.name}.`);
      } else {
        const created = await api.createContact(form);
        setContacts((prev) => [created, ...prev]);
        toast.success(`Added ${created.name} to contacts.`);
      }
      setFormOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch {
      toast.error('Unable to save contact.');
    } finally {
      setSaving(false);
    }
  };

  const q = search.trim().toLowerCase();
  const localMatches = contacts.filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.phone_sms.toLowerCase().includes(q) ||
      c.whatsapp.toLowerCase().includes(q) ||
      c.notes.toLowerCase().includes(q)
  );
  const filtered = q
    ? [...localMatches, ...serverMatches.filter((m) => !localMatches.some((c) => c.id === m.id))]
    : localMatches;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Contacts</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Say &ldquo;send WhatsApp to &lt;name&gt;&rdquo; and JARVIS resolves the number.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium bg-accent hover:bg-accent-hover text-white whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add contact</span>
          </button>
        </div>

        {/* Inline Add/Edit Form */}
        {formOpen && (
          <form
            onSubmit={handleSubmit}
            className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                {editingId ? 'Edit contact' : 'New contact'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label="Close form"
                className="p-1 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Name *"
                className="px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="Email"
                className="px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />
              <input
                value={form.phone_sms}
                onChange={(e) => setForm((f) => ({ ...f, phone_sms: e.target.value }))}
                placeholder="Phone (SMS)"
                className="px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />
              <input
                value={form.whatsapp}
                onChange={(e) => setForm((f) => ({ ...f, whatsapp: e.target.value }))}
                placeholder="WhatsApp (E.164 e.g. +14155550192)"
                className="px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Notes"
                className="sm:col-span-2 resize-none px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-full border border-black/15 dark:border-white/15"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !form.name.trim()}
                className="px-5 py-2 text-xs font-medium rounded-full bg-accent hover:bg-accent-hover text-white disabled:opacity-50"
              >
                {saving ? 'Saving…' : editingId ? 'Save changes' : 'Add contact'}
              </button>
            </div>
          </form>
        )}

        {/* Search */}
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#676767] dark:text-[#9b9b9b] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contacts by name, phone, email, or notes…"
            className="w-full pl-10 pr-4 py-2.5 text-sm rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 focus:outline-none focus:border-accent"
          />
        </div>

        {/* Contact Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2, 3, 4].map((k) => (
              <div
                key={k}
                className="h-36 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
            <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
            <button
              type="button"
              onClick={loadContacts}
              className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
            >
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 rounded-2xl border border-black/10 dark:border-white/10 text-center space-y-1.5">
            <p className="text-sm font-medium">No contacts found</p>
            <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
              Add a contact so JARVIS can resolve numbers for SMS, WhatsApp, and email.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((c) => (
              <div
                key={c.id}
                className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-accent/15 text-accent text-xs font-semibold flex items-center justify-center shrink-0">
                      {getInitials(c.name)}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold truncate">{c.name}</h2>
                      {c.email && (
                        <p className="text-xs text-[#676767] dark:text-[#9b9b9b] truncate flex items-center gap-1">
                          <Mail className="w-3 h-3 shrink-0" />
                          <span className="truncate">{c.email}</span>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      aria-label={`Edit ${c.name}`}
                      className="p-1.5 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteId(c.id)}
                      aria-label={`Delete ${c.name}`}
                      className="p-1.5 rounded-lg text-[#676767] dark:text-[#9b9b9b] hover:text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#404040] dark:text-[#d4d4d4]">
                  {c.phone_sms && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Phone className="w-3.5 h-3.5 text-[#676767]" />
                      {c.phone_sms}
                    </span>
                  )}
                  {c.whatsapp && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
                      {c.whatsapp}
                    </span>
                  )}
                </div>

                {c.notes && (
                  <p className="text-xs text-[#676767] dark:text-[#9b9b9b] leading-relaxed pt-2 border-t border-black/5 dark:border-white/5">
                    {c.notes}
                  </p>
                )}

                <ContactDossier contact={c} />
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete contact?"
        description="This permanently removes the contact from your address book."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteId) return;
          await api.deleteContact(deleteId);
          setContacts((prev) => prev.filter((c) => c.id !== deleteId));
          setDeleteId(null);
          toast.success('Contact deleted.');
        }}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
