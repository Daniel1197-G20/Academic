import React, { useEffect, useState } from 'react';

export function Avatar({
  name = 'Student',
  src = null,
  size = 'md',
  className = '',
  border = true
}) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [src]);
  const sizeClasses = {
    sm: 'w-7 h-7 text-[11px]',
    md: 'w-8 h-8 text-xs',
    lg: 'w-11 h-11 text-sm',
    xl: 'w-16 h-16 text-lg font-bold'
  };

  const getInitials = (fullName) => {
    if (!fullName || typeof fullName !== 'string') return 'ST';
    const parts = fullName.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  const initials = getInitials(name);

  if (src && typeof src === 'string' && src.trim() !== '' && !imageFailed) {
    return (
      <img
        src={src}
        alt={`${name}'s avatar`}
        loading="lazy"
        decoding="async"
        className={`rounded-full object-cover shrink-0 select-none ${sizeClasses[size] || sizeClasses.md} ${
          border ? 'border border-border shadow-subtle' : ''
        } ${className}`}
        onError={() => setImageFailed(true)}
      />
    );
  }

  return (
    <div
      aria-label={`${name}'s avatar`}
      className={`rounded-full bg-academic-100 text-academic dark:bg-[#176B4D]/25 dark:text-[#B8E5C8] font-sans font-bold flex items-center justify-center shrink-0 select-none ${
        sizeClasses[size] || sizeClasses.md
      } ${border ? 'border border-academic-200/60 dark:border-white/10' : ''} ${className}`}
    >
      <span>{initials}</span>
    </div>
  );
}
