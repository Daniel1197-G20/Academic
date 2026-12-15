-- Tutors may publish separate total prices for 1, 2, and 3 hour sessions.
-- Keep session_price_kobo as the compatible 1-hour price and snapshot both
-- duration and total price onto every booking.
ALTER TABLE public.tutor_profiles
  ADD COLUMN IF NOT EXISTS session_price_2h_kobo BIGINT
    CHECK (session_price_2h_kobo IS NULL OR session_price_2h_kobo BETWEEN 100000 AND 10000000),
  ADD COLUMN IF NOT EXISTS session_price_3h_kobo BIGINT
    CHECK (session_price_3h_kobo IS NULL OR session_price_3h_kobo BETWEEN 100000 AND 10000000);

ALTER TABLE public.tutor_bookings
  ADD COLUMN IF NOT EXISTS session_duration_hours SMALLINT NOT NULL DEFAULT 1
    CHECK (session_duration_hours IN (1, 2, 3));

GRANT SELECT (session_duration_hours) ON public.tutor_bookings TO authenticated;

CREATE OR REPLACE FUNCTION public.set_tutor_session_prices(
  p_price_1h_kobo BIGINT, p_price_2h_kobo BIGINT, p_price_3h_kobo BIGINT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_tutor_id UUID := auth.uid();
BEGIN
  IF v_tutor_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF NOT public.is_tutor(v_tutor_id) THEN RAISE EXCEPTION 'Only approved tutors can set session prices.'; END IF;
  IF p_price_1h_kobo IS NULL OR p_price_1h_kobo NOT BETWEEN 100000 AND 10000000
    OR p_price_2h_kobo IS NULL OR p_price_2h_kobo NOT BETWEEN 100000 AND 10000000
    OR p_price_3h_kobo IS NULL OR p_price_3h_kobo NOT BETWEEN 100000 AND 10000000 THEN
    RAISE EXCEPTION 'Each session price must be between ₦1,000 and ₦100,000.';
  END IF;

  UPDATE public.tutor_profiles
  SET session_price_kobo = p_price_1h_kobo,
      session_price_2h_kobo = p_price_2h_kobo,
      session_price_3h_kobo = p_price_3h_kobo,
      updated_at = now()
  WHERE id = v_tutor_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tutor profile not found.'; END IF;

  RETURN jsonb_build_object(
    'success', true,
    'session_price_kobo', p_price_1h_kobo,
    'session_price_2h_kobo', p_price_2h_kobo,
    'session_price_3h_kobo', p_price_3h_kobo
  );
END; $$;
REVOKE EXECUTE ON FUNCTION public.set_tutor_session_prices(BIGINT, BIGINT, BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tutor_session_prices(BIGINT, BIGINT, BIGINT) TO authenticated;

CREATE OR REPLACE FUNCTION public.initialize_booking_payment(
  p_tutor_id UUID,
  p_subject TEXT,
  p_slot_time TEXT,
  p_duration_hours INTEGER,
  p_mode TEXT DEFAULT 'virtual',
  p_notes TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_student_id UUID := auth.uid();
  v_tutor RECORD;
  v_split RECORD;
  v_booking RECORD;
  v_start TIMESTAMPTZ;
  v_local_start TIMESTAMP;
  v_price BIGINT;
  v_booking_id TEXT;
  v_payment_ref TEXT;
BEGIN
  IF v_student_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF p_tutor_id IS NULL OR v_student_id = p_tutor_id THEN RAISE EXCEPTION 'You cannot book a session with yourself.'; END IF;
  IF p_duration_hours IS NULL OR p_duration_hours NOT IN (1, 2, 3) THEN RAISE EXCEPTION 'Choose a 1, 2, or 3 hour session.'; END IF;
  IF p_mode NOT IN ('virtual', 'physical') THEN RAISE EXCEPTION 'Invalid session mode.'; END IF;
  IF p_subject IS NULL OR trim(p_subject) = '' THEN RAISE EXCEPTION 'Subject is required.'; END IF;
  IF p_slot_time IS NULL OR trim(p_slot_time) = '' THEN RAISE EXCEPTION 'Session time is required.'; END IF;
  BEGIN v_start := p_slot_time::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Invalid session date and time.'; END;
  IF v_start <= now() THEN RAISE EXCEPTION 'Choose a future date and time.'; END IF;
  v_local_start := v_start AT TIME ZONE 'Africa/Lagos';

  -- Serialize a tutor's booking attempts so overlapping ranges cannot race.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tutor_id::text, 0));

  SELECT tp.id, tp.session_price_kobo, tp.session_price_2h_kobo,
    tp.session_price_3h_kobo, tp.is_active, tp.is_verified, tp.is_visible
  INTO v_tutor
  FROM public.tutor_profiles tp
  WHERE tp.id = p_tutor_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tutor not found.'; END IF;
  IF NOT (v_tutor.is_active AND v_tutor.is_verified AND v_tutor.is_visible) THEN RAISE EXCEPTION 'This tutor is not currently available for bookings.'; END IF;

  v_price := CASE p_duration_hours
    WHEN 1 THEN v_tutor.session_price_kobo
    WHEN 2 THEN v_tutor.session_price_2h_kobo
    WHEN 3 THEN v_tutor.session_price_3h_kobo
  END;
  IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'This tutor has not set a price for that session length.'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.tutor_subjects ts JOIN public.subjects s ON s.id = ts.subject_id
    WHERE ts.tutor_id = p_tutor_id AND lower(trim(s.name)) = lower(trim(p_subject))
  ) THEN RAISE EXCEPTION 'Choose a subject this tutor offers.'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.tutor_availability a
    WHERE a.tutor_id = p_tutor_id AND a.is_active
      AND a.day_of_week = extract(dow FROM v_local_start)::int
      AND v_local_start::time >= a.start_time
      AND v_local_start + make_interval(hours => p_duration_hours) <= v_local_start::date + a.end_time
  ) THEN RAISE EXCEPTION 'The full session must fit inside the tutor’s published availability.'; END IF;

  SELECT * INTO v_booking FROM public.tutor_bookings b
  WHERE b.student_id = v_student_id AND b.tutor_id = p_tutor_id
    AND b.subject = trim(p_subject) AND b.scheduled_at = v_start
    AND b.session_duration_hours = p_duration_hours AND b.status = 'pending'
  ORDER BY b.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('success', true, 'booking_id', v_booking.id,
      'student_id', v_booking.student_id, 'tutor_id', v_booking.tutor_id,
      'subject', v_booking.subject, 'slot_time', v_booking.slot_time,
      'duration_hours', v_booking.session_duration_hours,
      'status', v_booking.status, 'mode', v_booking.mode, 'notes', v_booking.notes,
      'created_at', v_booking.created_at, 'updated_at', v_booking.updated_at,
      'gross_amount_kobo', v_booking.session_price_kobo, 'currency', v_booking.currency);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.tutor_bookings b
    WHERE b.tutor_id = p_tutor_id AND b.status IN ('pending', 'confirmed')
      AND b.scheduled_at < v_start + make_interval(hours => p_duration_hours)
      AND b.scheduled_at + make_interval(hours => b.session_duration_hours) > v_start
  ) THEN RAISE EXCEPTION 'This time overlaps another tutoring session.'; END IF;

  SELECT * INTO v_split FROM public.calculate_session_split(v_price);
  v_booking_id := 'bk_' || substr(md5(random()::text || clock_timestamp()::text), 1, 16);
  v_payment_ref := 'STU_' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 20));
  INSERT INTO public.tutor_bookings (
    id, student_id, tutor_id, subject, slot_time, status, notes, mode,
    session_price_kobo, session_duration_hours, platform_commission_percentage,
    platform_commission_amount_kobo, tutor_earning_amount_kobo, currency,
    payment_reference, payment_status
  ) VALUES (
    v_booking_id, v_student_id, p_tutor_id, trim(p_subject), v_start::text,
    'pending', p_notes, p_mode, v_split.gross_amount_kobo, p_duration_hours,
    v_split.commission_percentage, v_split.commission_amount_kobo,
    v_split.tutor_amount_kobo, 'NGN', v_payment_ref, 'pending'
  ) RETURNING * INTO v_booking;

  INSERT INTO public.tutor_session_ledger (
    booking_id, student_id, tutor_id, gross_amount_kobo,
    platform_commission_percentage, platform_commission_amount_kobo,
    tutor_amount_kobo, currency, payment_reference, earning_status
  ) VALUES (
    v_booking_id, v_student_id, p_tutor_id, v_split.gross_amount_kobo,
    v_split.commission_percentage, v_split.commission_amount_kobo,
    v_split.tutor_amount_kobo, 'NGN', v_payment_ref, 'pending'
  );

  RETURN jsonb_build_object('success', true, 'booking_id', v_booking.id,
    'student_id', v_booking.student_id, 'tutor_id', v_booking.tutor_id,
    'subject', v_booking.subject, 'slot_time', v_booking.slot_time,
    'duration_hours', v_booking.session_duration_hours,
    'status', v_booking.status, 'mode', v_booking.mode, 'notes', v_booking.notes,
    'created_at', v_booking.created_at, 'updated_at', v_booking.updated_at,
    'gross_amount_kobo', v_booking.session_price_kobo, 'currency', v_booking.currency);
END; $$;
REVOKE EXECUTE ON FUNCTION public.initialize_booking_payment(UUID, TEXT, TEXT, INTEGER, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.initialize_booking_payment(UUID, TEXT, TEXT, INTEGER, TEXT, TEXT) TO authenticated;

-- Existing clients still create a valid one-hour booking through the same
-- overlap and availability checks.
CREATE OR REPLACE FUNCTION public.initialize_booking_payment(
  p_tutor_id UUID, p_subject TEXT, p_slot_time TEXT,
  p_mode TEXT DEFAULT 'virtual', p_notes TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public.initialize_booking_payment(p_tutor_id, p_subject, p_slot_time, 1, p_mode, p_notes);
$$;
