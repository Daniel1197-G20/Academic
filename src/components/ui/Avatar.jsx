import React from 'react';
import { SabihubImage } from './SabihubImage';

export function Avatar({
  name = 'Student',
  src = null,
  size = 'md',
  className = '',
  border = true,
  priority = false
}) {
  const sizeClasses = {
    sm: 'w-7 h-7 text-[11px]',
    md: 'w-8 h-8 text-xs',
    lg: 'w-11 h-11 text-sm',
    xl: 'w-16 h-16 text-lg font-bold'
  };
  const sizePx = { sm: 56, md: 64, lg: 88, xl: 128 };

  const getInitials = (fullName) => {
    if (!fullName || typeof fullName !== 'string') return 'ST';
    const parts = fullName.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  const initials = getInitials(name);
  const fallbackEl = (
    <div
      aria-label={`${name}'s avatar`}
      className={`rounded-full bg-academic-100 text-academic dark:bg-[#176B4D]/25 dark:text-[#B8E5C8] font-sans font-bold flex items-center justify-center shrink-0 select-none ${
        sizeClasses[size] || sizeClasses.md
      } ${border ? 'border border-academic-200/60 dark:border-white/10' : ''} ${className}`}
    >
      <span>{initials}</span>
    </div>
  );

  if (src && typeof src === 'string' && src.trim() !== '') {
    const dim = sizePx[size] || sizePx.md;
    return (
      <SabihubImage
        src={src}
        alt={`${name}'s avatar`}
        width={dim}
        height={dim}
        priority={priority}
        fallback={fallbackEl}
        className={`rounded-full object-cover shrink-0 select-none ${sizeClasses[size] || sizeClasses.md} ${
          border ? 'border border-border shadow-subtle' : ''
        } ${className}`}
      />
    );
  }

  return fallbackEl;
}
