import React from 'react';
import { Loader2 } from 'lucide-react';

export function Skeleton({ className = '', rounded = 'rounded-[10px]' }) {
  return (
    <div className={`sabihub-skeleton ${rounded} ${className}`} aria-hidden="true" />
  );
}

export function TextSkeleton({ lines = 3, className = '' }) {
  return (
    <div className={`space-y-2 ${className}`} aria-hidden="true">
      {Array.from({ length: lines }).map((_, idx) => (
        <Skeleton
          key={idx}
          className={`h-3.5 ${idx === lines - 1 ? 'w-3/4' : 'w-full'}`}
        />
      ))}
    </div>
  );
}

export function AvatarSkeleton({ size = 'md', className = '' }) {
  const sizes = {
    sm: 'w-7 h-7',
    md: 'w-8 h-8',
    lg: 'w-11 h-11',
    xl: 'w-16 h-16'
  };
  return <Skeleton className={`${sizes[size] || sizes.md} shrink-0 ${className}`} rounded="rounded-full" />;
}

export function CardSkeleton({ className = '' }) {
  return (
    <div className={`glass-panel rounded-2xl p-5 border border-white/60 dark:border-white/10 space-y-3 ${className}`} aria-hidden="true">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-5 w-16" rounded="rounded-full" />
      </div>
      <TextSkeleton lines={2} />
    </div>
  );
}

export function TableSkeleton({ rows = 5, columns = 4, className = '' }) {
  return (
    <div className={`glass-panel rounded-2xl p-4 border border-white/60 dark:border-white/10 space-y-3 ${className}`} aria-hidden="true">
      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {Array.from({ length: columns }).map((_, c) => (
          <Skeleton key={`h-${c}`} className="h-3.5 w-20" />
        ))}
      </div>
      <div className="space-y-2.5 pt-1">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns }).map((_, c) => (
              <Skeleton key={`${r}-${c}`} className="h-4 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TutorCardSkeleton() {
  return (
    <div className="glass-panel rounded-2xl p-5 flex flex-col items-center text-center justify-between border border-white/60 dark:border-white/5 space-y-4" aria-hidden="true">
      <AvatarSkeleton size="xl" />
      <div className="space-y-2 w-full flex flex-col items-center">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-48" />
        <Skeleton className="h-3 w-24" />
      </div>
      <div className="flex gap-2 w-full justify-center">
        <Skeleton className="h-5 w-16" rounded="rounded-full" />
        <Skeleton className="h-5 w-16" rounded="rounded-full" />
      </div>
      <Skeleton className="h-9 w-full mt-2" rounded="rounded-xl" />
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading dashboard..." role="status">
      <Skeleton className="h-36 w-full" rounded="rounded-2xl" />
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-28 w-full" rounded="rounded-2xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Skeleton className="lg:col-span-2 h-72 w-full" rounded="rounded-2xl" />
        <Skeleton className="h-72 w-full" rounded="rounded-2xl" />
      </div>
    </div>
  );
}

export function ProfileSkeleton() {
  return (
    <div className="space-y-6" aria-label="Loading profile..." role="status">
      <div className="glass-panel rounded-2xl p-6 flex items-center gap-4 border border-white/60 dark:border-white/10">
        <AvatarSkeleton size="xl" />
        <div className="space-y-2 flex-1">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-3.5 w-60" />
        </div>
      </div>
      <CardSkeleton />
      <CardSkeleton />
    </div>
  );
}

export function ChatSkeleton() {
  return (
    <div className="space-y-4 p-4" aria-label="Loading conversation..." role="status">
      {[0, 1, 2, 3].map((idx) => (
        <div key={idx} className={`flex items-end gap-2.5 ${idx % 2 === 1 ? 'justify-end' : ''}`}>
          {idx % 2 === 0 && <AvatarSkeleton size="sm" />}
          <Skeleton className={`h-11 ${idx % 2 === 1 ? 'w-52' : 'w-64'}`} rounded="rounded-2xl" />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-5" aria-label="Loading page..." role="status">
      <div className="space-y-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-72" />
      </div>
      <CardSkeleton />
      <CardSkeleton />
    </div>
  );
}

export function LoadingSpinner({ size = 'md', className = '' }) {
  const sizes = {
    sm: 'w-4 h-4',
    md: 'w-5 h-5',
    lg: 'w-7 h-7'
  };

  return (
    <div className={`flex items-center justify-center p-3 text-academic ${className}`}>
      <Loader2 className={`${sizes[size]} animate-spin`} />
    </div>
  );
}
