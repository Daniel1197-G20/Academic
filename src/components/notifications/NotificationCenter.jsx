import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Check, CheckCheck, Clock3, RefreshCw, X } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';

const isSupabaseUserId = (value) => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function relativeTime(value) {
  const date = new Date(value);
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function NotificationCenter({ userId, onCountChange, onNavigate, fullPage = false, onClose, open = true }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (background = false) => {
    if (!isSupabaseUserId(userId)) {
      setItems([]);
      setError('');
      setLoading(false);
      onCountChange?.(0);
      return;
    }
    if (!background) setLoading(true);
    setError('');
    const [{ data, error: fetchError }, { count, error: countError }] = await Promise.all([supabase
      .from('notifications').select('id, category, title, message, action_path, read_at, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(fullPage ? 100 : 8),
      supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('read_at', null)]);
    if (fetchError || countError) {
      setError('Notifications could not be loaded. Check your connection and retry.');
    } else {
      setItems(data || []);
      onCountChange?.(count || 0);
    }
    if (!background) setLoading(false);
  }, [userId, fullPage, onCountChange]);

  useEffect(() => { if (fullPage || open) load(); }, [open, fullPage, load]);

  useEffect(() => {
    if (!isSupabaseUserId(userId)) return undefined;
    const unsubscribeNotification = syncEngine.subscribe(SYNC_EVENTS.NOTIFICATION_UPDATED, () => { void load(true); });
    const unsubscribeRecovery = syncEngine.subscribe('recovery', () => { void load(true); });
    return () => { unsubscribeNotification(); unsubscribeRecovery(); };
  }, [userId, load]);

  const markRead = async (notification) => {
    if (!notification.read_at) {
      const readAt = new Date().toISOString();
      const { error: updateError } = await supabase.from('notifications').update({ read_at: readAt })
        .eq('id', notification.id).eq('user_id', userId).is('read_at', null);
      if (updateError) { setError('Could not update this notification. Retry in a moment.'); return; }
      setItems((current) => current.map((item) => item.id === notification.id ? { ...item, read_at: readAt } : item));
      onCountChange?.((count) => Math.max(0, count - 1));
    }
    if (notification.action_path) onNavigate?.(notification.action_path.replace(/^\//, ''));
    onClose?.();
  };

  const markAllRead = async () => {
    const unread = items.filter((item) => !item.read_at);
    if (!unread.length) return;
    const { error: updateError } = await supabase.from('notifications').update({ read_at: new Date().toISOString() })
      .eq('user_id', userId).is('read_at', null);
    if (updateError) { setError('Could not mark notifications as read. Retry in a moment.'); return; }
    await load();
  };

  if (!open) return null;

  return (
    <section className={fullPage
      ? 'w-full max-w-3xl mx-auto rounded-2xl border border-black/5 dark:border-white/10 bg-white dark:bg-surface-raised shadow-sm overflow-hidden'
      : 'absolute right-0 top-12 z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-black/5 dark:border-white/10 bg-white dark:bg-surface-raised shadow-xl overflow-hidden'}
      aria-label="Notifications">
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-black/5 dark:border-white/10">
        <div className="flex items-center gap-2"><Bell className="w-4 h-4 text-[#176B4D]"/><h2 className="font-semibold text-sm">Notifications</h2></div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={markAllRead} className="text-xs text-[#176B4D] hover:underline disabled:opacity-50" disabled={!items.some((item) => !item.read_at)}>Mark all read</button>
          {onClose && <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10" aria-label="Close notifications"><X className="w-4 h-4"/></button>}
        </div>
      </header>
      {loading ? <div className="p-5 space-y-3" aria-live="polite">{[0, 1, 2].slice(0, fullPage ? 3 : 2).map((n) => <div key={n} className="h-14 rounded-lg bg-black/5 dark:bg-white/5 animate-pulse" />)}</div>
        : error ? <div className="p-5 text-sm text-red-700 dark:text-red-300"><p>{error}</p><button type="button" onClick={load} className="mt-3 inline-flex items-center gap-1 font-semibold"><RefreshCw className="w-3.5 h-3.5"/>Retry</button></div>
        : items.length === 0 ? <div className="px-5 py-10 text-center"><Bell className="w-7 h-7 mx-auto text-[#176B4D]/50"/><p className="mt-3 font-medium text-sm">You’re all caught up</p><p className="mt-1 text-xs text-muted">Messages, calls, study reminders and account updates will appear here.</p></div>
            : <ul className={fullPage ? 'max-h-[70dvh] overflow-y-auto divide-y divide-black/5 dark:divide-white/10' : 'max-h-[min(65dvh,26rem)] overflow-y-auto divide-y divide-black/5 dark:divide-white/10'}>
              {items.map((item) => <li key={item.id}>
                <button type="button" onClick={() => markRead(item)} className={`w-full text-left px-4 py-3 hover:bg-[#F6F7F3] dark:hover:bg-white/5 active:scale-[0.995] transition ${item.read_at ? '' : 'bg-[#176B4D]/[0.045]'}`}>
                  <span className="flex items-start gap-3"><span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${item.read_at ? 'bg-transparent' : 'bg-[#176B4D]'}`} />
                    <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold">{item.title}</span><span className="shrink-0 text-[10px] text-muted">{relativeTime(item.created_at)}</span></span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted">{item.message}</span>
                      <span className="mt-2 flex items-center gap-2 text-[10px] uppercase tracking-wide text-muted"><span>{item.category}</span><Clock3 className="w-3 h-3"/><span>{new Date(item.created_at).toLocaleString()}</span>{item.read_at && <Check className="w-3 h-3"/>}</span>
                    </span></span>
                </button>
              </li>)}
            </ul>}
      {!fullPage && <footer className="px-4 py-2.5 border-t border-black/5 dark:border-white/10 text-center"><button type="button" onClick={() => { onNavigate?.('notifications'); onClose?.(); }} className="text-xs font-semibold text-[#176B4D] hover:underline">View all notifications</button></footer>}
      {fullPage && !loading && !error && items.length > 0 && <footer className="px-4 py-2.5 border-t border-black/5 dark:border-white/10 text-xs text-muted flex items-center gap-2"><CheckCheck className="w-3.5 h-3.5"/>Recent notification history</footer>}
    </section>
  );
}
