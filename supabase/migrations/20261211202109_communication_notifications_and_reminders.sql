-- Connect Stream events and scheduled academic reminders to the existing,
-- user-owned notification centre. No client receives write access to events.

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_category_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_category_check
  CHECK (category IN ('account', 'booking', 'payment', 'tutor', 'academic', 'announcement', 'message', 'call', 'reminder'));

ALTER TABLE public.user_email_preferences
  ADD COLUMN IF NOT EXISTS in_app_message_opt_in BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS in_app_call_opt_in BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS muted_notification_channel_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE public.student_study_preferences
  ADD COLUMN IF NOT EXISTS reminder_timezone TEXT NOT NULL DEFAULT 'UTC';

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE OR REPLACE FUNCTION public.validate_study_reminder_timezone()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names tz WHERE tz.name = NEW.reminder_timezone) THEN
    RAISE EXCEPTION 'Invalid reminder timezone.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_validate_study_reminder_timezone ON public.student_study_preferences;
CREATE TRIGGER trg_validate_study_reminder_timezone
  BEFORE INSERT OR UPDATE OF reminder_timezone ON public.student_study_preferences
  FOR EACH ROW EXECUTE FUNCTION public.validate_study_reminder_timezone();
REVOKE EXECUTE ON FUNCTION public.validate_study_reminder_timezone() FROM PUBLIC, anon, authenticated, service_role;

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
    WHEN 'reminder' THEN in_app_academic_opt_in
    WHEN 'announcement' THEN in_app_announcements_opt_in
    WHEN 'message' THEN in_app_message_opt_in
    WHEN 'call' THEN in_app_call_opt_in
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
GRANT EXECUTE ON FUNCTION public.create_notification(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Runs from pg_cron in Supabase. Each notification key includes its source
-- record and local date, so retries within a day remain idempotent.
CREATE OR REPLACE FUNCTION public.create_due_academic_notifications()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  pref RECORD;
  local_now TIMESTAMP;
  local_date DATE;
  inserted_count INTEGER := 0;
  affected_count INTEGER := 0;
  exam RECORD;
  plan RECORD;
  task RECORD;
BEGIN
  FOR pref IN
    SELECT p.user_id, COALESCE(p.reminder_time, TIME '09:00') AS reminder_time,
      p.reminder_timezone, p.upcoming_exams
    FROM public.student_study_preferences p
    JOIN public.user_email_preferences n ON n.user_id = p.user_id
    WHERE p.reminder_enabled = true
      AND n.in_app_academic_opt_in = true
  LOOP
    local_now := now() AT TIME ZONE pref.reminder_timezone;
    IF to_char(local_now, 'HH24:MI') <> to_char(pref.reminder_time, 'HH24:MI') THEN
      CONTINUE;
    END IF;
    local_date := local_now::date;

    -- Active daily coach plans/tasks, when those rows are persisted in the
    -- Supabase tables used by the scheduled backend.
    FOR task IN
      SELECT t.id, t.title
      FROM public.daily_study_tasks t
      JOIN public.daily_study_plans p ON p.id = t.daily_plan_id
      WHERE t.user_id = pref.user_id AND p.plan_date = local_date
        AND p.status IN ('active', 'adapted')
        AND t.status IN ('pending', 'in_progress')
      ORDER BY t.display_order LIMIT 1
    LOOP
      PERFORM public.create_notification(
        pref.user_id,
        'reminder:daily-task:' || task.id || ':' || local_date::text,
        'reminder', 'Study plan reminder',
        'You have an incomplete task today: ' || left(task.title, 180),
        '/study'
      );
      GET DIAGNOSTICS affected_count = ROW_COUNT;
      inserted_count := inserted_count + affected_count;
    END LOOP;

    -- A study-plan deadline and incomplete topics are sourced from the
    -- established Supabase study_plans/study_topics tables.
    FOR plan IN
      SELECT sp.id, sp.subject, sp.deadline
      FROM public.study_plans sp
      WHERE sp.user_id = pref.user_id AND NOT sp.is_archived
        AND sp.deadline BETWEEN local_date AND local_date + 1
        AND EXISTS (SELECT 1 FROM public.study_topics st WHERE st.study_plan_id = sp.id AND NOT st.is_completed)
    LOOP
      PERFORM public.create_notification(
        pref.user_id,
        'reminder:study-plan:' || plan.id || ':' || local_date::text,
        'reminder', 'Study plan deadline approaching',
        left(plan.subject, 100) || ' has unfinished topics and is due ' || plan.deadline::text || '.',
        '/study'
      );
      GET DIAGNOSTICS affected_count = ROW_COUNT;
      inserted_count := inserted_count + affected_count;
    END LOOP;

    -- upcoming_exams is the existing configured assessment schedule.
    FOR exam IN
      SELECT e.value AS exam_data
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(pref.upcoming_exams) = 'array' THEN pref.upcoming_exams ELSE '[]'::jsonb END) e
      WHERE COALESCE(e.value->>'exam_date', '') ~ '^\d{4}-\d{2}-\d{2}$'
        AND pg_catalog.pg_input_is_valid(e.value->>'exam_date', 'date')
        AND (e.value->>'exam_date')::date BETWEEN local_date AND local_date + 7
    LOOP
      IF (exam.exam_data->>'exam_date')::date IN (local_date, local_date + 1, local_date + 7) THEN
        PERFORM public.create_notification(
          pref.user_id,
          'reminder:exam:' || md5(exam.exam_data::text) || ':' || local_date::text,
          'reminder', 'Assessment reminder',
          left(COALESCE(exam.exam_data->>'subject_name', exam.exam_data->>'subjectName', 'Your assessment'), 120)
            || ' is scheduled for ' || (exam.exam_data->>'exam_date') || '.',
          '/study'
        );
        GET DIAGNOSTICS affected_count = ROW_COUNT;
        inserted_count := inserted_count + affected_count;
      END IF;
    END LOOP;
  END LOOP;
  RETURN inserted_count;
END; $$;
REVOKE EXECUTE ON FUNCTION public.create_due_academic_notifications() FROM PUBLIC, anon, authenticated, service_role;

-- Supabase-managed Postgres provides pg_cron. Keep the schedule named so it is
-- visible and manageable from the existing Supabase Cron dashboard.
DO $$
BEGIN
  PERFORM cron.schedule(
    'studora-academic-notifications',
    '* * * * *',
    'SELECT public.create_due_academic_notifications();'
  );
END $$;
