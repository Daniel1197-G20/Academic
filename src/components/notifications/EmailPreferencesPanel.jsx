import React, { useEffect, useState } from 'react';
import { Bell, Mail, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { api } from '../../services/api/client';

const options = [
  ['booking_notifications_opt_in', 'Booking notifications', 'Session booking, confirmation and change emails.'],
  ['payment_notifications_opt_in', 'Payment notifications', 'Confirmation messages after a payment is verified.'],
  ['in_app_booking_opt_in', 'In-app booking notifications', 'Session booking, confirmation and change alerts in Studora.'],
  ['in_app_payment_opt_in', 'In-app payment notifications', 'Payment confirmation alerts in Studora.'],
  ['tutor_updates_opt_in', 'Tutor updates', 'Updates about tutor applications and tutoring sessions.'],
  ['in_app_tutor_opt_in', 'In-app tutor updates', 'Tutor application and tutor session alerts in Studora.'],
  ['academic_digest_opt_in', 'Academic reminders', 'Optional study reminders and academic digests.'],
  ['in_app_academic_opt_in', 'In-app academic reminders', 'Study reminders and academic updates in Studora.'],
  ['in_app_message_opt_in', 'In-app message alerts', 'Unread message notifications in Studora.'],
  ['in_app_call_opt_in', 'In-app missed-call alerts', 'Missed calls and callback alerts in Studora.'],
  ['general_announcements_opt_in', 'General announcements', 'Important platform announcements by email.'],
  ['in_app_announcements_opt_in', 'In-app announcements', 'General announcements in Studora.'],
  ['promotional_opt_in', 'Promotional emails', 'Product news, offers and other promotional campaigns.']
];

export function EmailPreferencesPanel({ userId }) {
  const [prefs, setPrefs] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    if (!userId) return;
    setLoading(true); setError('');
    const { data, error: loadError } = await supabase.from('user_email_preferences').select('*').eq('user_id', userId).maybeSingle();
    if (loadError) setError('Email preferences could not be loaded. Apply the latest communications migration and retry.');
    else if (!data) setError('Your email preferences are not available yet. Please refresh or contact support.');
    else setPrefs(data);
    setLoading(false);
  };

  useEffect(() => { load(); }, [userId]);

  const update = async (key, value) => {
    setSaving(key); setError(''); setNotice('');
    const { data, error: updateError } = await supabase.from('user_email_preferences').update({ [key]: value, updated_at: new Date().toISOString() }).eq('user_id', userId).select('*').single();
    if (updateError) setError('Could not save that preference. Please retry.');
    else {
      setPrefs(data);
      if (!key.startsWith('in_app_')) {
        try {
          await api.request('/api/email/preferences/sync', { method: 'POST', body: JSON.stringify({ key, value }) });
          setNotice('Preference saved.');
        } catch {
          setError('Preference saved to your account, but the email service could not sync it. Toggle it again after reconnecting.');
        }
      } else setNotice('Preference saved.');
    }
    setSaving('');
  };

  return <section className="glass-panel rounded-2xl p-6 shadow-sm space-y-4">
    <header className="flex items-start gap-3"><span className="w-9 h-9 rounded-xl bg-[#DDEFE5] dark:bg-[#176B4D]/30 text-[#176B4D] flex items-center justify-center"><Mail className="w-4 h-4"/></span><span><h3 className="font-bold text-sm">Notification preferences</h3><p className="text-xs text-muted mt-1">Choose which optional updates arrive by email or in Studora. Security messages remain enabled.</p></span></header>
    {loading ? <div className="space-y-3">{[1, 2, 3].map((n) => <div key={n} className="h-12 rounded-lg bg-black/5 dark:bg-white/5 animate-pulse" />)}</div>
      : error && !prefs ? <div className="text-sm text-red-700 dark:text-red-300">{error}<button type="button" onClick={load} className="ml-3 inline-flex items-center gap-1 font-semibold"><RefreshCw className="w-3 h-3"/>Retry</button></div>
        : <div className="divide-y divide-black/5 dark:divide-white/10">
          {options.map(([key, title, description]) => <label key={key} className="flex items-center justify-between gap-4 py-3 cursor-pointer">
            <span><span className="block text-sm font-semibold">{title}</span><span className="mt-1 block text-xs text-muted">{description}</span></span>
            <input type="checkbox" className="accent-[#176B4D] w-4 h-4 shrink-0" checked={Boolean(prefs?.[key])} disabled={Boolean(saving)} onChange={(event) => update(key, event.target.checked)} aria-label={title}/>
          </label>)}
          <div className="flex items-center gap-2 py-3 text-xs text-muted"><Bell className="w-3.5 h-3.5"/>In-app notifications are managed separately from email.</div>
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}{notice && <p role="status" className="text-sm text-[#176B4D]">{notice}</p>}
        </div>}
  </section>;
}
