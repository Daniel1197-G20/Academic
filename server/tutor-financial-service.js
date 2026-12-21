/**
 * tutor-financial-service.js
 *
 * Server-side implementation of the Studora Tutor Marketplace Financial System.
 *
 * Responsibilities:
 *  1. Initialize Paystack transactions for tutor session bookings
 *  2. Verify Paystack payment and confirm booking (trusted server-side only)
 *  3. Execute tutor payouts via Paystack Transfers
 *  4. Handle Paystack transfer webhook events
 *  5. Admin: approve withdrawals and initiate transfers
 *
 * Architecture:
 *  - All monetary values are integers in KOBO (₦1 = 100 kobo). No floats.
 *  - Supabase RPCs handle all DB state transitions and commission calculations.
 *  - Client input NEVER determines final payout amount; server reads from DB.
 *  - PAYSTACK_SECRET_KEY and PAYSTACK_WEBHOOK_SECRET never exposed to frontend.
 *
 * Security:
 *  - Webhook HMAC-SHA512 verified before any processing
 *  - All Paystack transfers initiated server-side only
 *  - Idempotent: safe to call twice with same reference
 */

import crypto from 'crypto';
import https from 'https';
import { createClient } from '@supabase/supabase-js';
import { getOrCreateDirectConversation, isStreamConfigured } from './stream-service.js';

// ── Paystack Configuration (server-only) ──────────────────────────────────────

const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const PAYSTACK_BASE_URL   = process.env.PAYSTACK_BASE_URL   || 'https://api.paystack.co';

// Test keys still make real requests to Paystack's test environment. Never
// synthesize successful payments or transfers when a credential is missing.
export const IS_TUTOR_TEST_MODE = PAYSTACK_SECRET_KEY.startsWith('sk_test_');

// Never allow the development mock key or a test Paystack key to silently
// activate the production tutor-finance routes.
// Webhook secret: must NOT fall back to secret key — that would make signatures forgeable.
const PAYSTACK_WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET || null;

// ── Supabase Service-Role Client (server-only) ────────────────────────────────

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const supabaseServiceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || null;

// Service-role client for RPC calls that bypass RLS (confirm_session_payment, execute payout, etc.)
// If no service key available in test mode, we degrade gracefully.
let supabaseAdmin = null;
if (supabaseServiceKey) {
  supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

// Anon client (used to call RPCs that still verify auth.uid() via passed JWT)
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || 'mock_anon_key_for_testing';
const supabaseAnon = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { autoRefreshToken: false, persistSession: false }
});

const createStudentClient = (jwt) => createClient(supabaseUrl, supabaseAnonKey, {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { headers: { Authorization: `Bearer ${jwt}` } }
});

// ── Paystack HTTP Helper ──────────────────────────────────────────────────────

async function paystackRequest(endpoint, method = 'GET', data = null) {
  if (!PAYSTACK_SECRET_KEY || (process.env.NODE_ENV === 'production' && !PAYSTACK_SECRET_KEY.startsWith('sk_live_'))) {
    throw Object.assign(new Error('Paystack payments are not configured.'), { statusCode: 503 });
  }

  return new Promise((resolve, reject) => {
    const url     = new URL(endpoint, PAYSTACK_BASE_URL);
    const bodyStr = data ? JSON.stringify(data) : '';

    const options = {
      hostname: url.hostname,
      port:     443,
      path:     url.pathname + url.search,
      method,
      timeout:  10000, // 10s strict outside API timeout
      headers: {
        'Authorization': `Bearer ${PAYSTACK_SECRET_KEY}`,
        'Content-Type':  'application/json',
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {})
      }
    };

    const req = https.request(options, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            const err = new Error(parsed.message || `Paystack error ${res.statusCode}`);
            err.statusCode = res.statusCode;
            err.data = parsed;
            reject(err);
          }
        } catch (e) {
          reject(new Error(`Failed to parse Paystack response: ${raw.slice(0, 200)}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Tutor Paystack request timed out after 10000ms'));
    });

    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

export function buildTutorSessionPaystackPayload(booking, {
  studentEmail, tutorId, subject, mode
}) {
  return {
    amount: booking.gross_amount_kobo,
    email: studentEmail,
    reference: booking.payment_reference,
    currency: 'NGN',
    metadata: {
      booking_id: booking.booking_id,
      tutor_id: tutorId,
      subject,
      session_mode: mode,
      type: 'tutor_session'
    },
    callback_url: getTutorPaymentCallbackUrl()
  };
}

function getTutorPaymentCallbackUrl() {
  const configured = process.env.PAYSTACK_TUTOR_CALLBACK_URL;
  if (configured) return configured;
  const deploymentOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : process.env.APP_URL;
  if (!deploymentOrigin && process.env.NODE_ENV === 'production') {
    throw new Error('Set PAYSTACK_TUTOR_CALLBACK_URL to the public billing callback URL.');
  }
  return `${deploymentOrigin || 'http://localhost:3000'}/billing/callback?type=tutor_session`;
}

export function buildTutorSessionBookingClientResponse(booking, paystackData) {
  return {
    bookingId: booking.booking_id,
    paymentReference: booking.payment_reference,
    authorizationUrl: paystackData.data?.authorization_url,
    accessCode: paystackData.data?.access_code,
    tutorName: booking.tutor_name,
    subject: booking.subject,
    mode: booking.mode,
    grossAmountKobo: booking.gross_amount_kobo,
    currency: 'NGN'
  };
}

// ── 1. Initialize Booking Payment ─────────────────────────────────────────────

/**
 * Creates a booking with authoritative server-side price snapshot,
 * then initializes a Paystack transaction.
 *
 * @param {string} supabaseJwt - Authenticated student's Supabase JWT
 * @param {object} params
 * @param {string} params.tutorId
 * @param {string} params.subject
 * @param {string} params.slotTime
 * @param {string} params.mode - 'virtual' | 'physical'
 * @param {string} [params.notes]
 * @param {string} params.studentEmail - For Paystack transaction
 * @returns {object} { bookingId, paymentReference, authorizationUrl, amountKobo, ... }
 */
export async function initializeBookingPayment(supabaseJwt, {
  tutorId, subject, slotTime, durationHours = 1, mode = 'virtual', notes, studentEmail
}) {
  // Call the Supabase RPC with the student's own JWT — RPC verifies auth.uid() is the student
  const { data: booking, error } = await createStudentClient(supabaseJwt)
    .rpc('initialize_booking_payment', {
      p_tutor_id:  tutorId,
      p_subject:   subject,
      p_slot_time: slotTime,
      p_duration_hours: Number(durationHours),
      p_mode:      mode,
      p_notes:     notes || null
    });

  if (error) {
    const err = new Error(error.message || 'Failed to initialize booking');
    err.statusCode = 400;
    throw err;
  }

  if (!booking?.success) {
    const err = new Error('Booking initialization failed');
    err.statusCode = 500;
    throw err;
  }

  // Initialize Paystack transaction with the server-determined amount
  const paystackPayload = buildTutorSessionPaystackPayload(booking, {
    studentEmail, tutorId, subject, mode
  });
  const paystackData = await paystackRequest('/transaction/initialize', 'POST', paystackPayload);

  return buildTutorSessionBookingClientResponse(booking, paystackData);
}

/** Create a tutor booking without opening checkout. The existing database RPC
 * remains the source of pricing, commission, booking ID, and authorization. */
export async function createTutorBooking(supabaseJwt, params) {
  const { tutorId, subject, slotTime, durationHours = 1, mode = 'virtual', notes } = params;
  if (![1, 2, 3].includes(Number(durationHours))) {
    throw Object.assign(new Error('Choose a 1, 2, or 3 hour session.'), { statusCode: 400 });
  }
  const { data: booking, error } = await createStudentClient(supabaseJwt).rpc('initialize_booking_payment', {
    p_tutor_id: tutorId,
    p_subject: subject,
    p_slot_time: slotTime,
    p_duration_hours: Number(durationHours),
    p_mode: mode,
    p_notes: notes || null
  });

  if (error) {
    const err = new Error(error.message || 'Failed to create booking');
    err.statusCode = 400;
    throw err;
  }
  if (!booking?.success) throw Object.assign(new Error('Booking creation failed'), { statusCode: 500 });

  // Public response intentionally contains only the student-facing gross price.
  return {
    success: true,
    bookingId: booking.booking_id,
    booking: {
      id: booking.booking_id,
      studentId: booking.student_id,
      tutorId: booking.tutor_id,
      subject: booking.subject,
      slotTime: booking.slot_time,
      durationHours: Number(booking.duration_hours || durationHours),
      status: booking.status,
      mode: booking.mode,
      notes: booking.notes,
      createdAt: booking.created_at,
      updatedAt: booking.updated_at,
      sessionPriceKobo: Number(booking.gross_amount_kobo),
      currency: booking.currency || 'NGN'
    },
    status: booking.status,
    paymentStatus: 'pending',
    grossAmountKobo: Number(booking.gross_amount_kobo),
    currency: booking.currency || 'NGN'
  };
}

/** Start checkout only after the tutor has accepted. Price/reference are read
 * from the trusted booking row; the request body carries no money values. */
export async function initializeConfirmedBookingCheckout(bookingId, studentId, studentEmail) {
  if (!supabaseAdmin) throw Object.assign(new Error('Tutor payments require server Supabase credentials.'), { statusCode: 503 });
  const { data: booking, error } = await supabaseAdmin.from('tutor_bookings')
    .select('id, student_id, tutor_id, subject, mode, status, payment_status, scheduled_at, slot_time, session_price_kobo, currency, payment_reference')
    .eq('id', bookingId).maybeSingle();
  if (error) throw Object.assign(new Error('Unable to load booking.'), { statusCode: 500 });
  if (!booking) throw Object.assign(new Error('Booking not found.'), { statusCode: 404 });
  if (booking.student_id !== studentId) throw Object.assign(new Error('This booking does not belong to you.'), { statusCode: 403 });
  if (booking.status !== 'confirmed') throw Object.assign(new Error('The tutor must accept the booking before payment.'), { statusCode: 409 });
  if (booking.payment_status === 'paid') throw Object.assign(new Error('This booking is already paid.'), { statusCode: 409 });
  if (booking.status === 'cancelled' || !booking.payment_reference) throw Object.assign(new Error('This booking cannot be paid.'), { statusCode: 409 });
  const sessionStart = new Date(booking.scheduled_at || booking.slot_time || '').getTime();
  if (!Number.isFinite(sessionStart)) {
    throw Object.assign(new Error('This booking has no valid scheduled time and cannot be paid yet.'), { statusCode: 409 });
  }
  if (sessionStart <= Date.now()) {
    throw Object.assign(new Error('Payment is only available before the scheduled session starts.'), { statusCode: 409 });
  }
  const amount = Number(booking.session_price_kobo);
  if (!Number.isSafeInteger(amount) || amount <= 0 || booking.currency !== 'NGN') {
    throw Object.assign(new Error('Booking price or currency is invalid.'), { statusCode: 409 });
  }

  const { data: openAttempts, error: attemptLookupError } = await supabaseAdmin.from('tutor_payment_attempts')
    .select('reference').eq('booking_id', booking.id).eq('status', 'initialized');
  if (attemptLookupError) throw Object.assign(new Error('Unable to check existing payment attempts.'), { statusCode: 503 });
  for (const previous of openAttempts || []) {
    let prior;
    try {
      prior = await paystackRequest(`/transaction/verify/${encodeURIComponent(previous.reference)}`, 'GET');
    } catch (error) {
      if (error.statusCode !== 404) throw error;
      const { error: updateError } = await supabaseAdmin.from('tutor_payment_attempts')
        .update({ status: 'failed', updated_at: new Date().toISOString() }).eq('reference', previous.reference);
      if (updateError) throw Object.assign(new Error('Unable to close an unrecognized payment attempt.'), { statusCode: 503 });
      continue;
    }
    const state = prior.data?.status;
    if (state === 'success') {
      await verifyAndConfirmTutorPayment(previous.reference, { expectedUserId: studentId });
      throw Object.assign(new Error('Payment has already been received. Refresh your bookings.'), { statusCode: 409 });
    }
    if (state === 'failed' || state === 'abandoned') {
      const { error: updateError } = await supabaseAdmin.from('tutor_payment_attempts')
        .update({ status: state, updated_at: new Date().toISOString() }).eq('reference', previous.reference);
      if (updateError) throw Object.assign(new Error('Unable to close the previous payment attempt.'), { statusCode: 503 });
    } else {
      throw Object.assign(new Error('A payment attempt is still pending. Check its status before retrying.'), { statusCode: 409 });
    }
  }

  const reference = `STU_${crypto.randomBytes(20).toString('hex').toUpperCase()}`;
  const { error: attemptError } = await supabaseAdmin.from('tutor_payment_attempts').insert({
    booking_id: booking.id, student_id: studentId, reference,
    amount_kobo: amount, currency: booking.currency, status: 'initialized'
  });
  if (attemptError) throw Object.assign(new Error(attemptError.code === '23505'
    ? 'A payment attempt is already pending for this booking.'
    : 'Unable to prepare payment attempt.'), { statusCode: attemptError.code === '23505' ? 409 : 500 });
  const payload = {
    amount,
    email: studentEmail,
    reference,
    currency: booking.currency,
    metadata: {
      booking_id: booking.id,
      tutor_id: booking.tutor_id,
      subject: booking.subject,
      session_mode: booking.mode,
      type: 'tutor_session'
    },
    callback_url: getTutorPaymentCallbackUrl()
  };
  let result;
  try {
    result = await paystackRequest('/transaction/initialize', 'POST', payload);
  } catch (error) {
    // A timeout has an unknown provider outcome. Keep the attempt open until
    // verification proves it failed, so a retry cannot create a second charge.
    if (error.statusCode) {
      await supabaseAdmin.from('tutor_payment_attempts').update({ status: 'failed', updated_at: new Date().toISOString() }).eq('reference', reference);
    }
    throw error;
  }
  const url = result?.data?.authorization_url;
  if (!url || !url.startsWith('https://checkout.paystack.com/')) {
    await supabaseAdmin.from('tutor_payment_attempts').update({ status: 'failed', updated_at: new Date().toISOString() }).eq('reference', reference);
    throw Object.assign(new Error('Paystack did not return a valid checkout URL.'), { statusCode: 502 });
  }
  return { success: true, bookingId: booking.id, paymentReference: reference,
    authorizationUrl: url, grossAmountKobo: amount, currency: booking.currency };
}

// ── 2. Verify and Confirm Session Payment ─────────────────────────────────────

/**
 * Server-side verification of Paystack payment. Called after student completes
 * Paystack checkout. NEVER trust frontend-reported payment status.
 *
 * Uses service-role to call confirm_session_payment RPC (bypasses RLS).
 *
 * @param {string} reference - Paystack payment reference (must start with STU_)
 * @returns {object} { success, bookingId, status }
 */
export async function verifyAndConfirmTutorPayment(reference, { expectedUserId } = {}) {
  if (!reference || typeof reference !== 'string' || !reference.startsWith('STU_')) {
    const err = new Error('Invalid payment reference format. Must be a Studora session reference.');
    err.statusCode = 400;
    throw err;
  }

  const { data: paymentAttempt } = supabaseAdmin
    ? await supabaseAdmin.from('tutor_payment_attempts').select('reference').eq('reference', reference).maybeSingle()
    : { data: null };

  // Verify with Paystack
  const paystackData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, 'GET');

  if (!paystackData.data || paystackData.data.status !== 'success') {
    const state = paystackData.data?.status;
    if (paymentAttempt && ['failed', 'abandoned'].includes(state)) {
      await supabaseAdmin.from('tutor_payment_attempts').update({ status: state, updated_at: new Date().toISOString() }).eq('reference', reference);
    }
    const err = new Error(`Payment verification failed. Paystack status: ${paystackData.data?.status || 'unknown'}`);
    err.statusCode = 402;
    throw err;
  }

  if (paystackData.data.reference && paystackData.data.reference !== reference) {
    const err = new Error('Paystack transaction reference mismatch.');
    err.statusCode = 400;
    throw err;
  }

  // Verify metadata identifies this as a tutor session
  const meta = paystackData.data.metadata || {};
  if (meta.type !== 'tutor_session') {
    const err = new Error('Reference is not a tutor session payment.');
    err.statusCode = 400;
    throw err;
  }

  const adminClient = supabaseAdmin;
  const { data: attempt } = adminClient
    ? await adminClient.from('tutor_payment_attempts').select('booking_id, student_id, amount_kobo, currency, status').eq('reference', reference).maybeSingle()
    : { data: null };
  const bookingId         = attempt?.booking_id || meta.booking_id;
  const paystackTxnId     = String(paystackData.data.id || '');

  if (!bookingId) {
    const err = new Error('Payment reference is missing booking metadata.');
    err.statusCode = 400;
    throw err;
  }

  // Confirm in Supabase using service-role (bypasses RLS — only called server-side)
  const client = supabaseAdmin || supabaseAnon;

  // Validate booking, ownership, reference, currency, and amount BEFORE confirming payment
  const { data: bookingRow, error: bookingLookupError } = await client
    .from('tutor_bookings')
    .select('id, student_id, tutor_id, subject, slot_time, status, payment_status, payment_reference, session_price_kobo, currency')
    .eq('id', bookingId)
    .maybeSingle();

  if (bookingLookupError) {
    const err = new Error(bookingLookupError.message || 'Failed to look up booking');
    err.statusCode = 500;
    throw err;
  }

  if (!bookingRow) {
    const err = new Error('Booking not found for payment reference.');
    err.statusCode = 404;
    throw err;
  }

  if (expectedUserId && bookingRow.student_id !== expectedUserId) {
    const err = new Error('Forbidden: booking does not belong to the authenticated user.');
    err.statusCode = 403;
    throw err;
  }

  if (attempt && (attempt.student_id !== bookingRow.student_id || Number(attempt.amount_kobo) !== Number(bookingRow.session_price_kobo) || attempt.currency !== bookingRow.currency)) {
    throw Object.assign(new Error('Payment attempt does not match the booking.'), { statusCode: 400 });
  }
  if (attempt && meta.booking_id !== attempt.booking_id) {
    throw Object.assign(new Error('Payment metadata does not match its payment attempt.'), { statusCode: 400 });
  }

  if (!attempt && (!bookingRow.payment_reference || bookingRow.payment_reference !== reference)) {
    const err = new Error('Payment reference does not match the booking record.');
    err.statusCode = 400;
    throw err;
  }

  const expectedCurrency = (bookingRow.currency || 'NGN').toUpperCase();
  const paidCurrency = (paystackData.data.currency || '').toUpperCase();
  if (paidCurrency !== expectedCurrency) {
    const err = new Error(`Payment currency mismatch: expected ${expectedCurrency}, got ${paidCurrency || 'unknown'}.`);
    err.statusCode = 400;
    throw err;
  }

  const expectedAmount = Number(bookingRow.session_price_kobo);
  const paidAmount = Number(paystackData.data.amount);
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0 || !Number.isSafeInteger(paidAmount) || paidAmount !== expectedAmount) {
    const err = new Error('Payment amount does not match the booking session price.');
    err.statusCode = 400;
    throw err;
  }

  if (bookingRow.status !== 'confirmed' || bookingRow.payment_status === 'refunded' || bookingRow.payment_status === 'reversed') {
    const err = new Error('This booking is not eligible for payment confirmation.');
    err.statusCode = 409;
    throw err;
  }
  if (!paystackTxnId) {
    const err = new Error('Paystack verification response is missing a transaction identifier.');
    err.statusCode = 400;
    throw err;
  }

  const { data: result, error } = await client.rpc('confirm_session_payment', {
    p_booking_id:              bookingId,
    p_paystack_transaction_id: paystackTxnId
  });

  if (error) {
    const err = new Error(error.message || 'Failed to confirm session payment in database');
    err.statusCode = 500;
    throw err;
  }
  if (!result?.success) {
    const err = new Error('Payment confirmation was not committed by the database.');
    err.statusCode = 500;
    throw err;
  }
  if (attempt && supabaseAdmin) {
    const { error: attemptUpdateError } = await supabaseAdmin.from('tutor_payment_attempts').update({
      status: 'success', paystack_transaction_id: paystackTxnId, verified_at: new Date().toISOString(), updated_at: new Date().toISOString()
    }).eq('reference', reference).neq('status', 'success');
    if (attemptUpdateError) throw Object.assign(new Error('Payment is verified but attempt audit update failed; retry verification.'), { statusCode: 503 });
  }

  let tutorEmail = null;
  if (bookingRow?.tutor_id && supabaseAdmin) {
    try {
      const { data: tutorAuth } = await supabaseAdmin.auth.admin.getUserById(bookingRow.tutor_id);
      tutorEmail = tutorAuth?.user?.email || null;
    } catch (lookupErr) {
      console.warn('[tutor-financial-service] Tutor recipient lookup notice:', lookupErr.message);
    }
  }

  // Idempotently ensure the dedicated GetStream chat channel exists for this confirmed booking.
  if (isStreamConfigured() && bookingRow) {
    try {

      if (bookingRow?.student_id && bookingRow?.tutor_id) {
        await getOrCreateDirectConversation(bookingRow.student_id, bookingRow.tutor_id, {
          bookingId,
          subject: bookingRow.subject,
          channelName: `Tutoring: ${bookingRow.subject || 'Session'}`
        });
      }
    } catch (streamErr) {
      // Non-blocking: failure in Stream channel creation must not abort or revert the confirmed financial payment
      console.warn('[tutor-financial-service] Non-fatal notice creating Stream booking channel:', streamErr.message);
    }
  }

  return {
    success:    true,
    bookingId,
    status:     'paid',
    idempotent: result?.idempotent || false,
    booking: bookingRow ? { ...bookingRow, tutor_email: tutorEmail } : null
  };
}

// ── 3. Create Paystack Transfer Recipient ─────────────────────────────────────

/**
 * Registers a tutor's bank account as a Paystack Transfer recipient.
 * Called when admin verifies a payout profile.
 *
 * @param {object} params
 * @param {string} params.accountName
 * @param {string} params.accountNumber
 * @param {string} params.bankCode
 * @returns {string} recipientCode
 */
export async function createPaystackRecipient({ accountName, accountNumber, bankCode }) {
  const result = await paystackRequest('/transferrecipient', 'POST', {
    type:           'nuban',
    name:           accountName,
    account_number: accountNumber,
    bank_code:      bankCode,
    currency:       'NGN'
  });

  if (!result.data?.recipient_code) {
    throw new Error('Paystack did not return a recipient code');
  }

  return result.data.recipient_code;
}

const resolvedBankAccounts = new Map();
const BANK_RESOLUTION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const BANK_RESOLUTION_CACHE_MAX = 5000;

/** Resolve a Nigerian account through Paystack and return the canonical bank and account names. */
export async function resolveTutorBankAccount({ accountNumber, bankCode }) {
  const normalizedAccountNumber = String(accountNumber || '').trim();
  const normalizedBankCode = String(bankCode || '').trim();
  if (!/^\d{10}$/.test(normalizedAccountNumber)) {
    throw Object.assign(new Error('Enter a valid 10-digit Nigerian bank account number.'), { statusCode: 400 });
  }
  if (!/^[a-zA-Z0-9]{2,16}$/.test(normalizedBankCode)) {
    throw Object.assign(new Error('Select a valid bank.'), { statusCode: 400 });
  }

  const banks = await getNigerianBanks();
  const bank = banks.find((item) => String(item.code) === normalizedBankCode);
  if (!bank) throw Object.assign(new Error('Selected bank is not supported for account verification.'), { statusCode: 400 });

  // Paystack account names are stable for the same bank/account pair. Reuse a
  // successful resolution so preview, save, and admin verification do not each
  // consume a separate test-mode resolve quota.
  const cacheKey = crypto.createHash('sha256')
    .update(`${normalizedBankCode}:${normalizedAccountNumber}`)
    .digest('hex');
  const cached = resolvedBankAccounts.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.account;
  if (cached) resolvedBankAccounts.delete(cacheKey);

  try {
    const query = new URLSearchParams({ account_number: normalizedAccountNumber, bank_code: normalizedBankCode });
    const result = await paystackRequest(`/bank/resolve?${query.toString()}`, 'GET');
    const resolvedAccountName = String(result.data?.account_name || '').trim();
    const resolvedAccountNumber = String(result.data?.account_number || normalizedAccountNumber).trim();
    if (result.status !== true || !resolvedAccountName || resolvedAccountNumber !== normalizedAccountNumber) {
      throw Object.assign(new Error('Paystack could not verify that account. Check the bank and account number.'), { statusCode: 422 });
    }
    const account = {
      bankCode: normalizedBankCode,
      bankName: bank.name,
      accountNumber: resolvedAccountNumber,
      accountName: resolvedAccountName,
    };
    if (resolvedBankAccounts.size >= BANK_RESOLUTION_CACHE_MAX) {
      const oldestKey = resolvedBankAccounts.keys().next().value;
      if (oldestKey) resolvedBankAccounts.delete(oldestKey);
    }
    resolvedBankAccounts.set(cacheKey, {
      account,
      expiresAt: Date.now() + BANK_RESOLUTION_CACHE_TTL_MS,
    });
    return account;
  } catch (error) {
    if (error.statusCode === 503) throw error;
    if (error.statusCode === 400 || error.statusCode === 422) throw error;
    throw Object.assign(
      new Error(error.message || 'Unable to verify this account right now. Try again shortly.'),
      { statusCode: error.statusCode && error.statusCode < 500 ? 422 : 503 }
    );
  }
}

/** Save Paystack-resolved details through the tutor's own RLS-scoped session. */
export async function saveTutorPayoutProfile(tutorId, { accountNumber, bankCode, supabaseJwt }) {
  if (!supabaseJwt) {
    throw Object.assign(new Error('A signed-in Supabase session is required to save payout details.'), { statusCode: 401 });
  }
  const resolved = await resolveTutorBankAccount({ accountNumber, bankCode });
  const tutorClient = createStudentClient(supabaseJwt);
  const { data: existing, error: lookupError } = await tutorClient
    .from('tutor_payout_profiles')
    .select('bank_code, account_number, is_verified')
    .eq('tutor_id', tutorId)
    .maybeSingle();
  if (lookupError) {
    throw Object.assign(new Error(lookupError.message || 'Could not load the existing payout account.'), {
      statusCode: 400,
    });
  }

  const accountChanged = existing && (
    existing.bank_code !== resolved.bankCode ||
    existing.account_number !== resolved.accountNumber
  );
  const profileUpdate = {
    tutor_id: tutorId,
    bank_code: resolved.bankCode,
    bank_name: resolved.bankName,
    account_number: resolved.accountNumber,
    account_name: resolved.accountName,
    updated_at: new Date().toISOString(),
  };
  // An unchanged account keeps its server verified status. The database trigger
  // invalidates verification and its Paystack recipient if the destination changes.
  if (accountChanged) {
    profileUpdate.is_verified = false;
    profileUpdate.verified_at = null;
  }
  const { error } = await tutorClient.from('tutor_payout_profiles').upsert(profileUpdate, { onConflict: 'tutor_id' });
  if (error) {
    throw Object.assign(new Error(error.message || 'Could not save the verified payout account.'), {
      statusCode: error.code === '42501' ? 403 : 400,
    });
  }
  return { success: true, ...resolved, isVerified: !accountChanged && Boolean(existing?.is_verified) };
}

async function initiateTutorTransfer(withdrawal, transferReference) {
  const result = await paystackRequest('/transfer', 'POST', {
    source: 'balance',
    reason: `Studora tutor earnings payout — ${withdrawal.account_name}`,
    amount: withdrawal.amount_kobo,
    recipient: withdrawal.paystack_recipient_code,
    currency: withdrawal.currency || 'NGN',
    reference: transferReference
  });
  const transferCode = result.data?.transfer_code || null;
  const { data: stored, error } = await supabaseAdmin.from('tutor_withdrawals').update({
    paystack_transfer_code: transferCode,
    updated_at: new Date().toISOString()
  }).eq('id', withdrawal.id).eq('paystack_transfer_reference', transferReference).select('id').maybeSingle();
  if (error || !stored) throw Object.assign(new Error('Transfer was initiated and is being reconciled. Do not retry the payout.'), { statusCode: 503 });
  return { transferCode, transferReference, status: 'processing' };
}

// ── 4. Execute Tutor Payout (Paystack Transfer) ───────────────────────────────

/**
 * Initiates a Paystack Transfer to pay a tutor.
 * Called server-side ONLY after admin approves a withdrawal.
 *
 * @param {string} withdrawalId - Internal withdrawal ID
 * @param {string} supabaseJwt  - Admin's Supabase JWT (for admin_approve_withdrawal RPC)
 * @returns {object} { success, withdrawalId, transferCode, transferReference }
 */
export async function executeTutorPayout(withdrawalId, adminJwt) {
  if (!supabaseAdmin) throw Object.assign(new Error('Secure payout processing requires server Supabase credentials.'), { statusCode: 503 });
  if (!withdrawalId) {
    const err = new Error('Withdrawal ID required');
    err.statusCode = 400;
    throw err;
  }

  // Fetch withdrawal details from Supabase
  const client = supabaseAdmin;
  const headers = adminJwt ? { Authorization: `Bearer ${adminJwt}` } : {};

  const { data: wd, error: fetchErr } = await client
    .from('tutor_withdrawals')
    .select('id, tutor_id, amount_kobo, currency, paystack_recipient_code, status, account_name, paystack_transfer_reference, paystack_transfer_code')
    .eq('id', withdrawalId)
    .single();

  if (fetchErr || !wd) {
    const err = new Error('Withdrawal not found');
    err.statusCode = 404;
    throw err;
  }

  if (wd.status === 'processing' && wd.paystack_transfer_reference) {
    // The initiation request may have timed out after Paystack accepted it.
    // Verify the stable reference; never submit the same payout twice.
    let verified;
    try {
      verified = await paystackRequest(`/transfer/verify/${encodeURIComponent(wd.paystack_transfer_reference)}`, 'GET');
    } catch (error) {
      if (error.statusCode !== 404) throw error;
      // Reuse Paystack's stable reference after provider verification says the
      // ambiguous earlier request never created a transfer.
      return { success: true, withdrawalId, ...await initiateTutorTransfer(wd, wd.paystack_transfer_reference), reconciled: true };
    }
    const providerStatus = verified.data?.status;
    if (providerStatus === 'success') await finalizeWithdrawal(wd.paystack_transfer_reference, 'paid');
    if (providerStatus === 'failed' || providerStatus === 'reversed') {
      await finalizeWithdrawal(wd.paystack_transfer_reference, providerStatus, verified.data?.gateway_response);
    }
    return { success: true, withdrawalId, transferCode: wd.paystack_transfer_code || verified.data?.transfer_code || null,
      transferReference: wd.paystack_transfer_reference,
      status: providerStatus === 'success' ? 'paid' : (providerStatus === 'failed' || providerStatus === 'reversed' ? providerStatus : 'processing'),
      reconciled: true };
  }
  if (wd.status !== 'admin_approved') {
    const err = new Error(`Withdrawal must be admin_approved to initiate transfer. Current status: ${wd.status}`);
    err.statusCode = 400;
    throw err;
  }

  if (!wd.paystack_recipient_code) {
    const err = new Error('Withdrawal has no Paystack recipient code. Bank account must be verified first.');
    err.statusCode = 400;
    throw err;
  }

  // Idempotency key based on withdrawal ID
  const transferReference = `payout_${withdrawalId.replace(/^wd_/, '').toLowerCase()}`;

  // Atomically claim before contacting Paystack. A second concurrent request
  // cannot initiate another transfer with a different reference.
  const { data: claimed, error: claimError } = await client.rpc('claim_tutor_withdrawal_for_transfer', {
    p_withdrawal_id: withdrawalId,
    p_transfer_reference: transferReference
  });
  if (claimError || !claimed?.success) {
    throw Object.assign(new Error('Withdrawal could not be claimed for transfer; reload its current status.'), { statusCode: 409 });
  }

  return { success: true, withdrawalId, ...await initiateTutorTransfer(wd, transferReference) };
}

// ── 5. Finalize Withdrawal (webhook) ──────────────────────────────────────────

/**
 * Marks withdrawal as paid or failed based on Paystack transfer webhook.
 * Idempotent — safe to call twice for same reference.
 *
 * @param {string} transferReference - Paystack transfer reference
 * @param {string} finalStatus       - 'paid' | 'failed'
 * @param {string} [failureReason]   - For failed transfers
 */
export async function finalizeWithdrawal(transferReference, finalStatus, failureReason = null) {
  if (!supabaseAdmin) throw Object.assign(new Error('Secure payout processing requires server Supabase credentials.'), { statusCode: 503 });
  const client = supabaseAdmin;

  const { data: wd, error: fetchErr } = await client
    .from('tutor_withdrawals')
    .select('id, tutor_id, amount_kobo, currency, status')
    .eq('paystack_transfer_reference', transferReference)
    .maybeSingle();

  if (fetchErr || !wd) {
    // Not our reference — might belong to a different system
    return { handled: false, reason: 'No matching withdrawal found for reference' };
  }

  // Idempotent: already in terminal state
  if (wd.status === finalStatus || ['paid', 'failed', 'reversed'].includes(wd.status)) {
    return { handled: true, idempotent: true, withdrawalId: wd.id };
  }

  const verified = await paystackRequest(`/transfer/verify/${encodeURIComponent(transferReference)}`, 'GET');
  const transfer = verified.data;
  const expectedProviderStatus = { paid: 'success', failed: 'failed', reversed: 'reversed' }[finalStatus];
  if (!transfer || transfer.reference !== transferReference || transfer.status !== expectedProviderStatus ||
      Number(transfer.amount) !== Number(wd.amount_kobo) ||
      String(transfer.currency || '').toUpperCase() !== String(wd.currency || 'NGN').toUpperCase()) {
    throw Object.assign(new Error('Paystack transfer verification did not match the expected payout.'), { statusCode: 409 });
  }

  const { data, error } = await client.rpc('finalize_tutor_withdrawal', {
    p_transfer_reference: transferReference,
    p_final_status: finalStatus,
    p_failure_reason: failureReason
  });
  if (error) throw Object.assign(new Error('Unable to atomically finalize payout and earnings.'), { statusCode: 503 });
  return { ...data, withdrawalId: wd.id, finalStatus };
}

// ── 6. Paystack Webhook Handler (Tutor Session Events) ────────────────────────

/**
 * Validates and processes Paystack webhook events for tutor sessions.
 * Called from api.js after raw body is captured.
 *
 * @param {string|Buffer} rawBody - Raw request body (required for signature)
 * @param {string} signature      - x-paystack-signature header value
 * @returns {object} { handled, event, result }
 */
export async function handleTutorPaystackWebhook(rawBody, signature, paystackSignature = '') {
  // 1. Reject empty body
  if (!rawBody || rawBody.length === 0) {
    const err = new Error('Empty webhook payload');
    err.statusCode = 400;
    throw err;
  }
  const rawBodyBytes = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
  const rawBodyText = rawBodyBytes.toString('utf8');

  if (!PAYSTACK_WEBHOOK_SECRET) {
    throw Object.assign(new Error('Tutor payment webhook signing secret is not configured.'), { statusCode: 503, code: 'WEBHOOK_SECRET_MISSING' });
  }

  // 2. Verify HMAC-SHA512 signature (Paystack-Signature with 300s replay window, or legacy x-paystack-signature)
  let signatureValid = false;
  if (paystackSignature && PAYSTACK_WEBHOOK_SECRET) {
    const parts = paystackSignature.split(',').map((part) => part.trim());
    const timestampPart = parts.find((part) => part.startsWith('t='))?.slice(2);
    const timestamp = /^\d+$/.test(timestampPart || '') ? Number(timestampPart) : null;
    const versions = parts.filter((part) => part.startsWith('v1='))
      .map((part) => part.slice(3).split(':').at(-1))
      .filter((hex) => /^[0-9a-f]{128}$/.test(hex || ''));
    const currentTime = Math.floor(Date.now() / 1000);
    if (timestamp !== null && Math.abs(currentTime - timestamp) <= 300) {
      const expected = crypto.createHmac('sha512', PAYSTACK_WEBHOOK_SECRET)
        .update(`${timestamp}.`).update(rawBodyBytes).digest();
      signatureValid = versions.some((hex) => crypto.timingSafeEqual(expected, Buffer.from(hex, 'hex')));
    }
  }
  if (!signatureValid && signature) {
    const secrets = [...new Set([PAYSTACK_SECRET_KEY, PAYSTACK_WEBHOOK_SECRET].filter(Boolean))];
    signatureValid = secrets.some((secret) => {
      const expected = crypto.createHmac('sha512', secret).update(rawBodyBytes).digest();
      return /^[0-9a-f]{128}$/.test(signature) && crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
    });
  }

  if (!signatureValid) {
    const err = new Error('Invalid Paystack webhook signature');
    err.statusCode = 401;
    err.code = 'WEBHOOK_INVALID_SIGNATURE';
    throw err;
  }
  if (!PAYSTACK_WEBHOOK_SECRET) {
    const err = new Error('Webhook secret not configured');
    err.statusCode = 500;
    err.code = 'WEBHOOK_SECRET_MISSING';
    throw err;
  }

  // 3. Parse payload
  let event;
  try {
    event = JSON.parse(rawBodyText);
  } catch (e) {
    const err = new Error('Malformed webhook JSON');
    err.statusCode = 400;
    throw err;
  }

  const eventType = event.event;
  const data      = event.data || {};
  const eventId   = String(
    event.id ||
    (data.id ? `${eventType}:${data.id}` : '') ||
    (data.reference ? `${eventType}:${data.reference}` : '')
  );
  if (!eventId) {
    const err = new Error('Webhook event is missing an identifier');
    err.statusCode = 400;
    throw err;
  }

  // Persist tutor events in Supabase so idempotency works across Vercel
  // instances. The local PGlite event table is only a development fallback.
  if (!supabaseAdmin && process.env.NODE_ENV === 'production') {
    throw Object.assign(new Error('Persistent webhook store is unavailable.'), { statusCode: 503 });
  }
  if (supabaseAdmin) {
    const { error: insertError } = await supabaseAdmin.from('tutor_paystack_webhook_events').insert({
      event_id: eventId, event_type: eventType, payload: event, processed: false
    });
    if (insertError?.code === '23505') {
      const { data: saved, error: readError } = await supabaseAdmin.from('tutor_paystack_webhook_events')
        .select('processed').eq('event_id', eventId).maybeSingle();
      if (readError) throw Object.assign(new Error('Unable to read webhook idempotency record.'), { statusCode: 503 });
      if (saved?.processed) return { handled: true, duplicate: true, event: eventType };
    } else if (insertError) {
      throw Object.assign(new Error('Unable to persist webhook event.'), { statusCode: 503 });
    }
  } else {
    const hookDbId = 'wh_tut_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    await db.query(`INSERT INTO payment_webhook_events (id, event_id, event_type, payload, processed)
      VALUES ($1, $2, $3, $4, false) ON CONFLICT (event_id) DO NOTHING`, [hookDbId, eventId, eventType, rawBodyText]);
  }

  // 4. Route events
  let handledResult;
  switch (eventType) {
    case 'charge.success': {
      // Only handle tutor session payments (reference starts with STU_)
      const reference = data.reference || '';
      if (!reference.startsWith('STU_')) {
        handledResult = { handled: false, event: eventType, reason: 'Not a tutor session reference' };
        break;
      }
      handledResult = { handled: true, event: eventType, result: await verifyAndConfirmTutorPayment(reference) };
      break;
    }

    case 'transfer.success': {
      const reference = data.reference || '';
      if (!reference.startsWith('payout_')) {
        handledResult = { handled: false, event: eventType, reason: 'Not a Studora payout reference' };
        break;
      }
      const result = await finalizeWithdrawal(reference, 'paid');
      handledResult = { handled: true, event: eventType, result };
      break;
    }

    case 'transfer.failed':
    case 'transfer.reversed': {
      const reference     = data.reference || '';
      const failureReason = data.gateway_response || data.reason || eventType;
      if (!reference.startsWith('payout_')) {
        handledResult = { handled: false, event: eventType, reason: 'Not a Studora payout reference' };
        break;
      }
      const result = await finalizeWithdrawal(reference, eventType === 'transfer.reversed' ? 'reversed' : 'failed', failureReason);
      handledResult = { handled: true, event: eventType, result };
      break;
    }

    default:
      handledResult = { handled: false, event: eventType, reason: 'Unhandled event type' };
  }

  if (supabaseAdmin) {
    const { error: markError } = await supabaseAdmin.from('tutor_paystack_webhook_events')
      .update({ processed: true, processing_error: null, processed_at: new Date().toISOString() })
      .eq('event_id', eventId);
    if (markError) throw Object.assign(new Error('Webhook processed but could not persist completion state.'), { statusCode: 503 });
  }
  return handledResult;
}

// ── 7. Payout Profile Verification ───────────────────────────────────────────

/**
 * Admin: Verifies a tutor's bank account by creating a Paystack recipient,
 * then updating the payout_profile with the recipient code and verified=true.
 *
 * @param {string} tutorId  - The tutor's profile UUID
 * @param {string} adminJwt - Admin's Supabase JWT
 * @returns {object} { success, recipientCode }
 */
function normalizeIdentityName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export async function adminVerifyPayoutProfile(tutorId, adminJwt, identityNameFromId) {
  const normalizedIdName = normalizeIdentityName(identityNameFromId);
  if (!normalizedIdName || normalizedIdName.length < 3) {
    throw Object.assign(new Error('Enter the tutor’s full name from their verified government ID.'), { statusCode: 400 });
  }
  const client = supabaseAdmin || createStudentClient(adminJwt);

  // Fetch the payout profile
  const { data: profile, error } = await client
    .from('tutor_payout_profiles')
    .select('tutor_id, bank_code, bank_name, account_number, account_name, paystack_recipient_code')
    .eq('tutor_id', tutorId)
    .single();

  if (error || !profile) {
    const err = new Error('Payout profile not found for tutor');
    err.statusCode = 404;
    throw err;
  }

  const resolvedAccount = await resolveTutorBankAccount({
    accountNumber: profile.account_number,
    bankCode: profile.bank_code,
  });

  if (normalizeIdentityName(resolvedAccount.accountName) !== normalizedIdName) {
    throw Object.assign(new Error('The bank account name does not match the tutor name on their verified ID.'), { statusCode: 422 });
  }

  // Resolve and submit the same canonical account data. Paystack returns an
  // existing recipient for a duplicate account, making repeated admin checks safe.
  const recipientCode = await createPaystackRecipient({
    accountName:   resolvedAccount.accountName,
    accountNumber: resolvedAccount.accountNumber,
    bankCode:      resolvedAccount.bankCode
  });

  // Update via service role (bypasses RLS write protection trigger — only server role can set these)
  const updateClient = supabaseAdmin || createStudentClient(adminJwt);
  const { data: verifiedProfile, error: updateError } = await updateClient
    .from('tutor_payout_profiles')
    .update({
      bank_name:               resolvedAccount.bankName,
      account_number:          resolvedAccount.accountNumber,
      account_name:            resolvedAccount.accountName,
      identity_verified_name: String(identityNameFromId).trim(),
      paystack_recipient_code: recipientCode,
      is_verified:             true,
      verified_at:             new Date().toISOString(),
      updated_at:              new Date().toISOString()
    })
    .eq('tutor_id', tutorId)
    .select('tutor_id, is_verified, paystack_recipient_code')
    .maybeSingle();

  if (updateError || !verifiedProfile?.is_verified || !verifiedProfile.paystack_recipient_code) {
    throw Object.assign(new Error(updateError?.message || 'Payout account verification was not saved.'), {
      statusCode: 503,
    });
  }

  return { success: true, tutorId, recipientCode: verifiedProfile.paystack_recipient_code };
}

// ── 8. Get Tutor Earnings Summary (server proxy) ──────────────────────────────

/**
 * Calls get_tutor_earnings_summary() RPC on behalf of the authenticated tutor.
 * @param {string} supabaseJwt - Tutor's Supabase JWT
 */
export async function getTutorEarningsSummary(supabaseJwt) {
  const { data, error } = await createStudentClient(supabaseJwt).rpc('get_tutor_earnings_summary');

  if (error) {
    const err = new Error(error.message || 'Failed to fetch earnings summary');
    err.statusCode = 400;
    throw err;
  }

  return data;
}

// ── 9. Request Withdrawal (server proxy) ─────────────────────────────────────

/**
 * Calls complete_booking_and_release_earning() RPC on behalf of the tutor or admin.
 * @param {string} supabaseJwt - Caller's Supabase JWT
 * @param {string} bookingId   - Booking ID
 */
export async function completeBookingSession(supabaseJwt, bookingId) {
  if (!bookingId) {
    const err = new Error('Booking ID is required');
    err.statusCode = 400;
    throw err;
  }

  const { data, error } = await createStudentClient(supabaseJwt).rpc('complete_booking_and_release_earning', {
    p_booking_id: bookingId
  });

  if (error) {
    const err = new Error(error.message || 'Failed to complete session');
    err.statusCode = 400;
    throw err;
  }

  return data;
}

export async function startTutorBookingSession(supabaseJwt, bookingId) {
  if (!bookingId) throw Object.assign(new Error('Booking ID is required'), { statusCode: 400 });
  const { data, error } = await createStudentClient(supabaseJwt).rpc('start_tutor_booking_session', {
    p_booking_id: bookingId
  });
  if (error) throw Object.assign(new Error(error.message || 'Unable to start session.'), { statusCode: 400 });
  return data;
}

/** Read-only gate used before creating a Stream call. The lifecycle RPC above
 * is intentionally invoked only after Stream reports both participants joined. */
export async function validateTutorBookingSessionStart(supabaseJwt, bookingId) {
  if (!bookingId) throw Object.assign(new Error('Booking ID is required'), { statusCode: 400 });
  const client = createStudentClient(supabaseJwt);
  const { data: { user }, error: userError } = await client.auth.getUser(supabaseJwt);
  if (userError || !user) throw Object.assign(new Error('Authentication required.'), { statusCode: 401 });
  const { data: booking, error } = await client
    .from('tutor_bookings')
    .select('id,tutor_id,status,payment_status,scheduled_at,session_completed_at')
    .eq('id', bookingId)
    .eq('tutor_id', user.id)
    .maybeSingle();
  if (error) throw Object.assign(new Error(error.message || 'Unable to validate booking.'), { statusCode: 400 });
  if (!booking) throw Object.assign(new Error('Booking not found or tutor authorization required.'), { statusCode: 404 });
  if (booking.status !== 'confirmed' || booking.payment_status !== 'paid') {
    throw Object.assign(new Error('A confirmed, paid booking is required.'), { statusCode: 400 });
  }
  if (!booking.scheduled_at || Date.now() < Date.parse(booking.scheduled_at)) {
    throw Object.assign(new Error('The scheduled session time has not arrived.'), { statusCode: 400 });
  }
  if (booking.session_completed_at) throw Object.assign(new Error('Session is already completed.'), { statusCode: 400 });
  return { success: true, booking_id: booking.id };
}

/**
 * Calls request_tutor_withdrawal() RPC on behalf of the authenticated tutor.
 * Server validates; RPC checks balance, payout profile, and duplicate prevention.
 * @param {string} supabaseJwt  - Tutor's Supabase JWT
 * @param {number} amountKobo   - Amount in kobo (integer)
 */
export async function requestWithdrawal(supabaseJwt, amountKobo) {
  if (!Number.isInteger(amountKobo) || amountKobo <= 0) {
    const err = new Error('Withdrawal amount must be a positive integer in kobo');
    err.statusCode = 400;
    throw err;
  }

  const { data, error } = await createStudentClient(supabaseJwt).rpc('request_tutor_withdrawal', {
    p_amount_kobo: amountKobo
  });

  if (error) {
    const err = new Error(error.message || 'Withdrawal request failed');
    err.statusCode = 400;
    throw err;
  }

  return data;
}

// ── 10. Fetch Banks List (helper) ─────────────────────────────────────────────

/**
 * Returns list of Nigerian banks from Paystack.
 * Cached in memory for 1 hour to avoid excessive Paystack calls.
 */
let banksCache = null;
let banksCacheTime = 0;
const BANKS_CACHE_TTL = 60 * 60 * 1000; // 1 hour

export async function getNigerianBanks() {
  if (banksCache && Date.now() - banksCacheTime < BANKS_CACHE_TTL) {
    return banksCache;
  }

  try {
    const result = await paystackRequest('/bank?currency=NGN&perPage=100', 'GET');
    const banks  = (result.data || []).map((b) => ({
      id:   b.id,
      name: b.name,
      code: b.code
    }));
    banksCache     = banks;
    banksCacheTime = Date.now();
    return banks;
  } catch (e) {
    // Return common Nigerian banks as fallback in test mode
    return [
      { id: 1,  name: 'Access Bank',          code: '044' },
      { id: 2,  name: 'GT Bank',               code: '058' },
      { id: 3,  name: 'First Bank of Nigeria', code: '011' },
      { id: 4,  name: 'Zenith Bank',           code: '057' },
      { id: 5,  name: 'UBA',                   code: '033' },
      { id: 6,  name: 'Union Bank',            code: '032' },
      { id: 7,  name: 'Sterling Bank',         code: '232' },
      { id: 8,  name: 'Polaris Bank',          code: '076' },
      { id: 9,  name: 'Wema Bank',             code: '035' },
      { id: 10, name: 'Fidelity Bank',         code: '070' },
      { id: 11, name: 'Ecobank',               code: '050' },
      { id: 12, name: 'Opay',                  code: '100004' },
      { id: 13, name: 'Kuda Bank',             code: '090267' },
      { id: 14, name: 'PalmPay',               code: '999991' }
    ];
  }
}
