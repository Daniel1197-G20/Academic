import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { db, closeDatabase } from './db.js';
import { atomicIncrementUsage } from './billing-service.js';

after(async () => {
  await closeDatabase();
});

test('P1-1: NEXA AI reserves/consumes quota BEFORE calling AI provider in server/api.js and Edge Function', () => {
  const apiSource = fs.readFileSync(path.resolve('server/api.js'), 'utf8');
  const edgeSource = fs.readFileSync(path.resolve('supabase/functions/nexa-ai/index.ts'), 'utf8');

  // In /api/ai/query, consumeNexaUsage/atomicIncrementUsage must appear before generateAiTutorResponse
  const querySection = apiSource.slice(
    apiSource.indexOf("pathname === '/api/ai/query'"),
    apiSource.indexOf("pathname === '/api/ai/chat'")
  );
  assert.ok(querySection.includes('consumeNexaUsage'), 'query endpoint must use consumeNexaUsage');
  assert.ok(
    querySection.indexOf('consumeNexaUsage') < querySection.indexOf('generateAiTutorResponse'),
    'query endpoint must reserve quota before calling AI provider'
  );

  // In /api/ai/chat, consumeNexaUsage/atomicIncrementUsage must appear before generateAiTutorResponse
  const chatSection = apiSource.slice(
    apiSource.indexOf("pathname === '/api/ai/chat'"),
    apiSource.indexOf("pathname === '/api/ai/conversations'")
  );
  assert.ok(
    chatSection.indexOf('consumeNexaUsage(nexaClient)') < chatSection.indexOf('generateAiTutorResponse('),
    'chat endpoint must reserve quota before calling AI provider'
  );

  // In Edge Function nexa-ai/index.ts, consume_feature_usage must appear before fetch(providerUrl
  assert.ok(
    edgeSource.indexOf("rpc('consume_feature_usage'") < edgeSource.indexOf('fetch(providerUrl'),
    'Edge Function must reserve quota before calling AI provider'
  );
});

test('P1-1: atomicIncrementUsage enforces quota exhaustion and concurrent reservation atomically', async (t) => {
  let currentUsage = 4;
  const limit = 5;

  t.mock.method(db, 'query', async (sql, params) => {
    if (sql.includes('INSERT INTO subscription_usage')) {
      const increment = params[5];
      if (currentUsage + increment <= limit) {
        currentUsage += increment;
        return { rows: [{ usage_count: currentUsage, limit_value: limit }] };
      }
      return { rows: [] };
    }
    if (sql.includes('FROM user_subscriptions')) {
      return { rows: [{ plan_id: 'plan_basic', code: 'basic', name: 'Basic', status: 'active', current_period_end: new Date(Date.now() + 86400000).toISOString() }] };
    }
    if (sql.includes('FROM plan_entitlements')) {
      return { rows: [{ feature_code: 'AI_TUTOR', is_enabled: true, limit_value: limit }] };
    }
    if (sql.includes('FROM subscription_usage')) {
      return { rows: [{ feature_code: 'AI_TUTOR', usage_count: currentUsage }] };
    }
    return { rows: [] };
  });

  // Concurrent reservation: 3 concurrent requests for 1 remaining slot -> only 1 succeeds, 2 fail with 429
  const results = await Promise.allSettled([
    atomicIncrementUsage('user_1', 'AI_TUTOR', 1),
    atomicIncrementUsage('user_1', 'AI_TUTOR', 1),
    atomicIncrementUsage('user_1', 'AI_TUTOR', 1),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'Exactly one concurrent request should succeed for the last quota slot');
  assert.equal(rejected.length, 2, 'Remaining concurrent requests should be rejected');
  for (const r of rejected) {
    assert.equal(r.reason?.statusCode, 429);
    assert.equal(r.reason?.code, 'USAGE_LIMIT_REACHED');
  }

  // Subsequent request when exhausted must also fail with 429
  await assert.rejects(
    () => atomicIncrementUsage('user_1', 'AI_TUTOR', 1),
    (err) => err.statusCode === 429 && err.code === 'USAGE_LIMIT_REACHED'
  );
});

test('Subscription policies enforce plan expiry and Basic study-plan limits server-side', () => {
  const billingSource = fs.readFileSync(path.resolve('supabase/functions/billing/index.ts'), 'utf8');
  const migration = fs.readFileSync(path.resolve('supabase/migrations/20261216010000_subscription_state_hardening.sql'), 'utf8');
  const apiSource = fs.readFileSync(path.resolve('server/api.js'), 'utf8');
  const createPlanRoute = apiSource.slice(
    apiSource.indexOf("pathname === '/api/study/plans' && method === 'POST'"),
    apiSource.indexOf("pathname.startsWith('/api/study/plans/') && method === 'DELETE'")
  );

  assert.match(billingSource, /return inPeriod && \['active', 'trialing', 'non_renewing', 'past_due'\]\.includes\(sub\.status\)/,
    'Expired paid periods cannot retain active entitlements');
  assert.match(migration, /pg_advisory_xact_lock/, 'Study plan quota check serializes concurrent creates per user');
  assert.match(migration, /REVOKE INSERT, UPDATE ON public\.study_plans FROM anon, authenticated/,
    'Direct table writes cannot bypass the quota RPC or unarchive plans around the limit');
  assert.match(migration, /Active study plan limit reached/,
    'Supabase RPC enforces the database entitlement limit');
  assert.match(createPlanRoute, /STUDY_PLANNER_ADVANCED[\s\S]*STUDY_PLANNER_BASIC[\s\S]*active_count/,
    'Legacy API enforces the same plan-specific quota');
});

test('P1-2: Stream booking channel enforces active status, paid payment_status, and participant membership', () => {
  const apiSource = fs.readFileSync(path.resolve('server/api.js'), 'utf8');
  const edgeSource = fs.readFileSync(path.resolve('supabase/functions/stream/index.ts'), 'utf8');

  for (const [name, src] of [['server/api.js', apiSource], ['supabase/functions/stream/index.ts', edgeSource]]) {
    assert.ok(src.includes('FORBIDDEN_BOOKING_PARTICIPANT'), `${name} must enforce booking participant membership`);
    assert.ok(src.includes('BOOKING_NOT_ACTIVE'), `${name} must reject cancelled/rejected/declined bookings`);
    assert.ok(src.includes('BOOKING_PAYMENT_REQUIRED'), `${name} must require paid payment_status for booking channels`);
    assert.ok(src.includes('RECIPIENT_NOT_AVAILABLE'), `${name} must reject non-public direct message recipients`);
  }
});

test('P1-3: Firebase storage.rules restricts study-materials to owner and disables chat-attachments', () => {
  const rules = fs.readFileSync(path.resolve('storage.rules'), 'utf8');

  const studySection = rules.slice(
    rules.indexOf('match /study-materials/{userId}/{fileId}'),
    rules.indexOf('match /chat-attachments/{conversationId}/{fileId}')
  );
  assert.ok(studySection.includes('allow read: if isOwner(userId);'), 'study-materials read must be owner-only');
  assert.ok(!studySection.includes('allow read: if isAuthenticated();'), 'study-materials must not allow any authenticated user to read');

  const chatSection = rules.slice(
    rules.indexOf('match /chat-attachments/{conversationId}/{fileId}'),
    rules.indexOf('// Default Deny')
  );
  assert.ok(chatSection.includes('allow read, write: if false;'), 'chat-attachments must be disabled (default deny)');
});
