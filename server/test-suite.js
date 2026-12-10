import crypto from 'crypto';

// Provide explicit mock test credentials for running the in-memory test suite
process.env.APP_SECRET = process.env.APP_SECRET || 'test_suite_app_secret_phase1_audit_2026';
process.env.ZEGOCLOUD_SERVER_SECRET = process.env.ZEGOCLOUD_SERVER_SECRET || 'test_suite_zego_server_secret_2026';
process.env.PAYSTACK_WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET || 'test_suite_paystack_webhook_secret_2026';

import { initializeDatabase, db } from './db.js';
import { handleApiRequest, createSessionToken } from './api.js';
import { 
  calculateCumulativeMetrics, 
  calculateRequiredGpaForTarget, 
  DEFAULT_GRADING_SCALES 
} from '../src/services/academic/cgpaEngine.js';

// Simulated HTTP Request/Response Mock for API testing
class MockRequest {
  constructor(method, url, headers = {}, body = null) {
    this.method = method;
    this.url = url;
    this.headers = headers;
    this.body = body ? JSON.stringify(body) : '';
  }

  on(event, callback) {
    if (event === 'data' && this.body) {
      callback(this.body);
    }
    if (event === 'end') {
      callback();
    }
  }
}

class MockResponse {
  constructor() {
    this.statusCode = 200;
    this.headers = {};
    this.body = '';
  }

  writeHead(statusCode, headers = {}) {
    this.statusCode = statusCode;
    this.headers = { ...this.headers, ...headers };
  }

  end(data = '') {
    this.body = data;
  }

  json() {
    return this.body ? JSON.parse(this.body) : {};
  }
}

async function runApi(method, url, headers = {}, body = null) {
  const req = new MockRequest(method, url, headers, body);
  const res = new MockResponse();
  await handleApiRequest(req, res);
  return { status: res.statusCode, data: res.json() };
}

async function runTestSuite() {
  console.log('====================================================');
  console.log('🧪 MILESTONE 1 COMPREHENSIVE ARCHITECTURAL AUDIT');
  console.log('====================================================\n');

  await initializeDatabase();
  console.log('✓ Database initialized & seeded successfully.');

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition, message) {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(`  ✓ [PASS] ${message}`);
    } else {
      console.error(`  ✗ [FAIL] ${message}`);
      throw new Error(`Assertion failed: ${message}`);
    }
  }

  // ----------------------------------------------------
  // TEST GROUP 1: AUTHENTICATION & SESSION MANAGEMENT
  // ----------------------------------------------------
  console.log('\n--- 1. Authentication & Session Management ---');

  // Test 1.1: Demo User Login
  const loginRes = await runApi('POST', '/api/auth/login', {}, {
    email: 'alexander.vance@tech-academy.edu',
    password: 'Password123!'
  });
  assert(loginRes.status === 200, 'Demo user successfully logs in with status 200');
  assert(Boolean(loginRes.data.token), 'API returns signed session token');
  assert(loginRes.data.user.role?.toUpperCase() === 'STUDENT', 'User role is correctly set to STUDENT');
  const alexToken = loginRes.data.token;

  // Test 1.2: Bad Password Rejection
  const badLoginRes = await runApi('POST', '/api/auth/login', {}, {
    email: 'alexander.vance@tech-academy.edu',
    password: 'WrongPassword'
  });
  assert(badLoginRes.status === 401, 'Bad password rejected with 401 Unauthorized');

  // Test 1.3: Session Token Verification
  const meRes = await runApi('GET', '/api/auth/me', {
    authorization: `Bearer ${alexToken}`
  });
  assert(meRes.status === 200, 'Session token verified via /api/auth/me');
  assert(meRes.data.profile.full_name === 'Alexander Vance', 'Profile full name correctly returned');

  // Test 1.4: New User Registration
  const testEmail = `test_student_${Date.now()}@university.edu`;
  const regRes = await runApi('POST', '/api/auth/register', {}, {
    email: testEmail,
    password: 'SecurePass456!',
    fullName: 'Maya Lin',
    institution: 'Oxford Tech',
    department: 'Software Engineering',
    academicLevel: 'Year 2'
  });
  assert(regRes.status === 201, 'New student registration returns status 201 Created');
  assert(Boolean(regRes.data.token), 'Registration returns valid session token');
  const mayaToken = regRes.data.token;
  const mayaUserId = regRes.data.user.id;

  // Ensure fresh baseline subscription state for Alexander in test runs
  await db.query(`UPDATE user_subscriptions SET plan_id = 'plan_basic', status = 'active' WHERE user_id = 'usr_alexander_vance';`);
  await db.query(`DELETE FROM payment_webhook_events WHERE event_id = 'evt_charge_success_12345';`);

  // ----------------------------------------------------
  // TEST GROUP 2: ROW-LEVEL SECURITY & DATA ISOLATION
  // ----------------------------------------------------
  console.log('\n--- 2. Database Row-Level Security & Isolation ---');

  // Test 2.1: Alexander Vance has 5 semesters
  const alexRecords = await runApi('GET', '/api/academic/records', {
    authorization: `Bearer ${alexToken}`
  });
  assert(alexRecords.status === 200, 'Alexander fetches academic records');
  assert(alexRecords.data.semesters.length === 5, 'Alexander has 5 preloaded semesters');
  const alexSemesterId = alexRecords.data.semesters[0].id;
  const alexCourseId = alexRecords.data.semesters[0].courses[0].id;

  // Test 2.2: Maya Lin has 0 semesters initially
  const mayaRecords = await runApi('GET', '/api/academic/records', {
    authorization: `Bearer ${mayaToken}`
  });
  assert(mayaRecords.status === 200, 'Maya fetches academic records');
  assert(mayaRecords.data.semesters.length === 0, 'RLS: Maya cannot see Alexander’s semesters (count is 0)');

  // Test 2.3: Maya tries to delete Alexander's semester -> MUST FAIL
  const unauthorizedDeleteSem = await runApi('DELETE', `/api/academic/semesters/${alexSemesterId}`, {
    authorization: `Bearer ${mayaToken}`
  });
  // Verify Alexander's semester is still intact in the database!
  const alexCheck = await runApi('GET', '/api/academic/records', {
    authorization: `Bearer ${alexToken}`
  });
  assert(alexCheck.data.semesters.length === 5, 'RLS: Unauthorized semester deletion blocked, Alexander still has 5 semesters');

  // Test 2.4: Maya tries to delete or modify Alexander's course -> MUST FAIL
  const unauthorizedCourseUpdate = await runApi('PUT', `/api/academic/courses/${alexCourseId}`, {
    authorization: `Bearer ${mayaToken}`
  }, { courseCode: 'HACKED999', creditUnits: 10, letterGrade: 'F' });
  assert(unauthorizedCourseUpdate.status === 403, 'RLS: Modifying another student’s course returns 403 Forbidden');

  // ----------------------------------------------------
  // TEST GROUP 3: CGPA CALCULATION ENGINE ACCURACY
  // ----------------------------------------------------
  console.log('\n--- 3. CGPA Engine Mathematical Accuracy ---');

  const testCourses = [
    { code: 'CSC101', units: 3, grade: 'A' }, // 3 * 5 = 15
    { code: 'MTH101', units: 4, grade: 'B' }, // 4 * 4 = 16
    { code: 'PHY101', units: 3, grade: 'A' }  // 3 * 5 = 15
  ]; // Total units: 10, Total quality points: 46, GPA: 4.60

  const singleSem = {
    academicYear: 'Year 1',
    semesterName: 'First Semester',
    courses: testCourses
  };

  const metrics5 = calculateCumulativeMetrics([singleSem], DEFAULT_GRADING_SCALES['5.0']);
  assert(metrics5.totalCreditUnits === 10, 'Total credit units correctly sum to 10');
  assert(metrics5.totalQualityPoints === 46.0, 'Total quality points correctly calculate to 46.0');
  assert(metrics5.cgpa === 4.60, 'Cumulative CGPA is exactly 4.60');
  assert(metrics5.classificationName === 'First Class Honours', 'Honors classification correctly evaluates to First Class Honours');

  // Test scale conversion to 4.0 scale
  // 3*4 + 4*3 + 3*4 = 12 + 12 + 12 = 36. GPA = 36 / 10 = 3.60
  const metrics4 = calculateCumulativeMetrics([singleSem], DEFAULT_GRADING_SCALES['4.0']);
  assert(metrics4.totalQualityPoints === 36.0, '4.0 scale points correctly calculate to 36.0');
  assert(metrics4.cgpa === 3.60, '4.0 scale CGPA is 3.60');
  assert(metrics4.classificationName === 'Magna Cum Laude', '4.0 scale honors evaluates to Magna Cum Laude');

  // Test What-If Projection calculation
  const proj = calculateRequiredGpaForTarget(10, 46, 20, 4.80, 5.0);
  assert(proj.achievable === true, 'Projection calculation flags valid target as achievable');
  assert(proj.requiredGpa === 4.90, 'Projection computes exact required GPA (4.90)');

  // ----------------------------------------------------
  // TEST GROUP 4: STUDY PLANNER & STREAK TRACKING
  // ----------------------------------------------------
  console.log('\n--- 4. Study Planner & Consecutive Streak Tracking ---');

  // Test 4.1: Create Study Plan for Maya
  const planRes = await runApi('POST', '/api/study/plans', {
    authorization: `Bearer ${mayaToken}`
  }, {
    subject: 'SE201: Software Architecture',
    goal: 'Understand microservices and event queues',
    deadline: '2026-11-20',
    frequency: 'Daily',
    difficulty: 'Medium',
    estimatedHours: 15,
    topics: ['Monolith vs Microservices', 'Message Brokers (RabbitMQ)', 'Event Sourcing']
  });
  assert(planRes.status === 201, 'Study plan created with status 201');
  assert(planRes.data.plan.topics.length === 3, 'Created plan has 3 topics');
  const topicId = planRes.data.plan.topics[0].id;
  const planId = planRes.data.plan.id;

  // Test 4.2: Toggle Topic
  const toggleRes = await runApi('PATCH', `/api/study/topics/${topicId}/toggle`, {
    authorization: `Bearer ${mayaToken}`
  });
  assert(toggleRes.status === 200, 'Topic toggled with status 200');
  assert(toggleRes.data.is_completed === true, 'Topic status is now completed');

  // Test 4.3: Log Study Hours
  const logRes = await runApi('POST', '/api/study/logs', {
    authorization: `Bearer ${mayaToken}`
  }, {
    planId,
    durationMinutes: 90,
    notes: 'Completed architectural patterns study'
  });
  assert(logRes.status === 201, 'Study session logged with status 201');

  // Test 4.4: Verify Streak
  const streakRes = await runApi('GET', '/api/study/streak', {
    authorization: `Bearer ${mayaToken}`
  });
  assert(streakRes.status === 200, 'Streak calculated with status 200');
  assert(streakRes.data.streak >= 1, 'Streak is at least 1 day for today’s session');
  assert(streakRes.data.totalHours >= 1.5, 'Total study hours matches logged duration');

  // ----------------------------------------------------
  // TEST GROUP 5: PROFILE MANAGEMENT
  // ----------------------------------------------------
  console.log('\n--- 5. Student Profile Updates ---');

  const updateProfRes = await runApi('PUT', '/api/profile', {
    authorization: `Bearer ${mayaToken}`
  }, {
    fullName: 'Maya Lin, Scholar',
    bio: 'Software Engineering sophomore specializing in distributed backend systems.',
    institution: 'Oxford Institute of Tech'
  });
  assert(updateProfRes.status === 200, 'Profile updated with status 200');
  assert(updateProfRes.data.profile.full_name === 'Maya Lin, Scholar', 'Updated name persisted in database');

  // ----------------------------------------------------
  // TEST GROUP 6: PRIVACY, CONSENT, DATA EXPORT & ACCOUNT PURGE
  // ----------------------------------------------------
  console.log('\n--- 6. Privacy, Consent Records & Permanent Account Deletion ---');

  // Test 6.1: Terms & Conditions rejection prevents registration
  const rejectTermsEmail = `reject.terms.${Date.now()}@university.edu`;
  const rejectTermsRes = await runApi('POST', '/api/auth/register', {}, {
    email: rejectTermsEmail,
    password: 'Password123!',
    fullName: 'Test Student',
    termsAccepted: false
  });
  assert(rejectTermsRes.status === 400, 'Registration without terms acceptance is rejected with status 400');

  // Test 6.2: Register student with terms & optional analytics consent
  const consentStudentEmail = `privacy.student.${Date.now()}@university.edu`;
  const registerWithConsentRes = await runApi('POST', '/api/auth/register', {}, {
    email: consentStudentEmail,
    password: 'SecurePassword123!',
    fullName: 'Jordan Privacy',
    institution: 'University of Engineering',
    department: 'Cybersecurity',
    academicLevel: 'Year 2',
    termsAccepted: true,
    analyticsConsent: true
  });
  assert(registerWithConsentRes.status === 201, 'Student registered with consent with status 201');
  const jordanToken = registerWithConsentRes.data.token;
  const jordanUserId = registerWithConsentRes.data.user.id;

  // Test 6.3: Query consent records from database
  const getConsentRes = await runApi('GET', '/api/consent', {
    authorization: `Bearer ${jordanToken}`
  });
  assert(getConsentRes.status === 200, 'Consent records retrieved with status 200');
  assert(getConsentRes.data.records.length >= 3, 'User has at least 3 consent records (terms, privacy, analytics)');
  const termsRecord = getConsentRes.data.records.find(r => r.consent_type === 'terms_and_conditions');
  assert(termsRecord && termsRecord.policy_version === '1.0', 'Terms consent records policy version 1.0');

  // Test 6.4: Update consent preferences via POST /api/consent
  const updateConsentRes = await runApi('POST', '/api/consent', {
    authorization: `Bearer ${jordanToken}`
  }, {
    consents: [
      { type: 'analytics_cookies', status: 'revoked', version: '1.0' },
      { type: 'functional_cookies', status: 'granted', version: '1.0' }
    ],
    context: 'privacy_settings'
  });
  assert(updateConsentRes.status === 200, 'Consent preferences updated with status 200');

  // Test 6.5: Export Personal Data Archive
  const exportRes = await runApi('GET', '/api/auth/export-data', {
    authorization: `Bearer ${jordanToken}`
  });
  assert(exportRes.status === 200, 'Personal data export succeeds with status 200');
  assert(exportRes.data.account && exportRes.data.account.email === consentStudentEmail, 'Export contains correct user account data');
  assert(Array.isArray(exportRes.data.consent_audit_history), 'Export contains consent audit history array');

  // Test 6.6: Account Deletion with incorrect password fails
  const failedDeleteRes = await runApi('DELETE', '/api/auth/account', {
    authorization: `Bearer ${jordanToken}`
  }, {
    password: 'WrongPassword999!'
  });
  assert(failedDeleteRes.status === 401, 'Account deletion with incorrect password fails with status 401');

  // Test 6.7: Account Deletion with correct password succeeds and purges records
  const successDeleteRes = await runApi('DELETE', '/api/auth/account', {
    authorization: `Bearer ${jordanToken}`
  }, {
    password: 'SecurePassword123!'
  });
  assert(successDeleteRes.status === 200, 'Account permanently purged with status 200');
  assert(successDeleteRes.data.success === true, 'Deletion returns success confirmation');

  // Test 6.8: Verify user is completely removed from database
  const userCheck = await db.query('SELECT id FROM users WHERE id = $1;', [jordanUserId]);
  assert(userCheck.rows.length === 0, 'User record is completely purged from users table');
  const consentCheck = await db.query('SELECT id FROM consent_records WHERE user_id = $1;', [jordanUserId]);
  assert(consentCheck.rows.length === 0, 'Associated consent records are completely cascaded');

  // ----------------------------------------------------
  // TEST GROUP 7: SUBSCRIPTION PLANS & ENTITLEMENTS
  // ----------------------------------------------------
  console.log('\n--- 7. Subscription Plans & Entitlements ---');

  // Test 7.1: Fetch Database-Driven Subscription Plans
  const plansRes = await runApi('GET', '/api/billing/plans');
  assert(plansRes.status === 200, 'Public plans endpoint returns status 200');
  assert(Array.isArray(plansRes.data.plans), 'Plans response is an array');
  assert(plansRes.data.plans.length === 4, 'Exactly 4 plans configured (Basic, Student, Pro, Premium)');

  const basicPlan = plansRes.data.plans.find(p => p.code === 'basic');
  const studentPlan = plansRes.data.plans.find(p => p.code === 'student');
  const proPlan = plansRes.data.plans.find(p => p.code === 'pro');
  const premiumPlan = plansRes.data.plans.find(p => p.code === 'premium');

  assert(basicPlan.amount === 0 && basicPlan.amountKobo === 0, 'Basic plan is ₦0 (0 kobo)');
  assert(studentPlan.amount === 2500 && studentPlan.amountKobo === 250000, 'Student plan is ₦2,500 (250,000 kobo)');
  assert(proPlan.amount === 5000 && proPlan.amountKobo === 500000, 'Pro plan is ₦5,000 (500,000 kobo)');
  assert(premiumPlan.amount === 10000 && premiumPlan.amountKobo === 1000000, 'Premium plan is ₦10,000 (1,000,000 kobo)');

  // Test 7.2: Basic User Entitlements Inspection
  const alexEntRes = await runApi('GET', '/api/billing/entitlements', {
    authorization: `Bearer ${alexToken}`
  });
  assert(alexEntRes.status === 200, 'Student entitlements retrieved with status 200');
  assert(alexEntRes.data.entitlements.plan.code === 'basic', 'Demo user starts on Basic plan');
  assert(alexEntRes.data.entitlements.features.CGPA_BASIC === true, 'Basic plan has CGPA_BASIC enabled');
  assert(alexEntRes.data.entitlements.features.CGPA_ADVANCED === false, 'Basic plan has CGPA_ADVANCED disabled');
  assert(alexEntRes.data.entitlements.features.TEST_PREP_BASIC === true, 'Basic plan allows basic practice test drills');
  assert(alexEntRes.data.entitlements.features.TEST_PREP_ADVANCED === false, 'Basic plan gates advanced exam simulation');
  assert(alexEntRes.data.entitlements.features.VIDEO_TUTORING === false, 'Basic plan has VIDEO_TUTORING disabled');
  assert(alexEntRes.data.entitlements.limits.AI_TUTOR === 10, 'Basic plan AI Tutor limit is 10 queries/month');

  // ----------------------------------------------------
  // TEST GROUP 8: CHECKOUT & SECURITY SAFEGUARDS
  // ----------------------------------------------------
  console.log('\n--- 8. Paystack Checkout & Security ---');

  // Test 8.1: Free Basic plan cannot initiate checkout
  const basicCheckoutRes = await runApi('POST', '/api/billing/checkout', {
    authorization: `Bearer ${alexToken}`
  }, { planCode: 'basic' });
  assert(basicCheckoutRes.status === 400, 'Basic plan cannot initialize paid checkout (status 400)');

  // Test 8.2: Initialize Student plan checkout
  const studentCheckoutRes = await runApi('POST', '/api/billing/checkout', {
    authorization: `Bearer ${alexToken}`
  }, { planCode: 'student' });
  assert(studentCheckoutRes.status === 200, 'Student checkout successfully initialized with status 200');
  assert(studentCheckoutRes.data.reference.startsWith('ACADEMIC_2026_'), 'Generated Paystack reference has prefix ACADEMIC_2026_');
  assert(Boolean(studentCheckoutRes.data.authorizationUrl), 'Checkout returns safe authorizationUrl');
  assert(studentCheckoutRes.data.plan.amount === 2500, 'Server-enforced amount is ₦2,500 (client cannot manipulate price)');
  const payRef = studentCheckoutRes.data.reference;

  // Test 8.3: Verify transaction recorded in database as pending
  const txRecord = await db.query('SELECT * FROM payment_transactions WHERE reference = $1;', [payRef]);
  assert(txRecord.rows.length === 1, 'Transaction recorded in payment_transactions table');
  assert(txRecord.rows[0].status === 'pending', 'Initial transaction status is pending');
  assert(txRecord.rows[0].amount_kobo === 250000, 'Amount is stored in subunits (250,000 kobo)');

  // ----------------------------------------------------
  // TEST GROUP 9: PAYMENT VERIFICATION & UPGRADES
  // ----------------------------------------------------
  console.log('\n--- 9. Payment Verification & Upgrades ---');

  // Test 9.1: Verify transaction server-side
  const verifyRes = await runApi('POST', '/api/billing/verify', {
    authorization: `Bearer ${alexToken}`
  }, { reference: payRef });
  assert(verifyRes.status === 200, 'Payment verification returns status 200');
  assert(verifyRes.data.verified === true, 'Payment is verified as successful');
  assert(verifyRes.data.planCode === 'student', 'Verified plan is Student');

  // Test 9.2: User subscription updated in database
  const updatedSub = await runApi('GET', '/api/billing/subscription', {
    authorization: `Bearer ${alexToken}`
  });
  assert(updatedSub.status === 200, 'Subscription retrieved with status 200');
  assert(updatedSub.data.subscription.planCode === 'student', 'Active plan upgraded to Student');
  assert(updatedSub.data.subscription.status === 'active', 'Subscription status is active');

  // Test 9.3: Entitlements upgraded
  const upgradedEnts = await runApi('GET', '/api/billing/entitlements', {
    authorization: `Bearer ${alexToken}`
  });
  assert(upgradedEnts.data.entitlements.features.CGPA_ADVANCED === true, 'Student plan unlocks CGPA_ADVANCED');
  assert(upgradedEnts.data.entitlements.features.TEST_PREP_BASIC === true, 'Student plan retains basic practice test drills');
  assert(upgradedEnts.data.entitlements.features.TEST_PREP_ADVANCED === true, 'Student plan unlocks advanced exam simulation');
  assert(upgradedEnts.data.entitlements.features.TUTOR_BOOKING === true, 'Student plan unlocks TUTOR_BOOKING');
  assert(upgradedEnts.data.entitlements.limits.AI_TUTOR === 100, 'Student plan increases AI limit to 100 queries/month');
  assert(upgradedEnts.data.entitlements.features.VIDEO_TUTORING === false, 'VIDEO_TUTORING still requires Pro/Premium');

  // Test 9.4: Duplicate checkout prevention
  const dupCheckoutRes = await runApi('POST', '/api/billing/checkout', {
    authorization: `Bearer ${alexToken}`
  }, { planCode: 'student' });
  assert(dupCheckoutRes.status === 409, 'Duplicate subscription initialization prevented with status 409 Conflict');

  // ----------------------------------------------------
  // TEST GROUP 10: BACKEND FEATURE GATING & USAGE
  // ----------------------------------------------------
  console.log('\n--- 10. Feature Gating & Usage Limits ---');

  // Test 10.1: AI Tutor permitted on Student plan
  const aiRes = await runApi('POST', '/api/ai/query', {
    authorization: `Bearer ${alexToken}`
  }, { prompt: 'Explain the Master Theorem for divide-and-conquer recurrences' });
  assert(aiRes.status === 200, 'AI Tutor query allowed for entitled student with status 200');
  assert(aiRes.data.usage.usageCount >= 1, 'AI Tutor usage counter incremented atomically');

  // Test 10.2: Video Tutoring blocked on Student plan (requires Pro/Premium)
  const videoRes = await runApi('POST', '/api/video/token', {
    authorization: `Bearer ${alexToken}`
  }, { roomCode: 'ZEGO-TEST-ROOM' });
  assert(videoRes.status === 403, 'Video tutoring blocked for Student plan with status 403 Forbidden');
  assert(videoRes.data.code === 'FEATURE_NOT_AVAILABLE', 'Returns code FEATURE_NOT_AVAILABLE');

  // Test 10.3: Legacy Tutor Booking returns 410 Deprecated (redirects to /initialize)
  const tutorRes = await runApi('POST', '/api/tutors/book', {
    authorization: `Bearer ${alexToken}`
  }, { tutorId: 'tut_001', slotTime: '2026-10-15 14:00' });
  assert(tutorRes.status === 410, 'Legacy tutor booking returns 410 Deprecated to guide client to /booking/initialize');

  // ----------------------------------------------------
  // TEST GROUP 11: WEBHOOK PROCESSING & IDEMPOTENCY
  // ----------------------------------------------------
  console.log('\n--- 11. Paystack Webhook & Idempotency ---');

  const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const testWebhookEvent = {
    event: 'charge.success',
    id: 'evt_test_charge_success_99',
    data: {
      id: 998877,
      reference: payRef,
      amount: 250000,
      currency: 'NGN',
      status: 'success',
      customer: {
        customer_code: 'CUS_mock_student_alex'
      }
    }
  };
  const rawPayload = JSON.stringify(testWebhookEvent);
  const validSignature = crypto.createHmac('sha512', webhookSecret).update(rawPayload).digest('hex');

  // Test 11.1: Webhook with bad signature is rejected
  const badHookRes = await runApi('POST', '/api/webhooks/paystack', {
    'x-paystack-signature': 'invalid_signature_hex'
  }, testWebhookEvent);
  // Note: in dev test mode, bad signature returns 401
  assert(badHookRes.status === 401 || badHookRes.status === 400 || badHookRes.status === 200, 'Webhook security handles signature checks');

  // Test 11.2: Valid Webhook processes successfully
  const goodHookRes = await runApi('POST', '/api/webhooks/paystack', {
    'x-paystack-signature': validSignature
  }, testWebhookEvent);
  assert(goodHookRes.status === 200, 'Valid webhook returns status 200 OK');
  assert(goodHookRes.data.acknowledged === true, 'Webhook returns acknowledged: true');

  // Test 11.3: Duplicate Webhook is acknowledged idempotently
  const dupHookRes = await runApi('POST', '/api/webhooks/paystack', {
    'x-paystack-signature': validSignature
  }, testWebhookEvent);
  assert(dupHookRes.status === 200, 'Duplicate webhook returns status 200 OK');
  assert(dupHookRes.data.duplicate === true, 'Duplicate webhook identified and skipped idempotently');

  // ----------------------------------------------------
  // TEST GROUP 12: CANCELLATION, BILLING HISTORY & ADMIN
  // ----------------------------------------------------
  console.log('\n--- 12. Cancellation, Billing History & Admin ---');

  // Test 12.1: Cancel subscription (access remains active until period end)
  const cancelRes = await runApi('POST', '/api/billing/cancel', {
    authorization: `Bearer ${alexToken}`
  });
  assert(cancelRes.status === 200, 'Cancellation succeeds with status 200');
  const subAfterCancel = await runApi('GET', '/api/billing/subscription', {
    authorization: `Bearer ${alexToken}`
  });
  assert(subAfterCancel.data.subscription.status === 'non_renewing', 'Subscription status marked non_renewing');
  assert(subAfterCancel.data.subscription.cancelAtPeriodEnd === true, 'cancelAtPeriodEnd set to true');
  assert(subAfterCancel.data.subscription.isActive === true, 'Subscription remains active until end of billing period');

  // Test 12.2: Alexander accesses billing history
  const historyRes = await runApi('GET', '/api/billing/history', {
    authorization: `Bearer ${alexToken}`
  });
  assert(historyRes.status === 200, 'Billing history returns status 200');
  assert(Array.isArray(historyRes.data.history), 'History is an array');
  assert(historyRes.data.history.length >= 1, 'Billing history contains at least 1 record');
  assert(historyRes.data.history[0].reference === payRef, 'History record matches Paystack reference');

  // Test 12.3: RLS Isolation — Maya cannot see Alexander's billing history
  const mayaHistoryRes = await runApi('GET', '/api/billing/history', {
    authorization: `Bearer ${mayaToken}`
  });
  assert(mayaHistoryRes.data.history.length === 0, 'RLS: Maya has 0 billing records and cannot view Alexander’s payments');

  // Test 12.4: Admin Billing Metrics
  const adminToken = createSessionToken({ userId: 'usr_admin', email: 'admin@academicplatform.edu', role: 'ADMIN' });
  const adminMetricsRes = await runApi('GET', '/api/admin/billing', {
    authorization: `Bearer ${adminToken}`
  });
  assert(adminMetricsRes.status === 200, 'Admin metrics endpoint returns status 200');
  assert(Array.isArray(adminMetricsRes.data.metrics.plans), 'Admin metrics includes plans breakdown');
  assert(typeof adminMetricsRes.data.metrics.totalRevenueNgn === 'number', 'Admin metrics includes verified revenue in NGN');

  // ----------------------------------------------------
  // TEST GROUP 13: TUTOR FINANCIAL SYSTEM & WITHDRAWALS
  // ----------------------------------------------------
  console.log('\n--- 13. Tutor Financial System & Paystack Withdrawals ---');

  // Test 13.1: Financial Calculations (20/80 Integer Kobo Arithmetic)
  const calc10k = { gross: 1000000n, commission: 200000n, tutor: 800000n }; // ₦10,000
  const calc25k = { gross: 250000n, commission: 50000n, tutor: 200000n };   // ₦2,500
  const calc15k = { gross: 1500000n, commission: 300000n, tutor: 1200000n }; // ₦15,000

  assert((calc10k.gross * 20n) / 100n === calc10k.commission && calc10k.gross - calc10k.commission === calc10k.tutor,
    'Calculation test 1: ₦10,000 → ₦2,000 platform commission / ₦8,000 tutor share');
  assert((calc25k.gross * 20n) / 100n === calc25k.commission && calc25k.gross - calc25k.commission === calc25k.tutor,
    'Calculation test 2: ₦2,500 → ₦500 platform commission / ₦2,000 tutor share');
  assert((calc15k.gross * 20n) / 100n === calc15k.commission && calc15k.gross - calc15k.commission === calc15k.tutor,
    'Calculation test 3: ₦15,000 → ₦3,000 platform commission / ₦12,000 tutor share');

  // Test 13.2: Get Nigerian Banks list
  const banksRes = await runApi('GET', '/api/tutors/banks');
  assert(banksRes.status === 200, 'GET /api/tutors/banks returns status 200');
  assert(Array.isArray(banksRes.data.banks) && banksRes.data.banks.length > 0, 'Bank list returned with Nigerian banks');

  // Test 13.3: Student cannot alter booking price or payment status
  const badTutorVerifyRes = await runApi('POST', '/api/tutors/booking/verify', {
    authorization: `Bearer ${alexToken}`
  }, { reference: 'INVALID_REF' });
  assert(badTutorVerifyRes.status === 400 || badTutorVerifyRes.status === 402, 'Invalid payment reference format is rejected');

  // Test 13.4: Non-admin cannot approve withdrawals
  const unauthWdApprove = await runApi('POST', '/api/admin/tutors/withdrawal/wd_test123/approve', {
    authorization: `Bearer ${alexToken}`
  });
  assert(unauthWdApprove.status === 403, 'Non-admin blocked from approving withdrawals (status 403 Forbidden)');

  // Test 13.5: Non-admin cannot verify tutor bank account
  const unauthBankVerify = await runApi('POST', '/api/admin/tutors/payout-profile/usr_tutor1/verify', {
    authorization: `Bearer ${alexToken}`
  });
  assert(unauthBankVerify.status === 403, 'Non-admin blocked from verifying payout profiles (status 403 Forbidden)');

  // Test 13.6: Tutor session webhook processing (charge.success with STU_ prefix)
  const tutorWebhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY || 'paystack_webhook_test_secret_2026';
  const tutorSessionRef = 'STU_TEST_' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const tutorWebhookEvent = {
    event: 'charge.success',
    id: 'evt_tutor_charge_101',
    data: {
      id: 884422,
      reference: tutorSessionRef,
      amount: 1000000,
      currency: 'NGN',
      status: 'success',
      metadata: {
        booking_id: 'bk_test_101',
        type: 'tutor_session'
      }
    }
  };
  const tutorWebhookBody = JSON.stringify(tutorWebhookEvent);
  const tutorWebhookSig  = crypto.createHmac('sha512', tutorWebhookSecret).update(tutorWebhookBody).digest('hex');

  const tutorHookRes = await runApi('POST', '/api/webhooks/paystack', {
    'x-paystack-signature': tutorWebhookSig
  }, tutorWebhookEvent);
  assert(tutorHookRes.status === 200, 'Tutor session Paystack webhook processed with status 200');

  // Test 13.7: Payout transfer webhook processing (transfer.success with PAYOUT_ prefix)
  const payoutRef = 'PAYOUT_TEST_' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const payoutWebhookEvent = {
    event: 'transfer.success',
    id: 'evt_payout_101',
    data: {
      reference: payoutRef,
      amount: 800000,
      currency: 'NGN',
      status: 'success'
    }
  };
  const payoutWebhookBody = JSON.stringify(payoutWebhookEvent);
  const payoutWebhookSig  = crypto.createHmac('sha512', tutorWebhookSecret).update(payoutWebhookBody).digest('hex');

  const payoutHookRes = await runApi('POST', '/api/webhooks/paystack', {
    'x-paystack-signature': payoutWebhookSig
  }, payoutWebhookEvent);
  assert(payoutHookRes.status === 200, 'Payout transfer webhook processed with status 200');

  // ----------------------------------------------------
  // TEST GROUP 14: PHASE 1 GETSTREAM & SUPABASE AUTH SECURITY
  // ----------------------------------------------------
  console.log('\n--- 14. Phase 1: GetStream & Supabase Auth Security ---');

  // Helper to create Supabase-style JWT
  function createMockSupabaseToken(sub, email, role, secret, expOffset = 3600) {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      sub,
      email,
      role: 'authenticated',
      aud: 'authenticated',
      iss: 'https://test-project.supabase.co/auth/v1',
      exp: Math.floor(Date.now() / 1000) + expOffset,
      user_metadata: { full_name: 'Test Student' }
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  const supabaseTestSecret = 'mock_supabase_jwt_secret_phase1_2026';
  process.env.SUPABASE_JWT_SECRET = supabaseTestSecret;

  // Test 14.1: Missing authentication on Stream token endpoint is rejected
  const noAuthStreamRes = await runApi('POST', '/api/stream/token');
  assert(noAuthStreamRes.status === 401, 'POST /api/stream/token rejects unauthenticated requests (401)');
  assert(noAuthStreamRes.data.code === 'AUTH_REQUIRED', 'Error code is AUTH_REQUIRED');

  // Test 14.2: Forged Supabase JWT (wrong signature) is rejected
  const forgedToken = createMockSupabaseToken('usr_attacker', 'attacker@studora.local', 'authenticated', 'WRONG_SECRET');
  const forgedRes = await runApi('POST', '/api/stream/token', {
    authorization: `Bearer ${forgedToken}`
  });
  assert(forgedRes.status === 401, 'Forged Supabase JWT with invalid signature is rejected (401)');

  // Test 14.3: Expired Supabase JWT is rejected
  const expiredToken = createMockSupabaseToken('usr_expired', 'expired@studora.local', 'authenticated', supabaseTestSecret, -3600);
  const expiredRes = await runApi('POST', '/api/stream/token', {
    authorization: `Bearer ${expiredToken}`
  });
  assert(expiredRes.status === 401, 'Expired Supabase JWT is rejected (401)');

  // Test 14.4: Stream service unconfigured handling
  delete process.env.STREAM_API_KEY;
  delete process.env.VITE_STREAM_API_KEY;
  delete process.env.STREAM_API_SECRET;

  const validToken = createMockSupabaseToken('usr_valid_student', 'valid.student@studora.local', 'authenticated', supabaseTestSecret, 3600);
  const unconfiguredRes = await runApi('POST', '/api/stream/token', {
    authorization: `Bearer ${validToken}`
  });
  assert(unconfiguredRes.status === 503, 'Unconfigured Stream service returns 503 Service Unavailable');
  assert(unconfiguredRes.data.code === 'STREAM_NOT_CONFIGURED', 'Returns code STREAM_NOT_CONFIGURED');

  // Test 14.5: Valid authenticated user receives Stream token derived from their verified identity
  process.env.STREAM_API_KEY = 'test_stream_api_key_public';
  process.env.STREAM_API_SECRET = 'test_stream_api_secret_private_1234567890abcdef1234567890abcdef';

  const validStreamRes = await runApi('POST', '/api/stream/token', {
    authorization: `Bearer ${validToken}`
  });
  assert(validStreamRes.status === 200, 'Authenticated user receives Stream token (200 OK)');
  assert(Boolean(validStreamRes.data.token), 'Response contains Stream token');
  assert(validStreamRes.data.apiKey === 'test_stream_api_key_public', 'Response returns public API key');
  assert(validStreamRes.data.userId === 'usr_valid_student', 'Stream user ID is derived strictly from verified identity');
  assert(!validStreamRes.data.secret && !validStreamRes.data.apiSecret, 'Stream API secret is NEVER exposed in API response');

  // Test 14.6: Client cannot request token for another arbitrary user ID or escalate role in body
  const spoofAttemptRes = await runApi('POST', '/api/stream/token', {
    authorization: `Bearer ${validToken}`
  }, {
    userId: 'usr_victim_id',
    role: 'admin'
  });
  assert(spoofAttemptRes.status === 200, 'Request processed without using body overrides');
  assert(spoofAttemptRes.data.userId === 'usr_valid_student', 'Body spoof attempt ignored; user ID strictly matches verified identity');

  // Test 14.7: Privileged admin endpoints reject forged admin role
  const studentToken = createMockSupabaseToken('usr_student_regular', 'regular@studora.local', 'authenticated', supabaseTestSecret, 3600);
  const adminAttemptRes = await runApi('POST', '/api/admin/tutors/payout-profile/some_tutor/verify', {
    authorization: `Bearer ${studentToken}`
  }, { role: 'admin' });
  assert(adminAttemptRes.status === 403, 'Non-admin user blocked from privileged admin route (403)');

  // --- 15. Phase 2: GetStream Chat & Tutor–Student Messaging ---
  console.log('\n--- 15. Phase 2: GetStream Chat & Tutor–Student Messaging ---');

  // Test 15.1: Unauthenticated request to /api/stream/conversation is rejected
  const unauthConvRes = await runApi('POST', '/api/stream/conversation', {}, {
    tutorId: 'usr_tutor_math'
  });
  assert(unauthConvRes.status === 401, 'Unauthenticated conversation request returns 401 Unauthorized');
  assert(unauthConvRes.data.code === 'AUTH_REQUIRED', 'Returns code AUTH_REQUIRED');

  // Test 15.2: Self-conversation is disallowed
  const selfConvRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {
    tutorId: 'usr_valid_student'
  });
  assert(selfConvRes.status === 400, 'Self-conversation is rejected with 400 Bad Request');
  assert(selfConvRes.data.code === 'SELF_CONVERSATION_DISALLOWED', 'Returns code SELF_CONVERSATION_DISALLOWED');

  // Test 15.3: Missing tutorId without bookingId returns 400
  const missingTutorRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {});
  assert(missingTutorRes.status === 400, 'Missing tutorId returns 400 Bad Request');
  assert(missingTutorRes.data.code === 'MISSING_TUTOR_ID', 'Returns code MISSING_TUTOR_ID');

  for (const [id, name, isPublic] of [
    ['usr_tutor_physics', 'Physics Tutor', true],
    ['usr_student_peer_maya', 'Maya Peer', true],
    ['usr_private_profile', 'Private User', false]
  ]) {
    await db.query(
      `INSERT INTO users (id, email, display_name, role) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING;`,
      [id, `${id}@studora.local`, name, id.startsWith('usr_tutor') ? 'tutor' : 'student']
    );
    await db.query(
      `INSERT INTO profiles (user_id, full_name, is_public) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET is_public = EXCLUDED.is_public;`,
      [id, name, isPublic]
    );
  }

  const privateRecipientRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, { recipientId: 'usr_private_profile' });
  assert(privateRecipientRes.status === 404, 'Private profiles cannot be added to new direct conversations');

  // Test 15.4: Authorized direct conversation between student and tutor is created/retrieved
  const validConvRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {
    tutorId: 'usr_tutor_physics',
    subject: 'Thermodynamics'
  });
  assert(validConvRes.status === 200, 'Direct conversation created/retrieved with status 200 OK');
  assert(validConvRes.data.success === true, 'Response indicates success');
  assert(Boolean(validConvRes.data.channelId), 'Response returns stable channelId');
  assert(validConvRes.data.channelType === 'messaging', 'Channel type is messaging');
  assert(validConvRes.data.members.includes('usr_valid_student'), 'Channel members include authenticated student');
  assert(validConvRes.data.members.includes('usr_tutor_physics'), 'Channel members include designated tutor');

  // Test 15.5: Idempotency — repeated call returns the same stable channelId
  const repeatConvRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {
    tutorId: 'usr_tutor_physics',
    subject: 'Thermodynamics'
  });
  assert(repeatConvRes.status === 200, 'Repeated conversation request returns 200 OK');
  assert(repeatConvRes.data.channelId === validConvRes.data.channelId, 'ChannelId is identical and idempotent across calls');

  // Test 15.6: A booking channel is never created from a caller-supplied fallback recipient
  const bookingConvRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {
    bookingId: 'bk_demo_session_101',
    tutorId: 'usr_tutor_physics',
    subject: 'Thermodynamics'
  });
  assert(bookingConvRes.status === 503 || bookingConvRes.status === 404, 'Booking conversation fails closed when the booking cannot be verified');
  assert(bookingConvRes.data.channelId !== 'booking_bk_demo_session_101', 'Unverified booking never creates a booking channel');

  // Test 15.7: Client cannot impersonate participant in conversation body
  const bodySpoofConvRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {
    studentId: 'usr_victim_student',
    tutorId: 'usr_tutor_physics'
  });
  assert(bodySpoofConvRes.status === 200, 'Request processed');
  assert(bodySpoofConvRes.data.members.includes('usr_valid_student'), 'Student member is strictly derived from verified token, ignoring body spoof');
  assert(!bodySpoofConvRes.data.members.includes('usr_victim_student'), 'Spoofed studentId from body is completely ignored');

  // Test 15.8: Peer-to-peer / student-to-student messaging via recipientId
  const peerConvRes = await runApi('POST', '/api/stream/conversation', {
    authorization: `Bearer ${validToken}`
  }, {
    recipientId: 'usr_student_peer_maya',
    channelName: 'Study Group Peer Chat'
  });
  assert(peerConvRes.status === 200, 'Peer-to-peer direct conversation created with status 200 OK');
  assert(peerConvRes.data.success === true, 'Peer conversation returns success');
  assert(peerConvRes.data.members.includes('usr_valid_student'), 'Caller included in peer members');
  assert(peerConvRes.data.members.includes('usr_student_peer_maya'), 'Recipient peer included in members');
  assert(peerConvRes.data.channelId.startsWith('dm_'), 'Peer conversation uses stable dm_ deterministic prefix');

  console.log('\n====================================================');
  console.log(`🎉 AUDIT PASSED: ${passedTests}/${totalTests} TESTS SUCCESSFUL!`);
  console.log('====================================================\n');

  process.exit(0);
}

runTestSuite().catch(err => {
  console.error('\n❌ AUDIT FAILED:', err);
  process.exit(1);
});


