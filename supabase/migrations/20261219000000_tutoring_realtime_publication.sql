-- Enable scoped row-change delivery for tutoring and tutor-owned financial records.
DO $$
DECLARE t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['tutor_bookings', 'tutoring_sessions', 'tutor_session_ledger', 'tutor_withdrawals', 'notifications'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.notify_tutoring_live_updates()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at OR NEW.slot_time IS DISTINCT FROM OLD.slot_time THEN
    PERFORM public.create_notification(
      NEW.student_id,
      'booking:schedule:' || NEW.id || ':' || COALESCE(NEW.updated_at::text, clock_timestamp()::text),
      'booking',
      'Tutoring session rescheduled',
      'Your ' || left(NEW.subject, 100) || ' session has a new scheduled time.',
      '/my-bookings'
    );
  END IF;

  IF NEW.session_started_at IS NOT NULL AND OLD.session_started_at IS NULL THEN
    PERFORM public.create_notification(
      NEW.student_id,
      'booking:session-started:' || NEW.id,
      'booking',
      'Your tutoring session is starting',
      'Your tutor is calling you for your ' || left(NEW.subject, 100) || ' session.',
      '/my-bookings'
    );
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_notify_tutoring_live_updates ON public.tutor_bookings;
CREATE TRIGGER trg_notify_tutoring_live_updates
  AFTER UPDATE OF scheduled_at, slot_time, session_started_at ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.notify_tutoring_live_updates();
REVOKE EXECUTE ON FUNCTION public.notify_tutoring_live_updates() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.notify_tutoring_payment_status()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status AND NEW.payment_status IN ('pending', 'failed', 'refunded', 'reversed') THEN
    PERFORM public.create_notification(
      NEW.student_id,
      'payment:status:' || NEW.id || ':' || NEW.payment_status || ':' || COALESCE(NEW.updated_at::text, clock_timestamp()::text),
      'payment',
      CASE NEW.payment_status WHEN 'pending' THEN 'Payment processing' WHEN 'failed' THEN 'Payment failed' ELSE 'Payment updated' END,
      CASE NEW.payment_status WHEN 'pending' THEN 'Your payment is being processed.' WHEN 'failed' THEN 'Your payment could not be completed. You can try again from My Bookings.' ELSE 'Your tutoring payment status has changed.' END,
      '/my-bookings'
    );
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS trg_notify_tutoring_payment_status ON public.tutor_bookings;
CREATE TRIGGER trg_notify_tutoring_payment_status
  AFTER UPDATE OF payment_status ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.notify_tutoring_payment_status();
REVOKE EXECUTE ON FUNCTION public.notify_tutoring_payment_status() FROM PUBLIC, anon, authenticated, service_role;
