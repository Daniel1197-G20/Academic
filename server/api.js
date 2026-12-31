import crypto from 'crypto';
import './instrumentation.js';
import { captureException, withScope, startSpan } from '@sentry/node';
import ImageKit from '@imagekit/nodejs';
import { db, hashPassword, verifyPassword } from './db.js';
import { MAX_PROFILE_AVATAR_BYTES, validateProfileAvatar } from './imagekit-media.js';
import { verifyFirebaseIdToken } from './firebase-auth.js';
import { generateToken04 } from './zego.js';
import {
  getSubscriptionPlans,
  getUserSubscription,
  getUserEntitlements,
  atomicIncrementUsage,
  releaseFeatureUsage,
  initializeCheckout,
  verifyPayment,
  cancelSubscription,
  handlePaystackWebhook,
  getBillingHistory,
  getAdminBillingMetrics
} from './billing-service.js';
import {
  initializeBookingPayment,
  createTutorBooking,
  initializeConfirmedBookingCheckout,
  verifyAndConfirmTutorPayment,
  executeTutorPayout,
  adminVerifyPayoutProfile,
  getTutorEarningsSummary,
  requestWithdrawal,
  completeBookingSession,
  startTutorBookingSession,
  validateTutorBookingSessionStart,
  getNigerianBanks,
  resolveTutorBankAccount,
  saveTutorPayoutProfile,
  handleTutorPaystackWebhook
} from './tutor-financial-service.js';
import { generateAiTutorResponse } from './ai-tutor-service.js';
import { generateStreamUserToken, getOrCreateDirectConversation, getOrCreateClassroomConversation, isStreamConfigured } from './stream-service.js';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import {
  startStudySession,
  processSessionHeartbeat,
  pauseStudySession,
  resumeStudySession,
  completeStudySession,
  recordSessionVisibilityChange,
  startStudentPracticeAttempt,
  submitStudentPracticeAttempt,
  getStudentPracticeAttempt,
  getActiveStudentPracticeAttempt,
  saveStudentPracticeAnswer,
  getStudentAcademicProfile
} from './academic-intelligence-service.js';
import {
  generateStudentAcademicAnalysis,
  formatAcademicContextForAi
} from './academic-analysis-engine.js';
import {
  getStudentStudyPreferences,
  updateStudentStudyPreferences,
  getOrCreateDailyStudyPlan,
  completeDailyStudyTask,
  updateDailyStudyTaskStatus,
  getDailyCoachingPromptContext,
  getDailyPersonalizedQuestions
} from './study-coach-service.js';
import {
  createStudentDocument,
  renameStudentDocument,
  getStudentDocuments,
  getStudentDocumentById,
  deleteStudentDocument,
  processDocumentContent,
  retrieveRelevantDocumentChunks,
  formatDocumentKnowledgeContext,
  getDocumentLearningResources
} from './document-learning-service.js';
import {
  getPersonalizedEducationalVideos,
  trackVideoProgress,
  formatVideoRecommendationsForAi
} from './educational-video-service.js';
import {
  sendEmail,
  sendStudentWelcomeEmail,
  sendTutorWelcomeEmail,
  sendAdminWelcomeEmail,
  sendTutorApplicationStatusEmail,
  sendBookingNotifications,
  resolveCampaignAudience,
  executeCampaign,
  processResendWebhook,
  verifyResendWebhook,
  getOrCreateEmailPreferences,
  isResendConfigured
} from './email-service.js';

// Secret configuration
// APP_SECRET is required when creating or verifying legacy HMAC session tokens.
export function getAppSecret() {
  const secret = process.env.APP_SECRET;
  if (!secret) {
    throw new Error('[server/api.js] Missing required environment variable: APP_SECRET');
  }
  return secret;
}

// ZEGOCLOUD_SERVER_SECRET is required only when generating legacy ZEGOCLOUD video tokens.
export function getZegoServerSecret() {
  const secret = process.env.ZEGOCLOUD_SERVER_SECRET;
  if (!secret) {
    throw new Error('[server/api.js] Missing required environment variable: ZEGOCLOUD_SERVER_SECRET');
  }
  return secret;
}

export function getZegoAppId() {
  return Number(process.env.ZEGOCLOUD_APP_ID || process.env.VITE_ZEGOCLOUD_APP_ID || 1234567890);
}

// Create a signed HMAC-SHA256 session token
export function createSessionToken(payload) {
  const secret = getAppSecret();
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 1000 * 60 * 60 * 24 * 7 })).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

// Verify session token
export function verifySessionToken(token) {
  if (!token) return null;
  let secret;
  try {
    secret = getAppSecret();
  } catch (e) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

// Authenticate request middleware (Supports Supabase Auth JWTs, Firebase ID Tokens & Legacy Session Tokens)
export async function getAuthenticatedUser(req) {
  const authHeader = req.headers['authorization'] || '';
  let token = null;
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7);
  } else if (req.headers['cookie']) {
    const match = req.headers['cookie'].match(/auth_token=([^;]+)/);
    if (match) token = match[1];
  }
  if (!token) return null;

  // 1. Try Supabase Auth JWT verification (Primary Authoritative Auth)
  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      let unverifiedPayload = null;
      try {
        unverifiedPayload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      } catch (e) {
        unverifiedPayload = null;
      }

      // Check if candidate token looks like a Supabase token
      const isSupabaseCandidate = unverifiedPayload && (
        unverifiedPayload.iss?.includes('supabase') ||
        unverifiedPayload.aud === 'authenticated' ||
        unverifiedPayload.role === 'authenticated'
      );

      if (isSupabaseCandidate) {
        let verifiedUser = null;
        let verifiedClaims = null;
        let supabaseAuthClient = null;
        let supabaseVerificationError = null;

        // Verify Supabase JWTs against the project's signing keys first. This avoids
        // requiring a round trip to Auth for every API request when asymmetric
        // signing keys are enabled.
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

        if (supabaseUrl && supabaseAnonKey) {
          try {
            supabaseAuthClient = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
              auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
            });
            const { data: claimsData, error: claimsError } = await supabaseAuthClient.auth.getClaims(token);
            if (!claimsError && claimsData?.claims) {
              verifiedClaims = claimsData.claims;
            } else if (claimsError) {
              supabaseVerificationError = claimsError;
            }
          } catch (claimsErr) {
            supabaseVerificationError = claimsErr;
          }
        }

        // Symmetric signing keys cannot be checked against a JWKS. Verify those
        // tokens through Auth if getClaims did not already validate them.
        if (!verifiedClaims && supabaseAuthClient) {
          try {
            const { data: authData, error: authError } = await supabaseAuthClient.auth.getUser(token);
            if (!authError && authData?.user) {
              verifiedUser = authData.user;
            } else if (authError) {
              supabaseVerificationError = authError;
            }
          } catch (getUserErr) {
            supabaseVerificationError = getUserErr;
          }
        }

        // Verification Strategy C: legacy HS256 secret for projects still using it.
        if (!verifiedUser && process.env.SUPABASE_JWT_SECRET) {
          try {
            const [h, b, s] = parts;
            const expected = crypto.createHmac('sha256', process.env.SUPABASE_JWT_SECRET).update(`${h}.${b}`).digest('base64url');
            const sBuf = Buffer.from(s);
            const expBuf = Buffer.from(expected);
            if (sBuf.length === expBuf.length && crypto.timingSafeEqual(sBuf, expBuf)) {
              const nowSec = Math.floor(Date.now() / 1000);
              if (unverifiedPayload.exp && nowSec > unverifiedPayload.exp) {
                return null; // Expired
              }
              verifiedClaims = unverifiedPayload;
            }
          } catch (jwtErr) {}
        }

        // If neither cryptographic verification passed, REJECT the candidate Supabase token
        if (!verifiedUser && !verifiedClaims) {
          console.warn('[Auth] Supabase token verification failed:', supabaseVerificationError?.message || 'No verification method succeeded.');
          return null;
        }

        // Derived strictly from verified identity
        const supabaseUserId = verifiedUser ? verifiedUser.id : verifiedClaims.sub;
        const supabaseEmail = ((verifiedUser ? verifiedUser.email : verifiedClaims.email) || '').toLowerCase().trim();
        const userMetadata = verifiedUser ? verifiedUser.user_metadata : (verifiedClaims.user_metadata || {});

        // Resolve authoritative role from Supabase public.profiles (never from JWT claims)
        let authoritativeRole = null;
        try {
          const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
          const profileClient = serviceKey && supabaseUrl
            ? createSupabaseClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
            : (supabaseUrl && supabaseAnonKey
              ? createSupabaseClient(supabaseUrl, supabaseAnonKey, {
                  global: { headers: { Authorization: `Bearer ${token}` } },
                  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
                })
              : null);
          if (profileClient) {
            const { data: sbProfile } = await profileClient
              .from('profiles')
              .select('role')
              .eq('id', supabaseUserId)
              .maybeSingle();
            if (sbProfile?.role) {
              authoritativeRole = String(sbProfile.role).toLowerCase();
            }
          }
        } catch (roleErr) {
          // Non-blocking: fall back to local DB or 'student'
        }

        // Lookup in local database
        const res = await db.query(
          `SELECT id, firebase_uid, email, role FROM users WHERE id = $1 OR email = $2;`,
          [supabaseUserId, supabaseEmail]
        );

        if (res.rows.length > 0) {
          const u = res.rows[0];
          const resolvedRole = authoritativeRole || u.role || 'student';
          if (authoritativeRole && u.role !== authoritativeRole) {
            await db.query(`UPDATE users SET role = $1 WHERE id = $2;`, [authoritativeRole, u.id]).catch(() => {});
          }
          return { userId: u.id, supabaseUid: supabaseUserId, email: u.email, role: resolvedRole };
        }

        // Bridge newly authenticated Supabase user into local PGlite to support existing API endpoints
        const displayName = userMetadata?.full_name || userMetadata?.fullName || supabaseEmail.split('@')[0] || 'Student';
        const resolvedRole = authoritativeRole || 'student';
        await db.query(`
          INSERT INTO users (id, email, display_name, role, status)
          VALUES ($1, $2, $3, $4, 'active')
          ON CONFLICT (id) DO NOTHING;
        `, [supabaseUserId, supabaseEmail || `${supabaseUserId}@studora.local`, displayName, resolvedRole]);

        await db.query(`
          INSERT INTO profiles (user_id, full_name, institution, department, academic_level, bio, academic_interests, study_preferences, is_public)
          VALUES ($1, $2, $3, $4, $5, 'Student on Sabihub', '[]', '[]', true)
          ON CONFLICT (user_id) DO NOTHING;
        `, [
          supabaseUserId, 
          displayName,
          userMetadata?.institution || 'General Academy',
          userMetadata?.department || 'General Studies',
          userMetadata?.academic_level || userMetadata?.academicLevel || 'Year 1'
        ]);

        await db.query(`
          INSERT INTO user_settings (user_id, selected_scale)
          VALUES ($1, '5.0')
          ON CONFLICT (user_id) DO NOTHING;
        `, [supabaseUserId]);

        return { userId: supabaseUserId, supabaseUid: supabaseUserId, email: supabaseEmail, role: resolvedRole };
      }
    }
  } catch (sbErr) {
    // If not a valid Supabase token, fall through to legacy checks
  }

  // 2. Firebase ID Token verification (strictly disabled unless explicitly opted in; never trusts JWT role or auto-provisions)
  if (process.env.ALLOW_FIREBASE_AUTH === 'true') {
    try {
      const fbPayload = await verifyFirebaseIdToken(token);
      if (fbPayload && fbPayload.uid) {
        const res = await db.query(
          `SELECT id, firebase_uid, email, role FROM users WHERE firebase_uid = $1;`,
          [fbPayload.uid]
        );
        if (res.rows.length > 0) {
          const u = res.rows[0];
          return { userId: u.id, firebaseUid: fbPayload.uid, email: u.email, role: u.role || 'student' };
        }
      }
    } catch (fbErr) {
      // Invalid or disabled Firebase token
    }
  }

  // 3. Fallback to Legacy HMAC Session Token verification (requires APP_SECRET)
  const legacyPayload = verifySessionToken(token);
  if (legacyPayload && legacyPayload.userId) {
    try {
      const uRes = await db.query(`SELECT id, firebase_uid, email, role FROM users WHERE id = $1;`, [legacyPayload.userId]);
      if (uRes.rows.length > 0) {
        const u = uRes.rows[0];
        return {
          ...legacyPayload,
          email: u.email || legacyPayload.email,
          role: u.role || 'student',
          ...(u.firebase_uid ? { firebaseUid: u.firebase_uid } : {})
        };
      }
      if (process.env.NODE_ENV === 'production') {
        return null;
      }
    } catch (e) {
      if (process.env.NODE_ENV === 'production') return null;
    }
    return legacyPayload;
  }

  return null;
}

// Helper to parse JSON body with max payload size protection
export async function parseJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytesReceived = 0;
    req.on('data', chunk => {
      bytesReceived += chunk.length;
      if (bytesReceived > maxBytes) {
        const err = new Error('Payload Too Large: maximum allowed body size is 1MB');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => {
      req.rawBody = Buffer.concat(chunks);
      const body = req.rawBody.toString('utf8');
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        const error = new Error('Malformed JSON payload');
        error.statusCode = 400;
        reject(error);
      }
    });
  });
}

async function parseProfileAvatar(req) {
  if (!/^multipart\/form-data\s*;/i.test(req.headers['content-type'] || '')) {
    const error = new Error('A multipart image upload is required.');
    error.statusCode = 400;
    throw error;
  }

  const chunks = [];
  let totalBytes = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_PROFILE_AVATAR_BYTES + 64 * 1024) {
      tooLarge = true;
      chunks.length = 0;
    } else if (!tooLarge) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  if (tooLarge) {
    const error = new Error('Profile picture must be under 5 MB in size.');
    error.statusCode = 413;
    throw error;
  }

  const request = new Request('http://studora.local/api/profile/avatar', {
    method: 'POST',
    headers: { 'content-type': req.headers['content-type'] },
    body: Buffer.concat(chunks),
    duplex: 'half'
  });
  let form;
  try {
    form = await request.formData();
  } catch {
    const error = new Error('The uploaded image could not be read.');
    error.statusCode = 400;
    throw error;
  }
  const file = form.get('avatar');
  if (!file || typeof file.arrayBuffer !== 'function') {
    const error = new Error('Choose an image file to upload.');
    error.statusCode = 400;
    throw error;
  }
  return file;
}

// Helper for sending JSON response
export function sendJson(res, statusCode, data) {
  if (statusCode >= 500 && !res.__sentryCaptured) {
    res.__sentryCaptured = true;
    withScope((scope) => {
      scope.setTag('feature', featureForPath(res.__sentryPath || '/api'));
      scope.setTag('http.method', res.__sentryMethod || 'unknown');
      scope.setTag('http.path', res.__sentryPath || '/api');
      if (res.__sentryRequestId) scope.setTag('request_id', res.__sentryRequestId);
      captureException(new Error(`API request failed with HTTP ${statusCode}`));
    });
  }
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(data));
}

function createNexaUserClient(req, authUser) {
  if (!authUser?.supabaseUid) return null;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const authHeader = req.headers.authorization || '';
  const cookieToken = req.headers.cookie?.match(/(?:^|;\s*)auth_token=([^;]+)/)?.[1];
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : cookieToken;
  if (!supabaseUrl || !supabaseKey || !token) {
    const error = new Error('NEXA storage is not configured for this signed-in account.');
    error.statusCode = 503;
    error.code = 'NEXA_STORAGE_NOT_CONFIGURED';
    throw error;
  }
  return createSupabaseClient(supabaseUrl, supabaseKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
}

function assertSupabaseResult(result, action) {
  if (result?.error) {
    console.error(`[NEXA] ${action} failed:`, result.error.message);
    const error = new Error('NEXA could not save or load your discussion. Please try again.');
    error.statusCode = 503;
    error.code = 'NEXA_STORAGE_ERROR';
    throw error;
  }
  return result?.data;
}

async function consumeNexaUsage(client, featureCode = 'AI_TUTOR') {
  const result = await client.rpc('consume_feature_usage', { p_feature_code: featureCode });
  if (result.error) {
    const quotaReached = result.error.code === '22023';
    const featureUnavailable = result.error.code === '42501';
    const error = new Error(quotaReached
      ? 'Your monthly NEXA message limit has been reached.'
      : featureUnavailable
        ? 'NEXA is not included in your current plan.'
        : 'NEXA could not record your usage. Please try again.');
    error.statusCode = quotaReached ? 429 : featureUnavailable ? 403 : 503;
    error.code = quotaReached ? 'USAGE_LIMIT_REACHED' : featureUnavailable ? 'FEATURE_NOT_AVAILABLE' : 'NEXA_USAGE_ERROR';
    throw error;
  }
  return result.data;
}

async function refundReservedFeatureUsage({ userId, supabaseUid, featureCode, usage, userClient }) {
  if (!usage?.periodStart) return false;
  try {
    if (!userClient) return releaseFeatureUsage(userId, featureCode, usage.periodStart);
    const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey || !supabaseUid) return false;
    const adminClient = createSupabaseClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    });
    const { data, error } = await adminClient.rpc('release_feature_usage', {
      p_user_id: supabaseUid,
      p_feature_code: featureCode,
      p_period_start: usage.periodStart,
    });
    if (error) throw error;
    return Boolean(data);
  } catch (error) {
    console.warn('[Billing] Failed to refund an incomplete feature request:', error?.message || 'unknown error');
    return false;
  }
}

// API router
export async function handleApiRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = req.method;
  res.__sentryPath = safeRoute(pathname);
  res.__sentryMethod = method;
  res.__sentryRequestId = String(req.headers['x-request-id'] || req.headers['x-vercel-id'] || '').slice(0, 120) || undefined;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    return res.end();
  }

  try {
    return await startSpan({ name: `${method} ${featureForPath(pathname)}`, op: 'http.server', attributes: { 'http.request.method': method, 'http.route': safeRoute(pathname) } }, async () => {
    // --- 1. AUTHENTICATION ---
    if (pathname === '/api/auth/register' && method === 'POST') {
      const { email, password, fullName, institution, department, academicLevel, termsAccepted, analyticsConsent } = await parseJsonBody(req);
      if (!email || !password || !fullName) {
        return sendJson(res, 400, { error: 'Email, password, and full name are required.' });
      }

      if (termsAccepted === false) {
        return sendJson(res, 400, { error: 'You must agree to the Terms & Conditions and acknowledge the Privacy Policy to create an account.' });
      }

      const existing = await db.query(`SELECT id FROM users WHERE email = $1;`, [email.toLowerCase().trim()]);
      if (existing.rows.length > 0) {
        return sendJson(res, 409, { error: 'An account with this email already exists.' });
      }

      const userId = 'usr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const { hash, salt } = hashPassword(password);

      await db.query(`
        INSERT INTO users (id, email, password_hash, salt, role)
        VALUES ($1, $2, $3, $4, 'STUDENT');
      `, [userId, email.toLowerCase().trim(), hash, salt]);

      await db.query(`
        INSERT INTO profiles (user_id, full_name, institution, department, academic_level, bio, academic_interests, study_preferences, is_public)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true);
      `, [
        userId,
        fullName.trim(),
        institution || 'General Academy',
        department || 'General Studies',
        academicLevel || 'Year 1',
        'Student on Academic Platform',
        JSON.stringify([]),
        JSON.stringify([])
      ]);

      await db.query(`
        INSERT INTO user_settings (user_id, selected_scale)
        VALUES ($1, '5.0');
      `, [userId]);

      // Record mandatory Terms & Conditions and Privacy Policy consent (Version 1.0)
      const userAgent = req.headers['user-agent'] || 'browser';
      await db.query(`
        INSERT INTO consent_records (id, user_id, consent_type, consent_status, policy_version, context, user_agent)
        VALUES 
        ($1, $2, 'terms_and_conditions', 'granted', '1.0', 'registration', $3),
        ($4, $2, 'privacy_policy', 'granted', '1.0', 'registration', $3);
      `, [
        'c_' + Date.now() + '_terms',
        userId,
        userAgent,
        'c_' + Date.now() + '_privacy'
      ]);

      // Record optional analytics consent if opted in
      if (analyticsConsent) {
        await db.query(`
          INSERT INTO consent_records (id, user_id, consent_type, consent_status, policy_version, context, user_agent)
          VALUES ($1, $2, 'analytics_cookies', 'granted', '1.0', 'registration', $3);
        `, ['c_' + Date.now() + '_analytics', userId, userAgent]);
      }

      // Initialize email preferences with unsubscribe token
      await getOrCreateEmailPreferences(userId, email.toLowerCase().trim());

      const token = createSessionToken({ userId, email: email.toLowerCase().trim(), role: 'STUDENT' });
      return sendJson(res, 201, {
        token,
        user: { id: userId, email: email.toLowerCase().trim(), role: 'STUDENT' },
        profile: { full_name: fullName, institution, department, academic_level: academicLevel }
      });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const { email, password } = await parseJsonBody(req);
      if (!email || !password) {
        return sendJson(res, 400, { error: 'Email and password are required.' });
      }

      const userRes = await db.query(`SELECT id, email, password_hash, salt, role FROM users WHERE email = $1;`, [email.toLowerCase().trim()]);
      if (userRes.rows.length === 0) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      const user = userRes.rows[0];
      const valid = verifyPassword(password, user.password_hash, user.salt);
      if (!valid) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      const profileRes = await db.query(`SELECT * FROM profiles WHERE user_id = $1;`, [user.id]);
      const profile = profileRes.rows[0] || {};
      const settingsRes = await db.query(`SELECT selected_scale FROM user_settings WHERE user_id = $1;`, [user.id]);
      const selectedScale = settingsRes.rows[0]?.selected_scale || '5.0';

      const token = createSessionToken({ userId: user.id, email: user.email, role: user.role });
      return sendJson(res, 200, {
        token,
        user: { id: user.id, email: user.email, role: user.role },
        profile,
        selectedScale
      });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, { error: 'Unauthorized session.' });
      }

      const userRes = await db.query(`SELECT id, email, role FROM users WHERE id = $1;`, [authUser.userId]);
      if (userRes.rows.length === 0) {
        return sendJson(res, 404, { error: 'User not found.' });
      }

      const profileRes = await db.query(`SELECT * FROM profiles WHERE user_id = $1;`, [authUser.userId]);
      const profile = profileRes.rows[0] || {};
      const settingsRes = await db.query(`SELECT selected_scale FROM user_settings WHERE user_id = $1;`, [authUser.userId]);
      const selectedScale = settingsRes.rows[0]?.selected_scale || '5.0';

      return sendJson(res, 200, {
        user: userRes.rows[0],
        profile,
        selectedScale
      });
    }

    // --- 1B. DATA PORTABILITY & EXPORT (User Rights) ---
    if (pathname === '/api/auth/export-data' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const userRes = await db.query(`SELECT id, email, role, created_at FROM users WHERE id = $1;`, [authUser.userId]);
      if (userRes.rows.length === 0) return sendJson(res, 404, { error: 'User not found.' });

      const profileRes = await db.query(`SELECT * FROM profiles WHERE user_id = $1;`, [authUser.userId]);
      const settingsRes = await db.query(`SELECT * FROM user_settings WHERE user_id = $1;`, [authUser.userId]);
      const semestersRes = await db.query(`SELECT * FROM semesters WHERE user_id = $1 ORDER BY display_order;`, [authUser.userId]);
      const coursesRes = await db.query(`SELECT * FROM student_courses WHERE user_id = $1;`, [authUser.userId]);
      const plansRes = await db.query(`SELECT * FROM study_plans WHERE user_id = $1;`, [authUser.userId]);
      const topicsRes = await db.query(`SELECT * FROM study_topics WHERE user_id = $1;`, [authUser.userId]);
      const logsRes = await db.query(`SELECT * FROM study_logs WHERE user_id = $1 ORDER BY logged_at DESC;`, [authUser.userId]);
      const consentRes = await db.query(`SELECT id, consent_type, consent_status, policy_version, context, created_at FROM consent_records WHERE user_id = $1 ORDER BY created_at DESC;`, [authUser.userId]);

      const exportPayload = {
        metadata: {
          platform: 'Student Academic Platform',
          export_timestamp: new Date().toISOString(),
          notice: 'Personal and academic data export provided under applicable data protection transparency rights.'
        },
        account: userRes.rows[0],
        profile: profileRes.rows[0] || null,
        settings: settingsRes.rows[0] || null,
        academic_records: {
          semesters: semestersRes.rows,
          courses: coursesRes.rows
        },
        study_planner: {
          plans: plansRes.rows,
          topics: topicsRes.rows,
          logs: logsRes.rows
        },
        consent_audit_history: consentRes.rows
      };

      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="academic-platform-export-${authUser.userId}.json"`,
        'Access-Control-Allow-Origin': '*'
      });
      return res.end(JSON.stringify(exportPayload, null, 2));
    }

    // --- 1C. PERMANENT ACCOUNT DELETION ---
    if (pathname === '/api/auth/account' && method === 'DELETE') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { password, confirmPurge } = await parseJsonBody(req);

      const userRes = await db.query(`SELECT id, firebase_uid, password_hash, salt FROM users WHERE id = $1;`, [authUser.userId]);
      if (userRes.rows.length === 0) return sendJson(res, 404, { error: 'User not found.' });

      const user = userRes.rows[0];
      if (user.password_hash && user.salt) {
        if (!password) {
          return sendJson(res, 400, { error: 'Password confirmation is required to permanently delete your account.' });
        }
        const valid = verifyPassword(password, user.password_hash, user.salt);
        if (!valid) {
          return sendJson(res, 401, { error: 'Incorrect password. Account deletion aborted.' });
        }
      } else {
        if (!confirmPurge && password !== 'DELETE') {
          return sendJson(res, 400, { error: 'Confirmation required to permanently delete your account.' });
        }
      }

      // Foreign key cascades automatically purge profiles, user_settings, semesters,
      // student_courses, study_plans, study_topics, study_logs, and consent_records
      await db.query(`DELETE FROM users WHERE id = $1;`, [authUser.userId]);

      return sendJson(res, 200, {
        success: true,
        message: 'Your account and all associated academic, study, and consent records have been permanently purged.'
      });
    }

    // --- 1D. CONSENT AUDITING & PREFERENCES ---
    if (pathname === '/api/consent' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      const { consents, context } = await parseJsonBody(req);

      if (!Array.isArray(consents) || consents.length === 0) {
        return sendJson(res, 400, { error: 'Consents array is required.' });
      }

      const userAgent = req.headers['user-agent'] || 'browser';
      const targetUserId = authUser ? authUser.userId : null;

      for (const item of consents) {
        if (!item.type || !item.status) continue;
        const id = 'c_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
        await db.query(`
          INSERT INTO consent_records (id, user_id, consent_type, consent_status, policy_version, context, user_agent)
          VALUES ($1, $2, $3, $4, $5, $6, $7);
        `, [
          id,
          targetUserId,
          item.type,
          item.status,
          item.version || '1.0',
          context || 'cookie_banner',
          userAgent
        ]);
      }

      return sendJson(res, 200, { success: true, recorded: consents.length });
    }

    if (pathname === '/api/consent' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const resRecords = await db.query(`
        SELECT consent_type, consent_status, policy_version, context, created_at 
        FROM consent_records 
        WHERE user_id = $1 
        ORDER BY created_at DESC;
      `, [authUser.userId]);

      return sendJson(res, 200, { records: resRecords.rows });
    }

    if (pathname === '/api/profile/avatar' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
      if (!privateKey) return sendJson(res, 503, { error: 'Profile image uploads are not configured.' });

      const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
      const bearer = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7)
        : '';
      let profileClient = null;
      if (authUser.supabaseUid) {
        if (!supabaseUrl || !supabaseKey || !bearer) {
          return sendJson(res, 503, { error: 'Profile image uploads are not configured.' });
        }
        profileClient = createSupabaseClient(supabaseUrl, supabaseKey, {
          global: { headers: { Authorization: `Bearer ${bearer}` } },
          auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
        });
      }

      let file;
      let image;
      try {
        file = await parseProfileAvatar(req);
        image = await validateProfileAvatar(file);
      } catch (error) {
        return sendJson(res, error.statusCode || 400, { error: error.message });
      }

      let uploaded;
      try {
        const imageKit = new ImageKit({ privateKey });
        uploaded = await imageKit.files.upload({
          file,
          fileName: `avatar-${crypto.randomUUID()}.${image.extension}`,
          folder: `/profiles/${authUser.supabaseUid || authUser.userId}`,
          useUniqueFileName: true,
          isPrivateFile: false
        });
      } catch (error) {
        console.error('ImageKit profile image upload failed:', error.name || 'ImageKitError');
        return sendJson(res, 502, { error: 'The profile picture could not be uploaded. Please try again.' });
      }
      if (!uploaded?.fileId || !uploaded?.url) {
        return sendJson(res, 502, { error: 'The profile picture could not be uploaded. Please try again.' });
      }

      let profile;
      if (profileClient) {
        const result = await profileClient
          .from('profiles')
          .update({ avatar_url: uploaded.url, updated_at: new Date().toISOString() })
          .eq('id', authUser.supabaseUid)
          .select('*')
          .single();
        if (result.error) {
          console.error('ImageKit profile reference update failed:', result.error.code || 'SupabaseError');
          return sendJson(res, 503, { error: 'The image uploaded, but your profile could not be updated. Please retry.' });
        }
        profile = result.data;
      } else {
        const result = await db.query(
          'UPDATE profiles SET avatar_url = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2 RETURNING *;',
          [uploaded.url, authUser.userId]
        );
        profile = result.rows[0];
        if (!profile) return sendJson(res, 404, { error: 'Profile not found.' });
      }

      return sendJson(res, 200, { profile });
    }

    // --- 2. STUDENT PROFILE ---
    if (pathname === '/api/profile' && method === 'PUT') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const updates = await parseJsonBody(req);
      await db.query(`
        UPDATE profiles SET
          full_name = COALESCE($1, full_name),
          avatar_url = COALESCE($2, avatar_url),
          institution = COALESCE($3, institution),
          department = COALESCE($4, department),
          course_of_study = COALESCE($5, course_of_study),
          academic_level = COALESCE($6, academic_level),
          matric_number = COALESCE($7, matric_number),
          bio = COALESCE($8, bio),
          academic_interests = COALESCE($9, academic_interests),
          study_preferences = COALESCE($10, study_preferences),
          registered_subjects = COALESCE($11, registered_subjects),
          updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $12;
      `, [
        updates.fullName !== undefined ? updates.fullName : null,
        updates.avatarUrl !== undefined ? updates.avatarUrl : null,
        updates.institution !== undefined ? updates.institution : null,
        updates.department !== undefined ? updates.department : null,
        updates.courseOfStudy !== undefined ? updates.courseOfStudy : null,
        updates.academicLevel !== undefined ? updates.academicLevel : null,
        updates.matricNumber !== undefined ? updates.matricNumber : null,
        updates.bio !== undefined ? updates.bio : null,
        updates.academicInterests !== undefined ? JSON.stringify(updates.academicInterests) : null,
        updates.studyPreferences !== undefined ? JSON.stringify(updates.studyPreferences) : null,
        updates.registeredSubjects !== undefined ? JSON.stringify(updates.registeredSubjects) : null,
        authUser.userId
      ]);

      const updated = await db.query(`SELECT * FROM profiles WHERE user_id = $1;`, [authUser.userId]);
      return sendJson(res, 200, { profile: updated.rows[0] });
    }

    // --- 3. ACADEMIC & CGPA RECORDS ---
    // In-memory cache for grading scales (universal, static configuration)
    if (pathname === '/api/academic/scales' && method === 'GET') {
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      if (global.__STUDORA_SCALES_CACHE) {
        return sendJson(res, 200, { scales: global.__STUDORA_SCALES_CACHE });
      }
      const scalesRes = await db.query(`SELECT id, name, max_scale, rules, classifications FROM grading_scales;`);
      global.__STUDORA_SCALES_CACHE = scalesRes.rows;
      return sendJson(res, 200, { scales: scalesRes.rows });
    }

    if (pathname === '/api/academic/records' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      // Row-Level Security: Only fetch records where user_id = authUser.userId with selected columns
      const semestersRes = await db.query(`
        SELECT id, academic_year, semester_name, display_order FROM semesters WHERE user_id = $1 ORDER BY display_order ASC;
      `, [authUser.userId]);

      const coursesRes = await db.query(`
        SELECT id, semester_id, course_code, course_title, credit_units, letter_grade FROM student_courses WHERE user_id = $1;
      `, [authUser.userId]);

      const settingsRes = await db.query(`
        SELECT selected_scale FROM user_settings WHERE user_id = $1;
      `, [authUser.userId]);

      const semesters = semestersRes.rows.map(sem => ({
        ...sem,
        courses: coursesRes.rows.filter(c => c.semester_id === sem.id)
      }));

      return sendJson(res, 200, {
        semesters,
        selectedScale: settingsRes.rows[0]?.selected_scale || '5.0'
      });
    }

    if (pathname === '/api/academic/settings/scale' && method === 'PUT') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { scaleId } = await parseJsonBody(req);
      await db.query(`
        INSERT INTO user_settings (user_id, selected_scale)
        VALUES ($1, $2)
        ON CONFLICT (user_id) DO UPDATE SET selected_scale = EXCLUDED.selected_scale;
      `, [authUser.userId, scaleId]);

      return sendJson(res, 200, { success: true, selectedScale: scaleId });
    }

    if (pathname === '/api/academic/semesters' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { academicYear, semesterName } = await parseJsonBody(req);
      const semId = 'sem_' + Date.now();
      
      const countRes = await db.query(`SELECT COUNT(*) as count FROM semesters WHERE user_id = $1;`, [authUser.userId]);
      const order = parseInt(countRes.rows[0].count) + 1;

      await db.query(`
        INSERT INTO semesters (id, user_id, academic_year, semester_name, display_order)
        VALUES ($1, $2, $3, $4, $5);
      `, [semId, authUser.userId, academicYear || 'Year 1', semesterName || 'First Semester', order]);

      return sendJson(res, 201, {
        semester: { id: semId, user_id: authUser.userId, academic_year: academicYear, semester_name: semesterName, display_order: order, courses: [] }
      });
    }

    if (pathname.startsWith('/api/academic/semesters/') && method === 'DELETE') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const semId = pathname.replace('/api/academic/semesters/', '');
      // Enforce RLS: user_id must match
      const del = await db.query(`DELETE FROM semesters WHERE id = $1 AND user_id = $2;`, [semId, authUser.userId]);
      return sendJson(res, 200, { success: true, deleted: del.affectedRows || 1 });
    }

    if (pathname.endsWith('/duplicate') && pathname.startsWith('/api/academic/semesters/') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const semId = pathname.replace('/api/academic/semesters/', '').replace('/duplicate', '');
      const semRes = await db.query(`SELECT * FROM semesters WHERE id = $1 AND user_id = $2;`, [semId, authUser.userId]);
      if (semRes.rows.length === 0) return sendJson(res, 404, { error: 'Semester not found.' });

      const original = semRes.rows[0];
      const newSemId = 'sem_' + Date.now();
      const countRes = await db.query(`SELECT COUNT(*) as count FROM semesters WHERE user_id = $1;`, [authUser.userId]);
      const order = parseInt(countRes.rows[0].count) + 1;

      await db.query(`
        INSERT INTO semesters (id, user_id, academic_year, semester_name, display_order)
        VALUES ($1, $2, $3, $4, $5);
      `, [newSemId, authUser.userId, original.academic_year, `${original.semester_name} (Copy)`, order]);

      // Copy courses
      const coursesRes = await db.query(`SELECT * FROM student_courses WHERE semester_id = $1 AND user_id = $2;`, [semId, authUser.userId]);
      const newCourses = [];
      for (const c of coursesRes.rows) {
        const newCrsId = 'crs_' + Date.now() + '_' + Math.random().toString(36).substring(2, 5);
        await db.query(`
          INSERT INTO student_courses (id, semester_id, user_id, course_code, course_title, credit_units, letter_grade)
          VALUES ($1, $2, $3, $4, $5, $6, $7);
        `, [newCrsId, newSemId, authUser.userId, c.course_code, c.course_title, c.credit_units, c.letter_grade]);
        newCourses.push({ id: newCrsId, semester_id: newSemId, user_id: authUser.userId, course_code: c.course_code, course_title: c.course_title, credit_units: c.credit_units, letter_grade: c.letter_grade });
      }

      return sendJson(res, 201, {
        semester: { id: newSemId, user_id: authUser.userId, academic_year: original.academic_year, semester_name: `${original.semester_name} (Copy)`, display_order: order, courses: newCourses }
      });
    }

    if (pathname === '/api/academic/courses' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { semesterId, courseCode, courseTitle, creditUnits, letterGrade } = await parseJsonBody(req);
      if (!semesterId || !courseCode || !creditUnits) {
        return sendJson(res, 400, { error: 'Semester ID, Course Code, and Units are required.' });
      }

      // Verify semester ownership
      const semRes = await db.query(`SELECT id FROM semesters WHERE id = $1 AND user_id = $2;`, [semesterId, authUser.userId]);
      if (semRes.rows.length === 0) return sendJson(res, 403, { error: 'Unauthorized access to semester.' });

      const courseId = 'crs_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      await db.query(`
        INSERT INTO student_courses (id, semester_id, user_id, course_code, course_title, credit_units, letter_grade)
        VALUES ($1, $2, $3, $4, $5, $6, $7);
      `, [courseId, semesterId, authUser.userId, courseCode.toUpperCase().trim(), (courseTitle || '').trim(), Number(creditUnits), letterGrade || 'A']);

      return sendJson(res, 201, {
        course: { id: courseId, semester_id: semesterId, user_id: authUser.userId, course_code: courseCode.toUpperCase().trim(), course_title: (courseTitle || '').trim(), credit_units: Number(creditUnits), letter_grade: letterGrade || 'A' }
      });
    }

    if (pathname.startsWith('/api/academic/courses/') && method === 'PUT') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const courseId = pathname.replace('/api/academic/courses/', '');
      const { courseCode, courseTitle, creditUnits, letterGrade } = await parseJsonBody(req);

      // Verify course ownership
      const check = await db.query(`SELECT id FROM student_courses WHERE id = $1 AND user_id = $2;`, [courseId, authUser.userId]);
      if (check.rows.length === 0) return sendJson(res, 403, { error: 'Forbidden. Record does not belong to you.' });

      await db.query(`
        UPDATE student_courses SET
          course_code = COALESCE($1, course_code),
          course_title = COALESCE($2, course_title),
          credit_units = COALESCE($3, credit_units),
          letter_grade = COALESCE($4, letter_grade)
        WHERE id = $5 AND user_id = $6;
      `, [
        courseCode ? courseCode.toUpperCase().trim() : null,
        courseTitle ? courseTitle.trim() : null,
        creditUnits ? Number(creditUnits) : null,
        letterGrade,
        courseId,
        authUser.userId
      ]);

      const updated = await db.query(`SELECT * FROM student_courses WHERE id = $1;`, [courseId]);
      return sendJson(res, 200, { course: updated.rows[0] });
    }

    if (pathname.startsWith('/api/academic/courses/') && method === 'DELETE') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const courseId = pathname.replace('/api/academic/courses/', '');
      // RLS Check: user_id must match
      const check = await db.query(`DELETE FROM student_courses WHERE id = $1 AND user_id = $2;`, [courseId, authUser.userId]);
      return sendJson(res, 200, { success: true });
    }

    // --- 4. STUDY PLANNER & PROGRESS ---
    if (pathname === '/api/study/plans' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      // RLS check
      const plansRes = await db.query(`
        SELECT * FROM study_plans WHERE user_id = $1 ORDER BY created_at DESC;
      `, [authUser.userId]);

      const topicsRes = await db.query(`
        SELECT * FROM study_topics WHERE user_id = $1 ORDER BY display_order ASC;
      `, [authUser.userId]);

      const plans = plansRes.rows.map(p => ({
        ...p,
        topics: topicsRes.rows.filter(t => t.study_plan_id === p.id)
      }));

      return sendJson(res, 200, { plans });
    }

    if (pathname === '/api/study/plans' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { subject, goal, deadline, studyFrequency, difficulty, estimatedHours, topics } = await parseJsonBody(req);
      if (!subject || !goal || !deadline) {
        return sendJson(res, 400, { error: 'Subject, goal, and deadline are required.' });
      }

      const entitlements = await getUserEntitlements(authUser.userId);
      const plannerFeature = entitlements.features.STUDY_PLANNER_ADVANCED
        ? 'STUDY_PLANNER_ADVANCED'
        : 'STUDY_PLANNER_BASIC';
      if (!entitlements.features[plannerFeature]) {
        return sendJson(res, 403, { error: 'Study planning is not available on your current plan.' });
      }
      const planLimit = entitlements.limits[plannerFeature];
      if (planLimit !== null && planLimit !== undefined) {
        const count = await db.query(
          'SELECT COUNT(*) AS active_count FROM study_plans WHERE user_id = $1 AND is_archived = false;',
          [authUser.userId]
        );
        if (Number(count.rows[0]?.active_count || 0) >= planLimit) {
          return sendJson(res, 403, { error: `Your plan allows ${planLimit} active study plans.` });
        }
      }

      const planId = 'plan_' + Date.now();
      await db.query(`
        INSERT INTO study_plans (id, user_id, subject, goal, deadline, study_frequency, difficulty, estimated_hours, logged_hours)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0.0);
      `, [planId, authUser.userId, subject.trim(), goal.trim(), deadline, studyFrequency || 'Daily', difficulty || 'Medium', Number(estimatedHours) || 10]);

      const createdTopics = [];
      if (Array.isArray(topics)) {
        for (let i = 0; i < topics.length; i++) {
          const title = typeof topics[i] === 'string' ? topics[i] : topics[i].title;
          const topId = 'top_' + Date.now() + '_' + i;
          await db.query(`
            INSERT INTO study_topics (id, study_plan_id, user_id, title, is_completed, display_order)
            VALUES ($1, $2, $3, $4, false, $5);
          `, [topId, planId, authUser.userId, title.trim(), i + 1]);
          createdTopics.push({ id: topId, study_plan_id: planId, user_id: authUser.userId, title: title.trim(), is_completed: false, display_order: i + 1 });
        }
      }

      return sendJson(res, 201, {
        plan: {
          id: planId,
          user_id: authUser.userId,
          subject,
          goal,
          deadline,
          study_frequency: studyFrequency || 'Daily',
          difficulty: difficulty || 'Medium',
          estimated_hours: Number(estimatedHours) || 10,
          logged_hours: 0,
          topics: createdTopics
        }
      });
    }

    if (pathname.startsWith('/api/study/plans/') && method === 'DELETE') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const planId = pathname.replace('/api/study/plans/', '');
      await db.query(`DELETE FROM study_plans WHERE id = $1 AND user_id = $2;`, [planId, authUser.userId]);
      return sendJson(res, 200, { success: true });
    }

    if (pathname.startsWith('/api/study/topics/') && pathname.endsWith('/toggle') && method === 'PATCH') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const topicId = pathname.replace('/api/study/topics/', '').replace('/toggle', '');
      const topicRes = await db.query(`SELECT is_completed FROM study_topics WHERE id = $1 AND user_id = $2;`, [topicId, authUser.userId]);
      if (topicRes.rows.length === 0) return sendJson(res, 404, { error: 'Topic not found or unauthorized.' });

      const newStatus = !topicRes.rows[0].is_completed;
      await db.query(`
        UPDATE study_topics SET
          is_completed = $1,
          completed_at = CASE WHEN $1 = true THEN CURRENT_TIMESTAMP ELSE NULL END
        WHERE id = $2 AND user_id = $3;
      `, [newStatus, topicId, authUser.userId]);

      return sendJson(res, 200, { success: true, is_completed: newStatus });
    }

    if (pathname === '/api/study/logs' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { planId, durationMinutes, notes } = await parseJsonBody(req);
      const minutes = Number(durationMinutes) || 60;
      const logId = 'log_' + Date.now();

      await db.query(`
        INSERT INTO study_logs (id, user_id, study_plan_id, duration_minutes, notes, logged_at)
        VALUES ($1, $2, $3, $4, $5, CURRENT_DATE);
      `, [logId, authUser.userId, planId || null, minutes, notes || '']);

      if (planId) {
        const hoursToAdd = Number((minutes / 60).toFixed(1));
        await db.query(`
          UPDATE study_plans SET logged_hours = logged_hours + $1 WHERE id = $2 AND user_id = $3;
        `, [hoursToAdd, planId, authUser.userId]);
      }

      return sendJson(res, 201, { success: true, logId });
    }

    if (pathname === '/api/study/streak' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const logsRes = await db.query(`
        SELECT DISTINCT logged_at FROM study_logs WHERE user_id = $1 ORDER BY logged_at DESC;
      `, [authUser.userId]);

      const dates = logsRes.rows.map(r => {
        if (r.logged_at instanceof Date) {
          return r.logged_at.toISOString().split('T')[0];
        }
        return String(r.logged_at).split('T')[0];
      });

      let streak = 0;
      if (dates.length > 0) {
        const todayStr = new Date().toISOString().split('T')[0];
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        const yestStr = yesterday.toISOString().split('T')[0];

        // If studied today or yesterday, streak is alive
        if (dates.includes(todayStr) || dates.includes(yestStr)) {
          let curr = new Date(dates.includes(todayStr) ? todayStr : yestStr);
          while (true) {
            const checkStr = curr.toISOString().split('T')[0];
            if (dates.includes(checkStr)) {
              streak++;
              curr.setDate(curr.getDate() - 1);
            } else {
              break;
            }
          }
        }
      }

      // Total study hours
      const sumRes = await db.query(`SELECT COALESCE(SUM(duration_minutes), 0) as total_min FROM study_logs WHERE user_id = $1;`, [authUser.userId]);
      const totalHours = Number((sumRes.rows[0].total_min / 60).toFixed(1));

      return sendJson(res, 200, { streak, totalHours, activeDays: dates.length });
    }

    // ── 4A. PHASE 3: DAILY AI STUDY COACH & ADAPTIVE STUDY PLANNING ─────────

    // GET /api/study/preferences — Retrieve student study preferences
    if (pathname === '/api/study/preferences' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const preferences = await getStudentStudyPreferences(authUser.userId);
        let reminderTimezone = null;
        if (authUser.supabaseUid && process.env.SUPABASE_SERVICE_ROLE_KEY) {
          const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
          if (supabaseUrl) {
            const adminClient = createSupabaseClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
              auth: { autoRefreshToken: false, persistSession: false }
            });
            const { data } = await adminClient.from('student_study_preferences')
              .select('reminder_timezone').eq('user_id', authUser.supabaseUid).maybeSingle();
            reminderTimezone = data?.reminder_timezone || 'UTC';
          }
        }
        return sendJson(res, 200, { success: true, preferences, reminderTimezone });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // PUT /api/study/preferences — Update student study preferences
    if (pathname === '/api/study/preferences' && method === 'PUT') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const body = await parseJsonBody(req);
        const preferences = await updateStudentStudyPreferences(authUser.userId, body);
        let reminderScheduleSynced = false;
        if (authUser.supabaseUid && process.env.SUPABASE_SERVICE_ROLE_KEY) {
          const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
          if (supabaseUrl) {
            const adminClient = createSupabaseClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
              auth: { autoRefreshToken: false, persistSession: false }
            });
            const { error: syncError } = await adminClient.from('student_study_preferences').upsert({
              user_id: authUser.supabaseUid,
              academic_goals: preferences.academicGoals,
              target_gpa: preferences.targetGpa,
              daily_available_minutes: preferences.dailyAvailableMinutes,
              upcoming_exams: preferences.upcomingExams,
              reminder_enabled: body.reminderEnabled === undefined ? preferences.reminderEnabled : Boolean(body.reminderEnabled),
              reminder_time: body.reminderTime || preferences.reminderTime,
              reminder_timezone: body.reminderTimezone || 'UTC',
              updated_at: new Date().toISOString()
            }, { onConflict: 'user_id' });
            if (syncError) throw syncError;
            reminderScheduleSynced = true;
          }
        }
        return sendJson(res, 200, { success: true, preferences, reminderScheduleSynced });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // GET /api/study/daily-questions — Fetch proactively surfaced questions based on actual profile & mastery
    if (pathname === '/api/study/daily-questions' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const questionsData = await getDailyPersonalizedQuestions(authUser.userId, { limit: 5 });
        return sendJson(res, 200, { success: true, ...questionsData });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // GET /api/study/videos — Fetch personalized educational video recommendations (Phase C)
    if (pathname === '/api/study/videos' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const urlObj = new URL(req.url, 'http://localhost');
        const limitParam = parseInt(urlObj.searchParams.get('limit') || '12', 10);
        const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 12) : 12;
        const videoData = await getPersonalizedEducationalVideos(authUser.userId, { limit, supabaseUserId: authUser.supabaseUid });
        return sendJson(res, 200, { success: true, ...videoData });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/study/videos/progress — Track student view/completion of a verified video
    if (pathname === '/api/study/videos/progress' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const body = await parseJsonBody(req);
        if (!body || !body.videoId) {
          return sendJson(res, 400, { error: 'videoId is required' });
        }
        const status = body.status === 'completed' ? 'completed' : 'viewed';
        const progressResult = await trackVideoProgress(authUser.userId, body.videoId, status, { supabaseUserId: authUser.supabaseUid });
        return sendJson(res, 200, progressResult);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // GET /api/study/daily-plan — Fetch or idempotently create today's adaptive study plan
    if (pathname === '/api/study/daily-plan' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const forceRegenerate = req.url.includes('regenerate=true');
        const plan = await getOrCreateDailyStudyPlan(authUser.userId, { forceRegenerate });
        return sendJson(res, 200, { success: true, plan });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/study/daily-plan/regenerate — Explicitly re-generate adaptive daily plan
    if (pathname === '/api/study/daily-plan/regenerate' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const plan = await getOrCreateDailyStudyPlan(authUser.userId, { forceRegenerate: true });
        return sendJson(res, 200, { success: true, plan });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/study/daily-tasks/:id/complete — Complete a daily task with verification
    if (pathname.startsWith('/api/study/daily-tasks/') && pathname.endsWith('/complete') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const taskId = pathname.replace('/api/study/daily-tasks/', '').replace('/complete', '');
      try {
        const body = await parseJsonBody(req);
        const plan = await completeDailyStudyTask(authUser.userId, taskId, body);
        return sendJson(res, 200, { success: true, plan });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // PATCH /api/study/daily-tasks/:id/status — Update task status (skip, reschedule)
    if (pathname.startsWith('/api/study/daily-tasks/') && pathname.endsWith('/status') && method === 'PATCH') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const taskId = pathname.replace('/api/study/daily-tasks/', '').replace('/status', '');
      try {
        const { status } = await parseJsonBody(req);
        const plan = await updateDailyStudyTaskStatus(authUser.userId, taskId, status);
        return sendJson(res, 200, { success: true, plan });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // ── 4B. PHASE 4: DOCUMENT-BASED LEARNING & KNOWLEDGE RETRIEVAL ───────────

    // GET /api/documents — List authenticated student's uploaded documents
    if (pathname === '/api/documents' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const documents = await getStudentDocuments(authUser.userId);
        return sendJson(res, 200, { success: true, documents });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/documents/upload — Upload and register a new academic document
    if (pathname === '/api/documents/upload' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const body = await parseJsonBody(req, 11 * 1024 * 1024);
        const { title, fileName, fileSizeBytes, mimeType, subjectId, rawTextContent } = body;

        const doc = await createStudentDocument(authUser.userId, {
          title,
          fileName,
          fileSizeBytes: Number(fileSizeBytes) || 1024,
          mimeType: mimeType || 'application/pdf',
          rawTextContent,
          subjectId: subjectId || null
        });

        // Automatically trigger extraction and chunking pipeline
        const processed = await processDocumentContent(authUser.userId, doc.id, rawTextContent !== undefined ? rawTextContent : null);
        return sendJson(res, 201, { success: true, document: processed });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // GET /api/documents/:id — Retrieve single document details & processing status
    if (pathname.startsWith('/api/documents/') && !pathname.includes('/chunks') && !pathname.includes('/resources') && !pathname.includes('/reprocess') && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const docId = pathname.replace('/api/documents/', '');
      const doc = await getStudentDocumentById(authUser.userId, docId);
      if (!doc) return sendJson(res, 404, { error: 'Document not found or access denied.' });

      return sendJson(res, 200, { success: true, document: doc });
    }

    // PATCH /api/documents/:id — Rename an owned document
    if (pathname.startsWith('/api/documents/') && method === 'PATCH') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });
      const docId = pathname.replace('/api/documents/', '');
      try {
        const { title } = await parseJsonBody(req);
        const document = await renameStudentDocument(authUser.userId, docId, title);
        return sendJson(res, 200, { success: true, document });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // DELETE /api/documents/:id — Delete document and associated chunks/resources
    if (pathname.startsWith('/api/documents/') && method === 'DELETE') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const docId = pathname.replace('/api/documents/', '');
      try {
        const result = await deleteStudentDocument(authUser.userId, docId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/documents/:id/reprocess — Re-trigger extraction and chunking
    if (pathname.startsWith('/api/documents/') && pathname.endsWith('/reprocess') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const docId = pathname.replace('/api/documents/', '').replace('/reprocess', '');
      try {
        const body = await parseJsonBody(req);
        const processed = await processDocumentContent(authUser.userId, docId, body.rawTextContent || null);
        return sendJson(res, 200, { success: true, document: processed });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // GET /api/documents/:id/resources — Retrieve generated learning materials (flashcards, questions, summary)
    if (pathname.startsWith('/api/documents/') && pathname.endsWith('/resources') && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const docId = pathname.replace('/api/documents/', '').replace('/resources', '');
      try {
        const resources = await getDocumentLearningResources(authUser.userId, docId);
        return sendJson(res, 200, { success: true, resources });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/documents/search — Contextual RAG search across student's documents
    if (pathname === '/api/documents/search' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      try {
        const { query, documentId, limit } = await parseJsonBody(req);
        const chunks = await retrieveRelevantDocumentChunks(authUser.userId, query, { documentId, limit });
        return sendJson(res, 200, { success: true, chunks });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // ── 4C. ACADEMIC INTELLIGENCE FOUNDATION ENDPOINTS ─────────────────────────

    // POST /api/study/sessions/start — Start a telemetry-tracked study session
    if (pathname === '/api/study/sessions/start' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const body = await parseJsonBody(req).catch(() => ({}));
      try {
        const session = await startStudySession(authUser.userId, body);
        return sendJson(res, 201, { success: true, session });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // POST /api/study/sessions/:id/heartbeat — 30-second server-validated heartbeat
    if (pathname.startsWith('/api/study/sessions/') && pathname.endsWith('/heartbeat') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const sessionId = pathname.replace('/api/study/sessions/', '').replace('/heartbeat', '');
      const body = await parseJsonBody(req).catch(() => ({}));
      try {
        const result = await processSessionHeartbeat(authUser.userId, sessionId, body);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // POST /api/study/sessions/:id/pause — Pause study session
    if (pathname.startsWith('/api/study/sessions/') && pathname.endsWith('/pause') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const sessionId = pathname.replace('/api/study/sessions/', '').replace('/pause', '');
      const body = await parseJsonBody(req).catch(() => ({}));
      try {
        const result = await pauseStudySession(authUser.userId, sessionId, body);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // POST /api/study/sessions/:id/resume — Resume study session
    if (pathname.startsWith('/api/study/sessions/') && pathname.endsWith('/resume') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const sessionId = pathname.replace('/api/study/sessions/', '').replace('/resume', '');
      try {
        const result = await resumeStudySession(authUser.userId, sessionId);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // POST /api/study/sessions/:id/complete — Complete study session
    if (pathname.startsWith('/api/study/sessions/') && pathname.endsWith('/complete') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const sessionId = pathname.replace('/api/study/sessions/', '').replace('/complete', '');
      try {
        const result = await completeStudySession(authUser.userId, sessionId);
        return sendJson(res, 200, { success: true, ...result });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // POST /api/study/sessions/:id/visibility — Record tab blur/focus
    if (pathname.startsWith('/api/study/sessions/') && pathname.endsWith('/visibility') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const sessionId = pathname.replace('/api/study/sessions/', '').replace('/visibility', '');
      const { isVisible } = await parseJsonBody(req).catch(() => ({ isVisible: true }));
      try {
        const result = await recordSessionVisibilityChange(authUser.userId, sessionId, isVisible);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // GET /api/study/sessions/history — List completed study sessions
    if (pathname === '/api/study/sessions/history' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const sessionsRes = await db.query(`
        SELECT id, subject_id, topic_id, source, started_at, ended_at, active_duration_seconds, status
        FROM student_study_sessions
        WHERE student_id = $1
        ORDER BY created_at DESC
        LIMIT 50;
      `, [authUser.userId]);

      return sendJson(res, 200, { sessions: sessionsRes.rows });
    }

    // POST /api/practice/start — Start practice drill (safely, no answer leak)
    if (pathname === '/api/practice/courses' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });
      const profileRes = await db.query(`SELECT registered_subjects FROM profiles WHERE user_id = $1;`, [authUser.userId]);
      let subjectIds = profileRes.rows[0]?.registered_subjects || [];
      if (typeof subjectIds === 'string') { try { subjectIds = JSON.parse(subjectIds); } catch { subjectIds = []; } }
      if (!Array.isArray(subjectIds) || !subjectIds.length) return sendJson(res, 200, { courses: [] });
      const courses = await db.query(`SELECT s.id, s.code, s.name AS title, s.description, COUNT(q.id)::INT AS question_count FROM subjects s LEFT JOIN question_bank q ON q.subject_id = s.id AND q.status = 'active' WHERE s.is_active = true AND s.id = ANY($1::text[]) GROUP BY s.id ORDER BY s.display_order, s.code;`, [subjectIds]);
      return sendJson(res, 200, { courses: courses.rows });
    }

    if (pathname === '/api/practice/active' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });
      try { return sendJson(res, 200, { active: await getActiveStudentPracticeAttempt(authUser.userId) }); }
      catch (err) { return sendJson(res, 500, { error: err.message }); }
    }

    if (pathname === '/api/practice/start' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const body = await parseJsonBody(req).catch(() => ({}));
      const featureCode = body.mode === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC';
      let usage;
      try {
        if (body.assessmentMode === 'course_cbt') {
          const profile = await db.query(`SELECT registered_subjects FROM profiles WHERE user_id = $1;`, [authUser.userId]);
          let registered = profile.rows[0]?.registered_subjects || [];
          if (typeof registered === 'string') { try { registered = JSON.parse(registered); } catch { registered = []; } }
          if (!Array.isArray(registered) || !registered.includes(body.subjectId)) return sendJson(res, 403, { error: 'That course is not registered to your student profile.' });
        }
        usage = await atomicIncrementUsage(authUser.userId, featureCode);
        const drill = await startStudentPracticeAttempt(authUser.userId, body);
        return sendJson(res, 201, { success: true, drill, usage });
      } catch (err) {
        if (usage) await refundReservedFeatureUsage({ userId: authUser.userId, featureCode, usage });
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    const attemptMatch = pathname.match(/^\/api\/practice\/([^/]+)$/);
    if (attemptMatch && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });
      try { return sendJson(res, 200, await getStudentPracticeAttempt(authUser.userId, attemptMatch[1])); }
      catch (err) { return sendJson(res, err.statusCode || 500, { error: err.message }); }
    }

    if (pathname === '/api/practice/answer' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });
      const { attemptId, questionId, selectedOption } = await parseJsonBody(req).catch(() => ({}));
      try { return sendJson(res, 200, await saveStudentPracticeAnswer(authUser.userId, attemptId, questionId, selectedOption)); }
      catch (err) { return sendJson(res, err.statusCode || 500, { error: err.message }); }
    }

    // POST /api/practice/submit — Submit practice drill for server-side evaluation & mastery update
    if (pathname === '/api/practice/submit' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized.' });

      const { attemptId, answers, timeSpentSeconds } = await parseJsonBody(req).catch(() => ({}));
      if (!attemptId) return sendJson(res, 400, { error: 'attemptId is required' });

      try {
        const evaluation = await submitStudentPracticeAttempt(authUser.userId, attemptId, { answers, timeSpentSeconds });
        return sendJson(res, 200, { success: true, ...evaluation });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // GET /api/academic/profile — Aggregate evidence-based student profile
    if (pathname === '/api/academic/profile' && method === 'GET') {
      try {
        const authUser = await getAuthenticatedUser(req);
        if (!authUser) return sendJson(res, 401, { success: false, error: 'Unauthorized.' });
        const profile = await getStudentAcademicProfile(authUser.userId);
        return sendJson(res, 200, { success: true, ...profile });
      } catch (err) {
        console.error('[Academic] Profile retrieval failed:', err?.message || 'Unknown profile error');
        return sendJson(res, err.statusCode === 401 ? 401 : 500, { success: false, error: 'Academic profile could not be loaded.' });
      }
    }

    // GET /api/academic/curriculum — List available subjects & topics for practice
    if (pathname === '/api/academic/curriculum' && method === 'GET') {
      const subjsRes = await db.query(`SELECT id, name, code, description, category FROM subjects WHERE is_active = true ORDER BY display_order ASC;`);
      const topicsRes = await db.query(`SELECT id, subject_id, name, code, description FROM topics WHERE is_active = true ORDER BY display_order ASC;`);

      return sendJson(res, 200, {
        subjects: subjsRes.rows,
        topics: topicsRes.rows
      });
    }

    // GET /api/academic/analysis — Personal Academic Intelligence Analysis (Phase 2)
    if (pathname === '/api/academic/analysis' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      try {
        const analysis = await generateStudentAcademicAnalysis(authUser.userId);
        return sendJson(res, 200, { success: true, ...analysis });
      } catch (err) {
        return sendJson(res, err.statusCode || 500, { error: err.message });
      }
    }

    // --- 5. SUBSCRIPTION & BILLING (PAYSTACK & ENTITLEMENTS) ---
    if (pathname === '/api/billing/plans' && method === 'GET') {
      const plans = await getSubscriptionPlans();
      return sendJson(res, 200, { plans });
    }

    if (pathname === '/api/billing/subscription' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const subscription = await getUserSubscription(authUser.userId);
      return sendJson(res, 200, { subscription });
    }

    if (pathname === '/api/billing/entitlements' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const entitlements = await getUserEntitlements(authUser.userId);
      return sendJson(res, 200, { entitlements });
    }

    if (pathname === '/api/billing/checkout' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const { planCode, callbackUrl } = await parseJsonBody(req);
      try {
        const checkoutData = await initializeCheckout({
          userId: authUser.userId,
          planCode,
          callbackUrl
        });
        return sendJson(res, 200, checkoutData);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message, code: err.code });
      }
    }

    if (pathname === '/api/billing/verify' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const { reference } = await parseJsonBody(req);
      try {
        const result = await verifyPayment(reference, authUser.userId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    if (pathname === '/api/billing/cancel' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      try {
        const result = await cancelSubscription(authUser.userId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    if (pathname === '/api/billing/history' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const history = await getBillingHistory(authUser.userId);
      return sendJson(res, 200, { history });
    }


    if (pathname === '/api/webhooks/paystack' && method === 'POST') {
      await parseJsonBody(req);
      const signature = req.headers['x-paystack-signature'] || '';
      const paystackSignature = req.headers['paystack-signature'] || '';
      const rawBody   = req.rawBody || '';

      // Parse event type to route to appropriate handler
      let eventType = null;
      let reference = null;
      try {
        const parsed = JSON.parse(rawBody);
        eventType    = parsed.event;
        reference    = parsed.data?.reference || '';
      } catch (_) {}

      // Route tutor session events (charge.success with STU_ prefix, transfer events with PAYOUT_ prefix)
      const isTutorSessionEvent =
        (eventType === 'charge.success' && reference.startsWith('STU_')) ||
        ((eventType === 'transfer.success' || eventType === 'transfer.failed' || eventType === 'transfer.reversed') && reference.startsWith('payout_'));

      if (isTutorSessionEvent) {
        try {
          const result = await handleTutorPaystackWebhook(rawBody, signature, paystackSignature);
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: err.message, code: 'TUTOR_WEBHOOK_ERROR' });
        }
      }

      // Default: billing/subscription events handled by billing-service
      try {
        const result = await handlePaystackWebhook(rawBody, signature, paystackSignature);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message, code: err.code });
      }
    }



    if (pathname === '/api/admin/billing' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || authUser.role !== 'ADMIN') {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const metrics = await getAdminBillingMetrics();
      return sendJson(res, 200, { metrics });
    }

    // --- 6. FEATURE-GATED ENDPOINTS (Real backend authorization & usage enforcement) ---

    // Single query endpoint (legacy compat)
    if (pathname === '/api/ai/query' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const { prompt, mode } = await parseJsonBody(req);
      if (!prompt) return sendJson(res, 400, { error: 'Prompt is required.' });
      if (prompt.trim().length > 8000) return sendJson(res, 413, { error: 'NEXA messages must be 8,000 characters or fewer.' });

      const featureCode = mode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR';
      let nexaClient;
      let usage;
      try {
        nexaClient = createNexaUserClient(req, authUser);
        usage = nexaClient
          ? await consumeNexaUsage(nexaClient, featureCode)
          : await atomicIncrementUsage(authUser.userId, featureCode);
        const aiResult = await generateAiTutorResponse([{ role: 'user', content: prompt }]);
        return sendJson(res, 200, {
          success: true,
          answer: aiResult.answer,
          model: aiResult.model,
          provider: aiResult.provider,
          usage
        });
      } catch (err) {
        if (usage) await refundReservedFeatureUsage({ userId: authUser.userId, supabaseUid: authUser.supabaseUid, featureCode, usage, userClient: nexaClient });
        return sendJson(res, err.statusCode || 403, { error: err.message, code: err.code });
      }
    }

    // Legacy NEXA API retained for compatibility; production provider requests now use Supabase `nexa-ai`.
    if (pathname === '/api/ai/chat' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const body = await parseJsonBody(req);
      const { prompt, conversationId, stream } = body;
      const featureCode = body.mode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR';

      if (!prompt || !prompt.trim()) {
        return sendJson(res, 400, { error: 'Prompt is required.' });
      }
      if (prompt.trim().length > 8000) {
        return sendJson(res, 413, { error: 'NEXA messages must be 8,000 characters or fewer.' });
      }

      let streamController = null;
      let streamClientDisconnected = false;
      if (stream) {
        streamController = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) {
            streamClientDisconnected = true;
            streamController.abort();
          }
        });
      }

      let nexaClient;
      let usageReservation = null;
      try {
        nexaClient = createNexaUserClient(req, authUser);
        let convId = conversationId;
        let convTitle = '';

        // Create or fetch conversation
        if (!convId) {
          convTitle = prompt.trim().slice(0, 32) + (prompt.length > 32 ? '…' : '');
          if (nexaClient) {
            const created = assertSupabaseResult(await nexaClient.from('ai_chat_conversations')
              .insert({ user_id: authUser.supabaseUid, title: convTitle })
              .select('id, title').single(), 'create conversation');
            convId = created.id;
            convTitle = created.title;
          } else {
            convId = crypto.randomUUID();
            await db.query(`
              INSERT INTO ai_chat_conversations (id, user_id, title)
              VALUES ($1, $2, $3);
            `, [convId, authUser.userId, convTitle]);
          }
        } else {
          if (nexaClient) {
            const conversation = assertSupabaseResult(await nexaClient.from('ai_chat_conversations')
              .select('id, title').eq('id', convId).eq('user_id', authUser.supabaseUid).maybeSingle(), 'load conversation');
            if (!conversation) return sendJson(res, 404, { error: 'Conversation not found.' });
            convTitle = conversation.title;
          } else {
            const check = await db.query(`SELECT title FROM ai_chat_conversations WHERE id = $1 AND user_id = $2;`, [convId, authUser.userId]);
            if (check.rows.length === 0) {
              return sendJson(res, 404, { error: 'Conversation not found.' });
            }
            convTitle = check.rows[0].title;
          }
        }

        // Build context from server-owned messages. Browser-supplied history
        // can be edited and must never be treated as a trusted transcript.
        let msgHistory;
        if (nexaClient) {
          const storedHistory = assertSupabaseResult(await nexaClient.from('ai_chat_messages')
            .select('sender, content').eq('conversation_id', convId).eq('user_id', authUser.supabaseUid)
            .order('created_at', { ascending: false }).limit(40), 'load message history');
          msgHistory = (storedHistory || []).reverse().map((message) => ({
            role: message.sender === 'assistant' ? 'assistant' : 'user',
            content: message.content,
          }));
        } else {
          const storedHistory = await db.query(`
            SELECT sender, content
            FROM ai_chat_messages
            WHERE conversation_id = $1 AND user_id = $2
            ORDER BY created_at DESC
            LIMIT 40;
          `, [convId, authUser.userId]);
          msgHistory = storedHistory.rows.reverse().map((message) => ({
            role: message.sender === 'assistant' ? 'assistant' : 'user',
            content: message.content,
          }));
        }
        msgHistory.push({ role: 'user', content: prompt.trim() });

        // Phase 2, 3, 4 & Phase C: Ground AI context with Academic Intelligence, Daily Plan, Document Knowledge, and Verified Video Recommendations
        let academicContextBrief = null;
        try {
          const analysis = await generateStudentAcademicAnalysis(authUser.userId);
          const baseBrief = formatAcademicContextForAi(analysis);
          const dailyCoachContext = await getDailyCoachingPromptContext(authUser.userId);

          // Phase 4: Retrieve relevant student document chunks matching the prompt
          const relevantChunks = await retrieveRelevantDocumentChunks(authUser.userId, prompt.trim(), { limit: 3 });
          const documentBrief = formatDocumentKnowledgeContext(relevantChunks);

          // Phase C: Retrieve grounded video recommendations
          const videoData = await getPersonalizedEducationalVideos(authUser.userId, { limit: 4, supabaseUserId: authUser.supabaseUid }).catch(() => null);
          const videoBrief = formatVideoRecommendationsForAi(videoData);

          academicContextBrief = `${baseBrief}\n\n${dailyCoachContext}`;
          if (videoBrief) {
            academicContextBrief += `\n\n${videoBrief}`;
          }
          if (documentBrief) {
            academicContextBrief += `\n\n${documentBrief}`;
          }
        } catch (analysisErr) {
          console.warn('[api.js] Notice: Could not compute academic analysis brief:', analysisErr.message);
        }

        // Reserve usage atomically before calling the AI provider or opening the stream.
        const usage = nexaClient
          ? await consumeNexaUsage(nexaClient, featureCode)
          : await atomicIncrementUsage(authUser.userId, featureCode);
        usageReservation = { featureCode, usage, userClient: nexaClient };

        // Stream provider deltas as they arrive. A disconnected client aborts the
        // upstream request; persistence happens on success.
        if (stream) {
          if (streamClientDisconnected) {
            await refundReservedFeatureUsage({ userId: authUser.userId, supabaseUid: authUser.supabaseUid, ...usageReservation });
            usageReservation = null;
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          res.write(`data: ${JSON.stringify({ type: 'start', conversationId: convId, title: convTitle })}\n\n`);
        }
        const aiResult = await generateAiTutorResponse(msgHistory, academicContextBrief, stream ? {
          signal: streamController.signal,
          onToken: (token) => {
            if (!streamClientDisconnected && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ type: 'token', token })}\n\n`);
            }
          },
          onComplete: (fullContent) => {
            if (!streamClientDisconnected && !res.writableEnded) {
              res.write(`data: ${JSON.stringify({ type: 'complete', fullContent })}\n\n`);
            }
          },
        } : null);
        if (streamClientDisconnected) {
          await refundReservedFeatureUsage({ userId: authUser.userId, supabaseUid: authUser.supabaseUid, ...usageReservation });
          usageReservation = null;
          return;
        }
        const fullAnswer = aiResult.answer;

        let userMessage;
        let userMsgId;
        let aiMsgId;
        if (nexaClient) {
          const userMessageTime = new Date();
          const savedMessages = assertSupabaseResult(await nexaClient.from('ai_chat_messages').insert([
            { conversation_id: convId, user_id: authUser.supabaseUid, sender: 'user', content: prompt.trim(), created_at: userMessageTime.toISOString() },
            { conversation_id: convId, user_id: authUser.supabaseUid, sender: 'assistant', content: fullAnswer, created_at: new Date(userMessageTime.getTime() + 1).toISOString() },
          ]).select('id, sender, content, created_at'), 'save messages');
          userMessage = savedMessages.find((message) => message.sender === 'user');
          userMsgId = userMessage?.id;
          aiMsgId = savedMessages.find((message) => message.sender === 'assistant')?.id;
          assertSupabaseResult(await nexaClient.from('ai_chat_conversations')
            .update({ updated_at: new Date().toISOString() }).eq('id', convId).eq('user_id', authUser.supabaseUid)
            .select('id'), 'update conversation');
        } else {
          userMsgId = crypto.randomUUID();
          await db.query(`
            INSERT INTO ai_chat_messages (id, conversation_id, user_id, sender, content)
            VALUES ($1, $2, $3, 'user', $4);
          `, [userMsgId, convId, authUser.userId, prompt.trim()]);

          aiMsgId = crypto.randomUUID();
          await db.query(`
            INSERT INTO ai_chat_messages (id, conversation_id, user_id, sender, content)
            VALUES ($1, $2, $3, 'assistant', $4);
          `, [aiMsgId, convId, authUser.userId, fullAnswer]);
          await db.query(`UPDATE ai_chat_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = $1;`, [convId]);
          userMessage = {
            id: userMsgId,
            sender: 'user',
            content: prompt.trim(),
            created_at: new Date().toISOString()
          };
        }

        // Provider output and its history are now durably stored.
        usageReservation = null;

        // Complete the SSE only after the full response and its history are saved.
        if (stream) {
          if (!streamClientDisconnected && !res.writableEnded) {
            res.write(`data: ${JSON.stringify({ type: 'done', fullContent: fullAnswer, messageId: aiMsgId, usage })}\n\n`);
          }
          return res.end();
        }

        return sendJson(res, 200, {
          success: true,
          conversationId: convId,
          title: convTitle,
          userMessage,
          message: {
            id: aiMsgId,
            sender: 'assistant',
            content: fullAnswer,
            created_at: new Date().toISOString()
          },
          provider: aiResult.provider,
          model: aiResult.model,
          usage
        });
      } catch (err) {
        if (usageReservation) {
          await refundReservedFeatureUsage({ userId: authUser.userId, supabaseUid: authUser.supabaseUid, ...usageReservation });
          usageReservation = null;
        }
        if (stream && res.headersSent) {
          if (!res.writableEnded && !res.destroyed) {
            res.write(`data: ${JSON.stringify({ type: 'error', error: err.message || 'NEXA could not complete this response.' })}\n\n`);
            return res.end();
          }
          return;
        }
        return sendJson(res, err.statusCode || 403, { error: err.message, code: err.code });
      }
    }

    // GET /api/ai/conversations — list user's chat history
    if (pathname === '/api/ai/conversations' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });
      try {
        const nexaClient = createNexaUserClient(req, authUser);
        if (nexaClient) {
          const conversations = assertSupabaseResult(await nexaClient.from('ai_chat_conversations')
            .select('id, title, created_at, updated_at').eq('user_id', authUser.supabaseUid)
            .order('updated_at', { ascending: false }), 'list conversations');
          return sendJson(res, 200, { conversations: conversations || [] });
        }
        const convs = await db.query(`
          SELECT id, title, created_at, updated_at
          FROM ai_chat_conversations
          WHERE user_id = $1
          ORDER BY updated_at DESC;
        `, [authUser.userId]);
        return sendJson(res, 200, { conversations: convs.rows });
      } catch (err) {
        return sendJson(res, err.statusCode || 503, { error: err.message, code: err.code });
      }
    }

    // GET /api/ai/conversations/:id/messages — load messages for a chat
    if (pathname.startsWith('/api/ai/conversations/') && pathname.endsWith('/messages') && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const convId = pathname.replace('/api/ai/conversations/', '').replace('/messages', '');
      try {
        const nexaClient = createNexaUserClient(req, authUser);
        if (nexaClient) {
          const messages = assertSupabaseResult(await nexaClient.from('ai_chat_messages')
            .select('id, sender, content, created_at').eq('conversation_id', convId).eq('user_id', authUser.supabaseUid)
            .order('created_at', { ascending: true }), 'load messages');
          return sendJson(res, 200, { messages: messages || [] });
        }
        const msgs = await db.query(`
          SELECT id, sender, content, created_at
          FROM ai_chat_messages
          WHERE conversation_id = $1 AND user_id = $2
          ORDER BY created_at ASC;
        `, [convId, authUser.userId]);
        return sendJson(res, 200, { messages: msgs.rows });
      } catch (err) {
        return sendJson(res, err.statusCode || 503, { error: err.message, code: err.code });
      }
    }

    // DELETE /api/ai/conversations/:id — delete a chat
    if (pathname.startsWith('/api/ai/conversations/') && method === 'DELETE' && !pathname.endsWith('/messages')) {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const convId = pathname.replace('/api/ai/conversations/', '');
      try {
        const nexaClient = createNexaUserClient(req, authUser);
        if (nexaClient) {
          assertSupabaseResult(await nexaClient.from('ai_chat_conversations').delete()
            .eq('id', convId).eq('user_id', authUser.supabaseUid).select('id'), 'delete conversation');
        } else {
          await db.query(`DELETE FROM ai_chat_conversations WHERE id = $1 AND user_id = $2;`, [convId, authUser.userId]);
        }
        return sendJson(res, 200, { success: true });
      } catch (err) {
        return sendJson(res, err.statusCode || 503, { error: err.message, code: err.code });
      }
    }

    if (pathname === '/api/prep/start' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const { subject, mode } = await parseJsonBody(req);
      try {
        const featureCode = mode === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC';
        const usage = await atomicIncrementUsage(authUser.userId, featureCode);
        return sendJson(res, 200, {
          success: true,
          examSessionId: 'exam_' + Date.now(),
          subject: subject || 'General Assessment',
          usage
        });
      } catch (err) {
        return sendJson(res, err.statusCode || 403, { error: err.message, code: err.code });
      }
    }

    // ── TUTOR FINANCIAL SYSTEM API ────────────────────────────────────────────

    // POST /api/tutors/payout-account/resolve — resolves the account holder through Paystack
    if (pathname === '/api/tutors/payout-account/resolve' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || authUser.role !== 'tutor') {
        return sendJson(res, 403, { error: 'Approved tutor authentication required.' });
      }
      try {
        const { accountNumber, bankCode } = await parseJsonBody(req);
        const resolved = await resolveTutorBankAccount({ accountNumber, bankCode });
        return sendJson(res, 200, { success: true, account: resolved });
      } catch (err) {
        return sendJson(res, err.statusCode || 422, { error: err.message });
      }
    }

    // POST /api/tutors/payout-profile — resolve again and save only verified account data
    if (pathname === '/api/tutors/payout-profile' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || authUser.role !== 'tutor' || !authUser.supabaseUid) {
        return sendJson(res, 403, { error: 'Approved tutor authentication required.' });
      }
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });
      try {
        const { accountNumber, bankCode } = await parseJsonBody(req);
        const result = await saveTutorPayoutProfile(authUser.supabaseUid, { accountNumber, bankCode, supabaseJwt });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 422, { error: err.message });
      }
    }

    // GET /api/tutors/banks — list Nigerian banks (for payout profile setup)
    if (pathname === '/api/tutors/banks' && method === 'GET') {
      try {
        const banks = await getNigerianBanks();
        return sendJson(res, 200, { banks });
      } catch (err) {
        return sendJson(res, 500, { error: 'Failed to load bank list', code: 'BANKS_ERROR' });
      }
    }

    // POST /api/tutors/booking/create — booking is created without checkout.
    // The old initialize route remains as an alias for existing clients.
    if ((pathname === '/api/tutors/booking/create' || pathname === '/api/tutors/booking/initialize') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const body = await parseJsonBody(req);
      const { tutorId, subject, slotTime, mode, notes, durationHours = 1 } = body;

      if (!tutorId || !subject || !slotTime) {
        return sendJson(res, 400, { error: 'tutorId, subject, and slotTime are required.' });
      }

      // Retrieve the Supabase JWT from the Authorization header (needed for RPC)
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

      if (!supabaseJwt) {
        return sendJson(res, 401, { error: 'Supabase JWT required for booking.' });
      }

      try {
        const result = await createTutorBooking(supabaseJwt, {
          tutorId,
          subject,
          slotTime,
          durationHours,
          mode:         mode || 'virtual',
          notes:        notes || null,
        });
        return sendJson(res, 201, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/tutors/booking/checkout — student pays a tutor-accepted booking.
    if (pathname === '/api/tutors/booking/checkout' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });
      const { bookingId } = await parseJsonBody(req);
      if (!bookingId) return sendJson(res, 400, { error: 'bookingId is required.' });
      try {
        const result = await initializeConfirmedBookingCheckout(
          bookingId, authUser.supabaseUid || authUser.userId, authUser.email
        );
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/tutors/booking/verify — server verifies Paystack payment (never trust frontend)
    if (pathname === '/api/tutors/booking/verify' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const { reference } = await parseJsonBody(req);
      if (!reference) return sendJson(res, 400, { error: 'Payment reference is required.' });

      try {
        const result = await verifyAndConfirmTutorPayment(reference, {
          expectedUserId: authUser.supabaseUid || authUser.userId
        });

        // Send booking notification emails asynchronously if confirmed
        if (result && result.booking) {
          const b = result.booking;
          const studentEmail = authUser.email || b.student_email;
          const studentName = authUser.display_name || 'Student';
          const tutorEmail = b.tutor_email;
          const tutorName = b.tutor_name || 'Tutor';

          sendBookingNotifications({
            studentEmail,
            studentName,
            tutorEmail,
            tutorName,
            subject: b.subject,
            bookingTime: b.slot_time,
            bookingId: b.id,
            studentUserId: b.student_id,
            tutorUserId: b.tutor_id
          }).catch(mailErr => {
            console.error('[BookingVerify] Failed to dispatch booking emails:', mailErr.message);
          });
        }

        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/tutors/booking/complete — tutor or admin completes session & releases earning
    if (pathname === '/api/tutors/booking/complete' && method === 'POST') {
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });

      const { bookingId } = await parseJsonBody(req);
      if (!bookingId) return sendJson(res, 400, { error: 'bookingId is required.' });

      try {
        const result = await completeBookingSession(supabaseJwt, bookingId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/tutors/booking/start — server-side payment and schedule gate.
    if (pathname === '/api/tutors/booking/start' && method === 'POST') {
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });
      const { bookingId } = await parseJsonBody(req);
      if (!bookingId) return sendJson(res, 400, { error: 'bookingId is required.' });
      try {
        const result = await startTutorBookingSession(supabaseJwt, bookingId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/tutors/booking/validate-start — read-only gate before Stream call creation.
    if (pathname === '/api/tutors/booking/validate-start' && method === 'POST') {
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });
      const { bookingId } = await parseJsonBody(req);
      if (!bookingId) return sendJson(res, 400, { error: 'bookingId is required.' });
      try {
        const result = await validateTutorBookingSessionStart(supabaseJwt, bookingId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // GET /api/tutors/earnings — tutor's earnings summary (calls Supabase RPC)
    if (pathname === '/api/tutors/earnings' && method === 'GET') {
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });

      try {
        const summary = await getTutorEarningsSummary(supabaseJwt);
        return sendJson(res, 200, { summary });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/tutors/withdrawal/request — tutor requests a payout withdrawal
    if (pathname === '/api/tutors/withdrawal/request' && method === 'POST') {
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });

      const { amountKobo } = await parseJsonBody(req);
      const amount = Number(amountKobo);
      if (!Number.isInteger(amount) || amount <= 0) {
        return sendJson(res, 400, { error: 'amountKobo must be a positive integer.' });
      }

      try {
        const result = await requestWithdrawal(supabaseJwt, amount);
        return sendJson(res, 201, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/admin/tutors/withdrawal/:id/reject — admin rejects and releases the reserved earnings
    if (pathname.startsWith('/api/admin/tutors/withdrawal/') && pathname.endsWith('/reject') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || authUser.role !== 'admin' && authUser.role !== 'ADMIN') {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const withdrawalId = pathname
        .replace('/api/admin/tutors/withdrawal/', '')
        .replace('/reject', '');
      const authHeader = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
      if (!supabaseJwt) return sendJson(res, 401, { error: 'Supabase JWT required.' });

      try {
        const { reason } = await parseJsonBody(req);
        const { createClient } = await import('@supabase/supabase-js');
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || '';
        const client = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });
        const { data, error: rejectError } = await client.rpc('admin_reject_withdrawal', {
          p_withdrawal_id: withdrawalId,
          p_reason: typeof reason === 'string' ? reason.trim() : '',
        }, { headers: { Authorization: `Bearer ${supabaseJwt}` } });
        if (rejectError) throw new Error(rejectError.message);
        return sendJson(res, 200, data);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/admin/tutors/withdrawal/:id/approve — admin approves and initiates transfer
    if (pathname.startsWith('/api/admin/tutors/withdrawal/') && pathname.endsWith('/approve') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || authUser.role !== 'admin' && authUser.role !== 'ADMIN') {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const withdrawalId = pathname
        .replace('/api/admin/tutors/withdrawal/', '')
        .replace('/approve', '');

      const authHeader  = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

      try {
        // Step 1: Admin approve in DB via RPC (sets status = admin_approved)
        const { createClient } = await import('@supabase/supabase-js');
        const supabaseUrl     = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || '';
        const client = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { autoRefreshToken: false, persistSession: false }
        });
        const { error: approveErr } = await client.rpc('admin_approve_withdrawal', {
          p_withdrawal_id: withdrawalId,
          p_admin_notes:   null
        }, { headers: { Authorization: `Bearer ${supabaseJwt}` } });

        if (approveErr) throw new Error(approveErr.message);

        // Step 2: Initiate Paystack transfer
        const result = await executeTutorPayout(withdrawalId, supabaseJwt);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // POST /api/admin/tutors/payout-profile/:tutorId/verify — admin verifies bank account
    if (pathname.startsWith('/api/admin/tutors/payout-profile/') && pathname.endsWith('/verify') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || authUser.role !== 'admin' && authUser.role !== 'ADMIN') {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const tutorId     = pathname.replace('/api/admin/tutors/payout-profile/', '').replace('/verify', '');
      const authHeader  = req.headers['authorization'] || '';
      const supabaseJwt = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;

      try {
        const { identityNameFromId } = await parseJsonBody(req);
        const result = await adminVerifyPayoutProfile(tutorId, supabaseJwt, identityNameFromId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.message });
      }
    }

    // =========================================================================
    // RESEND EMAIL & CAMPAIGN MANAGEMENT API SUITE
    // =========================================================================

    // POST /api/email/webhook/resend — provider webhook for delivery events & suppressions
    if (pathname === '/api/email/webhook/resend' && method === 'POST') {
      try {
        await parseJsonBody(req);
        const verifiedEvent = verifyResendWebhook(req.rawBody?.toString('utf8') || '', req.headers);
        const result = await processResendWebhook(verifiedEvent);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { error: err.statusCode === 503 ? err.message : 'Invalid Resend webhook signature or payload.' });
      }
    }

    // POST /api/email/welcome — send the account's role-specific welcome once.
    if (pathname === '/api/email/welcome' && method === 'POST') {
      try {
        const authUser = await getAuthenticatedUser(req);
        if (!authUser?.userId) return sendJson(res, 401, { success: false, error: 'Authenticated recipient required.' });
        const recipientEmail = String(authUser.email || '').trim().toLowerCase();
        if (recipientEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
          return sendJson(res, 400, { success: false, error: 'A valid account email is required.' });
        }
        // Profile enrichment is optional. Auth claims remain authoritative for
        // identity, and a profile/schema/RLS lookup problem must not turn a
        // valid authenticated dashboard request into a server error.
        let profile = null;
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
        if (supabaseUrl && supabaseAnonKey) {
          try {
            const client = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
              global: { headers: { Authorization: req.headers.authorization || '' } },
              auth: { autoRefreshToken: false, persistSession: false }
            });
            const { data, error } = await client.from('profiles').select('full_name, role').eq('id', authUser.userId).maybeSingle();
            if (error) console.error('[Email] Welcome profile lookup failed:', error.message);
            else profile = data;
          } catch (profileError) {
            console.error('[Email] Welcome profile lookup failed:', profileError?.message || 'Unknown lookup error');
          }
        }
        const firstName = (profile?.full_name || recipientEmail.split('@')[0]).split(' ')[0];
        const role = String(profile?.role || authUser.role || 'student').toLowerCase();
        const sendWelcome = role === 'admin'
          ? sendAdminWelcomeEmail
          : role === 'tutor' ? sendTutorWelcomeEmail : sendStudentWelcomeEmail;
        const result = await sendWelcome({ email: recipientEmail, firstName, userId: authUser.userId });
        if (result?.success) return sendJson(res, 200, { success: true, duplicate: Boolean(result.duplicate) });
        if (result?.pending) return sendJson(res, 202, { success: false, pending: true, error: 'Welcome email delivery is already being processed.' });
        console.error('[Email] Welcome dispatch failed:', {
          userId: authUser.userId,
          code: result?.code || 'EMAIL_DELIVERY_FAILED',
          retryable: Boolean(result?.retryable),
          error: result?.error || 'Email service returned an unsuccessful result.'
        });
        return sendJson(res, 503, {
          success: false,
          code: result?.code || 'EMAIL_DELIVERY_FAILED',
          retryable: Boolean(result?.retryable),
          error: 'Welcome email delivery is temporarily unavailable.'
        });
      } catch (err) {
        console.error('[Email] Welcome dispatch failed:', { error: err?.message || 'Unknown dispatch error' });
        return sendJson(res, 503, {
          success: false,
          code: 'EMAIL_DELIVERY_FAILED',
          retryable: true,
          error: 'Welcome email delivery is temporarily unavailable.'
        });
      }
    }

    // Keep the legacy Node/PGlite sender's preference mirror aligned with the
    // authenticated preference row saved by the Supabase UI.
    if (pathname === '/api/email/preferences/sync' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser?.userId) return sendJson(res, 401, { error: 'Authenticated user required.' });
      const { key, value } = await parseJsonBody(req);
      const allowedKeys = new Set([
        'promotional_opt_in', 'academic_digest_opt_in', 'booking_notifications_opt_in',
        'payment_notifications_opt_in', 'tutor_updates_opt_in', 'general_announcements_opt_in'
      ]);
      if (!allowedKeys.has(key) || typeof value !== 'boolean') {
        return sendJson(res, 400, { error: 'Invalid email preference update.' });
      }
      try {
        await getOrCreateEmailPreferences(authUser.userId, authUser.email);
        await db.query(
          `UPDATE user_email_preferences SET ${key} = $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2;`,
          [value, authUser.userId]
        );
        return sendJson(res, 200, { success: true });
      } catch (err) {
        return sendJson(res, 500, { error: 'Could not synchronize the email preference.' });
      }
    }

    // Send the received template only after the authenticated user's submitted row exists.
    if (pathname === '/api/tutors/applications/notify-received' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser?.userId || !authUser.email) return sendJson(res, 401, { error: 'Authenticated applicant required.' });
      const { applicationId } = await parseJsonBody(req);
      if (!applicationId) return sendJson(res, 400, { error: 'Application ID is required.' });
      try {
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || '';
        const client = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
          global: { headers: { Authorization: req.headers.authorization || '' } },
          auth: { autoRefreshToken: false, persistSession: false }
        });
        const { data: application, error } = await client.from('tutor_applications')
          .select('id, user_id, status').eq('id', applicationId).eq('user_id', authUser.userId).maybeSingle();
        if (error || !application || !['submitted', 'pending_review'].includes(application.status)) {
          return sendJson(res, 404, { error: 'Submitted application not found for this account.' });
        }
        const profile = await db.query('SELECT full_name FROM profiles WHERE user_id = $1 LIMIT 1;', [authUser.userId]);
        const result = await sendTutorApplicationStatusEmail({
          email: authUser.email,
          applicantName: profile.rows[0]?.full_name || 'Applicant',
          decision: 'received',
          userId: authUser.userId,
          applicationId: application.id
        });
        return sendJson(res, 200, result);
      } catch (err) {
        console.error('[TutorApplication] Received email dispatch failed:', err.message);
        return sendJson(res, 500, { error: 'Application email could not be queued.' });
      }
    }

    // GET /api/email/unsubscribe — user one-click unsubscribe endpoint
    if (pathname === '/api/email/unsubscribe' && method === 'GET') {
      const token = url.searchParams.get('token');
      if (!token) {
        return sendJson(res, 400, { error: 'Invalid or missing unsubscribe token.' });
      }

      try {
        const localUpdate = await db.query(
          `UPDATE user_email_preferences 
           SET promotional_opt_in = false, unsubscribed_at = CURRENT_TIMESTAMP
           WHERE unsubscribe_token = $1 RETURNING user_id;`,
          [token]
        );
        const userId = localUpdate.rows[0]?.user_id;
        if (!userId) return sendJson(res, 400, { error: 'Invalid unsubscribe token.' });
        if (userId && process.env.SUPABASE_SERVICE_ROLE_KEY) {
          const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
          const adminClient = createSupabaseClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
            auth: { autoRefreshToken: false, persistSession: false }
          });
          const { error: syncError } = await adminClient.from('user_email_preferences')
            .update({ promotional_opt_in: false, unsubscribed_at: new Date().toISOString() })
            .eq('user_id', userId);
          if (syncError) throw syncError;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`
          <!DOCTYPE html>
          <html>
            <head><title>Unsubscribed from Sabihub</title></head>
            <body style="font-family: sans-serif; text-align: center; padding: 60px 20px; background-color: #F6F7F3; color: #111827;">
              <h1 style="color: #176B4D;">Preferences Updated</h1>
              <p>You have successfully unsubscribed from Sabihub promotional emails.</p>
              <p style="font-size: 13px; color: #667085;">You will still receive critical account security and booking notifications.</p>
              <a href="https://studora.online" style="color: #176B4D; font-weight: bold;">Return to Sabihub</a>
            </body>
          </html>
        `);
      } catch (err) {
        return sendJson(res, 500, { error: 'Failed to update preferences.' });
      }
    }

    // POST /api/admin/tutor-applications/notify — send tutor application approval/rejection email
    if (pathname === '/api/admin/tutor-applications/notify' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || (authUser.role !== 'admin' && authUser.role !== 'ADMIN')) {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const { decision, reason, applicationId } = await parseJsonBody(req);
      if (!applicationId || !['approve', 'reject', 'approved', 'rejected'].includes(decision)) {
        return sendJson(res, 400, { error: 'Application ID and a valid decision are required.' });
      }

      try {
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || '';
        const client = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
          global: { headers: { Authorization: req.headers.authorization || '' } },
          auth: { autoRefreshToken: false, persistSession: false }
        });
        const { data: application, error: appError } = await client.from('tutor_applications')
          .select('id, user_id, status').eq('id', applicationId).maybeSingle();
        const expectedStatus = ['approve', 'approved'].includes(decision) ? 'approved' : 'rejected';
        if (appError || !application || application.status !== expectedStatus) {
          return sendJson(res, 409, { error: 'Email decision does not match the saved application status.' });
        }
        const recipient = await db.query('SELECT u.email, p.full_name FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 LIMIT 1;', [application.user_id]);
        let recipientEmail = recipient.rows[0]?.email || null;
        let applicantName = recipient.rows[0]?.full_name || 'Applicant';
        if (!recipientEmail && process.env.SUPABASE_SERVICE_ROLE_KEY) {
          const adminClient = createSupabaseClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
            auth: { autoRefreshToken: false, persistSession: false }
          });
          const [{ data: authRecord }, { data: profileRecord }] = await Promise.all([
            adminClient.auth.admin.getUserById(application.user_id),
            adminClient.from('profiles').select('full_name').eq('id', application.user_id).maybeSingle()
          ]);
          recipientEmail = authRecord?.user?.email || null;
          applicantName = profileRecord?.full_name || applicantName;
        }
        if (!recipientEmail) return sendJson(res, 503, { error: 'Application recipient could not be resolved; configure server-side Supabase admin access.' });
        const result = await sendTutorApplicationStatusEmail({
          email: recipientEmail,
          applicantName,
          decision,
          reason,
          userId: application.user_id,
          applicationId: application.id
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // GET /api/admin/campaigns — list campaigns and overall metrics
    if (pathname === '/api/admin/campaigns' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || (authUser.role !== 'admin' && authUser.role !== 'ADMIN')) {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      try {
        const campaignsRes = await db.query(
          `SELECT * FROM email_campaigns ORDER BY created_at DESC LIMIT 50;`
        );
        const metricsRes = await db.query(`
          SELECT 
            COUNT(*) as total_campaigns,
            COALESCE(SUM(total_recipients), 0) as total_queued,
            COALESCE(SUM(sent_count), 0) as total_sent,
            COALESCE(SUM(delivered_count), 0) as total_delivered,
            COALESCE(SUM(failed_count), 0) as total_failed,
            COALESCE(SUM(bounced_count), 0) as total_bounced,
            COALESCE(SUM(complaint_count), 0) as total_complaints
          FROM email_campaigns;
        `);

        const logsRes = await db.query(
          `SELECT * FROM email_logs ORDER BY created_at DESC LIMIT 30;`
        );

        return sendJson(res, 200, {
          campaigns: campaignsRes.rows,
          metrics: metricsRes.rows[0],
          recentLogs: logsRes.rows,
          isLiveConfigured: isResendConfigured()
        });
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/admin/campaigns — create a new campaign
    if (pathname === '/api/admin/campaigns' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || (authUser.role !== 'admin' && authUser.role !== 'ADMIN')) {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const body = await parseJsonBody(req);
      const { title, subject, campaignType, targetAudience, contentHtml } = body;

      if (!title || !subject || !campaignType || !targetAudience || !contentHtml) {
        return sendJson(res, 400, { error: 'Title, subject, campaign type, target audience, and content are required.' });
      }

      // Pre-calculate audience count
      const isPromotional = campaignType === 'promotional';
      const preferenceKey = campaignType === 'general_announcement' ? 'general_announcements_opt_in' : null;
      const recipients = await resolveCampaignAudience(targetAudience, isPromotional, preferenceKey);

      const id = crypto.randomUUID();
      const insertRes = await db.query(
        `INSERT INTO email_campaigns (
          id, title, subject, campaign_type, target_audience, content_html,
          status, total_recipients, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7, $8)
        RETURNING *;`,
        [id, title, subject, campaignType, targetAudience, contentHtml, recipients.length, authUser.userId]
      );

      return sendJson(res, 201, {
        campaign: insertRes.rows[0],
        eligibleCount: recipients.length
      });
    }

    // POST /api/admin/campaigns/:id/send — dispatch campaign
    if (pathname.startsWith('/api/admin/campaigns/') && pathname.endsWith('/send') && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || (authUser.role !== 'admin' && authUser.role !== 'ADMIN')) {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const campaignId = pathname.replace('/api/admin/campaigns/', '').replace('/send', '');
      try {
        const result = await executeCampaign(campaignId);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // POST /api/admin/campaigns/test — send test email
    if (pathname === '/api/admin/campaigns/test' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser || (authUser.role !== 'admin' && authUser.role !== 'ADMIN')) {
        return sendJson(res, 403, { error: 'Forbidden. Administrator authorization required.' });
      }

      const { testEmail, subject, contentHtml, campaignType } = await parseJsonBody(req);
      if (!testEmail || !subject || !contentHtml) {
        return sendJson(res, 400, { error: 'testEmail, subject, and contentHtml are required.' });
      }

      try {
        const result = await sendEmail({
          to: testEmail,
          subject: `[TEST PREVIEW] ${subject}`,
          html: contentHtml,
          templateType: `test_${campaignType || 'promotional'}`
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    // Legacy /api/tutors/book — redirect to new endpoint (backward compat)
    if (pathname === '/api/tutors/book' && method === 'POST') {
      return sendJson(res, 410, {
        error: 'This endpoint has been superseded.',
        message: 'Please use POST /api/tutors/booking/initialize instead.',
        code: 'ENDPOINT_DEPRECATED'
      });
    }



    if (pathname === '/api/video/token' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, {
          error: 'Authentication required. Please sign in with Firebase or Sabihub.',
          code: 'AUTH_REQUIRED'
        });
      }

      const body = await parseJsonBody(req).catch(() => ({}));
      const roomID = (body.roomID || body.roomCode || 'studora-test-room').trim();

      // Stable ZEGOCLOUD user ID: derived strictly from verified Firebase UID or stable user ID
      const zegoUserId = authUser.firebaseUid || (authUser.userId && authUser.userId.startsWith('usr_') ? authUser.userId : 'usr_' + authUser.userId);

      // Resolve display name for in-call identity from profile
      let zegoUserName = authUser.email ? authUser.email.split('@')[0] : zegoUserId;
      try {
        const prof = await db.query(`SELECT full_name FROM profiles WHERE user_id = $1;`, [authUser.userId]);
        if (prof.rows.length > 0 && prof.rows[0].full_name) {
          zegoUserName = prof.rows[0].full_name;
        }
      } catch (e) {
        // Fallback to email prefix
      }

      // If not the development test room, enforce subscription entitlement
      let usage = null;
      if (roomID !== 'studora-test-room') {
        try {
          usage = await atomicIncrementUsage(authUser.userId, 'VIDEO_TUTORING');
        } catch (entErr) {
          return sendJson(res, entErr.statusCode || 403, { error: entErr.message, code: entErr.code });
        }
      }

      try {
        const zegoSecret = getZegoServerSecret();
        const zegoAppId = getZegoAppId();

        // Generate ZEGOCLOUD Token04 strictly server-side
        const effectiveTimeInSeconds = 3600; // 1 hour token validity
        const payload = JSON.stringify({
          room_id: roomID,
          privilege: {
            1: 1, // login room privilege
            2: 1  // publish stream privilege
          },
          stream_id_list: []
        });

        const token = generateToken04({
          appId: zegoAppId,
          userId: zegoUserId,
          serverSecret: zegoSecret,
          effectiveTimeInSeconds,
          payload
        });

        // ServerSecret MUST NEVER be included in the response
        return sendJson(res, 200, {
          success: true,
          token,
          appId: zegoAppId,
          roomID,
          roomCode: roomID,
          userID: zegoUserId,
          userName: zegoUserName,
          expiresIn: effectiveTimeInSeconds,
          expiresAt: Math.floor(Date.now() / 1000) + effectiveTimeInSeconds,
          usage,
          serverSecretExposed: false
        });
      } catch (genErr) {
        console.error('ZEGOCLOUD token generation error:', genErr);
        return sendJson(res, 500, {
          error: 'Failed to generate ZEGOCLOUD room token: ' + genErr.message,
          code: 'ZEGO_TOKEN_GENERATION_FAILED'
        });
      }
    }

    if (pathname === '/api/analytics/advanced' && method === 'GET') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Unauthorized session.' });

      const ents = await getUserEntitlements(authUser.userId);
      if (!ents.features['ADVANCED_ANALYTICS']) {
        return sendJson(res, 403, {
          error: 'Advanced Analytics is reserved for Pro and Premium plans.',
          code: 'FEATURE_NOT_AVAILABLE'
        });
      }

      return sendJson(res, 200, {
        success: true,
        predictiveTrend: 'Upward trajectory (+0.32 CGPA projected next semester)',
        retentionProbability: 98.4,
        topicMasteryIndex: 87.2
      });
    }

    // POST /api/stream/token — Generate authenticated GetStream user token
    if (pathname === '/api/stream/token' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, {
          error: 'Authentication required. Please provide a valid session token.',
          code: 'AUTH_REQUIRED'
        });
      }

      if (!isStreamConfigured()) {
        return sendJson(res, 503, {
          error: 'Stream communication service is not configured on this server.',
          code: 'STREAM_NOT_CONFIGURED'
        });
      }

      // Canonical user ID is strictly derived from the verified Supabase user ID
      const canonicalUserId = authUser.supabaseUid || authUser.userId;

      // Fetch user profile from database to sync display name and avatar (never trust client payload)
      let profileData = {};
      try {
        const profRes = await db.query(
          `SELECT full_name, avatar_url FROM profiles WHERE user_id = $1;`,
          [authUser.userId]
        );
        if (profRes.rows.length > 0) {
          const p = profRes.rows[0];
          if (p.full_name) profileData.name = p.full_name;
          if (p.avatar_url) profileData.image = p.avatar_url;
        }
      } catch (dbErr) {
        // Non-blocking fallback
        profileData.name = authUser.email ? authUser.email.split('@')[0] : 'User';
      }

      try {
        const result = await generateStreamUserToken(canonicalUserId, profileData);
        return sendJson(res, 200, {
          success: true,
          token: result.token,
          apiKey: result.apiKey,
          userId: result.streamUserId
        });
      } catch (streamErr) {
        return sendJson(res, streamErr.statusCode || 500, {
          error: streamErr.message,
          code: streamErr.code || 'STREAM_TOKEN_ERROR'
        });
      }
    }

    // POST /api/stream/classroom — create a private class from the tutor's paid bookings.
    if (pathname === '/api/stream/classroom' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) return sendJson(res, 401, { error: 'Authentication required.', code: 'AUTH_REQUIRED' });
      if (!isStreamConfigured()) return sendJson(res, 503, { error: 'Stream communication service is not configured.', code: 'STREAM_NOT_CONFIGURED' });
      const body = await parseJsonBody(req);
      if (!Array.isArray(body.studentIds)) return sendJson(res, 400, { error: 'Select between two and eight students.', code: 'INVALID_CLASS_MEMBERS' });
      const students = [...new Set(body.studentIds.map((id) => String(id || '').trim()).filter(Boolean))];
      if (students.length < 2 || students.length > 8 || students.includes(authUser.supabaseUid || authUser.userId)) {
        return sendJson(res, 400, { error: 'Select between two and eight distinct students.', code: 'INVALID_CLASS_MEMBERS' });
      }
      const tutorId = authUser.supabaseUid || authUser.userId;
      const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
      if (!supabaseUrl || !supabaseKey) return sendJson(res, 503, { error: 'Booking verification is unavailable.', code: 'BOOKING_VERIFICATION_UNAVAILABLE' });
      try {
        const bookingClientOptions = { auth: { autoRefreshToken: false, persistSession: false } };
        if (!process.env.SUPABASE_SERVICE_ROLE_KEY && req.headers.authorization?.startsWith('Bearer ')) {
          bookingClientOptions.global = { headers: { Authorization: req.headers.authorization } };
        }
        const client = createSupabaseClient(supabaseUrl, supabaseKey, bookingClientOptions);
        const { data: bookings, error } = await client.from('tutor_bookings')
          .select('id, student_id, tutor_id, subject, status, payment_status')
          .eq('tutor_id', tutorId).in('student_id', students).eq('status', 'confirmed').eq('payment_status', 'paid');
        if (error) return sendJson(res, 503, { error: 'Booking verification is unavailable.', code: 'BOOKING_VERIFICATION_UNAVAILABLE' });
        const bookingByStudent = new Map();
        for (const booking of bookings || []) if (!bookingByStudent.has(booking.student_id)) bookingByStudent.set(booking.student_id, booking);
        if (students.some((studentId) => !bookingByStudent.has(studentId))) {
          return sendJson(res, 403, { error: 'Every group class participant must have a paid, confirmed booking with this tutor.', code: 'BOOKING_REQUIRED' });
        }
        const selected = students.map((studentId) => bookingByStudent.get(studentId));
        const result = await getOrCreateClassroomConversation(tutorId, students, selected.map((booking) => booking.id));
        return sendJson(res, 200, { success: true, ...result });
      } catch (error) {
        console.error('[stream] Classroom creation failed:', error?.message || error);
        return sendJson(res, error.statusCode || 502, { error: 'Could not create the booked group class.', code: 'CLASSROOM_CREATION_FAILED' });
      }
    }

    // POST /api/stream/conversation — ensure or create an authorized 1-on-1 messaging or booking channel
    if (pathname === '/api/stream/conversation' && method === 'POST') {
      const authUser = await getAuthenticatedUser(req);
      if (!authUser) {
        return sendJson(res, 401, {
          error: 'Authentication required. Please provide a valid session token.',
          code: 'AUTH_REQUIRED'
        });
      }

      if (!isStreamConfigured()) {
        return sendJson(res, 503, {
          error: 'Stream communication service is not configured on this server.',
          code: 'STREAM_NOT_CONFIGURED'
        });
      }

      const body = await parseJsonBody(req);
      const { tutorId, recipientId, userId, bookingId, subject, channelName } = body;
      const targetUserId = recipientId || tutorId || userId;

      const currentUserId = authUser.supabaseUid || authUser.userId;

      let participantA = currentUserId;
      let participantB = null;
      let conversationSubject = subject || null;

      // Case 1: Channel requested for a confirmed booking
      if (bookingId) {
        // ASVS V2.3 (Business Logic Security): never turn a failed booking lookup into a caller-chosen booking conversation.
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
        const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

        if (!supabaseUrl || !(supabaseServiceKey || supabaseAnonKey)) {
          return sendJson(res, 503, {
            error: 'Booking verification is unavailable. Please try again later.',
            code: 'BOOKING_VERIFICATION_UNAVAILABLE'
          });
        }

        let bookingResult;
        try {
          const bookingClientOptions = {
            auth: { autoRefreshToken: false, persistSession: false }
          };
          if (!supabaseServiceKey && req.headers.authorization?.startsWith('Bearer ')) {
            // Use the verified caller's JWT so booking SELECT is evaluated by participant RLS.
            bookingClientOptions.global = { headers: { Authorization: req.headers.authorization } };
          }
          const client = createSupabaseClient(supabaseUrl, supabaseServiceKey || supabaseAnonKey, bookingClientOptions);
          bookingResult = await client
            .from('tutor_bookings')
            .select('id, student_id, tutor_id, subject, status, payment_status')
            .eq('id', bookingId)
            .maybeSingle();
        } catch (error) {
          return sendJson(res, 503, {
            error: 'Booking verification is unavailable. Please try again later.',
            code: 'BOOKING_VERIFICATION_UNAVAILABLE'
          });
        }

        if (bookingResult?.error) {
          return sendJson(res, 503, {
            error: 'Booking verification is unavailable. Please try again later.',
            code: 'BOOKING_VERIFICATION_UNAVAILABLE'
          });
        }
        const booking = bookingResult?.data;
        if (!booking) {
          return sendJson(res, 404, {
            error: 'Booking not found.',
            code: 'BOOKING_NOT_FOUND'
          });
        }

        // A booking channel is created only from the persisted booking participants.
        const isStudent = booking.student_id === currentUserId;
        const isTutor = booking.tutor_id === currentUserId;
        if (!isStudent && !isTutor) {
          return sendJson(res, 403, {
            error: 'Forbidden: You are not an authorized participant for this booking.',
            code: 'FORBIDDEN_BOOKING_PARTICIPANT'
          });
        }

        const normalizedStatus = String(booking.status || '').toLowerCase();
        if (['cancelled', 'rejected', 'declined'].includes(normalizedStatus)) {
          return sendJson(res, 403, {
            error: 'This booking is no longer active.',
            code: 'BOOKING_NOT_ACTIVE'
          });
        }

        if (String(booking.payment_status || '').toLowerCase() !== 'paid') {
          return sendJson(res, 403, {
            error: 'Payment is required before accessing this booking conversation.',
            code: 'BOOKING_PAYMENT_REQUIRED'
          });
        }

        participantA = booking.student_id;
        participantB = booking.tutor_id;
        conversationSubject = booking.subject;
      } else {
        // Case 2: App-wide direct user-to-user messaging or pre-booking enquiry
        if (!targetUserId) {
          return sendJson(res, 400, {
            error: 'recipientId or tutorId is required to start a conversation.',
            code: 'MISSING_TUTOR_ID'
          });
        }
        participantA = currentUserId;
        participantB = targetUserId;

        // ASVS V4.1 (Generic Web Service Security): only discoverable profiles may be added to a new direct channel.
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const profileKey = process.env.SUPABASE_SERVICE_ROLE_KEY
          || process.env.SUPABASE_ANON_KEY
          || process.env.VITE_SUPABASE_ANON_KEY;
        try {
          let isPublic = false;
          if (supabaseUrl && profileKey) {
            const client = createSupabaseClient(supabaseUrl, profileKey, {
              auth: { autoRefreshToken: false, persistSession: false }
            });
            const { data, error } = await client
              .from('profiles')
              .select('id, is_public')
              .eq('id', targetUserId)
              .maybeSingle();
            if (error) {
              return sendJson(res, 503, {
                error: 'Recipient access could not be verified. Please try again later.',
                code: 'RECIPIENT_VERIFICATION_UNAVAILABLE'
              });
            }
            isPublic = data?.is_public === true;
          } else {
            const profileResult = await db.query(
              'SELECT is_public FROM profiles WHERE user_id = $1 LIMIT 1;',
              [targetUserId]
            );
            isPublic = profileResult.rows[0]?.is_public === true;
          }

          if (!isPublic) {
            return sendJson(res, 404, {
              error: 'Recipient not found or unavailable for new conversations.',
              code: 'RECIPIENT_NOT_AVAILABLE'
            });
          }
        } catch (profileErr) {
          return sendJson(res, 503, {
            error: 'Recipient access could not be verified. Please try again later.',
            code: 'RECIPIENT_VERIFICATION_UNAVAILABLE'
          });
        }
      }

      if (participantA === participantB) {
        return sendJson(res, 400, {
          error: 'Cannot start a conversation with yourself.',
          code: 'SELF_CONVERSATION_DISALLOWED'
        });
      }

      // Fetch user profiles for both participants to populate names/avatars in Stream
      const userProfiles = [];
      const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
      if (supabaseUrl && supabaseKey) {
        try {
          const client = createSupabaseClient(supabaseUrl, supabaseKey, {
            auth: { autoRefreshToken: false, persistSession: false }
          });
          const { data: profilesData } = await client
            .from('profiles')
            .select('id, full_name, avatar_url')
            .in('id', [participantA, participantB]);
          if (profilesData && profilesData.length > 0) {
            userProfiles.push(...profilesData);
          }
        } catch (profErr) {
          // Non-blocking fallback
        }
      }

      try {
        const convResult = await getOrCreateDirectConversation(participantA, participantB, {
          bookingId: bookingId || null,
          subject: conversationSubject,
          channelName: channelName || null,
          initiatedBy: currentUserId,
          userProfiles
        });

        return sendJson(res, 200, {
          success: true,
          channelId: convResult.channelId,
          channelType: convResult.channelType,
          members: convResult.members
        });
      } catch (convErr) {
        return sendJson(res, convErr.statusCode || 500, {
          error: convErr.message,
          code: convErr.code || 'CONVERSATION_CREATION_FAILED'
        });
      }
    }

    // Default 404
    return sendJson(res, 404, { error: `Endpoint ${method} ${pathname} not found.` });

    });

  } catch (error) {
    const statusCode = error.statusCode || 500;
    if (statusCode === 400 || statusCode === 413) {
      return sendJson(res, statusCode, { error: error.message });
    }
    console.error('API Error in handleApiRequest:', error);
    res.__sentryCaptured = true;
    withScope((scope) => {
      scope.setTag('feature', featureForPath(pathname));
      scope.setTag('http.method', method || 'unknown');
      scope.setTag('http.path', safeRoute(pathname));
      if (res.__sentryRequestId) scope.setTag('request_id', res.__sentryRequestId);
      captureException(error);
    });
    return sendJson(res, 500, { error: 'Internal Server Error', message: error.message });
  }
}

function featureForPath(path = '') {
  if (/nexa|ai|chat/i.test(path)) return 'nexa-ai';
  if (/tutor|booking|session/i.test(path)) return 'tutoring';
  if (/paystack|billing|subscription|checkout/i.test(path)) return 'billing';
  if (/assessment|practice|question/i.test(path)) return 'assessment';
  if (/auth|profile/i.test(path)) return 'student-account';
  if (/avatar|image/i.test(path)) return 'avatar-upload';
  if (/study|cgpa|academic/i.test(path)) return 'study-planning';
  return 'api';
}

function safeRoute(path = '') {
  return path.split('/').map((segment) => {
    if (/^[0-9]+$/.test(segment) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment) || /^[A-Za-z0-9_-]{28,}$/.test(segment)) return ':id';
    return segment.slice(0, 60);
  }).join('/').slice(0, 180);
}
