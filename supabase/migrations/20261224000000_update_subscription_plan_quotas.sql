-- Revised monthly allowances. Advanced modes share the standard mode's counter.
INSERT INTO public.plan_entitlements (id, plan_id, feature_code, is_enabled, limit_value)
SELECT 'ent_' || valueset.plan_code || '_' || lower(valueset.feature_code), plans.id,
       valueset.feature_code, valueset.is_enabled, valueset.limit_value
FROM (VALUES
  ('basic', 'AI_TUTOR', true, 7), ('basic', 'AI_TUTOR_ADVANCED', false, 7),
  ('student', 'AI_TUTOR', true, 15), ('student', 'AI_TUTOR_ADVANCED', false, 15),
  ('pro', 'AI_TUTOR', true, 30), ('pro', 'AI_TUTOR_ADVANCED', true, 30),
  ('premium', 'AI_TUTOR', true, NULL), ('premium', 'AI_TUTOR_ADVANCED', true, NULL),
  ('basic', 'TEST_PREP_BASIC', true, 5), ('basic', 'TEST_PREP_ADVANCED', false, 5),
  ('student', 'TEST_PREP_BASIC', true, 10), ('student', 'TEST_PREP_ADVANCED', true, 10),
  ('pro', 'TEST_PREP_BASIC', true, 20), ('pro', 'TEST_PREP_ADVANCED', true, 20),
  ('premium', 'TEST_PREP_BASIC', true, NULL), ('premium', 'TEST_PREP_ADVANCED', true, NULL),
  ('basic', 'TUTOR_BOOKING', true, 5), ('student', 'TUTOR_BOOKING', true, 10),
  ('pro', 'TUTOR_BOOKING', true, 20), ('premium', 'TUTOR_BOOKING', true, NULL)
) AS valueset(plan_code, feature_code, is_enabled, limit_value)
JOIN public.subscription_plans AS plans ON plans.code = valueset.plan_code
ON CONFLICT (plan_id, feature_code) DO UPDATE
SET is_enabled = EXCLUDED.is_enabled,
    limit_value = EXCLUDED.limit_value,
    updated_at = CURRENT_TIMESTAMP;

-- Collapse legacy standard/advanced usage into one shared monthly allowance.
INSERT INTO public.subscription_usage (id, user_id, feature_code, period_start, period_end, usage_count, limit_value)
SELECT 'usg_' || user_id::text || '_' || CASE feature_code
         WHEN 'AI_TUTOR_ADVANCED' THEN 'AI_TUTOR'
         ELSE 'TEST_PREP_BASIC'
       END || '_' || period_start::text,
       user_id,
       CASE feature_code WHEN 'AI_TUTOR_ADVANCED' THEN 'AI_TUTOR' ELSE 'TEST_PREP_BASIC' END,
       period_start, period_end, usage_count, limit_value
FROM public.subscription_usage AS advanced
WHERE feature_code IN ('AI_TUTOR_ADVANCED', 'TEST_PREP_ADVANCED')
ON CONFLICT (user_id, feature_code, period_start) DO UPDATE
SET usage_count = public.subscription_usage.usage_count + EXCLUDED.usage_count,
    updated_at = CURRENT_TIMESTAMP;

DELETE FROM public.subscription_usage WHERE feature_code IN ('AI_TUTOR_ADVANCED', 'TEST_PREP_ADVANCED');

CREATE OR REPLACE FUNCTION public.consume_feature_usage(p_feature_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_quota_feature TEXT;
  v_enabled BOOLEAN;
  v_limit INT;
  v_period_start DATE := date_trunc('month', now())::date;
  v_period_end DATE := (date_trunc('month', now()) + interval '1 month - 1 day')::date;
  v_usage INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_feature_code NOT IN ('AI_TUTOR', 'AI_TUTOR_ADVANCED', 'TEST_PREP_BASIC', 'TEST_PREP_ADVANCED') THEN
    RAISE EXCEPTION 'Invalid quota feature' USING ERRCODE = '22023';
  END IF;

  v_quota_feature := CASE p_feature_code
    WHEN 'AI_TUTOR_ADVANCED' THEN 'AI_TUTOR'
    WHEN 'TEST_PREP_ADVANCED' THEN 'TEST_PREP_BASIC'
    ELSE p_feature_code
  END;

  SELECT access.is_enabled, quota.limit_value
    INTO v_enabled, v_limit
  FROM public.subscription_plans AS basic
  LEFT JOIN public.user_subscriptions AS us ON us.user_id = v_user_id
    AND us.plan_id <> basic.id
    AND us.status IN ('active', 'trialing', 'non_renewing', 'past_due')
    AND us.current_period_end > CURRENT_TIMESTAMP
  JOIN public.plan_entitlements AS access ON access.plan_id = COALESCE(us.plan_id, basic.id)
    AND access.feature_code = p_feature_code
  JOIN public.plan_entitlements AS quota ON quota.plan_id = COALESCE(us.plan_id, basic.id)
    AND quota.feature_code = v_quota_feature
  WHERE basic.code = 'basic'
  ORDER BY us.current_period_end DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND OR NOT COALESCE(v_enabled, false) THEN
    RAISE EXCEPTION 'Feature is not available on the current plan' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.subscription_usage
    (id, user_id, feature_code, period_start, period_end, usage_count, limit_value)
  VALUES
    ('usg_' || v_user_id::text || '_' || v_quota_feature || '_' || v_period_start::text,
     v_user_id, v_quota_feature, v_period_start, v_period_end, 1, v_limit)
  ON CONFLICT (user_id, feature_code, period_start) DO UPDATE
    SET usage_count = public.subscription_usage.usage_count + 1,
        limit_value = EXCLUDED.limit_value,
        period_end = EXCLUDED.period_end,
        updated_at = CURRENT_TIMESTAMP
    WHERE EXCLUDED.limit_value IS NULL
       OR public.subscription_usage.usage_count < EXCLUDED.limit_value
  RETURNING usage_count INTO v_usage;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Monthly usage limit reached' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'featureCode', v_quota_feature,
    'usageCount', v_usage,
    'limit', v_limit,
    'remaining', CASE WHEN v_limit IS NULL THEN NULL ELSE GREATEST(0, v_limit - v_usage) END,
    'periodStart', v_period_start
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_feature_usage(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_feature_usage(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.tutor_respond_booking(
  p_booking_id TEXT,
  p_action TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_booking RECORD;
  v_new_status TEXT;
  v_enabled BOOLEAN;
  v_limit INT;
  v_count INT;
BEGIN
  IF v_caller_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;

  SELECT * INTO v_booking FROM public.tutor_bookings
  WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found.'; END IF;
  IF v_booking.tutor_id != v_caller_id AND NOT public.is_admin(v_caller_id) THEN
    RAISE EXCEPTION 'Forbidden: You are not authorized to respond to this booking.';
  END IF;
  IF v_booking.status != 'pending' THEN
    RAISE EXCEPTION 'Booking is already % and cannot be responded to.', v_booking.status;
  END IF;

  IF p_action = 'reject' THEN
    v_new_status := 'cancelled';
  ELSIF p_action = 'accept' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_booking.student_id::text, 1));

    SELECT pe.is_enabled, pe.limit_value INTO v_enabled, v_limit
    FROM public.subscription_plans AS basic
    LEFT JOIN public.user_subscriptions AS us ON us.user_id = v_booking.student_id
      AND us.plan_id <> basic.id
      AND us.status IN ('active', 'trialing', 'non_renewing', 'past_due')
      AND us.current_period_end > CURRENT_TIMESTAMP
    JOIN public.plan_entitlements AS pe ON pe.plan_id = COALESCE(us.plan_id, basic.id)
      AND pe.feature_code = 'TUTOR_BOOKING'
    WHERE basic.code = 'basic'
    ORDER BY us.current_period_end DESC NULLS LAST
    LIMIT 1;

    IF NOT COALESCE(v_enabled, false) THEN RAISE EXCEPTION 'Tutor booking is unavailable on this plan.'; END IF;
    SELECT COUNT(*) INTO v_count FROM public.tutor_bookings
    WHERE student_id = v_booking.student_id
      AND status IN ('confirmed', 'completed')
      AND created_at >= date_trunc('month', CURRENT_TIMESTAMP)
      AND created_at < date_trunc('month', CURRENT_TIMESTAMP) + interval '1 month';
    IF v_limit IS NOT NULL AND v_count >= v_limit THEN
      RAISE EXCEPTION 'Monthly tutor booking limit reached.' USING ERRCODE = '22023';
    END IF;
    v_new_status := 'confirmed';
  ELSE
    RAISE EXCEPTION 'Invalid action. Must be accept or reject.';
  END IF;

  UPDATE public.tutor_bookings
  SET status = v_new_status,
      notes = CASE WHEN p_reason IS NOT NULL AND p_reason != ''
        THEN COALESCE(notes || E'\n', '') || 'Response: ' || p_reason ELSE notes END,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = p_booking_id;

  RETURN jsonb_build_object('success', true, 'booking_id', p_booking_id, 'status', v_new_status);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.tutor_respond_booking(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tutor_respond_booking(TEXT, TEXT, TEXT) TO authenticated;
