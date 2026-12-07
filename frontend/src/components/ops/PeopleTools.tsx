import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  exportFaceMetadata,
  getFaceStatistics,
  processFaceExcel,
  type ExcelImportResult,
  type FaceStatistics,
} from '../../lib/apiOps';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, errMsg, INPUT, MUTED, StatTile } from './ui';

export function PeopleTools({ onImported }: { onImported?: () => void }) {
  const [stats, setStats] = useState<FaceStatistics | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [imagesFolder, setImagesFolder] = useState('');
  const [tolerance, setTolerance] = useState('');
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<ExcelImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadStats = useCallback(() => {
    getFaceStatistics()
      .then(setStats)
      .catch(() => setStats(null));
  }, []);

  useEffect(loadStats, [loadStats]);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setImporting(true);
    setResult(null);
    try {
      const res = await processFaceExcel(file, { imagesFolder, tolerance });
      setResult(res);
      if (res.statistics) setStats(res.statistics);
      toast.success(res.message || 'Import complete.');
      setFile(null);
      onImported?.();
    } catch (err) {
      toast.error(errMsg(err, 'Excel import failed.'));
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await exportFaceMetadata();
      toast.success(res.path ? `Exported metadata to ${res.path}` : 'Metadata exported.');
    } catch (err) {
      toast.error(errMsg(err, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Enrolled people" value={stats ? stats.total_people : '—'} />
        <StatTile label="Successful matches" value={stats ? stats.successful_matches : '—'} />
        <StatTile label="Failed matches" value={stats ? stats.failed_matches : '—'} />
        <StatTile
          label="Avg. processing"
          value={stats ? `${stats.average_processing_time.toFixed(2)}s` : '—'}
        />
      </div>

      <form onSubmit={handleImport} className={`${CARD} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Import from Excel</h2>
            <p className={`text-xs ${MUTED}`}>
              Bulk-enrol people from a spreadsheet, optionally linking a folder of photos.
            </p>
          </div>
          <button type="button" onClick={handleExport} disabled={exporting} className={BTN_OUTLINE}>
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Export metadata</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className={`${INPUT} text-left inline-flex items-center gap-2 truncate`}
          >
            <FileSpreadsheet className="w-4 h-4 text-[#3b82f6] shrink-0" />
            <span className="truncate">{file ? file.name : 'Choose .xlsx file'}</span>
          </button>
          <input
            value={imagesFolder}
            onChange={(e) => setImagesFolder(e.target.value)}
            placeholder="Images folder (optional)"
            className={INPUT}
          />
          <input
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
            inputMode="decimal"
            placeholder="Tolerance, e.g. 0.6 (optional)"
            className={INPUT}
          />
        </div>

        <div className="flex items-center justify-end">
          <button type="submit" disabled={!file || importing} className={BTN_PRIMARY}>
            {importing && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{importing ? 'Importing…' : 'Import'}</span>
          </button>
        </div>

        {result && (
          <div className="p-3.5 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 text-sm space-y-1">
            <p
              className={
                result.success
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-red-500'
              }
            >
              {result.message || (result.success ? 'Import complete.' : 'Import failed.')}
            </p>
            {result.statistics && (
              <p className={`text-xs ${MUTED} tabular-nums`}>
                Database now holds {result.statistics.total_people} people ·{' '}
                {result.statistics.successful_matches} matches · {result.statistics.failed_matches}{' '}
                misses.
              </p>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
