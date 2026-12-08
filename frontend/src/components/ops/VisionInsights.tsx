import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  getFaceStatistics,
  getVisionHistory,
  getVisionStats,
  uploadGlassesPhoto,
  type FaceStatistics,
  type GlassesPhotoResult,
  type VisionHistoryEntry,
  type VisionStats,
} from '../../lib/apiOps';
import { formatRelativeTime } from '../../lib/utils';
import { AuthImage } from './AuthImage';
import { BTN_PRIMARY, CARD, errMsg, InlineError, MUTED, StatTile } from './ui';

export function VisionInsights() {
  const [history, setHistory] = useState<VisionHistoryEntry[] | null>(null);
  const [stats, setStats] = useState<VisionStats | null>(null);
  const [faceStats, setFaceStats] = useState<FaceStatistics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploaded, setUploaded] = useState<GlassesPhotoResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [h, s, f] = await Promise.all([
        getVisionHistory(12),
        getVisionStats(),
        getFaceStatistics().catch(() => null),
      ]);
      setHistory(h);
      setStats(s);
      setFaceStats(f);
    } catch {
      setError('Failed to load vision activity.');
      setHistory([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadGlassesPhoto(file, file.name);
      setUploaded(res);
      toast.success('Wearable photo analysed.');
      load();
    } catch (err) {
      toast.error(errMsg(err, 'Upload failed.'));
    } finally {
      setUploading(false);
    }
  };

  const confidence = (c?: number) => (typeof c === 'number' ? `${Math.round(c * 100)}%` : '—');

  return (
    <div className="space-y-6">
      {error && <InlineError message={error} onRetry={load} />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Scene analyses" value={stats ? stats.scene_analyses : '—'} />
        <StatTile label="Object detections" value={stats ? stats.object_detections : '—'} />
        <StatTile
          label="Avg. confidence"
          value={stats ? confidence(stats.average_confidence) : '—'}
        />
        <StatTile label="People enrolled" value={faceStats ? faceStats.total_people : '—'} />
      </div>

      {faceStats && (
        <div className={`${CARD} space-y-3`}>
          <h2 className="text-base font-semibold">Face recognition statistics</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatTile label="Enrolled" value={faceStats.total_people} />
            <StatTile label="Successful matches" value={faceStats.successful_matches} />
            <StatTile label="Failed matches" value={faceStats.failed_matches} />
            <StatTile
              label="Avg. processing"
              value={`${faceStats.average_processing_time.toFixed(2)}s`}
            />
          </div>
        </div>
      )}

      <div className={`${CARD} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Upload photo from wearable</h2>
            <p className={`text-xs ${MUTED}`}>
              Send a photo shared from smart glasses for scene analysis.
            </p>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFile}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className={BTN_PRIMARY}
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{uploading ? 'Analysing…' : 'Choose photo'}</span>
          </button>
        </div>

        {uploaded && (
          <div className="flex flex-col sm:flex-row gap-4 p-4 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10">
            {uploaded.image_url && (
              <AuthImage
                path={uploaded.image_url}
                alt="Uploaded wearable photo"
                className="w-full sm:w-44 h-36 rounded-xl object-cover shrink-0"
              />
            )}
            <div className="space-y-2 min-w-0 text-sm">
              <p className="leading-relaxed">{uploaded.results.description || 'No description.'}</p>
              <div className={`flex flex-wrap gap-x-4 gap-y-1 text-xs ${MUTED}`}>
                {uploaded.results.scene_type && <span>Scene: {uploaded.results.scene_type}</span>}
                {uploaded.results.mood && <span>Mood: {uploaded.results.mood}</span>}
                <span>Confidence: {confidence(uploaded.results.confidence)}</span>
                {(uploaded.model_used || uploaded.results.model_used) && (
                  <span>Model: {uploaded.model_used || uploaded.results.model_used}</span>
                )}
              </div>
              {uploaded.results.objects && uploaded.results.objects.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {uploaded.results.objects.map((o) => (
                    <span
                      key={o}
                      className="px-2.5 py-1 rounded-full text-[11px] bg-black/5 dark:bg-white/10"
                    >
                      {o}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className={`${CARD} space-y-3`}>
        <h2 className="text-base font-semibold">Recent scans</h2>
        {history === null ? (
          <div className="h-28 rounded-xl bg-black/5 dark:bg-white/10 animate-pulse" />
        ) : history.length === 0 ? (
          <p className={`text-xs ${MUTED} py-6 text-center`}>
            No scene analyses recorded yet. Run a scan or upload a wearable photo.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {history.map((h) => (
              <div
                key={h.id}
                className="flex gap-3 p-3 rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10"
              >
                <AuthImage
                  path={h.image_url}
                  alt="Scan"
                  className="w-20 h-20 rounded-lg object-cover shrink-0"
                />
                <div className="min-w-0 space-y-1">
                  <p className="text-xs line-clamp-3 leading-relaxed">
                    {h.results.description || h.results.scene_description || 'No description'}
                  </p>
                  <p className={`text-[11px] ${MUTED} tabular-nums`}>
                    {formatRelativeTime(h.timestamp)} · {confidence(h.results.confidence)}
                    {h.results.objects?.length ? ` · ${h.results.objects.length} objects` : ''}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
