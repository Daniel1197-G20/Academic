-- A failed renewal must not remove features that are paid through the current
-- billing period. The period end remains the hard entitlement boundary.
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
  FROM public.user_subscriptions us
  JOIN public.plan_entitlements pe ON pe.plan_id = us.plan_id
  WHERE us.user_id = v_user_id
    AND us.status IN ('active', 'trialing', 'non_renewing', 'past_due')
    AND us.current_period_end > now()
    AND pe.feature_code = p_feature_code
  ORDER BY us.current_period_end DESC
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
        updated_at = now()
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
    'remaining', CASE WHEN v_limit IS NULL THEN NULL ELSE GREATEST(0, v_limit - v_usage) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_feature_usage(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_feature_usage(TEXT) TO authenticated;
