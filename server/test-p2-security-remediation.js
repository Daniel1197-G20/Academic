import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, closeDatabase } from './db.js';
import { handlePaystackWebhook } from './billing-service.js';
import { handleTutorPaystackWebhook } from './tutor-financial-service.js';

after(async () => {
  await closeDatabase();
});

test('P2-1: Paystack webhooks reject invalid signatures and replayed timestamps', async () => {
  const payload = JSON.stringify({ event: 'charge.success', id: 'evt_p2_1', data: { reference: 'REF_1' } });

  await assert.rejects(
    () => handlePaystackWebhook(payload, '0'.repeat(128)),
    (err) => err.statusCode === 401 && err.code === 'WEBHOOK_INVALID_SIGNATURE'
  );

  // Replayed Paystack-Signature timestamp (>300s old)
  const oldTs = Math.floor(Date.now() / 1000) - 600;
  await assert.rejects(
    () => handlePaystackWebhook(payload, '', `t=${oldTs},v1=${'a'.repeat(128)}`),
    (err) => err.statusCode === 401 && err.code === 'WEBHOOK_INVALID_SIGNATURE'
  );

  await assert.rejects(
    () => handleTutorPaystackWebhook(payload, '0'.repeat(128)),
    (err) => err.statusCode === 401 && err.code === 'WEBHOOK_INVALID_SIGNATURE'
  );
});

test('P2-1: Duplicate Paystack webhook event is skipped idempotently', async (t) => {
  const secret = process.env.PAYSTACK_WEBHOOK_SECRET || 'test_suite_paystack_webhook_secret_2026';
  const payload = JSON.stringify({ event: 'charge.success', id: 'evt_dup_p2', data: { reference: 'REF_DUP' } });
  const sig = crypto.createHmac('sha512', secret).update(payload).digest('hex');

  t.mock.method(db, 'query', async (sql) => {
    if (sql.includes('INSERT INTO payment_webhook_events')) {
      return { rows: [] }; // Simulate conflict
    }
    if (sql.includes('SELECT processed FROM payment_webhook_events')) {
      return { rows: [{ processed: true }] };
    }
    return { rows: [] };
  });

  const res = await handlePaystackWebhook(payload, sig);
  assert.equal(res.acknowledged, true);
  assert.equal(res.duplicate, true);
});

test('P2-2: verifyPaymentAndActivate uses BEGIN/COMMIT/ROLLBACK and conditional status update', () => {
  const billingSrc = fs.readFileSync(path.resolve('server/billing-service.js'), 'utf8');
  assert.ok(billingSrc.includes("await db.query('BEGIN');"), 'Must start DB transaction');
  assert.ok(billingSrc.includes("WHERE id = $3 AND status != 'success'"), 'Must conditionally update transaction status');
  assert.ok(billingSrc.includes("await db.query('COMMIT');"), 'Must commit DB transaction');
  assert.ok(billingSrc.includes("await db.query('ROLLBACK')"), 'Must rollback on failure');
});

test('P2-3: NEXA separates untrusted document/academic context from system instructions', () => {
  const aiTutorSrc = fs.readFileSync(path.resolve('server/ai-tutor-service.js'), 'utf8');
  const edgeSrc = fs.readFileSync(path.resolve('supabase/functions/nexa-ai/index.ts'), 'utf8');

  for (const [name, src] of [['server/ai-tutor-service.js', aiTutorSrc], ['supabase/functions/nexa-ai/index.ts', edgeSrc]]) {
    assert.ok(src.includes('SECURITY RULE:'), `${name} must include untrusted-data security rule`);
    assert.ok(src.includes('<untrusted_context>'), `${name} must wrap context in <untrusted_context>`);
  }

  // Ensure academicContextBrief is NOT concatenated into effectiveSystemInstruction
  assert.ok(!aiTutorSrc.includes('effectiveSystemInstruction += `\\n\\n${academicContextBrief}`'));
});
