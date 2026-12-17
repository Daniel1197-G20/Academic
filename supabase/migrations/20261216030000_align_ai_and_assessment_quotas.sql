-- Apply the published monthly NEXA and Assessment Drill allowances to the
-- existing plan entitlement catalog. NULL means unlimited in the existing RPC.
INSERT INTO public.plan_entitlements (id, plan_id, feature_code, is_enabled, limit_value)
SELECT ids.entitlement_id, plans.id, valueset.feature_code, valueset.is_enabled, valueset.limit_value
FROM (VALUES
  ('basic',   'AI_TUTOR',           true,  10),
  ('student', 'AI_TUTOR',           true, 100),
  ('pro',     'AI_TUTOR',           true, 300),
  ('premium', 'AI_TUTOR',           true, 1000),
  ('basic',   'AI_TUTOR_ADVANCED',  false, NULL),
  ('student', 'AI_TUTOR_ADVANCED', false, NULL),
  ('pro',     'AI_TUTOR_ADVANCED', true,  300),
  ('premium', 'AI_TUTOR_ADVANCED', true,  1000),
  ('basic',   'TEST_PREP_BASIC',    true,  3),
  ('student', 'TEST_PREP_BASIC',    true,  15),
  ('pro',     'TEST_PREP_BASIC',    true,  NULL),
  ('premium', 'TEST_PREP_BASIC',    true,  NULL),
  ('basic',   'TEST_PREP_ADVANCED', false, NULL),
  ('student', 'TEST_PREP_ADVANCED', true,  15),
  ('pro',     'TEST_PREP_ADVANCED', true,  NULL),
  ('premium', 'TEST_PREP_ADVANCED', true,  NULL)
) AS valueset(plan_code, feature_code, is_enabled, limit_value)
JOIN public.subscription_plans AS plans ON plans.code = valueset.plan_code
CROSS JOIN LATERAL (
  SELECT 'ent_' || valueset.plan_code || '_' || lower(valueset.feature_code) AS entitlement_id
) AS ids
ON CONFLICT (plan_id, feature_code) DO UPDATE
SET is_enabled = EXCLUDED.is_enabled,
    limit_value = EXCLUDED.limit_value,
    updated_at = CURRENT_TIMESTAMP;

-- Tutor booking is a booking/payment feature and remains independent of plan quota.
UPDATE public.plan_entitlements
SET is_enabled = true, limit_value = NULL, updated_at = CURRENT_TIMESTAMP
WHERE feature_code = 'TUTOR_BOOKING';

-- Apply the user's current paid plan only while its billing period is valid;
-- expired or otherwise inactive subscriptions use Basic entitlements.
CREATE OR REPLACE FUNCTION public.consume_feature_usage(p_feature_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_enabled BOOLEAN;
  v_limit INT;
  v_period_start DATE := date_trunc('month', now())::date;
  v_period_end DATE := (date_trunc('month', now()) + interval '1 month - 1 day')::date;
  v_usage INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT pe.is_enabled, pe.limit_value
    INTO v_enabled, v_limit
  FROM public.subscription_plans AS basic
  LEFT JOIN public.user_subscriptions AS us ON us.user_id = v_user_id
    AND us.plan_id <> basic.id
    AND us.status IN ('active', 'trialing', 'non_renewing', 'past_due')
    AND us.current_period_end > CURRENT_TIMESTAMP
  JOIN public.plan_entitlements AS pe ON pe.plan_id = COALESCE(us.plan_id, basic.id)
    AND pe.feature_code = p_feature_code
  WHERE basic.code = 'basic'
  ORDER BY us.current_period_end DESC NULLS LAST
  LIMIT 1;

  IF NOT FOUND OR NOT COALESCE(v_enabled, false) THEN
    RAISE EXCEPTION 'Feature is not available on the current plan' USING ERRCODE = '42501';
  END IF;
  IF v_limit IS NOT NULL AND v_limit < 1 THEN
    RAISE EXCEPTION 'Monthly usage limit reached' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subscription_usage
    (id, user_id, feature_code, period_start, period_end, usage_count, limit_value)
  VALUES
    ('usg_' || v_user_id::text || '_' || p_feature_code || '_' || v_period_start::text,
     v_user_id, p_feature_code, v_period_start, v_period_end, 1, v_limit)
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
    'featureCode', p_feature_code,
    'usageCount', v_usage,
    'limit', v_limit,
    'remaining', CASE WHEN v_limit IS NULL THEN NULL ELSE GREATEST(0, v_limit - v_usage) END,
    'periodStart', v_period_start
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_feature_usage(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_feature_usage(TEXT) TO authenticated;

-- Server-only refund for a reserved NEXA/drill operation that failed before
-- producing a usable result. The caller supplies the exact reservation month.
CREATE OR REPLACE FUNCTION public.release_feature_usage(
  p_user_id UUID,
  p_feature_code TEXT,
  p_period_start DATE
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_released BOOLEAN := false;
BEGIN
  UPDATE public.subscription_usage
  SET usage_count = usage_count - 1, updated_at = CURRENT_TIMESTAMP
  WHERE user_id = p_user_id AND feature_code = p_feature_code
    AND period_start = p_period_start AND usage_count > 0;
  v_released := FOUND;
  RETURN v_released;
END;
$$;

REVOKE ALL ON FUNCTION public.release_feature_usage(UUID, TEXT, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_feature_usage(UUID, TEXT, DATE) TO service_role;
