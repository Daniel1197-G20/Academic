-- User-owned in-app notifications and event triggers.
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('account', 'booking', 'payment', 'tutor', 'academic', 'announcement')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_path TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id, created_at DESC) WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own notifications" ON public.notifications;
CREATE POLICY "Users read own notifications" ON public.notifications
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users mark own notifications read" ON public.notifications;
CREATE POLICY "Users mark own notifications read" ON public.notifications
  FOR UPDATE TO authenticated USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
REVOKE ALL ON public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (read_at) ON public.notifications TO authenticated;

ALTER TABLE public.user_email_preferences
  ADD COLUMN IF NOT EXISTS tutor_updates_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS general_announcements_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS payment_notifications_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS in_app_booking_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS in_app_payment_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS in_app_tutor_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS in_app_academic_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS in_app_announcements_opt_in BOOLEAN NOT NULL DEFAULT true;

INSERT INTO public.user_email_preferences (user_id)
SELECT id FROM auth.users
ON CONFLICT (user_id) DO NOTHING;

DROP POLICY IF EXISTS "Users can update own email preferences" ON public.user_email_preferences;
CREATE POLICY "Users can update own email preferences"
  ON public.user_email_preferences FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id AND security_alerts_opt_in = true);
CREATE OR REPLACE FUNCTION public.keep_security_email_enabled()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.security_alerts_opt_in := true;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_keep_security_email_enabled ON public.user_email_preferences;
CREATE TRIGGER trg_keep_security_email_enabled BEFORE INSERT OR UPDATE ON public.user_email_preferences
  FOR EACH ROW EXECUTE FUNCTION public.keep_security_email_enabled();

ALTER TABLE public.email_logs ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE public.email_logs DROP CONSTRAINT IF EXISTS email_logs_status_check;
ALTER TABLE public.email_logs ADD CONSTRAINT email_logs_status_check
  CHECK (status IN ('pending', 'sent', 'delivered', 'delayed', 'bounced', 'complaint', 'failed'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_logs_idempotency_key
  ON public.email_logs (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.email_webhook_events (
  event_id TEXT PRIMARY KEY,
  resend_message_id TEXT,
  event_type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE public.email_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_webhook_events FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_notification(
  p_user_id UUID, p_event_key TEXT, p_category TEXT, p_title TEXT,
  p_message TEXT, p_action_path TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_enabled BOOLEAN := true;
BEGIN
  SELECT CASE p_category
    WHEN 'booking' THEN in_app_booking_opt_in
    WHEN 'payment' THEN in_app_payment_opt_in
    WHEN 'tutor' THEN in_app_tutor_opt_in
    WHEN 'academic' THEN in_app_academic_opt_in
    WHEN 'announcement' THEN in_app_announcements_opt_in
    ELSE true
  END INTO v_enabled
  FROM public.user_email_preferences WHERE user_id = p_user_id;

  IF COALESCE(v_enabled, true) THEN
    INSERT INTO public.notifications (user_id, event_key, category, title, message, action_path)
    VALUES (p_user_id, p_event_key, p_category, p_title, p_message, p_action_path)
    ON CONFLICT (user_id, event_key) DO NOTHING;
  END IF;
END; $$;
REVOKE EXECUTE ON FUNCTION public.create_notification(UUID, TEXT, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_new_account()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.create_notification(NEW.id, 'welcome:' || NEW.id::text, 'account',
    'Welcome to Studora', 'Your account is ready. Start building your academic workspace.', '/dashboard');
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_notify_new_account ON auth.users;
CREATE TRIGGER trg_notify_new_account AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_account();
REVOKE EXECUTE ON FUNCTION public.notify_new_account() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_booking_events()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status = 'paid' THEN
      PERFORM public.create_notification(NEW.tutor_id, 'booking:new:' || NEW.id, 'booking',
        'New tutoring booking', 'A student booked a session for ' || NEW.subject || '.', '/tutor-dashboard');
    END IF;
  END IF;
  IF NEW.payment_status = 'paid' AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM 'paid') THEN
    PERFORM public.create_notification(NEW.student_id, 'payment:confirmed:' || NEW.id, 'payment',
      'Payment confirmed', 'Your tutoring session payment has been confirmed.', '/tutors');
    PERFORM public.create_notification(NEW.tutor_id, 'booking:new:' || NEW.id, 'booking',
      'New tutoring booking', 'A student booked a session for ' || NEW.subject || '.', '/tutor-dashboard');
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.create_notification(NEW.student_id, 'booking:status:' || NEW.id || ':' || NEW.status, 'booking',
      CASE WHEN NEW.status = 'confirmed' THEN 'Booking confirmed' WHEN NEW.status = 'cancelled' THEN 'Booking updated' ELSE 'Session updated' END,
      CASE WHEN NEW.status = 'confirmed' THEN 'Your tutor confirmed the tutoring session.' WHEN NEW.status = 'cancelled' THEN 'Your tutoring booking was cancelled or declined.' ELSE 'Your tutoring session status changed to ' || NEW.status || '.' END,
      '/tutors');
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_notify_booking_events ON public.tutor_bookings;
CREATE TRIGGER trg_notify_booking_events AFTER INSERT OR UPDATE OF status, payment_status ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.notify_booking_events();
REVOKE EXECUTE ON FUNCTION public.notify_booking_events() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_tutor_application_events()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('submitted', 'pending_review') AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM public.create_notification(NEW.user_id, 'application:received:' || NEW.id, 'tutor',
      'Tutor application received', 'Your application is in the review process.', '/become-tutor');
  ELSIF NEW.status IN ('approved', 'rejected') AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    PERFORM public.create_notification(NEW.user_id, 'application:decision:' || NEW.id || ':' || NEW.status, 'tutor',
      CASE WHEN NEW.status = 'approved' THEN 'Tutor application approved' ELSE 'Tutor application update' END,
      CASE WHEN NEW.status = 'approved' THEN 'Your tutor application was approved.' ELSE 'Your tutor application was not approved.' END,
      '/become-tutor');
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_notify_tutor_application_events ON public.tutor_applications;
CREATE TRIGGER trg_notify_tutor_application_events AFTER INSERT OR UPDATE OF status ON public.tutor_applications
  FOR EACH ROW EXECUTE FUNCTION public.notify_tutor_application_events();
REVOKE EXECUTE ON FUNCTION public.notify_tutor_application_events() FROM PUBLIC, anon, authenticated;

-- Realtime is optional in some Supabase projects; add only when publication exists.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;
