import React, { useState } from 'react';
import { getInitials } from '../../lib/utils';

interface SafeImageProps {
  src?: string | null;
  alt: string;
  fallbackName?: string;
  className?: string;
}

export function SafeImage({ src, alt, fallbackName, className = '' }: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex items-center justify-center bg-[#e5e5e5] dark:bg-[#3a3a3a] text-[#404040] dark:text-[#d4d4d4] font-medium select-none ${className}`}
      >
        {getInitials(fallbackName || alt)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
