-- Separate tutor booking, payment, session completion, and payout accounting.
-- Existing records are preserved; new payment attempts are server-only.

ALTER TABLE public.tutor_bookings
  ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS session_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS session_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_reminder_sent_at TIMESTAMPTZ;

-- New clients submit ISO timestamps with an explicit timezone. Existing
-- datetime strings are interpreted by PostgreSQL using the database timezone.
UPDATE public.tutor_bookings
SET scheduled_at = slot_time::timestamptz
WHERE scheduled_at IS NULL
  AND slot_time ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$';

CREATE OR REPLACE FUNCTION public.set_tutor_booking_schedule()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.slot_time ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$' THEN
    NEW.scheduled_at := NEW.slot_time::timestamptz;
  ELSE
    NEW.scheduled_at := NULL;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_set_tutor_booking_schedule ON public.tutor_bookings;
CREATE TRIGGER trg_set_tutor_booking_schedule
  BEFORE INSERT OR UPDATE OF slot_time ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.set_tutor_booking_schedule();
REVOKE EXECUTE ON FUNCTION public.set_tutor_booking_schedule() FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_tutor_bookings_scheduled_unpaid
  ON public.tutor_bookings(scheduled_at)
  WHERE payment_status <> 'paid' AND status = 'confirmed';

CREATE OR REPLACE FUNCTION public.notify_tutor_booking_request()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.create_notification(NEW.tutor_id, 'booking:request:' || NEW.id, 'booking',
    'New tutoring request', 'A student requested a session for ' || left(NEW.subject, 100) || '.', '/tutor-dashboard');
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_notify_tutor_booking_request ON public.tutor_bookings;
CREATE TRIGGER trg_notify_tutor_booking_request AFTER INSERT ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.notify_tutor_booking_request();
REVOKE EXECUTE ON FUNCTION public.notify_tutor_booking_request() FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.tutor_payment_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES public.tutor_bookings(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reference TEXT NOT NULL UNIQUE,
  amount_kobo BIGINT NOT NULL CHECK (amount_kobo > 0),
  currency TEXT NOT NULL CHECK (currency = 'NGN'),
  status TEXT NOT NULL DEFAULT 'initialized'
    CHECK (status IN ('initialized', 'success', 'failed', 'abandoned')),
  paystack_transaction_id TEXT UNIQUE,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.tutor_payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_payment_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tutor_payment_attempts TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.tutor_payment_attempts_id_seq TO service_role;
CREATE INDEX IF NOT EXISTS idx_tutor_payment_attempts_booking
  ON public.tutor_payment_attempts(booking_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tutor_payment_attempts_one_open_booking
  ON public.tutor_payment_attempts(booking_id) WHERE status = 'initialized';

CREATE TABLE IF NOT EXISTS public.tutor_paystack_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  processed BOOLEAN NOT NULL DEFAULT false,
  processing_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
ALTER TABLE public.tutor_paystack_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_paystack_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tutor_paystack_webhook_events TO service_role;

ALTER TABLE public.tutor_session_ledger
  ADD COLUMN IF NOT EXISTS withdrawal_id TEXT REFERENCES public.tutor_withdrawals(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_tutor_session_ledger_withdrawal
  ON public.tutor_session_ledger(withdrawal_id) WHERE withdrawal_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.claim_tutor_withdrawal_for_transfer(
  p_withdrawal_id TEXT, p_transfer_reference TEXT
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE changed_id TEXT; changed_count INTEGER;
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'Payout claim is server-only.' USING ERRCODE = '42501'; END IF;
  UPDATE public.tutor_withdrawals
    SET status = 'processing', paystack_transfer_reference = p_transfer_reference, updated_at = now()
    WHERE id = p_withdrawal_id AND status = 'admin_approved'
    RETURNING id INTO changed_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false); END IF;
  UPDATE public.tutor_session_ledger SET earning_status = 'processing', updated_at = now()
    WHERE withdrawal_id = p_withdrawal_id AND earning_status = 'withdrawal_requested';
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  IF changed_count = 0 THEN RAISE EXCEPTION 'No requested earnings are attached to this withdrawal.'; END IF;
  RETURN jsonb_build_object('success', true, 'withdrawal_id', changed_id);
END; $$;
REVOKE EXECUTE ON FUNCTION public.claim_tutor_withdrawal_for_transfer(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_tutor_withdrawal_for_transfer(TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.finalize_tutor_withdrawal(
  p_transfer_reference TEXT, p_final_status TEXT, p_failure_reason TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE w RECORD; changed_count INTEGER;
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'Payout finalization is server-only.' USING ERRCODE = '42501'; END IF;
  IF p_final_status NOT IN ('paid', 'failed', 'reversed') THEN RAISE EXCEPTION 'Invalid payout status.'; END IF;
  SELECT id, status INTO w FROM public.tutor_withdrawals
    WHERE paystack_transfer_reference = p_transfer_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('handled', false); END IF;
  IF w.status IN ('paid', 'failed', 'reversed') THEN
    RETURN jsonb_build_object('handled', true, 'idempotent', true, 'withdrawal_id', w.id);
  END IF;
  IF w.status <> 'processing' THEN RAISE EXCEPTION 'Withdrawal is not processing.'; END IF;
  UPDATE public.tutor_withdrawals SET status = p_final_status,
    failure_reason = CASE WHEN p_final_status = 'paid' THEN NULL ELSE COALESCE(p_failure_reason, 'Transfer failed') END,
    completed_at = CASE WHEN p_final_status = 'paid' THEN now() ELSE completed_at END,
    updated_at = now() WHERE id = w.id;
  UPDATE public.tutor_session_ledger SET
    earning_status = CASE WHEN p_final_status = 'paid' THEN 'paid' ELSE 'available' END,
    updated_at = now()
    WHERE withdrawal_id = w.id AND earning_status = 'processing';
  GET DIAGNOSTICS changed_count = ROW_COUNT;
  IF changed_count = 0 THEN RAISE EXCEPTION 'No processing earnings are attached to this withdrawal.'; END IF;
  RETURN jsonb_build_object('handled', true, 'idempotent', false, 'withdrawal_id', w.id, 'status', p_final_status);
END; $$;
REVOKE EXECUTE ON FUNCTION public.finalize_tutor_withdrawal(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_tutor_withdrawal(TEXT, TEXT, TEXT) TO service_role;

-- A payment confirmation can only be made by the backend service role, and
-- locks the booking so callback/webhook races produce one state transition.
CREATE OR REPLACE FUNCTION public.confirm_session_payment(
  p_booking_id TEXT,
  p_paystack_transaction_id TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b RECORD; existing_tx TEXT;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Payment confirmation is server-only.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.tutor_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found.'; END IF;
  IF b.status = 'cancelled' OR b.payment_status IN ('refunded', 'reversed') THEN
    RAISE EXCEPTION 'Cancelled or reversed bookings cannot be marked paid.';
  END IF;
  IF b.payment_status = 'paid' THEN
    SELECT paystack_transaction_id INTO existing_tx
      FROM public.tutor_session_ledger WHERE booking_id = p_booking_id;
    IF existing_tx IS DISTINCT FROM p_paystack_transaction_id THEN
      RAISE EXCEPTION 'Booking already has a different successful transaction.';
    END IF;
    RETURN jsonb_build_object('success', true, 'idempotent', true, 'status', 'paid', 'booking_id', p_booking_id);
  END IF;
  UPDATE public.tutor_bookings
    SET payment_status = 'paid', status = 'confirmed', updated_at = now()
    WHERE id = p_booking_id;
  UPDATE public.tutor_session_ledger
    SET paystack_transaction_id = p_paystack_transaction_id, updated_at = now()
    WHERE booking_id = p_booking_id;
  RETURN jsonb_build_object('success', true, 'idempotent', false, 'status', 'paid', 'booking_id', p_booking_id);
END; $$;
REVOKE EXECUTE ON FUNCTION public.confirm_session_payment(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_session_payment(TEXT, TEXT) TO service_role;

-- Keep ledger rows attached to the exact withdrawal that reserves them.
CREATE OR REPLACE FUNCTION public.request_tutor_withdrawal(p_amount_kobo BIGINT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  tutor UUID := auth.uid(); payout RECORD; available BIGINT; reserved BIGINT;
  wid TEXT := 'wd_' || substr(md5(random()::text || clock_timestamp()::text), 1, 16);
BEGIN
  IF tutor IS NULL OR NOT public.is_tutor(tutor) THEN RAISE EXCEPTION 'Approved tutor authentication required.'; END IF;
  IF p_amount_kobo IS NULL OR p_amount_kobo < 500000 THEN RAISE EXCEPTION 'Minimum withdrawal is 500000 kobo.'; END IF;
  SELECT * INTO payout FROM public.tutor_payout_profiles
    WHERE tutor_id = tutor AND is_verified FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified payout account required.'; END IF;
  IF EXISTS (SELECT 1 FROM public.tutor_withdrawals WHERE tutor_id = tutor AND status IN ('requested','admin_approved','processing')) THEN
    RAISE EXCEPTION 'A withdrawal is already pending.';
  END IF;
  PERFORM id FROM public.tutor_session_ledger
    WHERE tutor_id = tutor AND earning_status = 'available' FOR UPDATE;
  SELECT COALESCE(sum(tutor_amount_kobo), 0) INTO available
    FROM public.tutor_session_ledger WHERE tutor_id = tutor AND earning_status = 'available';
  IF p_amount_kobo > available THEN RAISE EXCEPTION 'Requested amount exceeds available earnings.'; END IF;
  SELECT COALESCE(sum(tutor_amount_kobo), 0) INTO reserved FROM (
    SELECT tutor_amount_kobo,
      sum(tutor_amount_kobo) OVER (ORDER BY created_at, id) AS running_total
    FROM public.tutor_session_ledger
    WHERE tutor_id = tutor AND earning_status = 'available'
  ) s WHERE running_total <= p_amount_kobo;
  IF reserved <> p_amount_kobo THEN
    RAISE EXCEPTION 'Withdrawal amount must match the value of whole eligible session earnings.';
  END IF;
  INSERT INTO public.tutor_withdrawals (
    id, tutor_id, amount_kobo, currency, bank_code, bank_name, account_number,
    account_name, paystack_recipient_code, status
  ) VALUES (wid, tutor, p_amount_kobo, 'NGN', payout.bank_code, payout.bank_name,
    payout.account_number, payout.account_name, payout.paystack_recipient_code, 'requested');
  WITH ranked AS (
    SELECT id, sum(tutor_amount_kobo) OVER (ORDER BY created_at, id) AS running_total
    FROM public.tutor_session_ledger WHERE tutor_id = tutor AND earning_status = 'available'
  )
  UPDATE public.tutor_session_ledger l SET earning_status = 'withdrawal_requested', withdrawal_id = wid
    FROM ranked r WHERE l.id = r.id AND r.running_total <= p_amount_kobo;
  RETURN jsonb_build_object('success', true, 'withdrawal_id', wid, 'amount_kobo', p_amount_kobo, 'status', 'requested');
END; $$;
REVOKE EXECUTE ON FUNCTION public.request_tutor_withdrawal(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_tutor_withdrawal(BIGINT) TO authenticated;

-- Completion is only valid after the scheduled start time and after the
-- tutor has marked the session started. Payment remains a server-verified gate.
CREATE OR REPLACE FUNCTION public.start_tutor_booking_session(p_booking_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b RECORD; caller UUID := auth.uid();
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  SELECT * INTO b FROM public.tutor_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found.'; END IF;
  IF caller <> b.tutor_id AND NOT public.is_admin(caller) THEN RAISE EXCEPTION 'Tutor authorization required.'; END IF;
  IF b.status <> 'confirmed' OR b.payment_status <> 'paid' THEN RAISE EXCEPTION 'A confirmed, paid booking is required.'; END IF;
  IF b.scheduled_at IS NULL OR now() < b.scheduled_at THEN RAISE EXCEPTION 'The scheduled session time has not arrived.'; END IF;
  IF b.session_completed_at IS NOT NULL THEN RAISE EXCEPTION 'Session is already completed.'; END IF;
  UPDATE public.tutor_bookings SET session_started_at = COALESCE(session_started_at, now()), updated_at = now() WHERE id = p_booking_id;
  RETURN jsonb_build_object('success', true, 'status', 'in_progress', 'booking_id', p_booking_id);
END; $$;
REVOKE EXECUTE ON FUNCTION public.start_tutor_booking_session(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_tutor_booking_session(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_booking_and_release_earning(p_booking_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE caller UUID := auth.uid(); b RECORD; amount BIGINT;
BEGIN
  SELECT * INTO b FROM public.tutor_bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found.'; END IF;
  IF caller IS NULL OR (caller <> b.tutor_id AND NOT public.is_admin(caller)) THEN RAISE EXCEPTION 'Tutor authorization required.'; END IF;
  IF b.payment_status <> 'paid' THEN RAISE EXCEPTION 'Payment must be verified before completion.'; END IF;
  IF b.status = 'cancelled' THEN RAISE EXCEPTION 'Cancelled bookings cannot be completed.'; END IF;
  IF b.session_completed_at IS NOT NULL THEN RETURN jsonb_build_object('success', true, 'idempotent', true, 'status', 'completed'); END IF;
  IF b.session_started_at IS NULL OR b.scheduled_at IS NULL OR now() < b.scheduled_at THEN
    RAISE EXCEPTION 'Session must be started at or after its scheduled time.';
  END IF;
  UPDATE public.tutor_bookings SET status = 'completed', session_completed_at = now(), updated_at = now() WHERE id = p_booking_id;
  UPDATE public.tutor_session_ledger SET earning_status = 'available', updated_at = now()
    WHERE booking_id = p_booking_id AND earning_status = 'pending';
  SELECT tutor_amount_kobo INTO amount FROM public.tutor_session_ledger WHERE booking_id = p_booking_id;
  RETURN jsonb_build_object('success', true, 'booking_id', p_booking_id, 'earning_released_kobo', COALESCE(amount, 0), 'earning_status', 'available');
END; $$;
REVOKE EXECUTE ON FUNCTION public.complete_booking_and_release_earning(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_booking_and_release_earning(TEXT) TO authenticated;

-- Idempotent in-app payment reminders, delivered independently of an open app.
CREATE OR REPLACE FUNCTION public.create_due_tutor_payment_reminders()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE b RECORD; count_sent INTEGER := 0;
BEGIN
  FOR b IN SELECT id, student_id, subject, scheduled_at FROM public.tutor_bookings
    WHERE status = 'confirmed' AND payment_status <> 'paid'
      AND payment_reminder_sent_at IS NULL
      AND scheduled_at > now() AND scheduled_at <= now() + interval '31 minutes'
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM public.create_notification(b.student_id, 'tutor-payment-due:' || b.id,
      'payment', 'Payment due for your tutoring session',
      'Your ' || left(b.subject, 100) || ' session starts soon. Complete payment before the scheduled start.', '/dashboard');
    UPDATE public.tutor_bookings SET payment_reminder_sent_at = now() WHERE id = b.id;
    count_sent := count_sent + 1;
  END LOOP;
  RETURN count_sent;
END; $$;
REVOKE EXECUTE ON FUNCTION public.create_due_tutor_payment_reminders() FROM PUBLIC, anon, authenticated, service_role;

DO $$ BEGIN
  PERFORM cron.schedule('studora-tutor-payment-reminders', '* * * * *',
    'SELECT public.create_due_tutor_payment_reminders();');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
