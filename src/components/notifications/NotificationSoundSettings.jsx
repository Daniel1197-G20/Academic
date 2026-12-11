import React, { useEffect, useState } from 'react';
import { BellRing, Check, Volume2 } from 'lucide-react';
import { loadNotificationSettings } from '../../lib/notifications/userSettings';
import { supabase } from '../../lib/supabase/client';
import { DEFAULT_SOUND_PREFERENCES, loadSoundPreferences, normalizeSoundPreferences, playNotificationSound, setSoundPreferences, unlockSoundAudio } from '../../lib/notifications/soundService';

const OPTIONS = [
  ['enabled', 'Notification sounds', 'Enable or silence all Studora notification sounds.'],
  ['incomingCalls', 'Incoming call ringtone', 'Ring while an incoming call is unanswered.'],
  ['messages', 'Message alerts', 'Play one quiet alert for new messages from other people.'],
  ['reminders', 'Reminder and booking sounds', 'Sound for tutoring bookings and important study reminders.'],
  ['doNotDisturb', 'Do Not Disturb', 'Silence notification sounds while keeping visual alerts.'],
];

export function NotificationSoundSettings({ userId }) {
  const [value, setValue] = useState(() => loadSoundPreferences(userId));
  const [loaded, setLoaded] = useState(false);
  const [canPersist, setCanPersist] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [browserNotificationMessage, setBrowserNotificationMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setCanPersist(false);
    setValue(loadSoundPreferences(userId));
    if (!userId) return () => { active = false; };
    loadNotificationSettings(userId)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          console.warn('[notifications] Could not load sound preferences:', error.message);
        } else if (data?.notification_sound_preferences) {
          setValue(normalizeSoundPreferences(data.notification_sound_preferences));
          setSoundPreferences(userId, data.notification_sound_preferences);
        }
        setCanPersist(!error);
        setLoaded(true);
      })
      .catch((error) => {
        console.warn('[notifications] Could not load sound preferences:', error?.message || error);
        if (active) setLoaded(true);
      });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    if (!loaded || !canPersist || !userId) return undefined;
    const timer = window.setTimeout(async () => {
      setSaveError('');
      setSaved(false);
      try {
        const { error } = await supabase.from('user_settings').upsert({
          user_id: userId,
          notification_sound_preferences: value,
        }, { onConflict: 'user_id' });
        if (error) setSaveError('Sound settings could not be saved. Your current choices remain active on this device.');
        else setSaved(true);
      } catch (error) {
        console.warn('[notifications] Could not save sound preferences:', error?.message || error);
        setSaveError('Sound settings could not be saved. Your current choices remain active on this device.');
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [canPersist, loaded, userId, value]);

  const update = (key, next) => {
    const updated = { ...value, [key]: next };
    setValue(updated);
    setSoundPreferences(userId, updated);
  };

  const testSound = async () => {
    await unlockSoundAudio();
    playNotificationSound('message');
  };

  const enableBrowserNotifications = async () => {
    if (!('Notification' in window)) {
      setBrowserNotificationMessage('This browser does not support desktop notifications.');
      return;
    }
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    if (permission === 'granted') {
      update('browserNotifications', true);
      setBrowserNotificationMessage('Browser notifications enabled while Studora is open or in a background tab.');
    } else {
      update('browserNotifications', false);
      setBrowserNotificationMessage('Permission was denied. You can change it in your browser settings.');
    }
  };

  return (
    <section className="glass-panel rounded-2xl p-6 shadow-sm space-y-5" aria-labelledby="notification-sound-settings-title">
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 id="notification-sound-settings-title" className="text-base font-bold text-[#111827] dark:text-white flex items-center gap-2">
            <BellRing className="w-4 h-4 text-[#176B4D]" /> Notification sounds
          </h3>
          <p className="text-xs text-[#667085] dark:text-white/60 mt-1">Sound plays while Studora is open and your browser allows audio.</p>
        </div>
        <button type="button" onClick={testSound} className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#176B4D]/25 px-3 py-2 text-xs font-semibold text-[#176B4D] hover:bg-[#176B4D]/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#176B4D]">
          <Volume2 className="w-4 h-4" /> {value.enabled && !value.doNotDisturb && value.volume > 0 ? 'Enable and test sound' : 'Enable browser audio'}
        </button>
      </header>

      <div className="divide-y divide-black/5 dark:divide-white/10">
        {OPTIONS.map(([key, label, description]) => (
          <label key={key} className="flex items-center justify-between gap-4 py-3.5 cursor-pointer">
            <span>
              <span className="block text-sm font-semibold text-[#111827] dark:text-white">{label}</span>
              <span className="mt-0.5 block text-xs text-[#667085] dark:text-white/60">{description}</span>
            </span>
            <input
              type="checkbox"
              checked={Boolean(value[key])}
              onChange={(event) => update(key, event.target.checked)}
              className="h-5 w-5 shrink-0 accent-[#176B4D]"
              aria-label={label}
            />
          </label>
        ))}
      </div>

      <div className="rounded-xl border border-black/5 dark:border-white/10 p-4 space-y-2">
        <label className="flex items-center justify-between gap-4">
          <span><span className="block text-sm font-semibold text-[#111827] dark:text-white">Browser notifications</span><span className="block mt-1 text-xs text-[#667085] dark:text-white/60">Show new alerts in a background tab while Studora remains connected.</span></span>
          <input type="checkbox" checked={Boolean(value.browserNotifications)} onChange={(event) => event.target.checked ? void enableBrowserNotifications() : update('browserNotifications', false)} className="h-5 w-5 shrink-0 accent-[#176B4D]" aria-label="Browser notifications" />
        </label>
        {browserNotificationMessage && <p role="status" className="text-xs text-[#667085] dark:text-white/60">{browserNotificationMessage}</p>}
      </div>

      <label className="block">
        <span className="flex items-center justify-between gap-3 text-sm font-semibold text-[#111827] dark:text-white">
          <span>Sound volume</span><span className="text-xs font-medium text-[#667085] dark:text-white/60">{Math.round(value.volume * 100)}%</span>
        </span>
        <input type="range" min="0" max="1" step="0.05" value={value.volume ?? DEFAULT_SOUND_PREFERENCES.volume}
          onChange={(event) => update('volume', Number(event.target.value))} className="mt-3 w-full accent-[#176B4D]" aria-label="Notification sound volume" />
      </label>

      <p className="text-xs text-[#667085] dark:text-white/60">Browser alerts require permission and only work while Studora remains open. They are not Web Push and cannot wake a suspended or closed browser. Mute one conversation from its bell button in the message header.</p>
      <div className="min-h-4 text-xs" aria-live="polite">{saveError ? <span className="text-red-600">{saveError}</span> : saved ? <span className="inline-flex items-center gap-1 text-[#176B4D]"><Check className="w-3.5 h-3.5" />Saved</span> : null}</div>
    </section>
  );
}
