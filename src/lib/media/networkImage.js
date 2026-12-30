/**
 * Network-aware image URL optimization utilities.
 * Respects navigator.connection (Save-Data & effectiveType) and applies
 * ImageKit automatic format (f-auto -> WebP/AVIF) and quality/dimension transforms.
 */

export function getNetworkProfile() {
  if (typeof navigator === 'undefined') {
    return { saveData: false, effectiveType: '4g', isConstrained: false };
  }
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(conn?.saveData);
  const effectiveType = conn?.effectiveType || '4g';
  const isConstrained = saveData || effectiveType === 'slow-2g' || effectiveType === '2g' || effectiveType === '3g';
  return { saveData, effectiveType, isConstrained };
}

export function optimizeImageUrl(url, { width, height, quality } = {}) {
  if (!url || typeof url !== 'string') return url;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('/')) {
    return trimmed;
  }

  // Only transform ImageKit CDN URLs; leave other external/signed URLs untouched.
  if (!trimmed.includes('ik.imagekit.io')) {
    return trimmed;
  }

  const { saveData, effectiveType } = getNetworkProfile();
  const targetQuality = quality ?? (saveData || effectiveType === 'slow-2g' || effectiveType === '2g' ? 50 : effectiveType === '3g' ? 65 : 80);
  const scale = saveData || effectiveType === 'slow-2g' || effectiveType === '2g' ? 0.6 : effectiveType === '3g' ? 0.8 : 1;

  const transforms = ['f-auto', `q-${targetQuality}`];
  if (width) transforms.push(`w-${Math.max(32, Math.round(width * scale))}`);
  if (height) transforms.push(`h-${Math.max(32, Math.round(height * scale))}`);
  if (width || height) transforms.push('c-at_max');

  const trParam = `tr=${transforms.join(',')}`;
  return trimmed.includes('?') ? `${trimmed}&${trParam}` : `${trimmed}?${trParam}`;
}
