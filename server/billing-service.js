import crypto from 'crypto';
import http from 'http';
import https from 'https';
import { db } from './db.js';

const SHARED_QUOTA_FEATURES = {
  AI_TUTOR_ADVANCED: 'AI_TUTOR',
  TEST_PREP_ADVANCED: 'TEST_PREP_BASIC',
};

// Server-side Paystack Configuration (NEVER exposed to frontend)
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY || '';
const PAYSTACK_BASE_URL = process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co';

export const IS_TEST_MODE = PAYSTACK_SECRET_KEY.startsWith('sk_test_');

const PAYSTACK_WEBHOOK_SECRET = process.env.PAYSTACK_WEBHOOK_SECRET || null;

/**
 * Helper to make HTTPS requests to Paystack API
 */
async function paystackRequest(endpoint, method = 'GET', data = null) {
  if (!PAYSTACK_SECRET_KEY || (process.env.NODE_ENV === 'production' && !PAYSTACK_SECRET_KEY.startsWith('sk_live_'))) {
    throw Object.assign(new Error('Paystack payments are not configured.'), { statusCode: 503 });
  }

  return new Promise((resolve, reject) => {
    const url = new URL(endpoint, PAYSTACK_BASE_URL);
    const bodyStr = data ? JSON.stringify(data) : '';

    const options = {
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method: method,
      timeout: 10000, // 10s strict outside API timeout
      headers: {
        'Authorization': `Bearer ${PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
        ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {})
      }
    };

    const req = https.request(options, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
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
          reject(new Error(`Failed to parse Paystack response: ${raw}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Paystack API request timed out after 10000ms'));
    });

    req.on('error', (err) => reject(err));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

/**
 * 1. Fetch all active subscription plans
 */
export async function getSubscriptionPlans() {
  const res = await db.query(`
    SELECT id, code, name, description, amount_kobo, currency, interval, is_active, display_order
    FROM subscription_plans
    WHERE is_active = true
    ORDER BY display_order ASC;
  `);

  const entRes = await db.query(`
    SELECT pe.plan_id, pe.feature_code, pe.is_enabled, pe.limit_value, fd.name, fd.description, fd.category
    FROM plan_entitlements pe
    JOIN feature_definitions fd ON pe.feature_code = fd.code
    ORDER BY fd.category, fd.code;
  `);

  return res.rows.map(plan => {
    const planEnts = entRes.rows.filter(e => e.plan_id === plan.id);
    return {
      id: plan.id,
      code: plan.code,
      name: plan.name,
      description: plan.description,
      amount: plan.amount_kobo / 100,
      amountKobo: plan.amount_kobo,
      currency: plan.currency,
      interval: plan.interval,
      displayOrder: plan.display_order,
      entitlements: planEnts.map(e => ({
        featureCode: e.feature_code,
        featureName: e.name,
        isEnabled: e.is_enabled,
        limit: e.limit_value
      }))
    };
  });
}

/**
 * 2. Get authoritative user subscription with auto-provisioning
 */
export async function getUserSubscription(userId) {
  const subRes = await db.query(`
    SELECT 
      us.id, us.user_id, us.plan_id, us.status, us.paystack_customer_code,
      us.paystack_subscription_code, us.authorization_reference,
      us.current_period_start, us.current_period_end, us.cancel_at_period_end,
      sp.code as plan_code, sp.name as plan_name, sp.amount_kobo, sp.currency, sp.interval
    FROM user_subscriptions us
    JOIN subscription_plans sp ON us.plan_id = sp.id
    WHERE us.user_id = $1;
  `, [userId]);

  if (subRes.rows.length === 0) {
    // Auto-provision initial Basic plan subscription
    const basicPlanRes = await db.query(`SELECT id FROM subscription_plans WHERE code = 'basic';`);
    const basicPlanId = basicPlanRes.rows[0]?.id || 'plan_basic';
    const subId = 'sub_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);

    await db.query(`
      INSERT INTO user_subscriptions (id, user_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end)
      VALUES ($1, $2, $3, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + INTERVAL '365 days', false);
    `, [subId, userId, basicPlanId]);

    return getUserSubscription(userId);
  }

  const sub = subRes.rows[0];

  // Check for expired status on paid plans
  const now = new Date();
  const periodEnd = new Date(sub.current_period_end);
  if (sub.plan_code !== 'basic' && periodEnd <= now && ['active', 'trialing', 'non_renewing', 'past_due'].includes(sub.status)) {
    await db.query(`
      UPDATE user_subscriptions 
      SET status = 'expired', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1;
    `, [sub.id]);
    sub.status = 'expired';
  }

  return {
    id: sub.id,
    userId: sub.user_id,
    planId: sub.plan_id,
    planCode: sub.plan_code,
    planName: sub.plan_name,
    amount: sub.amount_kobo / 100,
    amountKobo: sub.amount_kobo,
    currency: sub.currency,
    interval: sub.interval,
    status: sub.status,
    isActive: sub.plan_code === 'basic'
      ? ['active', 'trialing'].includes(sub.status)
      : periodEnd > now && ['active', 'trialing', 'non_renewing', 'past_due'].includes(sub.status),
    currentPeriodStart: sub.current_period_start,
    currentPeriodEnd: sub.current_period_end,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    authorizationReference: sub.authorization_reference
  };
}

/**
 * 3. Resolve user entitlements (Features, Limits, and Current Monthly Usage)
 */
export async function getUserEntitlements(userId) {
  const sub = await getUserSubscription(userId);

  // If expired or cancelled, fall back to Basic plan entitlements
  let effectivePlanCode = sub.isActive ? sub.planCode : 'basic';
  const planRes = await db.query(`SELECT id, code, name FROM subscription_plans WHERE code = $1;`, [effectivePlanCode]);
  const effectivePlan = planRes.rows[0] || { id: 'plan_basic', code: 'basic', name: 'Basic' };

  // Fetch plan entitlements
  const entRes = await db.query(`
    SELECT pe.feature_code, pe.is_enabled, pe.limit_value
    FROM plan_entitlements pe
    WHERE pe.plan_id = $1;
  `, [effectivePlan.id]);

  // Determine current period date range for usage
  const today = new Date();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const periodStart = monthStart.toISOString().slice(0, 10);
  const periodEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);

  // Fetch current monthly usage for this user
  const usageRes = await db.query(`
    SELECT feature_code, usage_count, limit_value
    FROM subscription_usage
    WHERE user_id = $1 AND period_start = $2;
  `, [userId, periodStart]);

  const usageMap = {};
  for (const u of usageRes.rows) {
    const quotaFeature = SHARED_QUOTA_FEATURES[u.feature_code] || u.feature_code;
    usageMap[quotaFeature] = (usageMap[quotaFeature] || 0) + u.usage_count;
  }

  const features = {};
  const limits = {};
  const usage = {};
  const remaining = {};

  for (const e of entRes.rows) {
    features[e.feature_code] = Boolean(e.is_enabled);
    limits[e.feature_code] = e.limit_value; // null = unlimited
    const quotaFeature = SHARED_QUOTA_FEATURES[e.feature_code] || e.feature_code;
    const count = usageMap[quotaFeature] || 0;
    usage[e.feature_code] = count;

    if (e.limit_value === null || e.limit_value === undefined) {
      remaining[e.feature_code] = null; // Unlimited
    } else {
      remaining[e.feature_code] = Math.max(0, e.limit_value - count);
    }
  }

  return {
    plan: {
      code: sub.planCode,
      effectiveCode: effectivePlan.code,
      name: sub.planName,
      amount: sub.amount,
      currency: sub.currency,
      interval: sub.interval
    },
    status: sub.status,
    isActive: sub.isActive,
    currentPeriodStart: sub.currentPeriodStart,
    currentPeriodEnd: sub.currentPeriodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    features,
    limits,
    usage,
    remaining
  };
}

/**
 * 4. Atomic usage increment with limit check (concurrency-safe)
 */
export async function atomicIncrementUsage(userId, featureCode, increment = 1) {
  if (!Number.isInteger(increment) || increment < 1) {
    const error = new Error('Usage increment must be a positive integer.');
    error.code = 'INVALID_USAGE_INCREMENT';
    error.statusCode = 400;
    throw error;
  }
  const today = new Date();
  const periodStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const periodEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const quotaFeatureCode = SHARED_QUOTA_FEATURES[featureCode] || featureCode;
  const usageId = `usg_${userId}_${quotaFeatureCode}_${periodStart}`;

  // Read the effective plan and reserve its quota in one statement. This keeps
  // a concurrent upgrade, downgrade, or expiration from using stale limits.
  const query = `
    WITH effective_plan AS (
      SELECT CASE WHEN us.id IS NOT NULL THEN us.plan_id ELSE basic.id END AS plan_id
      FROM subscription_plans AS basic
      LEFT JOIN user_subscriptions AS us ON us.user_id = $2
        AND us.plan_id <> basic.id
        AND us.status IN ('active', 'trialing', 'non_renewing', 'past_due')
        AND us.current_period_end > CURRENT_TIMESTAMP
      WHERE basic.code = 'basic'
      ORDER BY us.current_period_end DESC
      LIMIT 1
    ), entitlement AS (
      SELECT access.is_enabled, quota.limit_value
      FROM effective_plan ep
      JOIN plan_entitlements access ON access.plan_id = ep.plan_id AND access.feature_code = $3
      JOIN plan_entitlements quota ON quota.plan_id = ep.plan_id AND quota.feature_code = $7
    )
    INSERT INTO subscription_usage (id, user_id, feature_code, period_start, period_end, usage_count, limit_value)
    SELECT $1, $2, $7, $4, $5, $6, entitlement.limit_value
    FROM entitlement
    WHERE entitlement.is_enabled = true
    ON CONFLICT (user_id, feature_code, period_start)
    DO UPDATE SET
      usage_count = subscription_usage.usage_count + $6,
      limit_value = EXCLUDED.limit_value,
      period_end = EXCLUDED.period_end,
      updated_at = CURRENT_TIMESTAMP
    WHERE EXCLUDED.limit_value IS NULL
       OR subscription_usage.usage_count + $6 <= EXCLUDED.limit_value
    RETURNING usage_count, limit_value;
  `;

  const res = await db.query(query, [usageId, userId, featureCode, periodStart, periodEnd, increment, quotaFeatureCode]);
  if (res.rows.length === 0) {
    const entitlements = await getUserEntitlements(userId);
    if (!entitlements.features[featureCode]) {
      const error = new Error(`Feature ${featureCode} is not available on your current plan (${entitlements.plan.name}).`);
      error.code = 'FEATURE_NOT_AVAILABLE';
      error.statusCode = 403;
      throw error;
    }
    const error = new Error(`Monthly usage limit for ${featureCode} reached. Upgrade plan for higher capacity.`);
    error.code = 'USAGE_LIMIT_REACHED';
    error.statusCode = 429;
    throw error;
  }
  const newCount = res.rows[0].usage_count;
  const limit = res.rows[0].limit_value;

  return {
    featureCode: quotaFeatureCode,
    usageCount: newCount,
    limit,
    remaining: limit !== null ? Math.max(0, limit - newCount) : null,
    periodStart
  };
}

/** Refund one server-reserved usage unit after an operation fails before completion. */
export async function releaseFeatureUsage(userId, featureCode, periodStart) {
  if (!userId || !featureCode || !/^\d{4}-\d{2}-\d{2}$/.test(String(periodStart || ''))) return false;
  featureCode = SHARED_QUOTA_FEATURES[featureCode] || featureCode;
  const result = await db.query(`
    UPDATE subscription_usage
    SET usage_count = usage_count - 1, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = $1 AND feature_code = $2 AND period_start = $3 AND usage_count > 0
    RETURNING usage_count;
  `, [userId, featureCode, periodStart]);
  return result.rows.length > 0;
}

/**
 * 5. Initialize Paystack Checkout Transaction
 */
export async function initializeCheckout({ userId, planCode, callbackUrl }) {
  if (!planCode) {
    const err = new Error('Plan code is required');
    err.statusCode = 400;
    throw err;
  }

  const cleanPlanCode = planCode.toLowerCase().trim();
  if (cleanPlanCode === 'basic') {
    const err = new Error('The Basic plan is free and does not require checkout.');
    err.statusCode = 400;
    throw err;
  }

  const planRes = await db.query(`
    SELECT id, code, name, description, amount_kobo, currency, paystack_plan_code, is_active
    FROM subscription_plans
    WHERE code = $1;
  `, [cleanPlanCode]);

  if (planRes.rows.length === 0 || !planRes.rows[0].is_active) {
    const err = new Error('Invalid or inactive subscription plan selected.');
    err.statusCode = 404;
    throw err;
  }

  const plan = planRes.rows[0];

  const planCodeEnvKey = {
    student: 'PAYSTACK_PLAN_STUDENT_CODE',
    pro: 'PAYSTACK_PLAN_PRO_CODE',
    premium: 'PAYSTACK_PLAN_PREMIUM_CODE'
  }[plan.code];
  if (!IS_TEST_MODE && (!planCodeEnvKey || !process.env[planCodeEnvKey] ||
      plan.paystack_plan_code !== process.env[planCodeEnvKey])) {
    const err = new Error(`Paystack recurring plan is not configured for ${plan.name}.`);
    err.statusCode = 503;
    err.code = 'PAYSTACK_PLAN_NOT_CONFIGURED';
    throw err;
  }

  // Prevent duplicate payment initialization if already on active plan
  const currentSub = await getUserSubscription(userId);
  if (currentSub.isActive && currentSub.planCode === plan.code && !currentSub.cancelAtPeriodEnd) {
    const err = new Error(`You already have an active ${plan.name} subscription.`);
    err.statusCode = 409;
    err.code = 'SUBSCRIPTION_ALREADY_ACTIVE';
    throw err;
  }

  // Get user email
  const userRes = await db.query(`SELECT email FROM users WHERE id = $1;`, [userId]);
  if (userRes.rows.length === 0) {
    const err = new Error('User record not found.');
    err.statusCode = 404;
    throw err;
  }
  const email = userRes.rows[0].email;

  // Generate unique payment reference
  const reference = 'ACADEMIC_2026_' + crypto.randomBytes(6).toString('hex').toUpperCase();
  const txId = 'tx_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);

  // Store pending transaction record
  await db.query(`
    INSERT INTO payment_transactions (id, user_id, plan_id, provider, reference, amount_kobo, currency, status, metadata)
    VALUES ($1, $2, $3, 'paystack', $4, $5, $6, 'pending', $7);
  `, [txId, userId, plan.id, reference, plan.amount_kobo, plan.currency, JSON.stringify({ userId, planCode: plan.code, email })]);

  // Request Paystack initialization
  const effectiveCallback = callbackUrl || `/billing/callback`;
  const initData = await paystackRequest('/transaction/initialize', 'POST', {
    email,
    amount: plan.amount_kobo,
    plan: plan.paystack_plan_code || undefined,
    reference,
    callback_url: effectiveCallback,
    metadata: {
      userId,
      planCode: plan.code,
      planId: plan.id,
      transactionId: txId
    }
  });

  return {
    authorizationUrl: initData.data?.authorization_url || `/billing/callback?reference=${reference}`,
    accessCode: initData.data?.access_code,
    reference,
    plan: {
      code: plan.code,
      name: plan.name,
      amount: plan.amount_kobo / 100,
      amountKobo: plan.amount_kobo,
      currency: plan.currency
    }
  };
}

/**
 * 6. Verify Transaction and Fulfill Subscription
 */
export async function verifyPayment(reference, expectedUserId = null) {
  if (!reference) {
    const err = new Error('Payment reference is required.');
    err.statusCode = 400;
    throw err;
  }

  const txRes = await db.query(`
    SELECT pt.*, sp.code as plan_code, sp.name as plan_name, sp.amount_kobo as plan_amount
    FROM payment_transactions pt
    JOIN subscription_plans sp ON pt.plan_id = sp.id
    WHERE pt.reference = $1;
  `, [reference]);

  if (txRes.rows.length === 0) {
    const err = new Error('Payment reference not found in transaction ledger.');
    err.statusCode = 404;
    throw err;
  }

  const tx = txRes.rows[0];

  if (expectedUserId && tx.user_id !== expectedUserId) {
    const err = new Error('Payment reference does not belong to the authenticated user.');
    err.statusCode = 404;
    throw err;
  }

  // If already confirmed successful, return idempotently
  if (tx.status === 'success') {
    return {
      verified: true,
      status: 'success',
      reference: tx.reference,
      planCode: tx.plan_code,
      planName: tx.plan_name,
      amount: tx.amount_kobo / 100
    };
  }

  // Query Paystack verification API
  const paystackData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, 'GET');

  const verified = paystackData.data;
  if (verified?.status === 'success') {
    // Never grant access based on a successful status alone. Compare the
    // immutable transaction details against the server-side ledger.
    if (verified.reference !== tx.reference ||
        Number(verified.amount) !== Number(tx.amount_kobo) ||
        String(verified.currency || '').toUpperCase() !== String(tx.currency || '').toUpperCase()) {
      const err = new Error('Verified payment details do not match the pending transaction.');
      err.statusCode = 409;
      err.code = 'PAYMENT_DETAILS_MISMATCH';
      throw err;
    }

    const paidAt = paystackData.data.paid_at ? new Date(paystackData.data.paid_at) : new Date();
    const periodEnd = new Date(paidAt);
    periodEnd.setDate(periodEnd.getDate() + 30);

    await db.query('BEGIN');
    try {
      // Conditionally transition transaction to 'success' to prevent duplicate activation
      const txUpdate = await db.query(`
        UPDATE payment_transactions
        SET status = 'success', paid_at = $1, provider_transaction_id = $2, updated_at = CURRENT_TIMESTAMP
        WHERE id = $3 AND status != 'success'
        RETURNING id;
      `, [paidAt.toISOString(), String(paystackData.data.id || ''), tx.id]);

      if (txUpdate.rows.length === 0) {
        await db.query('ROLLBACK');
        return {
          verified: true,
          status: 'success',
          reference: tx.reference,
          planCode: tx.plan_code,
          planName: tx.plan_name,
          amount: tx.amount_kobo / 100
        };
      }

      // Update or Create Subscription atomically with transaction confirmation
      const newSubCode = paystackData.data.subscription?.subscription_code || paystackData.data.subscription_code || null;
      const newEmailToken = paystackData.data.subscription?.email_token || paystackData.data.email_token || null;
      const subCheck = await db.query(
        `SELECT id, paystack_subscription_code, paystack_email_token FROM user_subscriptions WHERE user_id = $1;`,
        [tx.user_id]
      );
      if (subCheck.rows.length > 0) {
        const prev = subCheck.rows[0];
        const shouldCleanup = Boolean(prev.paystack_subscription_code && prev.paystack_subscription_code !== newSubCode);
        await db.query(`
          UPDATE user_subscriptions
          SET plan_id = $1, status = 'active', current_period_start = $2, current_period_end = $3,
              cancel_at_period_end = false, authorization_reference = $4,
              paystack_customer_code = COALESCE($5, paystack_customer_code),
              paystack_subscription_code = COALESCE($6, paystack_subscription_code),
              paystack_email_token = COALESCE($7, paystack_email_token),
              previous_paystack_subscription_code = CASE WHEN $8 THEN paystack_subscription_code ELSE previous_paystack_subscription_code END,
              previous_paystack_email_token = CASE WHEN $8 THEN paystack_email_token ELSE previous_paystack_email_token END,
              cleanup_status = CASE WHEN $8 THEN 'pending' ELSE cleanup_status END,
              cleanup_error = CASE WHEN $8 THEN NULL ELSE cleanup_error END,
              cleanup_updated_at = CASE WHEN $8 THEN CURRENT_TIMESTAMP ELSE cleanup_updated_at END,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = $9;
        `, [
          tx.plan_id,
          paidAt.toISOString(),
          periodEnd.toISOString(),
          reference,
          paystackData.data.customer?.customer_code || null,
          newSubCode,
          newEmailToken,
          shouldCleanup,
          prev.id
        ]);
      } else {
        const subId = 'sub_' + Date.now();
        await db.query(`
          INSERT INTO user_subscriptions (id, user_id, plan_id, status, current_period_start, current_period_end, cancel_at_period_end, authorization_reference, paystack_customer_code, paystack_subscription_code, paystack_email_token)
          VALUES ($1, $2, $3, 'active', $4, $5, false, $6, $7, $8, $9);
        `, [
          subId,
          tx.user_id,
          tx.plan_id,
          paidAt.toISOString(),
          periodEnd.toISOString(),
          reference,
          paystackData.data.customer?.customer_code || null,
          newSubCode,
          newEmailToken
        ]);
      }

      await db.query('COMMIT');
    } catch (txErr) {
      await db.query('ROLLBACK').catch(() => {});
      throw txErr;
    }

    await reconcilePendingSubscriptionCleanup(tx.user_id).catch(() => {});

    return {
      verified: true,
      status: 'success',
      reference: tx.reference,
      planCode: tx.plan_code,
      planName: tx.plan_name,
      amount: tx.amount_kobo / 100
    };
  } else {
    const status = paystackData.data?.status || 'failed';
    await db.query(`
      UPDATE payment_transactions SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2;
    `, [status === 'abandoned' ? 'abandoned' : 'failed', tx.id]);

    return {
      verified: false,
      status: status,
      reference: tx.reference,
      message: 'Payment verification did not indicate success.'
    };
  }
}

/**
 * 6b. Idempotently disable previous Paystack subscription left pending after an upgrade
 */
export async function reconcilePendingSubscriptionCleanup(userId, paystackClient = paystackRequest) {
  const res = await db.query(`
    SELECT id, previous_paystack_subscription_code, previous_paystack_email_token, cleanup_status
    FROM user_subscriptions
    WHERE user_id = $1;
  `, [userId]);

  const sub = res.rows[0];
  if (!sub || sub.cleanup_status !== 'pending' || !sub.previous_paystack_subscription_code) {
    return { reconciled: false, status: sub?.cleanup_status || 'none' };
  }

  try {
    if (!sub.previous_paystack_email_token) {
      throw new Error('Previous Paystack email token is missing for subscription disablement.');
    }
    await paystackClient('/subscription/disable', 'POST', {
      code: sub.previous_paystack_subscription_code,
      token: sub.previous_paystack_email_token
    });
    await db.query(`
      UPDATE user_subscriptions
      SET cleanup_status = 'completed', cleanup_error = NULL, cleanup_updated_at = CURRENT_TIMESTAMP
      WHERE id = $1;
    `, [sub.id]);
    return { reconciled: true, status: 'completed' };
  } catch (err) {
    console.error('[Billing] Pending old-subscription cleanup failed:', err.message);
    await db.query(`
      UPDATE user_subscriptions
      SET cleanup_status = 'pending', cleanup_error = $1, cleanup_updated_at = CURRENT_TIMESTAMP
      WHERE id = $2;
    `, [err.message || 'Subscription disablement failed.', sub.id]);
    return { reconciled: false, status: 'pending', error: err.message };
  }
}

/**
 * 7. Cancel subscription (Leaves access active until period end)
 */
export async function cancelSubscription(userId) {
  const sub = await getUserSubscription(userId);

  if (sub.planCode === 'basic') {
    return {
      success: true,
      message: 'You are on the free Basic plan. No paid subscription to cancel.'
    };
  }

  if (sub.cancelAtPeriodEnd || sub.status === 'non_renewing') {
    return {
      success: true,
      message: 'Your subscription is already set to end after the current billing period.',
      currentPeriodEnd: sub.currentPeriodEnd
    };
  }

  const providerSub = await db.query(`
    SELECT paystack_subscription_code, paystack_email_token, current_period_end
    FROM user_subscriptions WHERE id = $1;
  `, [sub.id]);
  const providerData = providerSub.rows[0];

  // Disable renewal at Paystack before changing local state. A locally
  // cancelled record must never continue to be charged by the provider.
  if (!providerData?.paystack_subscription_code && !IS_TEST_MODE) {
    const err = new Error('This subscription is not linked to a Paystack subscription yet. Please contact support to stop renewal.');
    err.statusCode = 409;
    err.code = 'PAYSTACK_SUBSCRIPTION_NOT_LINKED';
    throw err;
  }
  if (providerData?.paystack_subscription_code) {
    if (!providerData.paystack_email_token) {
      const err = new Error('Paystack subscription cancellation token is missing. Please contact support.');
      err.statusCode = 409;
      err.code = 'PAYSTACK_CANCELLATION_TOKEN_MISSING';
      throw err;
    }
    const disabled = await paystackRequest('/subscription/disable', 'POST', {
      code: providerData.paystack_subscription_code,
      token: providerData.paystack_email_token
    });
    if (disabled?.status === false) {
      const err = new Error(disabled.message || 'Paystack could not disable subscription renewal.');
      err.statusCode = 502;
      err.code = 'PAYSTACK_CANCELLATION_FAILED';
      throw err;
    }
  }

  await db.query(`
    UPDATE user_subscriptions
    SET status = 'non_renewing', cancel_at_period_end = true, updated_at = CURRENT_TIMESTAMP
    WHERE id = $1;
  `, [sub.id]);

  return {
    success: true,
    message: 'Your subscription will remain active until the end of your current billing period.',
    currentPeriodEnd: sub.currentPeriodEnd
  };
}

/**
 * 8. Process Paystack Webhook (Idempotent signature-verified handler)
 */
export async function handlePaystackWebhook(rawBody, signature, paystackSignature = '') {
  if (!rawBody || rawBody.length === 0) {
    const err = new Error('Empty webhook payload.');
    err.statusCode = 400;
    throw err;
  }
  const rawBodyBytes = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
  const rawBodyText = rawBodyBytes.toString('utf8');

  if (!PAYSTACK_WEBHOOK_SECRET) {
    const err = new Error('Webhook signing secret is not configured.');
    err.statusCode = 503;
    err.code = 'WEBHOOK_SECRET_MISSING';
    throw err;
  }

  // Verify HMAC SHA512 Signature
  // In production (IS_TEST_MODE === false), PAYSTACK_WEBHOOK_SECRET is required and enforced at startup.
  // In test/dev mode, skip signature verification only when no secret is configured (PAYSTACK_WEBHOOK_SECRET is null).
  // When a test secret IS configured (injected via process.env), enforce verification so the test suite
  // exercises the real signature path rather than silently bypassing it.
  let signatureValid = false;
  if (paystackSignature && PAYSTACK_WEBHOOK_SECRET) {
    const parts = paystackSignature.split(',').map(part => part.trim());
    const timestampPart = parts.find(part => part.startsWith('t='))?.slice(2);
    const timestamp = /^\d+$/.test(timestampPart || '') ? Number(timestampPart) : null;
    const versions = parts.filter(part => part.startsWith('v1='))
      .map(part => part.slice(3).split(':').at(-1))
      .filter(hex => /^[0-9a-f]{128}$/.test(hex || ''));
    const currentTime = Math.floor(Date.now() / 1000);
    if (timestamp !== null && Math.abs(currentTime - timestamp) <= 300) {
      const expected = crypto.createHmac('sha512', PAYSTACK_WEBHOOK_SECRET)
        .update(`${timestamp}.`).update(rawBodyBytes).digest();
      signatureValid = versions.some(hex => crypto.timingSafeEqual(expected, Buffer.from(hex, 'hex')));
    }
  }
  if (!signatureValid && signature) {
    // Legacy x-paystack-signature uses the API secret. Also accept the
    // explicitly configured webhook secret for compatibility with existing
    // deployments that signed this header using that value.
    const secrets = [...new Set([PAYSTACK_SECRET_KEY, PAYSTACK_WEBHOOK_SECRET].filter(Boolean))];
    signatureValid = secrets.some(secret => {
      const expected = crypto.createHmac('sha512', secret).update(rawBodyBytes).digest();
      return /^[0-9a-f]{128}$/.test(signature) && crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
    });
  }

  if (!signatureValid) {
    if (PAYSTACK_WEBHOOK_SECRET || !IS_TEST_MODE) {
      const err = new Error('Invalid Paystack webhook signature.');
      err.statusCode = 401;
      err.code = 'WEBHOOK_INVALID_SIGNATURE';
      throw err;
    }
  }
  let event;
  try {
    event = JSON.parse(rawBodyText);
  } catch (e) {
    const err = new Error('Malformed webhook JSON payload.');
    err.statusCode = 400;
    throw err;
  }

  const eventType = event.event || 'unknown';
  const eventId = String(
    event.id ||
    (event.data?.id ? `${eventType}:${event.data.id}` : '') ||
    (event.data?.reference ? `${eventType}:${event.data.reference}` : '') ||
    (event.data?.subscription_code ? `${eventType}:${event.data.subscription_code}` : '')
  );
  if (!eventId) {
    const err = new Error('Webhook event is missing an identifier.');
    err.statusCode = 400;
    throw err;
  }

  // Idempotency: Insert into payment_webhook_events
  const hookDbId = 'wh_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
  const insertRes = await db.query(`
    INSERT INTO payment_webhook_events (id, event_id, event_type, payload, processed)
    VALUES ($1, $2, $3, $4, false)
    ON CONFLICT (event_id) DO NOTHING
    RETURNING id, processed;
  `, [hookDbId, eventId, eventType, rawBodyText]);

  // If already present, check if processed
  if (insertRes.rows.length === 0) {
    const checkRes = await db.query(`SELECT processed FROM payment_webhook_events WHERE event_id = $1;`, [eventId]);
    if (checkRes.rows[0]?.processed) {
      return { acknowledged: true, duplicate: true, message: 'Event already processed idempotently.' };
    }
  }

  // Handle Event Types
  try {
    if (eventType === 'charge.success') {
      const data = event.data;
      const ref = data.reference;
      if (ref) {
        const existing = await db.query(`SELECT status, metadata FROM payment_transactions WHERE reference = $1;`, [ref]);
        let isRecordedRenewal = false;
        if (existing.rows.length) {
          try {
            isRecordedRenewal = JSON.parse(existing.rows[0].metadata || '{}').recurring === true;
          } catch (_) {}
        }
        if (existing.rows.length && !isRecordedRenewal) {
          await verifyPayment(ref);
        } else if (!existing.rows.length) {
          await applyRenewalCharge(data, ref);
        }
      }
    } else if (eventType === 'subscription.create') {
      const data = event.data;
      const subCode = data.subscription_code;
      const customerCode = data.customer?.customer_code;
      if (customerCode && subCode) {
        await db.query(`
          UPDATE user_subscriptions 
          SET paystack_subscription_code = $1, paystack_email_token = $2, updated_at = CURRENT_TIMESTAMP
          WHERE paystack_customer_code = $3;
        `, [subCode, data.email_token || null, customerCode]);
      }
    } else if (eventType === 'subscription.disable') {
      const data = event.data;
      const subCode = data.subscription_code;
      if (subCode) {
        await db.query(`
          UPDATE user_subscriptions 
          SET status = CASE WHEN current_period_end > CURRENT_TIMESTAMP THEN 'non_renewing' ELSE 'expired' END,
              cancel_at_period_end = true, updated_at = CURRENT_TIMESTAMP
          WHERE paystack_subscription_code = $1;
        `, [subCode]);
      }
    } else if (eventType === 'subscription.not_renew') {
      const data = event.data;
      const subCode = data.subscription_code;
      if (subCode) {
        await db.query(`
          UPDATE user_subscriptions 
          SET status = 'non_renewing', cancel_at_period_end = true, updated_at = CURRENT_TIMESTAMP
          WHERE paystack_subscription_code = $1;
        `, [subCode]);
      }
    } else if (eventType === 'invoice.payment_failed' || eventType === 'invoice.failed') {
      const data = event.data;
      const customerCode = data.customer?.customer_code;
      const subscriptionCode = data.subscription?.subscription_code || data.subscription_code;
      if (subscriptionCode) {
        await db.query(`
          UPDATE user_subscriptions
          SET status = 'past_due', updated_at = CURRENT_TIMESTAMP
          WHERE paystack_subscription_code = $1;
        `, [subscriptionCode]);
      } else if (customerCode) {
        await db.query(`
          UPDATE user_subscriptions 
          SET status = 'past_due', updated_at = CURRENT_TIMESTAMP
          WHERE paystack_customer_code = $1;
        `, [customerCode]);
      }
    }

    // Mark event processed
    await db.query(`
      UPDATE payment_webhook_events 
      SET processed = true, processed_at = CURRENT_TIMESTAMP
      WHERE event_id = $1;
    `, [eventId]);

    return { acknowledged: true, processed: true, eventType };
  } catch (err) {
    console.error(`Error processing Paystack webhook event ${eventType}:`, err);
    // Leave the event unprocessed and return a failure to Paystack so delivery
    // is retried. The event journal and transaction references make retries safe.
    err.statusCode = err.statusCode || 500;
    throw err;
  }
}

/** Verify and record an automatically collected recurring subscription charge. */
async function applyRenewalCharge(webhookData, reference) {
  const paystackData = await paystackRequest(`/transaction/verify/${encodeURIComponent(reference)}`, 'GET');
  const payment = paystackData.data;
  if (payment?.status !== 'success' || payment.reference !== reference) return;

  const customerCode = payment.customer?.customer_code || webhookData.customer?.customer_code;
  const subRes = await db.query(`
    SELECT us.id, us.user_id, us.plan_id, us.current_period_end, sp.amount_kobo, sp.currency, sp.interval
    FROM user_subscriptions us
    JOIN subscription_plans sp ON sp.id = us.plan_id
    WHERE us.paystack_customer_code = $1
      AND us.status IN ('active', 'non_renewing', 'past_due')
    ORDER BY us.updated_at DESC LIMIT 1;
  `, [customerCode]);
  const sub = subRes.rows[0];
  if (!sub) throw new Error('No active subscription matches the recurring Paystack charge.');

  if (Number(payment.amount) !== Number(sub.amount_kobo) ||
      String(payment.currency || '').toUpperCase() !== String(sub.currency || '').toUpperCase()) {
    const err = new Error('Recurring charge amount or currency does not match the subscription plan.');
    err.code = 'RENEWAL_DETAILS_MISMATCH';
    throw err;
  }

  const paidAt = payment.paid_at ? new Date(payment.paid_at) : new Date();
  const txId = `tx_${String(payment.id || reference)}`;
  await db.transaction(async (tx) => {
    const inserted = await tx.query(`
      INSERT INTO payment_transactions
        (id, user_id, subscription_id, plan_id, provider, provider_transaction_id, reference,
         amount_kobo, currency, status, metadata, paid_at)
      VALUES ($1, $2, $3, $4, 'paystack', $5, $6, $7, $8, 'success', $9, $10)
      ON CONFLICT (reference) DO NOTHING
      RETURNING id;
    `, [txId, sub.user_id, sub.id, sub.plan_id, String(payment.id || ''), reference,
        payment.amount, payment.currency, JSON.stringify({ recurring: true }), paidAt.toISOString()]);

    // Concurrent webhook retries can race on the same reference. Only the
    // transaction that inserts the ledger row advances the billing period.
    if (!inserted.rows.length) return;

    const currentEnd = new Date(sub.current_period_end);
    const periodStart = currentEnd > paidAt ? currentEnd : paidAt;
    const periodEnd = new Date(periodStart);
    if (sub.interval === 'monthly') periodEnd.setMonth(periodEnd.getMonth() + 1);
    else if (sub.interval === 'annually' || sub.interval === 'yearly') periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    else periodEnd.setDate(periodEnd.getDate() + 30);

    await tx.query(`
      UPDATE user_subscriptions
      SET status = 'active', current_period_start = $1, current_period_end = $2,
          cancel_at_period_end = false, updated_at = CURRENT_TIMESTAMP
      WHERE id = $3;
    `, [periodStart.toISOString(), periodEnd.toISOString(), sub.id]);
  });
}

/**
 * 9. Get User Billing History
 */
export async function getBillingHistory(userId) {
  const res = await db.query(`
    SELECT pt.id, pt.reference, pt.amount_kobo, pt.currency, pt.status, pt.paid_at, pt.created_at,
           sp.name as plan_name, sp.code as plan_code
    FROM payment_transactions pt
    JOIN subscription_plans sp ON pt.plan_id = sp.id
    WHERE pt.user_id = $1
    ORDER BY pt.created_at DESC;
  `, [userId]);

  return res.rows.map(r => ({
    id: r.id,
    reference: r.reference,
    planName: r.plan_name,
    planCode: r.plan_code,
    amount: r.amount_kobo / 100,
    amountKobo: r.amount_kobo,
    currency: r.currency,
    status: r.status,
    paidAt: r.paid_at,
    createdAt: r.created_at
  }));
}

/**
 * 10. Admin Subscription & Billing Metrics (Strictly computed from actual records)
 */
export async function getAdminBillingMetrics() {
  const subCounts = await db.query(`
    SELECT sp.code, sp.name, COUNT(us.id) as subscriber_count
    FROM subscription_plans sp
    LEFT JOIN user_subscriptions us ON sp.id = us.plan_id
      AND us.status IN ('active', 'trialing', 'non_renewing')
      AND us.current_period_end > CURRENT_TIMESTAMP
    GROUP BY sp.code, sp.name, sp.display_order
    ORDER BY sp.display_order ASC;
  `);

  const txRevenue = await db.query(`
    SELECT COALESCE(SUM(amount_kobo), 0) as total_revenue_kobo, COUNT(id) as total_successful_transactions
    FROM payment_transactions
    WHERE status = 'success';
  `);

  const statusSummary = await db.query(`
    SELECT status, COUNT(id) as count
    FROM user_subscriptions
    GROUP BY status;
  `);

  return {
    plans: subCounts.rows.map(r => ({
      code: r.code,
      name: r.name,
      count: parseInt(r.subscriber_count, 10)
    })),
    totalRevenueNgn: parseInt(txRevenue.rows[0].total_revenue_kobo, 10) / 100,
    totalTransactions: parseInt(txRevenue.rows[0].total_successful_transactions, 10),
    statusBreakdown: statusSummary.rows.reduce((acc, row) => {
      acc[row.status] = parseInt(row.count, 10);
      return acc;
    }, {})
  };
}
