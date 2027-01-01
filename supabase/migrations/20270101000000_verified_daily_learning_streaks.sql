-- Verified Daily Learning Streak System
-- Enforces 10-minute (600s) daily streak threshold and 15-minute (900s) daily goal
-- with server-side heartbeat validation, idempotency, and overlap protection.

CREATE TABLE IF NOT EXISTS public.student_daily_learning_progress (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  activity_date date NOT NULL,
  qualifying_seconds integer NOT NULL DEFAULT 0 CHECK (qualifying_seconds >= 0),
  streak_earned boolean NOT NULL DEFAULT false,
  goal_completed boolean NOT NULL DEFAULT false,
  last_heartbeat_at timestamptz,
  active_session_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, activity_date)
);

CREATE TABLE IF NOT EXISTS public.student_learning_heartbeats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  activity_type text NOT NULL,
  session_id text NOT NULL,
  activity_date date NOT NULL,
  credited_seconds integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_learning_heartbeats_idempotency
  ON public.student_learning_heartbeats (user_id, idempotency_key);

ALTER TABLE public.student_daily_learning_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_learning_heartbeats ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_daily_learning_progress' AND policyname = 'Users can view own daily learning progress'
  ) THEN
    CREATE POLICY "Users can view own daily learning progress"
      ON public.student_daily_learning_progress FOR SELECT
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_learning_heartbeats' AND policyname = 'Users can view own learning heartbeats'
  ) THEN
    CREATE POLICY "Users can view own learning heartbeats"
      ON public.student_learning_heartbeats FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.record_learning_heartbeat(
  p_activity_type text,
  p_session_id text,
  p_idempotency_key text,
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
  v_now timestamptz := now();
  v_last_hb timestamptz;
  v_delta integer := 0;
  v_seconds integer := 0;
  v_streak_earned boolean := false;
  v_goal_completed boolean := false;
  v_current_streak integer := 0;
  v_best_streak integer := 0;
  v_last_date date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_activity_type NOT IN ('nexa_session', 'learning_workspace', 'study_timer', 'study_plan_task', 'cbt', 'assessment', 'learning_drill') THEN
    RAISE EXCEPTION 'Invalid qualifying activity type: %', p_activity_type;
  END IF;

  BEGIN
    v_today := (v_now AT TIME ZONE v_tz)::date;
  EXCEPTION WHEN OTHERS THEN
    v_tz := 'UTC';
    v_today := (v_now AT TIME ZONE 'UTC')::date;
  END;
  v_yesterday := v_today - 1;

  -- Idempotency check: if this exact heartbeat was already processed, return current state
  IF EXISTS (
    SELECT 1 FROM public.student_learning_heartbeats
    WHERE user_id = v_user_id AND idempotency_key = p_idempotency_key
  ) THEN
    SELECT qualifying_seconds, streak_earned, goal_completed
    INTO v_seconds, v_streak_earned, v_goal_completed
    FROM public.student_daily_learning_progress
    WHERE user_id = v_user_id AND activity_date = v_today;

    SELECT current_streak, best_streak
    INTO v_current_streak, v_best_streak
    FROM public.student_streaks
    WHERE user_id = v_user_id;

    RETURN jsonb_build_object(
      'today_seconds', COALESCE(v_seconds, 0),
      'streak_earned', COALESCE(v_streak_earned, false),
      'goal_completed', COALESCE(v_goal_completed, false),
      'current_streak', COALESCE(v_current_streak, 0),
      'best_streak', COALESCE(v_best_streak, 0),
      'deduplicated', true
    );
  END IF;

  -- Ensure daily progress row exists and lock it for atomic update
  INSERT INTO public.student_daily_learning_progress (user_id, activity_date, qualifying_seconds, last_heartbeat_at, active_session_id)
  VALUES (v_user_id, v_today, 0, NULL, p_session_id)
  ON CONFLICT (user_id, activity_date) DO NOTHING;

  SELECT qualifying_seconds, last_heartbeat_at, streak_earned, goal_completed
  INTO v_seconds, v_last_hb, v_streak_earned, v_goal_completed
  FROM public.student_daily_learning_progress
  WHERE user_id = v_user_id AND activity_date = v_today
  FOR UPDATE;

  -- Server-side elapsed calculation: cap each heartbeat at 60s, ignore overlapping/rapid heartbeats (<15s)
  IF v_last_hb IS NULL THEN
    v_delta := 30;
  ELSE
    v_delta := FLOOR(EXTRACT(EPOCH FROM (v_now - v_last_hb)))::integer;
    IF v_delta < 15 THEN
      v_delta := 0;
    ELSIF v_delta > 60 THEN
      v_delta := 60;
    END IF;
  END IF;

  v_seconds := COALESCE(v_seconds, 0) + v_delta;
  v_streak_earned := v_streak_earned OR (v_seconds >= 600);
  v_goal_completed := v_goal_completed OR (v_seconds >= 900);

  UPDATE public.student_daily_learning_progress
  SET qualifying_seconds = v_seconds,
      streak_earned = v_streak_earned,
      goal_completed = v_goal_completed,
      last_heartbeat_at = CASE WHEN v_delta > 0 OR v_last_hb IS NULL THEN v_now ELSE v_last_hb END,
      active_session_id = p_session_id,
      updated_at = v_now
  WHERE user_id = v_user_id AND activity_date = v_today;

  INSERT INTO public.student_learning_heartbeats (user_id, idempotency_key, activity_type, session_id, activity_date, credited_seconds)
  VALUES (v_user_id, p_idempotency_key, p_activity_type, p_session_id, v_today, v_delta);

  -- Award streak once qualifying_seconds reaches 600s (10 minutes)
  SELECT current_streak, best_streak, last_activity_date
  INTO v_current_streak, v_best_streak, v_last_date
  FROM public.student_streaks
  WHERE user_id = v_user_id;

  IF v_streak_earned AND (v_last_date IS NULL OR v_last_date < v_today) THEN
    IF v_last_date = v_yesterday THEN
      v_current_streak := COALESCE(v_current_streak, 0) + 1;
    ELSE
      v_current_streak := 1;
    END IF;
    v_best_streak := GREATEST(COALESCE(v_best_streak, 0), v_current_streak);

    INSERT INTO public.student_streaks (user_id, current_streak, best_streak, last_activity_date, updated_at)
    VALUES (v_user_id, v_current_streak, v_best_streak, v_today, v_now)
    ON CONFLICT (user_id) DO UPDATE
      SET current_streak = EXCLUDED.current_streak,
          best_streak = EXCLUDED.best_streak,
          last_activity_date = EXCLUDED.last_activity_date,
          updated_at = EXCLUDED.updated_at;
  END IF;

  RETURN jsonb_build_object(
    'today_seconds', v_seconds,
    'credited_seconds', v_delta,
    'streak_earned', v_streak_earned,
    'goal_completed', v_goal_completed,
    'current_streak', COALESCE(v_current_streak, 0),
    'best_streak', COALESCE(v_best_streak, 0),
    'deduplicated', false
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
  v_today_seconds integer := 0;
  v_streak_earned boolean := false;
  v_goal_completed boolean := false;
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

  SELECT current_streak, best_streak, last_activity_date
  INTO v_current_streak, v_best_streak, v_last_date
  FROM public.student_streaks
  WHERE user_id = v_user_id;

  IF v_last_date IS NOT NULL AND v_last_date < v_yesterday THEN
    v_current_streak := 0;
  END IF;

  SELECT qualifying_seconds, streak_earned, goal_completed
  INTO v_today_seconds, v_streak_earned, v_goal_completed
  FROM public.student_daily_learning_progress
  WHERE user_id = v_user_id AND activity_date = v_today;

  RETURN jsonb_build_object(
    'current_streak', COALESCE(v_current_streak, 0),
    'best_streak', COALESCE(v_best_streak, 0),
    'today_completed', COALESCE(v_streak_earned, false) OR (v_last_date = v_today),
    'goal_completed', COALESCE(v_goal_completed, false),
    'today_seconds', COALESCE(v_today_seconds, 0),
    'streak_threshold_seconds', 600,
    'daily_goal_seconds', 900,
    'at_risk', COALESCE(v_current_streak, 0) > 0 AND COALESCE(v_last_date, v_yesterday - 1) = v_yesterday AND NOT COALESCE(v_streak_earned, false),
    'last_activity_date', v_last_date
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_learning_heartbeat(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_student_learning_streak(text) TO authenticated;
