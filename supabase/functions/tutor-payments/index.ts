import { createClient } from 'npm:@supabase/supabase-js@2';
import { withSentry } from '../_shared/sentry.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

function adminClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  if (!url || !secretKeys.default) throw Object.assign(new Error('Payment service is not configured.'), { status: 503 });
  return createClient(url, secretKeys.default, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function paystack(path: string, method: 'GET' | 'POST', body?: unknown) {
  const secret = Deno.env.get('PAYSTACK_SECRET_KEY');
  if (!secret) throw Object.assign(new Error('Paystack is not configured.'), { status: 503 });
  const response = await fetch(`https://api.paystack.co${path}`, {
    method,
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.status === false) {
    throw Object.assign(new Error(result.message || 'Paystack request failed.'), { status: 502 });
  }
  return result.data;
}

function checkoutUrl(value: unknown) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'checkout.paystack.com';
  } catch {
    return false;
  }
}

async function confirmPayment(admin: ReturnType<typeof adminClient>, reference: string, studentId: string) {
  if (!/^STU_[A-Z0-9_-]{6,100}$/i.test(reference)) {
    throw Object.assign(new Error('Invalid tutor payment reference.'), { status: 400 });
  }

  const { data: attempt, error: attemptError } = await admin.from('tutor_payment_attempts')
    .select('booking_id, student_id, amount_kobo, currency, status, paystack_transaction_id')
    .eq('reference', reference).maybeSingle();
  if (attemptError) throw Object.assign(new Error('Unable to load payment attempt.'), { status: 503 });
  if (!attempt || attempt.student_id !== studentId) {
    throw Object.assign(new Error('Payment attempt not found for this account.'), { status: 404 });
  }

  const { data: booking, error: bookingError } = await admin.from('tutor_bookings')
    .select('id, student_id, tutor_id, subject, status, payment_status, session_price_kobo, currency')
    .eq('id', attempt.booking_id).maybeSingle();
  if (bookingError) throw Object.assign(new Error('Unable to load booking.'), { status: 503 });
  if (!booking || booking.student_id !== studentId) {
    throw Object.assign(new Error('Booking not found for this account.'), { status: 404 });
  }
  if (booking.payment_status === 'paid' && attempt.status === 'success') {
    return { success: true, status: 'paid', bookingId: booking.id, idempotent: true };
  }
  if (booking.status !== 'confirmed' || ['refunded', 'reversed'].includes(booking.payment_status)) {
    throw Object.assign(new Error('This booking is not eligible for payment.'), { status: 409 });
  }
  if (Number(attempt.amount_kobo) !== Number(booking.session_price_kobo) ||
      String(attempt.currency).toUpperCase() !== String(booking.currency).toUpperCase()) {
    throw Object.assign(new Error('Payment attempt does not match the booking price.'), { status: 409 });
  }

  const transaction = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`, 'GET');
  if (transaction?.reference !== reference || transaction?.status !== 'success') {
    if (['failed', 'abandoned'].includes(transaction?.status)) {
      const { error: attemptUpdateError } = await admin.from('tutor_payment_attempts').update({ status: transaction.status, updated_at: new Date().toISOString() })
        .eq('reference', reference).eq('status', 'initialized');
      const { error: bookingUpdateError } = await admin.from('tutor_bookings').update({ payment_status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', booking.id).neq('payment_status', 'paid');
      if (attemptUpdateError || bookingUpdateError) throw Object.assign(new Error('Unable to synchronize failed payment status.'), { status: 503 });
    }
    throw Object.assign(new Error(`Payment is not complete yet (${transaction?.status || 'unknown'}).`), { status: 402 });
  }
  if (transaction.metadata?.type !== 'tutor_session' || transaction.metadata?.booking_id !== booking.id) {
    throw Object.assign(new Error('Paystack transaction metadata does not match this booking.'), { status: 409 });
  }
  if (Number(transaction.amount) !== Number(attempt.amount_kobo) ||
      String(transaction.currency).toUpperCase() !== String(attempt.currency).toUpperCase() ||
      !transaction.id) {
    throw Object.assign(new Error('Verified payment does not match the booking amount and currency.'), { status: 409 });
  }

  const { data: result, error: confirmError } = await admin.rpc('confirm_session_payment', {
    p_booking_id: booking.id,
    p_paystack_transaction_id: String(transaction.id),
  });
  if (confirmError || !result?.success) {
    throw Object.assign(new Error('Payment was verified but booking confirmation failed. Please retry verification.'), { status: 503 });
  }

  const { error: updateError } = await admin.from('tutor_payment_attempts').update({
    status: 'success',
    paystack_transaction_id: String(transaction.id),
    verified_at: transaction.paid_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('reference', reference).neq('status', 'success');
  if (updateError) throw Object.assign(new Error('Payment is confirmed; payment history is still syncing. Refresh My Bookings.'), { status: 503 });

  return { success: true, status: 'paid', bookingId: booking.id, idempotent: Boolean(result.idempotent) };
}

Deno.serve(withSentry('tutor-payments', async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  try {
    const authorization = request.headers.get('Authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '');
    if (!token || token === authorization) return json({ error: 'Authentication required.' }, 401);

    const admin = adminClient();
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) return json({ error: 'Authentication required.' }, 401);
    const user = authData.user;
    const body = await request.json().catch(() => ({}));

    if (body.action === 'admin_financials') {
      const { data: profile, error: profileError } = await admin.from('profiles')
        .select('role').eq('id', user.id).maybeSingle();
      if (profileError) throw Object.assign(new Error('Unable to verify administrator access.'), { status: 503 });
      if (profile?.role !== 'admin') return json({ error: 'Administrator access required.' }, 403);

      const ledgerRows: any[] = [];
      for (let offset = 0;; offset += 1000) {
        const { data, error } = await admin.from('tutor_session_ledger')
          .select('gross_amount_kobo, platform_commission_amount_kobo, tutor_amount_kobo, earning_status')
          .not('paystack_transaction_id', 'is', null)
          .range(offset, offset + 999);
        if (error) throw Object.assign(new Error('Unable to load paid tutor session totals.'), { status: 503 });
        ledgerRows.push(...(data || []));
        if ((data || []).length < 1000) break;
      }

      const paidRows = ledgerRows.filter((row) => !['reversed', 'failed'].includes(row.earning_status));
      const sum = (rows: any[], field: string) => rows.reduce((total, row) => total + Number(row[field] || 0), 0);
      const tutorOutstandingRows = paidRows.filter((row) =>
        ['pending', 'available', 'withdrawal_requested', 'processing'].includes(row.earning_status));
      const tutorPaidRows = paidRows.filter((row) => row.earning_status === 'paid');
      const balances = await paystack('/balance', 'GET');

      return json({
        paidSessionGrossKobo: sum(paidRows, 'gross_amount_kobo'),
        platformCommissionKobo: sum(paidRows, 'platform_commission_amount_kobo'),
        tutorOutstandingKobo: sum(tutorOutstandingRows, 'tutor_amount_kobo'),
        tutorPaidOutKobo: sum(tutorPaidRows, 'tutor_amount_kobo'),
        paystackBalances: (Array.isArray(balances) ? balances : []).map((item: any) => ({
          currency: String(item.currency || '').toUpperCase(),
          balanceKobo: Number(item.balance || 0),
        })).filter((item: any) => item.currency && Number.isSafeInteger(item.balanceKobo)),
        balanceCheckedAt: new Date().toISOString(),
      });
    }

    if (body.action === 'verify') {
      const reference = String(body.reference || '').trim();
      if (!reference) return json({ error: 'Payment reference is required.' }, 400);
      const result = await confirmPayment(admin, reference, user.id);
      return json(result);
    }

    if (body.action !== 'checkout') return json({ error: 'Unsupported payment action.' }, 400);
    const bookingId = String(body.bookingId || '').trim();
    if (!bookingId) return json({ error: 'Booking ID is required.' }, 400);
    if (!user.email) return json({ error: 'Your account needs an email address to pay.' }, 400);

    const { data: booking, error: bookingError } = await admin.from('tutor_bookings')
      .select('id, student_id, tutor_id, subject, mode, status, payment_status, payment_reference, scheduled_at, slot_time, session_price_kobo, currency')
      .eq('id', bookingId).maybeSingle();
    if (bookingError) throw Object.assign(new Error('Unable to load booking.'), { status: 503 });
    if (!booking || booking.student_id !== user.id) return json({ error: 'Booking not found for this account.' }, 404);
    if (booking.status !== 'confirmed') return json({ error: 'The tutor must accept the booking before payment.' }, 409);
    if (booking.payment_status === 'paid') return json({ error: 'This booking is already paid.' }, 409);
    if (booking.status === 'cancelled' || !booking.payment_reference || ['refunded', 'reversed'].includes(booking.payment_status)) {
      return json({ error: 'This booking cannot be paid.' }, 409);
    }
    const sessionStart = new Date(booking.scheduled_at || booking.slot_time || '').getTime();
    if (!Number.isFinite(sessionStart)) {
      return json({ error: 'This booking has no valid scheduled time and cannot be paid yet.' }, 409);
    }
    if (sessionStart <= Date.now()) {
      return json({ error: 'Payment is only available before the scheduled session starts.' }, 409);
    }
    const amount = Number(booking.session_price_kobo);
    const currency = String(booking.currency || '').toUpperCase();
    if (!Number.isSafeInteger(amount) || amount <= 0 || currency !== 'NGN') {
      return json({ error: 'Booking price or currency is invalid.' }, 409);
    }

    const { data: openAttempts, error: attemptLookupError } = await admin.from('tutor_payment_attempts')
      .select('reference').eq('booking_id', booking.id).eq('status', 'initialized');
    if (attemptLookupError) throw Object.assign(new Error('Unable to check existing payment attempts.'), { status: 503 });
    for (const previous of openAttempts || []) {
      let transaction;
      try {
        transaction = await paystack(`/transaction/verify/${encodeURIComponent(previous.reference)}`, 'GET');
      } catch (error) {
        if ((error as any)?.status !== 404) throw error;
      }
      if (transaction?.status === 'success') {
        await confirmPayment(admin, previous.reference, user.id);
        return json({ error: 'Payment has already been received. Refresh My Bookings.' }, 409);
      }
      if (['failed', 'abandoned'].includes(transaction?.status)) {
        const { error } = await admin.from('tutor_payment_attempts').update({ status: transaction.status, updated_at: new Date().toISOString() })
          .eq('reference', previous.reference).eq('status', 'initialized');
        if (error) throw Object.assign(new Error('Unable to close the previous payment attempt.'), { status: 503 });
        const { error: bookingStatusError } = await admin.from('tutor_bookings')
          .update({ payment_status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', booking.id).neq('payment_status', 'paid');
        if (bookingStatusError) throw Object.assign(new Error('Unable to synchronize the failed payment status.'), { status: 503 });
        continue;
      }
      return json({ error: 'A payment attempt is still pending. Check its status before retrying.' }, 409);
    }

    const reference = `STU_${crypto.randomUUID().replaceAll('-', '').toUpperCase()}`;
    const { error: attemptError } = await admin.from('tutor_payment_attempts').insert({
      booking_id: booking.id, student_id: user.id, reference, amount_kobo: amount, currency, status: 'initialized',
    });
    if (attemptError) return json({ error: attemptError.code === '23505' ? 'A payment attempt is already pending.' : 'Unable to prepare payment.' }, attemptError.code === '23505' ? 409 : 500);

    const appUrl = (Deno.env.get('APP_URL') || 'https://studora.online').replace(/\/$/, '');
    let transaction;
    try {
      transaction = await paystack('/transaction/initialize', 'POST', {
        amount, email: user.email, reference, currency,
        callback_url: `${appUrl}/billing/callback?type=tutor_session`,
        metadata: { booking_id: booking.id, tutor_id: booking.tutor_id, subject: booking.subject, session_mode: booking.mode, type: 'tutor_session' },
      });
    } catch (error) {
      if ((error as any)?.status) {
        await admin.from('tutor_payment_attempts').update({ status: 'failed', updated_at: new Date().toISOString() })
          .eq('reference', reference).eq('status', 'initialized');
        await admin.from('tutor_bookings').update({ payment_status: 'failed', updated_at: new Date().toISOString() })
          .eq('id', booking.id).neq('payment_status', 'paid');
      }
      throw error;
    }

    if (!checkoutUrl(transaction?.authorization_url)) {
      await admin.from('tutor_payment_attempts').update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('reference', reference).eq('status', 'initialized');
      await admin.from('tutor_bookings').update({ payment_status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', booking.id).neq('payment_status', 'paid');
      throw Object.assign(new Error('Paystack did not return a valid checkout link.'), { status: 502 });
    }

    const { error: pendingError } = await admin.from('tutor_bookings')
      .update({ payment_status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', booking.id).neq('payment_status', 'paid');
    if (pendingError) throw Object.assign(new Error('Checkout is ready, but payment status could not be synchronized.'), { status: 503 });

    return json({ success: true, bookingId: booking.id, paymentReference: reference,
      authorizationUrl: transaction.authorization_url, grossAmountKobo: amount, currency });
  } catch (error) {
    const status = Number((error as any)?.status) || 500;
    console.error('[tutor-payments] Request failed:', error);
    return json({ error: error instanceof Error ? error.message : 'Payment request failed.' }, status);
  }
}));
