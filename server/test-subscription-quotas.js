import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { db, initializeDatabase, closeDatabase } from './db.js';
import { atomicIncrementUsage, getUserEntitlements, getUserSubscription, releaseFeatureUsage } from './billing-service.js';

process.env.APP_SECRET ||= 'test_subscription_quota_api_secret';
const { createSessionToken, handleApiRequest } = await import('./api.js');

const monthStart = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
};

async function ensureUser(id) {
  await db.query(`INSERT INTO users (id, email, password_hash, role)
    VALUES ($1, $2, 'test-hash', 'STUDENT') ON CONFLICT (id) DO NOTHING;`, [id, `${id}@quota.test`]);
  await getUserSubscription(id);
}

async function setPlan(userId, code, status = 'active', days = 30) {
  await db.query(`UPDATE user_subscriptions SET plan_id = $1, status = $2,
    current_period_end = CURRENT_TIMESTAMP + ($3 || ' days')::INTERVAL WHERE user_id = $4;`,
  [`plan_${code}`, status, String(days), userId]);
}

async function setUsage(userId, featureCode, count, periodStart = monthStart()) {
  const periodEnd = new Date(new Date(`${periodStart}T00:00:00Z`).getTime() + 32 * 86400000).toISOString().slice(0, 10);
  await db.query(`INSERT INTO subscription_usage
    (id, user_id, feature_code, period_start, period_end, usage_count, limit_value)
    VALUES ($1, $2, $3, $4, $5, $6, NULL)
    ON CONFLICT (user_id, feature_code, period_start) DO UPDATE SET usage_count = EXCLUDED.usage_count;`,
  [`quota_${userId}_${featureCode}_${periodStart}`, userId, featureCode, periodStart, periodEnd, count]);
}

class MockRequest {
  constructor(method, url, token, body) {
    this.method = method;
    this.url = url;
    this.headers = { authorization: `Bearer ${token}`, host: 'localhost' };
    this.body = JSON.stringify(body || {});
  }
  on(event, callback) {
    if (event === 'data' && this.body) callback(this.body);
    if (event === 'end') callback();
  }
}

class MockResponse {
  statusCode = 200;
  writeHead(statusCode) { this.statusCode = statusCode; }
  end(body = '') { this.body = body; }
}

async function callApi(method, path, userId, body) {
  const token = createSessionToken({ userId, email: `${userId}@quota.test`, role: 'STUDENT' });
  const request = new MockRequest(method, path, token, body);
  const response = new MockResponse();
  await handleApiRequest(request, response);
  return { status: response.statusCode, data: JSON.parse(response.body || '{}') };
}

test('plan quotas are authoritative, independent, monthly, and atomic', async () => {
  await initializeDatabase();
  const seededQuotas = await db.query(`
    SELECT plans.code AS plan_code, entitlements.feature_code, entitlements.is_enabled, entitlements.limit_value
    FROM plan_entitlements entitlements
    JOIN subscription_plans plans ON plans.id = entitlements.plan_id
    WHERE entitlements.feature_code IN ('AI_TUTOR', 'AI_TUTOR_ADVANCED', 'TEST_PREP_BASIC', 'TEST_PREP_ADVANCED');
  `);
  const actualSeed = Object.fromEntries(seededQuotas.rows.map(({ plan_code, feature_code, is_enabled, limit_value }) =>
    [`${plan_code}:${feature_code}`, [is_enabled, limit_value]]));
  assert.deepEqual(actualSeed, {
    'basic:AI_TUTOR': [true, 7], 'basic:AI_TUTOR_ADVANCED': [false, 7],
    'basic:TEST_PREP_BASIC': [true, 5], 'basic:TEST_PREP_ADVANCED': [false, 5],
    'student:AI_TUTOR': [true, 15], 'student:AI_TUTOR_ADVANCED': [false, 15],
    'student:TEST_PREP_BASIC': [true, 10], 'student:TEST_PREP_ADVANCED': [true, 10],
    'pro:AI_TUTOR': [true, 30], 'pro:AI_TUTOR_ADVANCED': [true, 30],
    'pro:TEST_PREP_BASIC': [true, 20], 'pro:TEST_PREP_ADVANCED': [true, 20],
    'premium:AI_TUTOR': [true, null], 'premium:AI_TUTOR_ADVANCED': [true, null],
    'premium:TEST_PREP_BASIC': [true, null], 'premium:TEST_PREP_ADVANCED': [true, null],
  });
  const quotaMigration = await readFile(new URL('../supabase/migrations/20261224000000_update_subscription_plan_quotas.sql', import.meta.url), 'utf8');
  const bookingMigration = await readFile(new URL('../supabase/migrations/20261225000000_enforce_monthly_plan_allowances.sql', import.meta.url), 'utf8');
  const quotaSecurityMigration = await readFile(new URL('../supabase/migrations/20261216030000_align_ai_and_assessment_quotas.sql', import.meta.url), 'utf8');
  const planLimits = [
    ['basic', 'AI_TUTOR', 7], ['student', 'AI_TUTOR', 15], ['pro', 'AI_TUTOR', 30],
    ['basic', 'TEST_PREP_BASIC', 5], ['student', 'TEST_PREP_BASIC', 10], ['pro', 'TEST_PREP_BASIC', 20],
    ['basic', 'TUTOR_BOOKING', 5], ['student', 'TUTOR_BOOKING', 10], ['pro', 'TUTOR_BOOKING', 20],
  ];

  for (const [plan, feature, limit] of planLimits) {
    const userId = `quota_${plan}_${feature.toLowerCase()}`;
    await ensureUser(userId);
    await setPlan(userId, plan);
    await setUsage(userId, feature, limit - 1);
    const finalAllowed = await atomicIncrementUsage(userId, feature);
    assert.equal(finalAllowed.usageCount, limit, `${plan} ${feature}: last permitted use`);
    await assert.rejects(() => atomicIncrementUsage(userId, feature),
      (error) => error.code === 'USAGE_LIMIT_REACHED' && error.statusCode === 429,
      `${plan} ${feature}: next use is rejected`);
  }

  for (const [plan, feature] of [['basic', 'AI_TUTOR_ADVANCED'], ['student', 'AI_TUTOR_ADVANCED'], ['basic', 'TEST_PREP_ADVANCED']]) {
    const userId = `disabled_${plan}_${feature.toLowerCase()}`;
    await ensureUser(userId);
    await setPlan(userId, plan);
    await assert.rejects(() => atomicIncrementUsage(userId, feature),
      (error) => error.code === 'FEATURE_NOT_AVAILABLE' && error.statusCode === 403);
  }

  // Standard and advanced modes share one cap while advanced access remains plan gated.
  for (const [userId, plan, standardFeature, advancedFeature, limit] of [
    ['aggregate_ai_pro', 'pro', 'AI_TUTOR', 'AI_TUTOR_ADVANCED', 30],
    ['aggregate_test_student', 'student', 'TEST_PREP_BASIC', 'TEST_PREP_ADVANCED', 10],
    ['aggregate_test_pro', 'pro', 'TEST_PREP_BASIC', 'TEST_PREP_ADVANCED', 20],
  ]) {
    await ensureUser(userId);
    await setPlan(userId, plan);
    await setUsage(userId, standardFeature, limit - 1);
    assert.equal((await atomicIncrementUsage(userId, advancedFeature)).usageCount, limit);
    await assert.rejects(() => atomicIncrementUsage(userId, standardFeature), (error) => error.code === 'USAGE_LIMIT_REACHED');
  }

  // Unlimited assessment entitlements remain NULL, rather than acquiring a finite cap.
  for (const plan of ['premium']) {
    const userId = `unlimited_${plan}`;
    await ensureUser(userId);
    await setPlan(userId, plan);
    const entitlements = await getUserEntitlements(userId);
    for (const feature of ['TEST_PREP_BASIC', 'TEST_PREP_ADVANCED']) {
      assert.equal(entitlements.features[feature], true);
      assert.equal(entitlements.limits[feature], null);
      for (let index = 0; index < 40; index++) await atomicIncrementUsage(userId, feature);
    }
    assert.equal(entitlements.limits.AI_TUTOR, null);
    for (let index = 0; index < 40; index++) await atomicIncrementUsage(userId, 'AI_TUTOR_ADVANCED');
  }
  for (const feature of ['TUTOR_BOOKING']) {
    const userId = 'unlimited_premium_booking';
    await ensureUser(userId);
    await setPlan(userId, 'premium');
    for (let index = 0; index < 40; index++) await atomicIncrementUsage(userId, feature);
  }

  // The calendar key changes on month boundary; last month's usage does not roll over.
  const resetUser = 'quota_calendar_reset';
  await ensureUser(resetUser);
  await setPlan(resetUser, 'basic');
  const previousMonth = new Date(); previousMonth.setUTCDate(1); previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);
  const previousStart = previousMonth.toISOString().slice(0, 10);
  await setUsage(resetUser, 'AI_TUTOR', 10, previousStart);
  assert.equal((await atomicIncrementUsage(resetUser, 'AI_TUTOR')).usageCount, 1);

  // Concurrent calls serialize at the existing atomic upsert boundary.
  const concurrentUser = 'quota_concurrent_basic';
  await ensureUser(concurrentUser);
  await setPlan(concurrentUser, 'basic');
  const attempts = await Promise.allSettled(Array.from({ length: 14 }, () => atomicIncrementUsage(concurrentUser, 'AI_TUTOR')));
  assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 7);
  assert.equal(attempts.filter((result) => result.status === 'rejected').length, 7);

  // Upgrade immediately uses the higher cap; downgrade and expiration use Basic's cap.
  const lifecycleUser = 'quota_plan_lifecycle';
  await ensureUser(lifecycleUser);
  await setPlan(lifecycleUser, 'basic');
  await setUsage(lifecycleUser, 'AI_TUTOR', 7);
  await setPlan(lifecycleUser, 'student');
  assert.equal((await atomicIncrementUsage(lifecycleUser, 'AI_TUTOR')).usageCount, 8);
  await setPlan(lifecycleUser, 'basic');
  await setUsage(lifecycleUser, 'AI_TUTOR', 7);
  await assert.rejects(() => atomicIncrementUsage(lifecycleUser, 'AI_TUTOR'), (error) => error.code === 'USAGE_LIMIT_REACHED');
  await setPlan(lifecycleUser, 'premium', 'expired', -1);
  const expired = await getUserEntitlements(lifecycleUser);
  assert.equal(expired.plan.effectiveCode, 'basic');
  assert.equal(expired.limits.AI_TUTOR, 7);
  await setUsage(lifecycleUser, 'AI_TUTOR', 6);
  assert.equal((await atomicIncrementUsage(lifecycleUser, 'AI_TUTOR')).usageCount, 7);
  await assert.rejects(() => atomicIncrementUsage(lifecycleUser, 'AI_TUTOR'), (error) => error.code === 'USAGE_LIMIT_REACHED');

  const pastDueUser = 'quota_past_due_period';
  await ensureUser(pastDueUser);
  await setPlan(pastDueUser, 'student', 'past_due', 3);
  assert.equal((await getUserEntitlements(pastDueUser)).plan.effectiveCode, 'student');
  await setPlan(pastDueUser, 'student', 'past_due', -1);
  assert.equal((await getUserEntitlements(pastDueUser)).plan.effectiveCode, 'basic');

  const refundUser = 'quota_failed_request_refund';
  await ensureUser(refundUser);
  await setPlan(refundUser, 'basic');
  const reservation = await atomicIncrementUsage(refundUser, 'AI_TUTOR');
  assert.equal(reservation.usageCount, 1);
  assert.equal(await releaseFeatureUsage(refundUser, 'AI_TUTOR', reservation.periodStart), true);
  assert.equal((await getUserEntitlements(refundUser)).usage.AI_TUTOR, 0);

  const directApiUser = 'quota_direct_api_bypass';
  await ensureUser(directApiUser);
  await setPlan(directApiUser, 'basic');
  await setUsage(directApiUser, 'TEST_PREP_BASIC', 5);
  const forgedDrill = await callApi('POST', '/api/practice/start', directApiUser,
    { mode: 'basic', planCode: 'premium', limit: 500 });
  assert.equal(forgedDrill.status, 429);
  const forgedAdvancedDrill = await callApi('POST', '/api/practice/start', directApiUser,
    { mode: 'advanced', planCode: 'premium', monthlyLimit: null });
  assert.equal(forgedAdvancedDrill.status, 403);
  const advancedNexa = await callApi('POST', '/api/ai/query', directApiUser,
    { mode: 'advanced', planCode: 'premium', monthlyLimit: 1000, prompt: 'Explain calculus.' });
  assert.equal(advancedNexa.status, 403);

  // Direct API callers still pass through server-selected feature mapping and the quota gate.
  const apiSource = await readFile(new URL('./api.js', import.meta.url), 'utf8');
  assert.match(apiSource, /body\.mode === 'advanced' \? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC'/);
  assert.match(apiSource, /body\.mode === 'advanced' \? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR'/);
  assert.match(apiSource, /atomicIncrementUsage\(authUser\.userId, featureCode\)/);
  assert.match(quotaMigration, /\('basic', 'AI_TUTOR', true, 7\)/);
  assert.match(quotaMigration, /\('student', 'TEST_PREP_ADVANCED', true, 10\)/);
  assert.match(quotaMigration, /COALESCE\(us\.plan_id, basic\.id\)/);
  assert.match(quotaMigration, /'active', 'trialing', 'non_renewing', 'past_due'/);
  assert.match(quotaSecurityMigration, /GRANT EXECUTE ON FUNCTION public\.release_feature_usage\(UUID, TEXT, DATE\) TO service_role/);
  assert.doesNotMatch(quotaMigration, /UPDATE public\.subscription_usage AS standard[\s\S]*INSERT INTO public\.subscription_usage/);
  assert.match(bookingMigration, /accepted_at >= v_month_start/);
  assert.match(bookingMigration, /pg_advisory_xact_lock\(hashtextextended\(v_booking\.student_id::text, 1\)\)/);
  assert.match(bookingMigration, /'basic', 'TUTOR_BOOKING', true, 5/);
  assert.match(bookingMigration, /'student', 'TUTOR_BOOKING', true, 10/);
  assert.match(bookingMigration, /'pro', 'TUTOR_BOOKING', true, 20/);
  assert.match(bookingMigration, /'premium', 'TUTOR_BOOKING', true, NULL/);
});

after(async () => closeDatabase());
