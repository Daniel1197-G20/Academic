-- Authenticated, per-user preferences for foreground notification sounds.
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS notification_sound_preferences JSONB NOT NULL
  DEFAULT '{"enabled":true,"incomingCalls":true,"messages":true,"reminders":true,"volume":0.3,"doNotDisturb":false}'::jsonb;

ALTER TABLE public.user_settings
  DROP CONSTRAINT IF EXISTS user_settings_notification_sound_preferences_object;
ALTER TABLE public.user_settings
  ADD CONSTRAINT user_settings_notification_sound_preferences_object
  CHECK (jsonb_typeof(notification_sound_preferences) = 'object');
