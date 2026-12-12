CREATE OR REPLACE FUNCTION public.student_cancel_tutor_booking(p_booking_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_student_id UUID := auth.uid();
  v_booking RECORD;
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT id, student_id, tutor_id, subject, status, payment_status, scheduled_at
  INTO v_booking
  FROM public.tutor_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found or you are not authorized to cancel it.';
  END IF;
  IF v_booking.student_id <> v_student_id THEN
    RAISE EXCEPTION 'Booking not found or you are not authorized to cancel it.';
  END IF;
  IF v_booking.status = 'cancelled' THEN
    RETURN jsonb_build_object('success', true, 'idempotent', true, 'status', 'cancelled');
  END IF;
  IF v_booking.status NOT IN ('pending', 'confirmed') THEN
    RAISE EXCEPTION 'This booking can no longer be cancelled.';
  END IF;
  IF v_booking.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Paid bookings cannot be cancelled here. Contact support for help.';
  END IF;
  IF v_booking.scheduled_at IS NULL OR v_booking.scheduled_at <= now() THEN
    RAISE EXCEPTION 'A booking can only be cancelled before its scheduled start.';
  END IF;

  UPDATE public.tutor_bookings
  SET status = 'cancelled', updated_at = now()
  WHERE id = p_booking_id;

  PERFORM public.create_notification(
    v_booking.tutor_id,
    'booking:cancelled-by-student:' || p_booking_id,
    'booking',
    'Student cancelled a tutoring session',
    'The student cancelled their ' || left(v_booking.subject, 100) || ' booking.',
    '/tutor-dashboard'
  );

  RETURN jsonb_build_object('success', true, 'booking_id', p_booking_id, 'status', 'cancelled');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.student_cancel_tutor_booking(TEXT)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.student_cancel_tutor_booking(TEXT) TO authenticated;
