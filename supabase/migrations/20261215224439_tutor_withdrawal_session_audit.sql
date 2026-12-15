-- Snapshot the paid session-time audit when a tutor requests a withdrawal.
-- Session duration is measured from the persisted start to completion events.

CREATE OR REPLACE FUNCTION public.request_tutor_withdrawal(p_amount_kobo BIGINT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  tutor UUID := auth.uid();
  payout RECORD;
  available BIGINT;
  reserved BIGINT;
  wid TEXT := 'wd_' || substr(md5(random()::text || clock_timestamp()::text), 1, 16);
  session_audit JSONB;
  audit_passed BOOLEAN;
  audit_count INTEGER;
  tutor_name TEXT;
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

  SELECT
    jsonb_agg(a.audit_row ORDER BY a.booking_id),
    COALESCE(bool_and(a.passed), false),
    count(*)::INTEGER
  INTO session_audit, audit_passed, audit_count
  FROM (
    SELECT
      b.id AS booking_id,
      CASE
        WHEN b.session_started_at IS NULL OR b.session_completed_at IS NULL THEN 'missing_session_timestamps'
        WHEN b.session_completed_at <= b.session_started_at THEN 'invalid_session_timestamps'
        WHEN b.session_completed_at - b.session_started_at <= make_interval(hours => COALESCE(b.session_duration_hours, 1)) THEN 'within_paid_duration'
        ELSE 'exceeded_paid_duration'
      END AS audit_status,
      (
        b.session_started_at IS NOT NULL
        AND b.session_completed_at IS NOT NULL
        AND b.session_completed_at > b.session_started_at
        AND b.session_completed_at - b.session_started_at <= make_interval(hours => COALESCE(b.session_duration_hours, 1))
      ) AS passed,
      jsonb_build_object(
        'booking_id', b.id,
        'subject', b.subject,
        'scheduled_at', b.scheduled_at,
        'paid_duration_hours', COALESCE(b.session_duration_hours, 1),
        'session_started_at', b.session_started_at,
        'session_completed_at', b.session_completed_at,
        'recorded_elapsed_seconds', CASE
          WHEN b.session_started_at IS NOT NULL AND b.session_completed_at IS NOT NULL
            THEN GREATEST(0, floor(extract(epoch FROM (b.session_completed_at - b.session_started_at)))::BIGINT)
          ELSE NULL
        END,
        'audit_status', CASE
          WHEN b.session_started_at IS NULL OR b.session_completed_at IS NULL THEN 'missing_session_timestamps'
          WHEN b.session_completed_at <= b.session_started_at THEN 'invalid_session_timestamps'
          WHEN b.session_completed_at - b.session_started_at <= make_interval(hours => COALESCE(b.session_duration_hours, 1)) THEN 'within_paid_duration'
          ELSE 'exceeded_paid_duration'
        END
      ) AS audit_row
    FROM public.tutor_session_ledger l
    JOIN public.tutor_bookings b ON b.id = l.booking_id
    WHERE l.withdrawal_id = wid AND l.tutor_id = tutor
  ) a;

  IF audit_count = 0 THEN RAISE EXCEPTION 'No session earnings are attached to this withdrawal.'; END IF;
  SELECT full_name INTO tutor_name FROM public.profiles WHERE id = tutor;

  INSERT INTO public.admin_audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    tutor, 'WITHDRAWAL_REQUESTED', 'tutor_withdrawal', wid,
    jsonb_build_object(
      'tutor_id', tutor,
      'tutor_name', tutor_name,
      'amount_kobo', p_amount_kobo,
      'session_count', audit_count,
      'session_audit', session_audit,
      'audit_passed', audit_passed,
      'audit_basis', 'recorded session_started_at to session_completed_at compared with paid session_duration_hours'
    )
  );

  INSERT INTO public.notifications (user_id, event_key, category, title, message, action_path)
  SELECT admin.id,
    'admin:tutor-withdrawal:' || wid,
    'payment',
    'Tutor withdrawal request received',
    COALESCE(tutor_name, 'A tutor') || ' requested ' || to_char(p_amount_kobo::numeric / 100, 'FM999,999,999,990.00') ||
      ' NGN across ' || audit_count || ' session' || CASE WHEN audit_count = 1 THEN '' ELSE 's' END ||
      '. Session time audit ' || CASE WHEN audit_passed THEN 'passed' ELSE 'needs review' END || '.',
    '/payments'
  FROM public.profiles admin WHERE admin.role = 'admin'
  ON CONFLICT (user_id, event_key) DO NOTHING;

  RETURN jsonb_build_object(
    'success', true,
    'withdrawal_id', wid,
    'amount_kobo', p_amount_kobo,
    'status', 'requested',
    'session_count', audit_count,
    'audit_passed', audit_passed
  );
END; $$;
REVOKE EXECUTE ON FUNCTION public.request_tutor_withdrawal(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_tutor_withdrawal(BIGINT) TO authenticated;

-- Preserve reviewability of requests that were already pending when this ships.
-- Older withdrawal requests may predate withdrawal_id on ledger rows. Attach
-- them only when the tutor's reserved ledger total exactly matches the request.
WITH ranked_reserved AS (
  SELECT
    w.id AS withdrawal_id,
    l.id AS ledger_id,
    w.amount_kobo,
    sum(l.tutor_amount_kobo) OVER (PARTITION BY w.id ORDER BY l.created_at, l.id) AS running_total,
    sum(l.tutor_amount_kobo) OVER (PARTITION BY w.id) AS reserved_total
  FROM public.tutor_withdrawals w
  JOIN public.tutor_session_ledger l ON l.tutor_id = w.tutor_id
  WHERE w.status = 'requested'
    AND l.earning_status = 'withdrawal_requested'
    AND l.withdrawal_id IS NULL
    AND (SELECT count(*) FROM public.tutor_withdrawals active
      WHERE active.tutor_id = w.tutor_id AND active.status IN ('requested', 'admin_approved', 'processing')) = 1
), attachable AS (
  SELECT withdrawal_id, ledger_id
  FROM ranked_reserved
  WHERE reserved_total = amount_kobo AND running_total <= amount_kobo
)
UPDATE public.tutor_session_ledger l
SET withdrawal_id = a.withdrawal_id
FROM attachable a
WHERE l.id = a.ledger_id;

INSERT INTO public.admin_audit_logs (actor_id, action, target_type, target_id, metadata)
SELECT
  w.tutor_id,
  'WITHDRAWAL_REQUESTED',
  'tutor_withdrawal',
  w.id,
  jsonb_build_object(
    'tutor_id', w.tutor_id,
    'tutor_name', p.full_name,
    'amount_kobo', w.amount_kobo,
    'session_count', audit.session_count,
    'session_audit', audit.session_audit,
    'audit_passed', audit.audit_passed,
    'audit_basis', 'recorded session_started_at to session_completed_at compared with paid session_duration_hours',
    'backfilled', true
  )
FROM public.tutor_withdrawals w
JOIN public.profiles p ON p.id = w.tutor_id
CROSS JOIN LATERAL (
  SELECT
    jsonb_agg(row_data.audit_row ORDER BY row_data.booking_id) AS session_audit,
    count(*)::INTEGER AS session_count,
    COALESCE(bool_and(row_data.passed), false) AS audit_passed
  FROM (
    SELECT b.id AS booking_id,
      (
        b.session_started_at IS NOT NULL
        AND b.session_completed_at IS NOT NULL
        AND b.session_completed_at > b.session_started_at
        AND b.session_completed_at - b.session_started_at <= make_interval(hours => COALESCE(b.session_duration_hours, 1))
      ) AS passed,
      jsonb_build_object(
        'booking_id', b.id,
        'subject', b.subject,
        'scheduled_at', b.scheduled_at,
        'paid_duration_hours', COALESCE(b.session_duration_hours, 1),
        'session_started_at', b.session_started_at,
        'session_completed_at', b.session_completed_at,
        'recorded_elapsed_seconds', CASE
          WHEN b.session_started_at IS NOT NULL AND b.session_completed_at IS NOT NULL
            THEN GREATEST(0, floor(extract(epoch FROM (b.session_completed_at - b.session_started_at)))::BIGINT)
          ELSE NULL
        END,
        'audit_status', CASE
          WHEN b.session_started_at IS NULL OR b.session_completed_at IS NULL THEN 'missing_session_timestamps'
          WHEN b.session_completed_at <= b.session_started_at THEN 'invalid_session_timestamps'
          WHEN b.session_completed_at - b.session_started_at <= make_interval(hours => COALESCE(b.session_duration_hours, 1)) THEN 'within_paid_duration'
          ELSE 'exceeded_paid_duration'
        END
      ) AS audit_row
    FROM public.tutor_session_ledger l
    JOIN public.tutor_bookings b ON b.id = l.booking_id
    WHERE l.withdrawal_id = w.id AND l.tutor_id = w.tutor_id
  ) row_data
) audit
WHERE w.status = 'requested' AND audit.session_count > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.admin_audit_logs old_log
    WHERE old_log.action = 'WITHDRAWAL_REQUESTED'
      AND old_log.target_type = 'tutor_withdrawal'
      AND old_log.target_id = w.id
  );

CREATE OR REPLACE FUNCTION public.admin_approve_withdrawal(
  p_withdrawal_id TEXT,
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  admin_id UUID := auth.uid();
  withdrawal RECORD;
  audit_metadata JSONB;
BEGIN
  IF admin_id IS NULL OR NOT public.is_admin(admin_id) THEN
    RAISE EXCEPTION 'Forbidden: Administrator authorization required.';
  END IF;

  SELECT * INTO withdrawal FROM public.tutor_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found.'; END IF;
  IF withdrawal.status <> 'requested' THEN
    RAISE EXCEPTION 'Withdrawal is not in requested status (current: %).', withdrawal.status;
  END IF;

  SELECT metadata INTO audit_metadata
  FROM public.admin_audit_logs
  WHERE action = 'WITHDRAWAL_REQUESTED'
    AND target_type = 'tutor_withdrawal'
    AND target_id = p_withdrawal_id
  ORDER BY created_at DESC LIMIT 1;
  IF audit_metadata IS NULL OR audit_metadata->>'audit_passed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Withdrawal cannot be approved: the session time audit is missing or requires review.';
  END IF;

  UPDATE public.tutor_withdrawals SET status = 'admin_approved', approved_by = admin_id,
    approved_at = now(), updated_at = now() WHERE id = p_withdrawal_id;
  INSERT INTO public.admin_audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (admin_id, 'WITHDRAWAL_APPROVED', 'tutor_withdrawal', p_withdrawal_id,
    jsonb_build_object(
      'tutor_id', withdrawal.tutor_id,
      'amount_kobo', withdrawal.amount_kobo,
      'notes', p_admin_notes,
      'session_audit_passed', true,
      'session_count', audit_metadata->'session_count'
    ));

  RETURN jsonb_build_object('success', true, 'withdrawal_id', p_withdrawal_id,
    'status', 'admin_approved', 'tutor_id', withdrawal.tutor_id,
    'amount_kobo', withdrawal.amount_kobo, 'session_audit_passed', true);
END; $$;
REVOKE EXECUTE ON FUNCTION public.admin_approve_withdrawal(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_withdrawal(TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reject_withdrawal(
  p_withdrawal_id TEXT,
  p_reason TEXT
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  admin_id UUID := auth.uid();
  withdrawal RECORD;
  rejection_reason TEXT := NULLIF(btrim(p_reason), '');
BEGIN
  IF admin_id IS NULL OR NOT public.is_admin(admin_id) THEN
    RAISE EXCEPTION 'Forbidden: Administrator authorization required.';
  END IF;
  IF rejection_reason IS NULL OR length(rejection_reason) > 1000 THEN
    RAISE EXCEPTION 'A rejection reason of 1 to 1000 characters is required.';
  END IF;

  SELECT * INTO withdrawal FROM public.tutor_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal not found.'; END IF;
  IF withdrawal.status <> 'requested' THEN
    RAISE EXCEPTION 'Only requested withdrawals can be rejected.';
  END IF;

  UPDATE public.tutor_withdrawals
  SET status = 'failed', failure_reason = rejection_reason, updated_at = now()
  WHERE id = p_withdrawal_id;
  UPDATE public.tutor_session_ledger
  SET earning_status = 'available', withdrawal_id = NULL, updated_at = now()
  WHERE withdrawal_id = p_withdrawal_id AND earning_status = 'withdrawal_requested';

  INSERT INTO public.admin_audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (admin_id, 'WITHDRAWAL_REJECTED', 'tutor_withdrawal', p_withdrawal_id,
    jsonb_build_object('tutor_id', withdrawal.tutor_id, 'amount_kobo', withdrawal.amount_kobo,
      'reason', rejection_reason, 'reserved_earnings_released', true));
  INSERT INTO public.notifications (user_id, event_key, category, title, message, action_path)
  VALUES (withdrawal.tutor_id, 'tutor:withdrawal-rejected:' || p_withdrawal_id, 'payment',
    'Withdrawal request needs attention',
    'Your withdrawal request was not approved. ' || rejection_reason || ' The reserved session earnings are available in your wallet again.',
    '/tutor/dashboard');

  RETURN jsonb_build_object('success', true, 'withdrawal_id', p_withdrawal_id,
    'status', 'failed', 'reserved_earnings_released', true);
END; $$;
REVOKE EXECUTE ON FUNCTION public.admin_reject_withdrawal(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_withdrawal(TEXT, TEXT) TO authenticated;
