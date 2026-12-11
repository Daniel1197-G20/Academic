-- Ensure notification preferences exist on the existing user-owned settings
-- row. This is safe to apply when either earlier preference migration has
-- already run and does not change table ownership or RLS policies.
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS notification_sound_preferences JSONB NOT NULL
    DEFAULT '{"enabled":true,"incomingCalls":true,"messages":true,"reminders":true,"volume":0.3,"doNotDisturb":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS muted_notification_channel_ids TEXT[] NOT NULL
    DEFAULT ARRAY[]::TEXT[];

UPDATE public.user_settings
SET notification_sound_preferences = '{"enabled":true,"incomingCalls":true,"messages":true,"reminders":true,"volume":0.3,"doNotDisturb":false}'::jsonb
WHERE notification_sound_preferences IS NULL;

UPDATE public.user_settings
SET muted_notification_channel_ids = ARRAY[]::TEXT[]
WHERE muted_notification_channel_ids IS NULL;

ALTER TABLE public.user_settings
  ALTER COLUMN notification_sound_preferences SET DEFAULT '{"enabled":true,"incomingCalls":true,"messages":true,"reminders":true,"volume":0.3,"doNotDisturb":false}'::jsonb,
  ALTER COLUMN notification_sound_preferences SET NOT NULL,
  ALTER COLUMN muted_notification_channel_ids SET DEFAULT ARRAY[]::TEXT[],
  ALTER COLUMN muted_notification_channel_ids SET NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass
      AND conname = 'user_settings_notification_sound_preferences_object'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_notification_sound_preferences_object
      CHECK (jsonb_typeof(notification_sound_preferences) = 'object');
  END IF;
END $$;
