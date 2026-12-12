-- The tutor and student dashboards read these lifecycle timestamps directly.
GRANT SELECT (scheduled_at, session_started_at, session_completed_at)
  ON TABLE public.tutor_bookings TO authenticated;

-- Send durable in-app reminders without requiring the student to have the app open.
CREATE OR REPLACE FUNCTION public.create_due_tutor_session_reminders()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  b RECORD;
  reminder_key TEXT;
  inserted_count INTEGER := 0;
BEGIN
  FOR b IN
    SELECT id, student_id, subject, scheduled_at
    FROM public.tutor_bookings
    WHERE status = 'confirmed' AND scheduled_at > now()
      AND scheduled_at <= now() + interval '7 days'
    ORDER BY scheduled_at
  LOOP
    IF b.scheduled_at <= now() + interval '24 hours' THEN
      reminder_key := 'booking:hourly:' || b.id || ':' ||
        to_char(now() AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD-HH24');
      PERFORM public.create_notification(
        b.student_id, reminder_key, 'booking', 'Tutoring session coming up',
        'Your ' || left(b.subject, 100) || ' session is within the next 24 hours.', '/dashboard'
      );
    ELSE
      reminder_key := 'booking:daily:' || b.id || ':' ||
        (now() AT TIME ZONE 'Africa/Lagos')::date::text;
      PERFORM public.create_notification(
        b.student_id, reminder_key, 'booking', 'Tutoring session reminder',
        'Your ' || left(b.subject, 100) || ' session is coming up within 7 days.', '/dashboard'
      );
    END IF;
    inserted_count := inserted_count + 1;
  END LOOP;
  RETURN inserted_count;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_due_tutor_session_reminders()
  FROM PUBLIC, anon, authenticated, service_role;

DO $$ BEGIN
  PERFORM cron.schedule('studora-tutor-session-reminders', '* * * * *',
    'SELECT public.create_due_tutor_session_reminders();');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
