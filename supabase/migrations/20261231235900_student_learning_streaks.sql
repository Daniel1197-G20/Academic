-- Student Learning Streak System: atomic, idempotent, timezone-aware streak tracking
-- Preserves existing study_logs while supporting qualifying activities across
-- assessments, CBT, study-plan tasks, learning drills, and NEXA sessions.

CREATE TABLE IF NOT EXISTS public.student_streak_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  activity_date date NOT NULL,
  activity_type text NOT NULL CHECK (
    activity_type IN ('assessment', 'cbt', 'study_plan_task', 'learning_drill', 'nexa_session', 'study_log')
  ),
  source_id text NOT NULL DEFAULT '',
  timezone text NOT NULL DEFAULT 'UTC',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_streak_activities_unique
  ON public.student_streak_activities (user_id, activity_date, activity_type, source_id);

CREATE INDEX IF NOT EXISTS idx_student_streak_activities_user_date
  ON public.student_streak_activities (user_id, activity_date DESC);

CREATE TABLE IF NOT EXISTS public.student_streaks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  current_streak integer NOT NULL DEFAULT 0,
  best_streak integer NOT NULL DEFAULT 0,
  last_activity_date date,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.student_streak_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_streaks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_streak_activities' AND policyname = 'Users can view own streak activities'
  ) THEN
    CREATE POLICY "Users can view own streak activities"
      ON public.student_streak_activities FOR SELECT
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_streak_activities' AND policyname = 'Users can insert own streak activities'
  ) THEN
    CREATE POLICY "Users can insert own streak activities"
      ON public.student_streak_activities FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_streaks' AND policyname = 'Users can view own streak summary'
  ) THEN
    CREATE POLICY "Users can view own streak summary"
      ON public.student_streaks FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.record_learning_streak_activity(
  p_activity_type text,
  p_source_id text DEFAULT '',
  p_timezone text DEFAULT 'UTC'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_tz text := COALESCE(NULLIF(trim(p_timezone), ''), 'UTC');
  v_today date;
  v_yesterday date;
  v_current_streak integer := 0;
  v_best_streak integer := 0;
  v_last_date date;
  v_check_date date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  BEGIN
    v_today := (now() AT TIME ZONE v_tz)::date;
  EXCEPTION WHEN OTHERS THEN
    v_tz := 'UTC';
    v_today := (now() AT TIME ZONE 'UTC')::date;
  END;

  v_yesterday := v_today - 1;

  INSERT INTO public.student_streak_activities (user_id, activity_date, activity_type, source_id, timezone)
  VALUES (v_user_id, v_today, p_activity_type, COALESCE(p_source_id, ''), v_tz)
  ON CONFLICT (user_id, activity_date, activity_type, source_id) DO NOTHING;

  SELECT MAX(activity_date) INTO v_last_date
  FROM public.student_streak_activities
  WHERE user_id = v_user_id;

  IF v_last_date IS NOT NULL AND (v_last_date = v_today OR v_last_date = v_yesterday) THEN
    v_check_date := v_last_date;
    WHILE EXISTS (
      SELECT 1 FROM public.student_streak_activities
      WHERE user_id = v_user_id AND activity_date = v_check_date
    ) LOOP
      v_current_streak := v_current_streak + 1;
      v_check_date := v_check_date - 1;
    END LOOP;
  END IF;

  SELECT COALESCE(best_streak, 0) INTO v_best_streak
  FROM public.student_streaks
  WHERE user_id = v_user_id;

  v_best_streak := GREATEST(COALESCE(v_best_streak, 0), v_current_streak);

  INSERT INTO public.student_streaks (user_id, current_streak, best_streak, last_activity_date, updated_at)
  VALUES (v_user_id, v_current_streak, v_best_streak, v_last_date, now())
  ON CONFLICT (user_id) DO UPDATE
    SET current_streak = EXCLUDED.current_streak,
        best_streak = GREATEST(public.student_streaks.best_streak, EXCLUDED.best_streak),
        last_activity_date = EXCLUDED.last_activity_date,
        updated_at = now();

  RETURN jsonb_build_object(
    'current_streak', v_current_streak,
    'best_streak', v_best_streak,
    'last_activity_date', v_last_date,
    'today_completed', (v_last_date = v_today),
    'at_risk', (v_current_streak > 0 AND v_last_date = v_yesterday)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_student_learning_streak(
  p_timezone text DEFAULT 'UTC'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_tz text := COALESCE(NULLIF(trim(p_timezone), ''), 'UTC');
  v_today date;
  v_yesterday date;
  v_current_streak integer := 0;
  v_best_streak integer := 0;
  v_last_date date;
  v_check_date date;
  v_weekly_days jsonb := '[]'::jsonb;
  v_day date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  BEGIN
    v_today := (now() AT TIME ZONE v_tz)::date;
  EXCEPTION WHEN OTHERS THEN
    v_tz := 'UTC';
    v_today := (now() AT TIME ZONE 'UTC')::date;
  END;

  v_yesterday := v_today - 1;

  SELECT MAX(activity_date) INTO v_last_date
  FROM public.student_streak_activities
  WHERE user_id = v_user_id;

  IF v_last_date IS NOT NULL AND (v_last_date = v_today OR v_last_date = v_yesterday) THEN
    v_check_date := v_last_date;
    WHILE EXISTS (
      SELECT 1 FROM public.student_streak_activities
      WHERE user_id = v_user_id AND activity_date = v_check_date
    ) LOOP
      v_current_streak := v_current_streak + 1;
      v_check_date := v_check_date - 1;
    END LOOP;
  END IF;

  SELECT COALESCE(best_streak, 0) INTO v_best_streak
  FROM public.student_streaks
  WHERE user_id = v_user_id;

  v_best_streak := GREATEST(COALESCE(v_best_streak, 0), v_current_streak);

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'date', d::text,
      'label', to_char(d, 'Dy'),
      'completed', EXISTS (
        SELECT 1 FROM public.student_streak_activities a
        WHERE a.user_id = v_user_id AND a.activity_date = d
      ),
      'is_today', (d = v_today)
    ) ORDER BY d
  ), '[]'::jsonb)
  INTO v_weekly_days
  FROM generate_series(v_today - 6, v_today, interval '1 day') AS d;

  RETURN jsonb_build_object(
    'current_streak', v_current_streak,
    'best_streak', v_best_streak,
    'last_activity_date', v_last_date,
    'today_completed', (v_last_date = v_today),
    'at_risk', (v_current_streak > 0 AND v_last_date = v_yesterday),
    'weekly_days', v_weekly_days
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_learning_streak_activity(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_student_learning_streak(text) TO authenticated;
