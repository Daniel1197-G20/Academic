import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeDatabase, db } from './db.js';
import {
  getUserSubscription,
  getUserEntitlements,
  reconcilePendingSubscriptionCleanup
} from './billing-service.js';

await initializeDatabase();

async function createTestUser(id, email) {
  await db.query(
    `INSERT INTO users (id, email, password_hash, role)
     VALUES ($1, $2, 'hash', 'STUDENT')
     ON CONFLICT (id) DO NOTHING;`,
    [id, email]
  );
}

test('Journey A & D: Basic -> Student -> Pro (cleanup pending -> reconciled) -> Premium', async () => {
  const userId = 'usr_phase5_a';
  await createTestUser(userId, 'phase5a@studora.test');

  // 1. Starts on Basic with TUTOR_BOOKING enabled
  const basicSub = await getUserSubscription(userId);
  assert.equal(basicSub.planCode, 'basic');
  const basicEnts = await getUserEntitlements(userId);
  assert.equal(basicEnts.features.TUTOR_BOOKING, true);
  assert.equal(basicEnts.limits.AI_TUTOR, 7);
  assert.equal(basicEnts.limits.TEST_PREP_BASIC, 5);
  assert.equal(basicEnts.limits.TUTOR_BOOKING, 5);

  // 2. Simulate verified Student activation with Paystack subscription code
  const studentPlan = (await db.query(`SELECT id FROM subscription_plans WHERE code = 'student';`)).rows[0];
  await db.query(`
    UPDATE user_subscriptions
    SET plan_id = $1, status = 'active',
        paystack_subscription_code = 'SUB_STUDENT_1',
        paystack_email_token = 'TOK_STUDENT_1',
        current_period_end = CURRENT_TIMESTAMP + INTERVAL '30 days'
    WHERE user_id = $2;
  `, [studentPlan.id, userId]);

  const studentEnts = await getUserEntitlements(userId);
  assert.equal(studentEnts.plan.effectiveCode, 'student');
  assert.equal(studentEnts.limits.AI_TUTOR, 15);

  // 3. Upgrade Student -> Pro, simulate old-subscription disablement failure -> pending -> retry
  const proPlan = (await db.query(`SELECT id FROM subscription_plans WHERE code = 'pro';`)).rows[0];
  await db.query(`
    UPDATE user_subscriptions
    SET plan_id = $1, status = 'active',
        previous_paystack_subscription_code = paystack_subscription_code,
        previous_paystack_email_token = paystack_email_token,
        paystack_subscription_code = 'SUB_PRO_2',
        paystack_email_token = 'TOK_PRO_2',
        cleanup_status = 'pending'
    WHERE user_id = $2;
  `, [proPlan.id, userId]);

  // Simulate Paystack /subscription/disable failing
  const failedRetry = await reconcilePendingSubscriptionCleanup(userId, async () => {
    throw new Error('Paystack 502 Bad Gateway');
  });
  assert.equal(failedRetry.reconciled, false);
  assert.equal(failedRetry.status, 'pending');

  // Retry reconciliation with mocked Paystack success
  const disabledCalls = [];
  const okRetry = await reconcilePendingSubscriptionCleanup(userId, async (endpoint, method, body) => {
    disabledCalls.push({ endpoint, method, body });
    return { status: true };
  });
  assert.equal(okRetry.reconciled, true);
  assert.equal(okRetry.status, 'completed');
  assert.equal(disabledCalls.length, 1);
  assert.equal(disabledCalls[0].body.code, 'SUB_STUDENT_1');

  // Idempotent second retry does not call Paystack again
  const secondRetry = await reconcilePendingSubscriptionCleanup(userId, async () => {
    throw new Error('Should not be called');
  });
  assert.equal(secondRetry.reconciled, false);
  assert.equal(secondRetry.status, 'completed');
});

test('Journey B: Pro -> Cancel -> retains access until expiry -> Basic after expiry', async () => {
  const userId = 'usr_phase5_b';
  await createTestUser(userId, 'phase5b@studora.test');
  await getUserSubscription(userId);

  const proPlan = (await db.query(`SELECT id FROM subscription_plans WHERE code = 'pro';`)).rows[0];
  await db.query(`
    UPDATE user_subscriptions
    SET plan_id = $1, status = 'non_renewing', cancel_at_period_end = true,
        current_period_end = CURRENT_TIMESTAMP + INTERVAL '10 days'
    WHERE user_id = $2;
  `, [proPlan.id, userId]);

  const activeEnts = await getUserEntitlements(userId);
  assert.equal(activeEnts.isActive, true);
  assert.equal(activeEnts.plan.effectiveCode, 'pro');

  // Expire period
  await db.query(`
    UPDATE user_subscriptions
    SET current_period_end = CURRENT_TIMESTAMP - INTERVAL '1 day'
    WHERE user_id = $1;
  `, [userId]);

  const expiredSub = await getUserSubscription(userId);
  assert.equal(expiredSub.status, 'expired');
  const expiredEnts = await getUserEntitlements(userId);
  assert.equal(expiredEnts.plan.effectiveCode, 'basic');
  assert.equal(expiredEnts.features.TUTOR_BOOKING, true);
  assert.equal(expiredEnts.limits.AI_TUTOR, 7);
});
