import React, { useEffect, useMemo, useState } from 'react';
import { optimizeImageUrl } from '../../lib/media/networkImage';

const MAX_RETRIES = 2;

export function SabihubImage({
  src,
  alt = '',
  width,
  height,
  quality,
  priority = false,
  className = '',
  fallback = null,
  ...rest
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const optimizedSrc = useMemo(
    () => optimizeImageUrl(src, { width, height, quality }),
    [src, width, height, quality]
  );

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    setRetryCount(0);
  }, [optimizedSrc]);

  useEffect(() => {
    if (!failed || retryCount >= MAX_RETRIES || typeof window === 'undefined') return undefined;
    const handleOnline = () => {
      setFailed(false);
      setRetryCount((prev) => prev + 1);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [failed, retryCount]);

  if (!optimizedSrc || failed) {
    return fallback;
  }

  return (
    <img
      key={`${optimizedSrc}-${retryCount}`}
      src={optimizedSrc}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      fetchPriority={priority ? 'high' : 'auto'}
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={`transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`}
      {...rest}
    />
  );
}
