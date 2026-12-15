import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, Check } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function AdminPaymentNotifications() {
  const [notifications, setNotifications] = useState([]);

  useEffect(() => {
    let mounted = true;
    let channel;

    async function connect() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !mounted) return;

      const refresh = async () => {
        const { data } = await supabase.from('notifications')
          .select('id, event_key, title, message, created_at')
          .eq('user_id', user.id)
          .like('event_key', 'admin:tutor-%:%')
          .is('read_at', null)
          .order('created_at', { ascending: false })
          .limit(5);
        if (mounted) setNotifications(data || []);
      };

      channel = supabase.channel(`admin-tutor-payments:${user.id}`)
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}`,
        }, (payload) => {
          if (payload.new?.event_key?.startsWith('admin:tutor-payment:')
            || payload.new?.event_key?.startsWith('admin:tutor-withdrawal:')) {
            setNotifications((current) => [payload.new, ...current.filter((item) => item.id !== payload.new.id)].slice(0, 5));
          }
        })
        .subscribe();

      await refresh();
    }

    void connect();
    return () => {
      mounted = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  const markRead = async (notificationId) => {
    const { error } = await supabase.from('notifications')
      .update({ read_at: new Date().toISOString() }).eq('id', notificationId);
    if (!error) setNotifications((current) => current.filter((item) => item.id !== notificationId));
  };

  if (!notifications.length) return null;

  return (
    <aside aria-live="polite" className="border-b border-academic/20 bg-academic-light/60 px-4 py-3 sm:px-6">
      <div className="mx-auto flex max-w-6xl items-start gap-3">
        <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-academic" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-xs font-bold text-ink">New tutor payment or withdrawal activity</p>
          {notifications.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
              <span>{item.message}</span>
              <Link to="/payments" className="font-semibold text-academic hover:underline">Review payments</Link>
              <button type="button" onClick={() => markRead(item.id)} className="inline-flex items-center gap-1 font-semibold text-muted hover:text-ink" aria-label="Mark payment notification as read">
                <Check className="h-3 w-3" /> Mark read
              </button>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
