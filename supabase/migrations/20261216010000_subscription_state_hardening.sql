-- Keep the existing plan catalog, while making prices and tutor booking policy authoritative.
UPDATE public.subscription_plans
SET amount_kobo = CASE code
      WHEN 'basic' THEN 0
      WHEN 'student' THEN 250000
      WHEN 'pro' THEN 500000
      WHEN 'premium' THEN 1000000
    END,
    currency = 'NGN', interval = 'monthly', updated_at = CURRENT_TIMESTAMP
WHERE code IN ('basic', 'student', 'pro', 'premium');

UPDATE public.plan_entitlements
SET is_enabled = true, limit_value = NULL, updated_at = CURRENT_TIMESTAMP
WHERE feature_code = 'TUTOR_BOOKING';

-- Collapse duplicate rows only when they point to the same Paystack subscription.
-- Distinct recurring subscriptions need provider-side cancellation and manual reconciliation.
DO $$
DECLARE
  v_user UUID;
  v_keep TEXT;
  v_source TEXT;
  v_ids TEXT[];
  v_provider_count INTEGER;
  v_customer_count INTEGER;
BEGIN
  FOR v_user IN
    SELECT user_id FROM public.user_subscriptions GROUP BY user_id HAVING COUNT(*) > 1
  LOOP
    SELECT COUNT(DISTINCT paystack_subscription_code)
    INTO v_provider_count
    FROM public.user_subscriptions
    WHERE user_id = v_user AND paystack_subscription_code IS NOT NULL;

    SELECT COUNT(DISTINCT paystack_customer_code)
    INTO v_customer_count
    FROM public.user_subscriptions
    WHERE user_id = v_user AND paystack_customer_code IS NOT NULL;

    IF v_provider_count > 1 OR v_customer_count > 1 THEN
      RAISE EXCEPTION 'User % has multiple Paystack subscriptions; reconcile provider billing before applying this migration.', v_user;
    END IF;

    SELECT id INTO v_keep
    FROM public.user_subscriptions
    WHERE user_id = v_user
    ORDER BY (status IN ('active', 'trialing', 'non_renewing', 'past_due') AND current_period_end > CURRENT_TIMESTAMP) DESC,
             current_period_end DESC, updated_at DESC, created_at ASC
    LIMIT 1;

    SELECT array_agg(id) INTO v_ids
    FROM public.user_subscriptions WHERE user_id = v_user AND id <> v_keep;

    SELECT id INTO v_source FROM public.user_subscriptions
    WHERE id = ANY(v_ids)
    ORDER BY (paystack_subscription_code IS NOT NULL) DESC,
             (paystack_customer_code IS NOT NULL) DESC, updated_at DESC, created_at ASC
    LIMIT 1;

    UPDATE public.payment_transactions SET subscription_id = v_keep
    WHERE subscription_id = ANY(v_ids);

    UPDATE public.user_subscriptions AS kept
    SET paystack_customer_code = COALESCE(kept.paystack_customer_code, duplicate.paystack_customer_code),
        paystack_subscription_code = COALESCE(kept.paystack_subscription_code, duplicate.paystack_subscription_code),
        paystack_email_token = COALESCE(kept.paystack_email_token, duplicate.paystack_email_token),
        authorization_reference = COALESCE(kept.authorization_reference, duplicate.authorization_reference)
    FROM public.user_subscriptions AS duplicate
    WHERE kept.id = v_keep AND duplicate.id = v_source;

    DELETE FROM public.user_subscriptions WHERE id = ANY(v_ids);
  END LOOP;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS user_subscriptions_one_per_user
ON public.user_subscriptions(user_id);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'user_subscriptions'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_subscriptions;
  END IF;
END;
$$;

-- Enforce the Basic active-plan quota at the authenticated RPC boundary.
CREATE OR REPLACE FUNCTION public.create_study_plan(
  p_subject TEXT,
  p_goal TEXT,
  p_deadline DATE,
  p_study_frequency TEXT DEFAULT 'Daily',
  p_difficulty TEXT DEFAULT 'Medium',
  p_estimated_hours NUMERIC DEFAULT 10,
  p_topics JSONB DEFAULT '[]'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_plan_id TEXT := 'plan_' || pg_catalog.gen_random_uuid()::TEXT;
  v_subject TEXT := pg_catalog.btrim(p_subject);
  v_goal TEXT := pg_catalog.btrim(p_goal);
  v_topics JSONB;
  v_frequency TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_study_frequency), ''), 'Daily');
  v_difficulty TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_difficulty), ''), 'Medium');
  v_estimated_hours NUMERIC := COALESCE(NULLIF(p_estimated_hours, 0), 10);
  v_basic_enabled BOOLEAN;
  v_basic_limit INTEGER;
  v_advanced_enabled BOOLEAN;
  v_advanced_limit INTEGER;
  v_limit INTEGER;
  v_enabled BOOLEAN;
  v_active_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '28000';
  END IF;
  IF v_subject = '' OR v_goal = '' OR p_deadline IS NULL THEN
    RAISE EXCEPTION 'Subject, goal, and deadline are required.' USING ERRCODE = '22023';
  END IF;
  IF v_estimated_hours < 0 OR v_estimated_hours > 9999 THEN
    RAISE EXCEPTION 'Estimated study hours are outside the supported range.' USING ERRCODE = '22023';
  END IF;
  IF p_topics IS NOT NULL AND pg_catalog.jsonb_typeof(p_topics) <> 'array' THEN
    RAISE EXCEPTION 'Topics must be an array.' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::TEXT, 0));
  SELECT basic.is_enabled, basic.limit_value, advanced.is_enabled, advanced.limit_value
  INTO v_basic_enabled, v_basic_limit, v_advanced_enabled, v_advanced_limit
  FROM public.subscription_plans AS basic_plan
  JOIN public.plan_entitlements AS basic
    ON basic.plan_id = basic_plan.id AND basic.feature_code = 'STUDY_PLANNER_BASIC'
  LEFT JOIN public.user_subscriptions AS us ON us.user_id = v_user_id
    AND ((us.plan_id = basic_plan.id AND us.status IN ('active', 'trialing'))
      OR (us.plan_id <> basic_plan.id AND us.status IN ('active', 'trialing', 'non_renewing')
        AND us.current_period_end > CURRENT_TIMESTAMP))
  LEFT JOIN public.plan_entitlements AS advanced
    ON advanced.plan_id = us.plan_id AND advanced.feature_code = 'STUDY_PLANNER_ADVANCED'
  WHERE basic_plan.code = 'basic'
  LIMIT 1;

  v_enabled := CASE WHEN COALESCE(v_advanced_enabled, false) THEN true ELSE COALESCE(v_basic_enabled, false) END;
  v_limit := CASE WHEN COALESCE(v_advanced_enabled, false) THEN v_advanced_limit ELSE v_basic_limit END;
  IF NOT v_enabled THEN
    RAISE EXCEPTION 'Study planning is not available on the current plan.' USING ERRCODE = '42501';
  END IF;
  IF v_limit IS NOT NULL THEN
    SELECT COUNT(*) INTO v_active_count FROM public.study_plans
    WHERE user_id = v_user_id AND NOT is_archived;
    IF v_active_count >= v_limit THEN
      RAISE EXCEPTION 'Active study plan limit reached.' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.study_plans (
    id, user_id, subject, goal, deadline, study_frequency, difficulty, estimated_hours, logged_hours
  ) VALUES (
    v_plan_id, v_user_id, v_subject, v_goal, p_deadline, v_frequency, v_difficulty, v_estimated_hours, 0
  );

  WITH topic_input AS (
    SELECT CASE WHEN pg_catalog.jsonb_typeof(item.value) = 'string'
      THEN item.value #>> '{}' ELSE item.value ->> 'title' END AS title,
      item.ordinality::INTEGER AS display_order
    FROM pg_catalog.jsonb_array_elements(COALESCE(p_topics, '[]'::JSONB)) WITH ORDINALITY AS item(value, ordinality)
  ), inserted AS (
    INSERT INTO public.study_topics (id, study_plan_id, user_id, title, is_completed, display_order)
    SELECT 'top_' || pg_catalog.gen_random_uuid()::TEXT, v_plan_id, v_user_id,
      pg_catalog.btrim(topic_input.title), false, topic_input.display_order
    FROM topic_input
    WHERE topic_input.title IS NOT NULL AND pg_catalog.btrim(topic_input.title) <> ''
    RETURNING id, study_plan_id, user_id, title, is_completed, display_order
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', inserted.id, 'study_plan_id', inserted.study_plan_id, 'user_id', inserted.user_id,
    'title', inserted.title, 'is_completed', inserted.is_completed, 'display_order', inserted.display_order
  ) ORDER BY inserted.display_order), '[]'::JSONB)
  INTO v_topics FROM inserted;

  RETURN pg_catalog.jsonb_build_object('plan', pg_catalog.jsonb_build_object(
    'id', v_plan_id, 'user_id', v_user_id, 'subject', v_subject, 'goal', v_goal,
    'deadline', p_deadline, 'study_frequency', v_frequency, 'difficulty', v_difficulty,
    'estimated_hours', v_estimated_hours, 'logged_hours', 0, 'topics', v_topics
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.create_study_plan(TEXT, TEXT, DATE, TEXT, TEXT, NUMERIC, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_study_plan(TEXT, TEXT, DATE, TEXT, TEXT, NUMERIC, JSONB) TO authenticated;
REVOKE INSERT, UPDATE ON public.study_plans FROM anon, authenticated;
