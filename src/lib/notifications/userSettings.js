import { supabase } from '../supabase/client';

// The runtime and settings panel mount together. Share their short-lived read
// so a missing/slow schema cannot trigger duplicate requests during that mount.
const inFlightReads = new Map();
// Keep a short-lived failed read as well as the in-flight promise. This avoids
// repeated PostgREST schema-cache errors while app-level consumers mount and
// retry together; a later mount retries after the cache expires.
const recentReads = new Map();
const FAILED_READ_TTL_MS = 15_000;

export async function loadNotificationSettings(userId) {
  if (!userId) return Promise.resolve({ data: null, error: null });
  const existing = inFlightReads.get(userId);
  if (existing) return existing;
  const recent = recentReads.get(userId);
  if (recent && recent.expiresAt > Date.now()) return Promise.resolve(recent.result);
  recentReads.delete(userId);

  const request = Promise.resolve().then(async () => {
    try {
      const result = await supabase.from('user_settings')
        .select('notification_sound_preferences, muted_notification_channel_ids')
        .eq('user_id', userId)
        .maybeSingle();
      if (result.error) recentReads.set(userId, { result, expiresAt: Date.now() + FAILED_READ_TTL_MS });
      return result;
    } finally {
      if (inFlightReads.get(userId) === request) inFlightReads.delete(userId);
    }
  });
  inFlightReads.set(userId, request);
  return request;
}
