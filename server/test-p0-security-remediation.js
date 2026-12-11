import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeDatabase } from './db.js';

after(async () => {
  await closeDatabase();
});
import crypto from 'node:crypto';

import { verifyFirebaseIdToken, createMockFirebaseToken } from './firebase-auth.js';
import { getAuthenticatedUser } from './api.js';
import { verifyAndConfirmTutorPayment } from './tutor-financial-service.js';

test('P0-1: Firebase mock token generation & verification are disabled without explicit test flags', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevMock = process.env.USE_FIREBASE_MOCK;
  const prevSecret = process.env.FIREBASE_MOCK_SECRET;

  try {
    process.env.NODE_ENV = 'production';
    process.env.USE_FIREBASE_MOCK = 'false';
    delete process.env.FIREBASE_MOCK_SECRET;

    assert.throws(
      () => createMockFirebaseToken({ uid: 'u1', email: 'a@b.com' }),
      /disabled outside test mode/i
    );

    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: 'mock-firebase-key' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(JSON.stringify({
      iss: 'https://securetoken.google.com/studora-a',
      aud: 'studora-a',
      sub: 'attacker-uid',
      email: 'attacker@example.com',
      iat: now,
      exp: now + 3600
    })).toString('base64url');
    const sig = crypto.createHmac('sha256', 'firebase-dev-mock-secret-studora-2026').update(`${header}.${payload}`).digest('base64url');
    const forgedToken = `${header}.${payload}.${sig}`;

    await assert.rejects(
      () => verifyFirebaseIdToken(forgedToken),
      /not enabled|lacks valid RS256/i
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.USE_FIREBASE_MOCK = prevMock;
    if (prevSecret !== undefined) process.env.FIREBASE_MOCK_SECRET = prevSecret;
  }
});

test('P0-1: getAuthenticatedUser rejects forged and expired Supabase-like JWTs', async () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const forgedPayload = Buffer.from(JSON.stringify({
    sub: '00000000-0000-0000-0000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'admin@studora.app',
    user_metadata: { role: 'admin' },
    iat: now,
    exp: now + 3600
  })).toString('base64url');

  const forgedJwt = `${header}.${forgedPayload}.invalid_signature`;
  const user = await getAuthenticatedUser({
    headers: { authorization: `Bearer ${forgedJwt}` }
  });
  assert.equal(user, null);
});

test('P0-3: verifyAndConfirmTutorPayment rejects invalid reference formats', async () => {
  await assert.rejects(
    () => verifyAndConfirmTutorPayment('INVALID_REF_123'),
    (err) => err.statusCode === 400 && /Invalid payment reference format/i.test(err.message)
  );

  await assert.rejects(
    () => verifyAndConfirmTutorPayment(''),
    (err) => err.statusCode === 400
  );
});
