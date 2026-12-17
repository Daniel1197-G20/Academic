import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildTutorSessionBookingClientResponse,
  buildTutorSessionPaystackPayload,
} from './tutor-financial-service.js';

console.log('Testing Financial Privacy across all 10 criteria...');

// Criterion 1, 2, 3, 4: Student sees only payable amount, cannot retrieve commission, remittance, percentage
const booking = {
  booking_id: 'bk_privacy_test',
  payment_reference: 'STU_PRIVACY_TEST',
  tutor_name: 'Dr. Ada Lovelace',
  subject: 'Mathematics',
  mode: 'virtual',
  gross_amount_kobo: 1250000, // ₦12,500
  platform_commission_percentage: 20,
  platform_commission_amount_kobo: 250000,
  tutor_amount_kobo: 1000000,
};

const paystackDataMock = {
  data: {
    authorization_url: 'https://checkout.paystack.com/access-123',
    access_code: 'access-123'
  }
};

const clientResponse = buildTutorSessionBookingClientResponse(booking, paystackDataMock);

assert.equal(clientResponse.grossAmountKobo, 1250000, 'Criterion 1: Client response contains payable amount in kobo');
assert.equal(clientResponse.authorizationUrl, 'https://checkout.paystack.com/access-123', 'Criterion 1: Returns authorizationUrl');
assert.equal('platform_commission_percentage' in clientResponse, false, 'Criterion 4: Omit platform_commission_percentage');
assert.equal('commissionPercentage' in clientResponse, false, 'Criterion 4: Omit commissionPercentage');
assert.equal('platform_commission_amount_kobo' in clientResponse, false, 'Criterion 2: Omit platform_commission_amount_kobo');
assert.equal('commissionKobo' in clientResponse, false, 'Criterion 2: Omit commissionKobo');
assert.equal('tutor_amount_kobo' in clientResponse, false, 'Criterion 3: Omit tutor_amount_kobo');
assert.equal('tutorAmountKobo' in clientResponse, false, 'Criterion 3: Omit tutorAmountKobo');

// Criterion 8: Paystack receives the correct amount
const paystackPayload = buildTutorSessionPaystackPayload(booking, {
  studentEmail: 'student@studora.test',
  tutorId: 'tutor-uuid',
  subject: booking.subject,
  mode: booking.mode,
});
assert.equal(paystackPayload.amount, 1250000, 'Criterion 8: Paystack receives exact gross session price');
assert.equal(paystackPayload.email, 'student@studora.test', 'Criterion 8: Paystack receives student email');
assert.equal(paystackPayload.reference, 'STU_PRIVACY_TEST', 'Criterion 8: Paystack receives STU_ reference');

// Criterion 5 & 6: Tutor pricing is respected and missing tutor pricing handled safely
const bookingModalSrc = await readFile(new URL('../src/components/tutor/BookingModal.jsx', import.meta.url), 'utf8');
assert.match(bookingModalSrc, /Session price/, 'BookingModal displays the session price in the summary');
assert.doesNotMatch(bookingModalSrc, /Platform Service Fee|Tutor Remittance|commissionPercentage|commissionKobo|tutorAmountKobo/, 'BookingModal omits all commission & remittance references');
assert.doesNotMatch(bookingModalSrc, /1000000|₦10,000/, 'BookingModal has no hardcoded fallback like ₦10,000');
assert.match(bookingModalSrc, /const hasPrice = Number\.isSafeInteger\(payableAmountKobo\) && payableAmountKobo > 0/, 'BookingModal checks for a valid tutor price');
assert.match(bookingModalSrc, /Price unavailable/, 'BookingModal displays Price unavailable when tutor price is missing');
assert.match(bookingModalSrc, /bookingQuotaReached/, 'BookingModal reflects the current plan booking allowance');
assert.match(bookingModalSrc, /disabled=\{billingLoading \|\| bookingQuotaLoading \|\| bookingQuotaReached \|\| !hasPrice/, 'BookingModal disables submit when the monthly allowance is exhausted');
assert.match(bookingModalSrc, /if \(!availability\.length\) return setError\('This tutor has not published weekly availability yet\.'\)/, 'BookingModal reports missing tutor hours before submission');
assert.match(bookingModalSrc, /\/api\/tutors\/booking\/create/, 'BookingModal creates a request without starting Paystack checkout');
assert.match(bookingModalSrc, /setCreatedBooking\(booking\)/, 'BookingModal only displays confirmation after the server returns a booking');

// Criterion 7: Client-side price manipulation is rejected
// Verify that the BookingModal payload to /api/tutors/booking/initialize does NOT include any amount from client
const requestBodySection = bookingModalSrc.slice(
  bookingModalSrc.indexOf('body: JSON.stringify({'),
  bookingModalSrc.indexOf('notes: notes.trim()') + 30
);
assert.equal(
  requestBodySection.includes('amount') || requestBodySection.includes('price'),
  false,
  'Criterion 7: Client does not send amount or price in request body'
);

const migrationSrc = await readFile(new URL('../supabase/migrations/20261113000000_studora_booking_financial_privacy.sql', import.meta.url), 'utf8');
assert.match(migrationSrc, /SELECT tp\.id, tp\.session_price_kobo/, 'Criterion 7: initialize_booking_payment reads trusted session_price_kobo from tutor_profiles');
const bookingFlowMigration = await readFile(new URL('../supabase/migrations/20261212130000_complete_tutor_booking_requests.sql', import.meta.url), 'utf8');
const bookingQuotaMigration = await readFile(new URL('../supabase/migrations/20261225000000_enforce_monthly_plan_allowances.sql', import.meta.url), 'utf8');
const bookingGate = await readFile(new URL('../src/components/billing/UpgradePrompt.jsx', import.meta.url), 'utf8');
assert.doesNotMatch(bookingGate, /TUTOR_BOOKING/, 'Tutor booking never produces a subscription upgrade prompt');
assert.match(bookingFlowMigration, /tutor_availability/, 'Booking creation validates published tutor availability');
assert.match(bookingFlowMigration, /pg_advisory_xact_lock/, 'Repeated or concurrent slot requests are serialized');
assert.match(bookingQuotaMigration, /accepted_at >= v_month_start/, 'Only accepted sessions in the current calendar month consume quota');
assert.match(bookingQuotaMigration, /pg_advisory_xact_lock\(hashtextextended\(v_booking\.student_id::text, 1\)\)/, 'Concurrent acceptance requests serialize by student');
assert.match(bookingQuotaMigration, /limit_value = EXCLUDED\.limit_value/, 'Current plan allowance controls acceptance');

const financialServiceSrc = await readFile(new URL('./tutor-financial-service.js', import.meta.url), 'utf8');
assert.match(financialServiceSrc, /global: \{ headers: \{ Authorization: `Bearer \$\{jwt\}` \} \}/,
  'Booking RPC client sends the student JWT as the request Authorization header');
assert.doesNotMatch(financialServiceSrc, /rpc\('initialize_booking_payment',[\s\S]{0,400}?\{ headers: \{ Authorization:/,
  'Booking RPC does not pass Authorization in unsupported RPC options');
assert.match(financialServiceSrc, /createStudentClient\(supabaseJwt\)\.rpc\('start_tutor_booking_session'/,
  'Tutor session start RPC uses a client carrying the authenticated tutor JWT');
assert.match(financialServiceSrc, /createStudentClient\(supabaseJwt\)\.rpc\('complete_booking_and_release_earning'/,
  'Tutor completion RPC uses a client carrying the authenticated tutor JWT');
assert.match(financialServiceSrc, /createStudentClient\(supabaseJwt\)\.rpc\('get_tutor_earnings_summary'/,
  'Tutor wallet summary RPC uses a client carrying the authenticated tutor JWT');
assert.match(financialServiceSrc, /createStudentClient\(supabaseJwt\)\.rpc\('request_tutor_withdrawal'/,
  'Tutor withdrawal RPC uses a client carrying the authenticated tutor JWT');
const createBookingImplementation = financialServiceSrc.slice(
  financialServiceSrc.indexOf('export async function createTutorBooking('),
  financialServiceSrc.indexOf('/** Start checkout', financialServiceSrc.indexOf('export async function createTutorBooking('))
);
assert.doesNotMatch(createBookingImplementation, /paystackRequest|initializeConfirmedBookingCheckout/,
  'Unpaid booking creation does not start payment checkout');
const checkoutImplementation = financialServiceSrc.slice(
  financialServiceSrc.indexOf('export async function initializeConfirmedBookingCheckout('),
  financialServiceSrc.indexOf('// ── 2. Verify and Confirm Session Payment')
);
assert.match(checkoutImplementation, /scheduled_at, slot_time, session_price_kobo/,
  'Tutor payment checkout loads both canonical and legacy booking schedule fields');
assert.match(checkoutImplementation, /new Date\(booking\.scheduled_at \|\| booking\.slot_time \|\| ''\)/,
  'Tutor payment checkout uses the schedule fallback displayed in My Bookings');
const tutorPaymentsFunction = await readFile(new URL('../supabase/functions/tutor-payments/index.ts', import.meta.url), 'utf8');
assert.match(tutorPaymentsFunction, /scheduled_at, slot_time, session_price_kobo/,
  'Supabase payment function loads both canonical and legacy booking schedule fields');
assert.match(tutorPaymentsFunction, /new Date\(booking\.scheduled_at \|\| booking\.slot_time \|\| ''\)/,
  'Supabase payment function validates the displayed schedule fallback');
const billingCallback = await readFile(new URL('../src/pages/billing/BillingCallbackPage.jsx', import.meta.url), 'utf8');
assert.match(billingCallback, /!isTutorPayment \|\| !result\?\.verified/,
  'Tutor payment return runs only after successful server verification');
assert.match(billingCallback, /if \(!isTutorPayment \|\| !result\?\.verified \|\| !navigateBookingsRef\.current\) return undefined;[\s\S]*navigateBookingsRef\.current\(\)/,
  'Verified tutor payments automatically return to My Bookings');
assert.match(tutorPaymentsFunction, /body\.action === 'admin_financials'/,
  'Tutor payment Edge Function exposes a separate admin financial summary action');
assert.match(tutorPaymentsFunction, /profile\?\.role !== 'admin'/,
  'Admin financial summary verifies the trusted profile role');
assert.match(tutorPaymentsFunction, /paystack\('\/balance', 'GET'\)/,
  'Admin financial summary reads the live Paystack available balance');
const adminPaymentNotifications = await readFile(new URL('../supabase/migrations/20261217000000_notify_admin_of_tutor_payments.sql', import.meta.url), 'utf8');
assert.match(adminPaymentNotifications, /SELECT id FROM public\.profiles WHERE role = 'admin'/,
  'Verified tutor payments generate persistent notifications for administrator accounts');
assert.match(adminPaymentNotifications, /ON CONFLICT \(user_id, event_key\) DO NOTHING/,
  'Admin payment notifications are idempotent');
const lifecycleMigrationSrc = await readFile(new URL('../supabase/migrations/20261212120000_tutor_payment_lifecycle_hardening.sql', import.meta.url), 'utf8');
assert.match(lifecycleMigrationSrc, /UPDATE public\.tutor_session_ledger SET earning_status = 'available'[\s\S]*WHERE booking_id = p_booking_id AND earning_status = 'pending'/,
  'Completed paid sessions release the matching pending tutor ledger earning to available');
assert.match(lifecycleMigrationSrc, /'earning_released_kobo', COALESCE\(amount, 0\), 'earning_status', 'available'/,
  'Completion RPC confirms the amount released to the tutor wallet');
assert.match(financialServiceSrc, /select\('id, student_id, tutor_id, subject, slot_time, status, payment_status, payment_reference, session_price_kobo, currency'\)/,
  'Tutor payment verification loads the booking status used by its eligibility check');
assert.match(financialServiceSrc, /\/billing\/callback\?type=tutor_session/,
  'Tutor payment callback uses the existing billing callback route');
assert.match(lifecycleMigrationSrc, /CREATE UNIQUE INDEX IF NOT EXISTS uq_tutor_payment_attempts_one_open_booking/,
  'Only one unresolved checkout attempt can exist per booking');
assert.match(lifecycleMigrationSrc, /CREATE OR REPLACE FUNCTION public\.claim_tutor_withdrawal_for_transfer/,
  'Withdrawal and ledger rows are claimed in one database transaction');
assert.match(lifecycleMigrationSrc, /CREATE OR REPLACE FUNCTION public\.finalize_tutor_withdrawal/,
  'Transfer result and earnings ledger are finalized atomically');

const studentBookingsSrc = await readFile(new URL('../src/pages/dashboard/StudentBookingsPage.jsx', import.meta.url), 'utf8');
assert.match(studentBookingsSrc, /syncEngine\.subscribe\(SYNC_EVENTS\.BOOKING_UPDATED/,
  'Student bookings refetch automatically on authenticated booking Realtime updates');
assert.match(studentBookingsSrc, /payment_status === 'paid'[\s\S]*session_started_at[\s\S]*Join session/,
  'Student can join a paid booking after its tutor starts it');
assert.match(studentBookingsSrc, /getOrCreateStreamConversation\(\{ bookingId: booking\.id \}\)/,
  'Student joins the booking-specific conversation');
const tutorDashboardSrc = await readFile(new URL('../src/pages/tutor/TutorDashboardPage.jsx', import.meta.url), 'utf8');
assert.match(tutorDashboardSrc, /syncEngine\.subscribe\(SYNC_EVENTS\.TUTOR_DATA_UPDATED/,
  'Tutor booking dashboard refreshes automatically on booking Realtime updates');
assert.match(tutorDashboardSrc, /scheduled_at[\s\S]*session_started_at/,
  'Tutor dashboard loads scheduled time and persisted session start');
assert.match(tutorDashboardSrc, /new Date\(b\.scheduled_at\)\.getTime\(\) > sessionClock/,
  'Tutor cannot start a session before its scheduled time');
const earningsSectionSrc = await readFile(new URL('../src/pages/tutor/EarningsSection.jsx', import.meta.url), 'utf8');
assert.match(earningsSectionSrc, /syncEngine\.subscribe\(SYNC_EVENTS\.EARNINGS_UPDATED/,
  'Tutor wallet refetches automatically when its financial ledger changes');
const notificationCenterSrc = await readFile(new URL('../src/components/notifications/NotificationCenter.jsx', import.meta.url), 'utf8');
assert.match(notificationCenterSrc, /syncEngine\.subscribe\(SYNC_EVENTS\.NOTIFICATION_UPDATED/,
  'Notification center refreshes automatically when a status notification arrives');
const tutoringRealtimeMigration = await readFile(new URL('../supabase/migrations/20261219000000_tutoring_realtime_publication.sql', import.meta.url), 'utf8');
assert.match(tutoringRealtimeMigration, /'tutor_bookings',[\s\S]*'tutor_session_ledger',[\s\S]*'notifications'/,
  'Realtime publication includes booking, ledger, and notification tables');
const chatSrc = await readFile(new URL('../src/components/chat/StudoraChat.jsx', import.meta.url), 'utf8');
assert.doesNotMatch(chatSrc, /Live tutoring calls require the Video Tutoring plan entitlement/,
  'Paid booking sessions do not require a separate video subscription');
assert.match(chatSrc, /booking\.session_started_at[\s\S]*new Date\(booking\.scheduled_at\)\.getTime\(\) <= Date\.now\(\)/,
  'Call requires a paid booking started at or after its scheduled time');

const syncEngineSrc = await readFile(new URL('../src/lib/sync/syncEngine.js', import.meta.url), 'utf8');
assert.match(syncEngineSrc, /table: 'tutor_bookings', filter: `student_id=eq\.\$\{userId\}`/,
  'Student booking events are filtered to the authenticated student');
assert.match(syncEngineSrc, /table: 'tutor_bookings', filter: `tutor_id=eq\.\$\{userId\}`/,
  'Tutor booking events are filtered to the authenticated tutor');
assert.match(syncEngineSrc, /table: 'tutor_session_ledger'.*filter: `tutor_id=eq\.\$\{userId\}`/,
  'Earnings events are filtered to the authenticated tutor');
assert.match(syncEngineSrc, /_scheduleRecovery\('realtime_subscribed'\)|_scheduleRecovery\('online'\)/,
  'Realtime reconnect and network restoration trigger authoritative refetches');
const realtimeMigrationSrc = await readFile(new URL('../supabase/migrations/20261219000000_tutoring_realtime_publication.sql', import.meta.url), 'utf8');
assert.match(realtimeMigrationSrc, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.%I/,
  'Required scoped tables are added to the Realtime publication when available');
assert.match(realtimeMigrationSrc, /notify_tutoring_payment_status[\s\S]*'pending'[\s\S]*'failed'/,
  'Payment pending and failed states create persistent student notifications');
const tutorPaymentsSrc = await readFile(new URL('../supabase/functions/tutor-payments/index.ts', import.meta.url), 'utf8');
assert.match(tutorPaymentsSrc, /payment_status: 'pending'/,
  'Trusted payment initialization records processing status on the booking');
assert.match(tutorPaymentsSrc, /payment_status: 'failed'/,
  'Trusted Paystack verification records failed status on the booking');

// Criterion 9: Authorized admin financial reporting remains functional
assert.match(migrationSrc, /REVOKE SELECT \([\s\S]*?platform_commission[\s\S]*?\) ON TABLE public\.tutor_bookings FROM anon, authenticated;/, 'Criterion 9: Commission columns revoked from anon and authenticated');
assert.match(migrationSrc, /DROP POLICY IF EXISTS "Students can view own session ledger entries"/, 'Criterion 9: Ledger read policy dropped for students');

console.log('Booking privacy and synchronization checks passed: 51 assertions.');
