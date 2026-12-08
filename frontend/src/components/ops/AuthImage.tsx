import { useEffect, useState } from 'react';
import { fetchAssetBlobUrl } from '../../lib/apiOps';
import { SafeImage } from '../common/SafeImage';

/** Image whose source needs the Authorization header (e.g. /api/captures/<file>). */
export function AuthImage({
  path,
  alt,
  className = '',
}: {
  path?: string | null;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    setSrc(null);
    if (!path) return;
    fetchAssetBlobUrl(path)
      .then((u) => {
        if (!active) {
          if (u.startsWith('blob:') && u !== path) URL.revokeObjectURL(u);
          return;
        }
        if (u !== path) created = u;
        setSrc(u);
      })
      .catch(() => {
        if (active) setSrc(null);
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [path]);

  return <SafeImage src={src} alt={alt} className={className} />;
}
