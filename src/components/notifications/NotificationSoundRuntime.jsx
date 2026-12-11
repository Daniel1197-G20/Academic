import { useEffect, useRef } from 'react';
import { connectStreamUser } from '../../lib/stream/client';
import { supabase } from '../../lib/supabase/client';
import { loadNotificationSettings } from '../../lib/notifications/userSettings';
import { classifyNotificationSound, loadSoundPreferences, playNotificationSound, setSoundPreferences, shouldPlayMessageSound, stopAllSounds } from '../../lib/notifications/soundService';

const isUserId = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

/** App-level sound listeners: no channel history is replayed and no call UI is created here. */
export function NotificationSoundRuntime({ userId, name, image, activeRoute }) {
  const activeChatRef = useRef({ channelId: null, isViewingMessages: false });
  const mutedChannelsRef = useRef(new Set());
  const activeRouteRef = useRef(activeRoute);
  activeRouteRef.current = activeRoute;

  useEffect(() => {
    const handleActiveChat = (event) => { activeChatRef.current = event.detail || { channelId: null, isViewingMessages: false }; };
    const handleMutedChannels = (event) => { mutedChannelsRef.current = new Set(event.detail || []); };
    window.addEventListener('studora:active-chat-channel', handleActiveChat);
    window.addEventListener('studora:muted-channel-settings', handleMutedChannels);
    return () => {
      window.removeEventListener('studora:active-chat-channel', handleActiveChat);
      window.removeEventListener('studora:muted-channel-settings', handleMutedChannels);
    };
  }, []);

  useEffect(() => () => stopAllSounds(), [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    const cached = loadSoundPreferences(userId);
    setSoundPreferences(userId, cached);
    let cancelled = false;
    loadNotificationSettings(userId)
      .then(({ data, error }) => {
        if (error) {
          console.warn('[notifications] Could not load notification preferences:', error.message);
          return;
        }
        if (cancelled) return;
        if (data?.notification_sound_preferences) setSoundPreferences(userId, data.notification_sound_preferences);
        mutedChannelsRef.current = new Set(data?.muted_notification_channel_ids || []);
      })
      .catch((error) => console.warn('[notifications] Could not load notification preferences:', error?.message || error));
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (!isUserId(userId)) return undefined;
    const channel = supabase.channel(`studora-sounds:${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (payload) => {
        const notification = payload.new || {};
        const kind = classifyNotificationSound(notification);
        if (kind) playNotificationSound(kind, { dedupeKey: payload.new?.id });
        const preferences = loadSoundPreferences(userId);
        if (!preferences.browserNotifications || !('Notification' in window) || Notification.permission !== 'granted') return;
        const channelId = new URLSearchParams(String(notification.action_path || '').split('?')[1] || '').get('channel_id');
        const activeChat = activeChatRef.current;
        const currentlyReading = document.visibilityState === 'visible'
          && activeRouteRef.current === 'messages'
          && activeChat.isViewingMessages
          && channelId
          && activeChat.channelId === channelId;
        if (currentlyReading) return;
        const options = {
          body: notification.category === 'message'
            ? 'Open Studora to read your message.'
            : String(notification.message || '').slice(0, 180),
          icon: '/icons/studora-192.png',
          tag: `studora-notification-${notification.id}`,
          renotify: false,
          data: { actionPath: notification.action_path || '/' }
        };
        // This is a best-effort browser notification from the live page, not a
        // Push API subscription; it cannot wake a suspended or closed browser.
        if (navigator.serviceWorker?.controller) {
          void navigator.serviceWorker.ready.then((registration) => registration.showNotification(notification.title || 'Studora notification', options)).catch(() => {});
        } else {
          try {
            const browserNotification = new Notification(notification.title || 'Studora notification', options);
            browserNotification.onclick = () => {
              window.focus();
              window.location.assign(options.data.actionPath);
            };
          } catch { /* Browser notification support may be unavailable. */ }
        }
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    let unsubscribers = [];
    const attach = async () => {
      try {
        const { client, userId: canonicalUserId } = await connectStreamUser({ name, image });
        if (cancelled) return;
        const handleMessage = (event) => {
          const message = event.message;
          if (!message?.id || !shouldPlayMessageSound({ message, userId: canonicalUserId })) return;
          const cid = event.cid || event.channel?.cid || (event.channel_type && event.channel_id ? `${event.channel_type}:${event.channel_id}` : null);
          const isMuted = cid && client.mutedChannels?.some((mute) => mute.channel?.cid === cid && (!mute.expires || Date.parse(mute.expires) > Date.now()));
          const channelId = event.channel_id || event.channel?.id || String(cid || '').split(':').slice(1).join(':');
          if (isMuted || mutedChannelsRef.current.has(channelId)) return;
          playNotificationSound('message', { dedupeKey: message.id });
        };
        // notification.message_new covers member channels not watched on this route;
        // message.new covers watched channels. Message ID de-duplication makes the pair safe.
        unsubscribers = ['message.new', 'notification.message_new'].map((eventType) => {
          const subscription = client.on(eventType, handleMessage);
          return () => subscription?.unsubscribe?.();
        });
      } catch (error) {
        if (!cancelled && import.meta.env.DEV) console.info('[Studora sounds] Stream Chat sound listener unavailable.');
      }
    };
    void attach();
    return () => {
      cancelled = true;
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [userId, name, image]);

  return null;
}
