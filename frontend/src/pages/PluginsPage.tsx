import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { api } from '../lib/api';
import type { PluginItem } from '../types';

export function PluginsPage() {
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [template, setTemplate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, tpl] = await Promise.all([api.listPlugins(), api.getPluginTemplate()]);
      setPlugins(list);
      setTemplate(tpl);
    } catch {
      setError('Unable to load installed plugins.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleUploadFile = async (file: File | null | undefined) => {
    if (!file) return;
    setUploadMessage(null);
    try {
      const res = await api.installPlugin(file);
      setUploadMessage({ type: 'ok', text: res.message });
      toast.success(res.message);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to install plugin.';
      setUploadMessage({ type: 'err', text: msg });
      toast.error(msg);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-medium tracking-tight">Plugins</h1>
            <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
              Extend JARVIS routing and tool capabilities with custom Python modules.
            </p>
          </div>
          <button
            type="button"
            disabled={reloading}
            onClick={async () => {
              setReloading(true);
              try {
                const res = await api.reloadPlugins();
                toast.success(`Reloaded ${res.count} plugins.`);
                await loadData();
              } catch {
                toast.error('Failed to reload plugins.');
              } finally {
                setReloading(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${reloading ? 'animate-spin' : ''}`} />
            <span>Reload</span>
          </button>
        </div>

        {/* Security warning */}
        <div className="p-4 rounded-2xl border border-red-500/35 bg-red-500/10 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-red-600 dark:text-red-400">
              Plugins execute server-side Python — only install code you trust.
            </p>
            <p className="text-xs text-[#404040] dark:text-[#d4d4d4]">
              Uploaded <code className="font-mono">.py</code> modules run directly inside your
              JARVIS Python backend process.
            </p>
          </div>
        </div>

        {/* Drag-and-drop .py upload */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleUploadFile(e.dataTransfer.files?.[0]);
          }}
          className={`p-6 rounded-2xl border-2 border-dashed text-center space-y-2 transition-colors ${
            dragging
              ? 'border-accent bg-accent/10'
              : 'border-black/15 dark:border-white/15 bg-[#f9f9f9] dark:bg-[#2a2a2a]'
          }`}
        >
          <Upload className="w-6 h-6 mx-auto text-accent" />
          <p className="text-sm font-medium">Drag and drop a Python (.py) plugin here</p>
          <p className="text-xs text-[#676767] dark:text-[#9b9b9b]">
            Must define a subclass of <code className="font-mono">BasePlugin</code> implementing{' '}
            <code className="font-mono">get_manifest</code> and <code className="font-mono">run</code>.
          </p>
          <label className="inline-block mt-1 px-4 py-2 rounded-full text-xs font-medium bg-accent hover:bg-accent-hover text-white cursor-pointer">
            <span>Choose .py file</span>
            <input
              type="file"
              accept=".py"
              className="hidden"
              onChange={(e) => handleUploadFile(e.target.files?.[0])}
            />
          </label>
          {uploadMessage && (
            <p
              className={`text-xs pt-2 ${
                uploadMessage.type === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-500'
              }`}
            >
              {uploadMessage.text}
            </p>
          )}
        </div>

        {/* Installed list */}
        <div className="space-y-3">
          <h2 className="text-base font-semibold">Installed plugins ({plugins.length})</h2>
          {loading ? (
            <div className="space-y-3">
              {[1, 2].map((k) => (
                <div
                  key={k}
                  className="h-24 rounded-2xl bg-[#f4f4f4] dark:bg-[#2a2a2a] animate-pulse"
                />
              ))}
            </div>
          ) : error ? (
            <div className="p-5 rounded-2xl border border-red-500/30 bg-red-500/10 flex items-center justify-between">
              <span className="text-sm text-red-600 dark:text-red-300">{error}</span>
              <button
                type="button"
                onClick={loadData}
                className="px-3.5 py-1.5 text-xs rounded-full bg-red-600 text-white"
              >
                Retry
              </button>
            </div>
          ) : plugins.length === 0 ? (
            <div className="p-8 rounded-2xl border border-black/10 dark:border-white/10 text-center text-sm text-[#676767] dark:text-[#9b9b9b]">
              No plugins installed yet.
            </div>
          ) : (
            <div className="space-y-3">
              {plugins.map((pl) => (
                <div
                  key={pl.name}
                  className="p-5 rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#676767] dark:text-[#9b9b9b]">
                      <span className="font-mono font-semibold text-sm text-[#0d0d0d] dark:text-[#ececec]">
                        {pl.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">v{pl.version}</span>
                      <span aria-hidden="true">·</span>
                      <span>{pl.author}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Priority {pl.priority}</span>
                    </div>
                    <p className="text-sm text-[#404040] dark:text-[#d4d4d4]">{pl.description}</p>
                    {pl.keywords.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {pl.keywords.map((kw) => (
                          <span
                            key={kw}
                            className="px-2 py-0.5 text-[11px] rounded-full bg-black/5 dark:bg-white/10 text-[#404040] dark:text-[#d4d4d4]"
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pl.enabled}
                      aria-label={`Toggle ${pl.name}`}
                      onClick={async () => {
                        const next = !pl.enabled;
                        await api.togglePlugin(pl.name, next);
                        setPlugins((prev) =>
                          prev.map((item) =>
                            item.name === pl.name ? { ...item, enabled: next } : item
                          )
                        );
                        toast.info(`${pl.name} ${next ? 'enabled' : 'disabled'}.`);
                      }}
                      className={`w-11 h-6 rounded-full p-0.5 ${
                        pl.enabled ? 'bg-accent' : 'bg-black/20 dark:bg-white/20'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          pl.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(pl.name)}
                      aria-label={`Delete ${pl.name}`}
                      className="p-2 rounded-lg text-[#676767] hover:text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Starter Template */}
        <div className="rounded-2xl bg-white shadow-sm dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5">
            <button
              type="button"
              onClick={() => setTemplateOpen((v) => !v)}
              className="inline-flex items-center gap-2 text-sm font-semibold"
            >
              {templateOpen ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
              <span>Starter plugin template (BasePlugin)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(template);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
                toast.success('Copied starter template.');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy template'}</span>
            </button>
          </div>
          {templateOpen && (
            <pre className="p-4 border-t border-black/10 dark:border-white/10 bg-white dark:bg-[#171717] overflow-x-auto font-mono text-xs leading-relaxed">
              <code>{template}</code>
            </pre>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Uninstall ${deleteTarget}?`}
        description="This removes the plugin module from the backend plugin directory."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.deletePlugin(deleteTarget);
          setPlugins((prev) => prev.filter((p) => p.name !== deleteTarget));
          setDeleteTarget(null);
          toast.success(`Uninstalled ${deleteTarget}.`);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
