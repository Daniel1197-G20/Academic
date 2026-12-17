-- Accepted bookings consume quota in the month they are accepted. Pending
-- requests are excluded; a later cancellation does not refund an acceptance.
ALTER TABLE public.tutor_bookings
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;

UPDATE public.tutor_bookings
SET accepted_at = updated_at
WHERE accepted_at IS NULL AND status IN ('confirmed', 'completed');

CREATE OR REPLACE FUNCTION public.stamp_tutor_booking_acceptance()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('confirmed', 'completed') AND (TG_OP = 'INSERT' OR OLD.status = 'pending') THEN
    NEW.accepted_at := COALESCE(NEW.accepted_at, CURRENT_TIMESTAMP);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_tutor_booking_acceptance ON public.tutor_bookings;
CREATE TRIGGER trg_stamp_tutor_booking_acceptance
  BEFORE INSERT OR UPDATE OF status ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.stamp_tutor_booking_acceptance();
REVOKE EXECUTE ON FUNCTION public.stamp_tutor_booking_acceptance() FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_tutor_bookings_student_acceptance_month
  ON public.tutor_bookings (student_id, accepted_at)
  WHERE accepted_at IS NOT NULL;

UPDATE public.subscription_plans
SET description = CASE code
  WHEN 'basic' THEN 'Free academic tools with monthly NEXA AI, assessment drill, and tutor booking allowances.'
  WHEN 'student' THEN 'Expanded monthly study allowances, advanced assessment access, and private study groups.'
  WHEN 'pro' THEN 'Advanced academic tools with higher monthly study allowances and video tutoring.'
  WHEN 'premium' THEN 'Unlimited NEXA AI, assessment drills, and tutor bookings with priority support.'
  ELSE description
END,
updated_at = CURRENT_TIMESTAMP
WHERE code IN ('basic', 'student', 'pro', 'premium');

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
  v_month_start TIMESTAMPTZ := date_trunc('month', CURRENT_TIMESTAMP);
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
    -- Serialize acceptances for one student across distinct pending bookings.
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
      AND accepted_at >= v_month_start
      AND accepted_at < v_month_start + interval '1 month';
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

-- Keep the database's own default plan catalog in sync for fresh app DBs.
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
SET is_enabled = EXCLUDED.is_enabled, limit_value = EXCLUDED.limit_value,
    updated_at = CURRENT_TIMESTAMP;
