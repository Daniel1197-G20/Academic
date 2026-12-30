/**
 * ==============================================================================
 * STUDORA CENTRALIZED RESEND EMAIL SERVICE
 *
 * Responsibilities:
 * - Server-only Resend SDK instantiation (resend)
 * - Safe environment variable credential resolution
 * - Delivery logging with provider message IDs
 * - Idempotency & retry tracking
 * - Unsubscribe token resolution & suppression checking
 * - Bulk audience resolution (students, tutors, all users, admins)
 * - Safe test mode when RESEND_API_KEY is not yet populated
 * ==============================================================================
 */

import { Resend } from 'resend';
import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import { db } from './db.js';
import {
  templateWelcomeStudent,
  templateWelcomeTutor,
  templateWelcomeAdmin,
  templateTutorApplicationReceived,
  templateTutorApplicationApproved,
  templateTutorApplicationRejected,
  templateBookingConfirmedStudent,
  templateBookingReceivedTutor,
  templateCampaignAnnouncement
} from './email-templates.js';

// Configuration from verified environment
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const FROM_EMAIL = process.env.RESEND_FROM_EMAIL || 'Sabihub <no-reply@sabihub.online>';
const REPLY_TO_EMAIL = process.env.RESEND_REPLY_TO || 'support@sabihub.online';
const RESEND_WEBHOOK_SECRET = process.env.RESEND_WEBHOOK_SECRET || '';
const APP_URL = process.env.APP_URL || 'https://sabihub.online';

// Lazy-initialized Resend client
let resendClient = null;
let emailLogClient = null;

function getEmailLogClient() {
  if (emailLogClient) return emailLogClient;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  emailLogClient = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  return emailLogClient;
}

export function getResendClient() {
  if (!resendClient && RESEND_API_KEY) {
    resendClient = new Resend(RESEND_API_KEY);
  }
  return resendClient;
}

/**
 * Check if Resend is fully configured with an active live key
 */
export function isResendConfigured() {
  return Boolean(RESEND_API_KEY.startsWith('re_') && FROM_EMAIL.trim());
}

/** Verify the raw Resend webhook body before processing provider events. */
export function verifyResendWebhook(rawPayload, headers) {
  if (!RESEND_WEBHOOK_SECRET) {
    const error = new Error('Resend webhook verification is not configured.');
    error.statusCode = 503;
    throw error;
  }

  // Signature verification needs only the webhook signing secret. Sending API
  // credentials are intentionally not required on this request path.
  const verifier = new Resend(RESEND_API_KEY || undefined);

  return verifier.webhooks.verify({
    payload: rawPayload,
    headers: {
      id: headers['svix-id'],
      timestamp: headers['svix-timestamp'],
      signature: headers['svix-signature']
    },
    webhookSecret: RESEND_WEBHOOK_SECRET
  });
}

/**
 * Ensure a user has an unsubscribe token and email preferences
 */
export async function getOrCreateEmailPreferences(userId, email = null) {
  if (!userId) return null;
  try {
    const res = await db.query(
      `SELECT * FROM user_email_preferences WHERE user_id = $1;`,
      [userId]
    );
    if (res.rows.length > 0) {
      return res.rows[0];
    }

    const token = crypto.randomBytes(24).toString('hex');
    const insertRes = await db.query(
      `INSERT INTO user_email_preferences (user_id, unsubscribe_token)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP
       RETURNING *;`,
      [userId, token]
    );
    return insertRes.rows[0] || null;
  } catch (err) {
    console.error('[EmailService] Error resolving email preferences:', err.message);
    return null;
  }
}

/**
 * Check if a recipient email is suppressed (hard bounce, complaint, or manual)
 */
export async function isEmailSuppressed(email) {
  if (!email) return true;
  try {
    const clean = email.toLowerCase().trim();
    const res = await db.query(
      `SELECT 1 FROM email_suppressions WHERE LOWER(email) = $1 LIMIT 1;`,
      [clean]
    );
    return res.rows.length > 0;
  } catch (err) {
    console.error('[EmailService] Suppression lookup failed; refusing delivery:', err.message);
    return null;
  }
}

/**
 * Core primitive to send an email via Resend and record in email_logs
 */
export async function sendEmail({
  to,
  subject,
  html,
  text,
  templateType = 'transactional',
  campaignId = null,
  recipientUserId = null,
  isPromotional = false,
  preferenceKey = null,
  replyTo = REPLY_TO_EMAIL,
  idempotencyKey = null
}) {
  const recipientEmail = (to || '').toLowerCase().trim();
  if (!recipientEmail) return { success: false, error: 'Recipient email address is required.' };
  if (recipientEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    const error = 'Recipient email address is invalid.';
    const log = await recordEmailLog({
      campaignId, recipientEmail, recipientUserId, templateType, subject,
      status: 'failed', errorMessage: error, idempotencyKey
    });
    return { success: false, error, logId: log?.id };
  }

  let retryLog = null;
  let durableLog = null;
  const emailLogClient = idempotencyKey ? getEmailLogClient() : null;
  if (idempotencyKey && emailLogClient) {
    const { data: prior, error: lookupError } = await emailLogClient.from('email_logs')
      .select('id, status, resend_message_id, updated_at')
      .eq('idempotency_key', idempotencyKey).maybeSingle();
    if (lookupError) return { success: false, error: 'Email delivery could not be reserved in the notification store.' };
    if (prior && ['sent', 'delivered'].includes(prior.status)) {
      return { success: true, duplicate: true, messageId: prior.resend_message_id, logId: prior.id };
    }
    if (prior && prior.status === 'pending' && Date.now() - Date.parse(prior.updated_at || '') < 15 * 60_000) {
      return { success: false, duplicate: true, pending: true, logId: prior.id };
    }
    if (prior) {
      const { data, error } = await emailLogClient.from('email_logs').update({
        status: 'pending', error_message: null, updated_at: new Date().toISOString()
      }).eq('id', prior.id).eq('status', prior.status).eq('updated_at', prior.updated_at).select('id').maybeSingle();
      if (error) return { success: false, error: 'Email retry could not be reserved.' };
      if (!data) return { success: false, duplicate: true, pending: true, logId: prior.id };
      durableLog = data;
    } else {
      const { data, error } = await emailLogClient.from('email_logs').insert({
        recipient_email: recipientEmail,
        recipient_user_id: recipientUserId,
        template_type: templateType,
        subject,
        status: 'pending',
        idempotency_key: idempotencyKey,
      }).select('id').single();
      if (error) {
        // A concurrent request can win the unique idempotency reservation.
        const { data: concurrent } = await emailLogClient.from('email_logs')
          .select('id, status, resend_message_id').eq('idempotency_key', idempotencyKey).maybeSingle();
        if (concurrent) return { success: ['sent', 'delivered'].includes(concurrent.status), duplicate: true, pending: concurrent.status === 'pending', messageId: concurrent.resend_message_id, logId: concurrent.id };
        return { success: false, error: 'Email delivery could not be reserved in the notification store.' };
      }
      durableLog = data;
    }
  } else if (idempotencyKey) {
    const prior = await db.query('SELECT * FROM email_logs WHERE idempotency_key = $1 LIMIT 1;', [idempotencyKey]);
    if (prior.rows[0] && prior.rows[0].status === 'failed') {
      const retried = await db.query(`UPDATE email_logs SET status = 'pending', error_message = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *;`, [prior.rows[0].id]);
      retryLog = retried.rows[0] || null;
    } else if (prior.rows[0]) {
      const row = prior.rows[0];
      return { success: ['sent', 'delivered'].includes(row.status), duplicate: true, messageId: row.resend_message_id, logId: row.id };
    }
  }

  // 1. Check suppression list
  const suppression = await isEmailSuppressed(recipientEmail);
  if (suppression !== false) {
    console.warn(`[EmailService] Skipping send to suppressed address: ${recipientEmail}`);
    const failure = {
      campaignId,
      recipientEmail,
      recipientUserId,
      templateType,
      subject,
      status: 'failed',
      errorMessage: suppression === null
        ? 'Suppression lookup failed; delivery was blocked.'
        : 'Recipient email address is on the suppression list.',
      idempotencyKey
    };
    if (retryLog) await db.query(`UPDATE email_logs SET status = 'failed', error_message = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2;`, [failure.errorMessage, retryLog.id]);
    else await recordEmailLog(failure);
    if (durableLog && emailLogClient) await emailLogClient.from('email_logs').update({ status: 'failed', error_message: failure.errorMessage, updated_at: new Date().toISOString() }).eq('id', durableLog.id);
    return { success: false, suppressed: suppression === true, error: failure.errorMessage };
  }

  // 2. Check promotional opt-in if this email is a promotional campaign
  if ((isPromotional || preferenceKey) && recipientUserId) {
    const prefs = await getOrCreateEmailPreferences(recipientUserId, recipientEmail);
    const optedOut = !prefs || (isPromotional && prefs.promotional_opt_in === false) || (preferenceKey && prefs[preferenceKey] === false);
    if (optedOut) {
      console.log(`[EmailService] User ${recipientUserId} is not eligible for this optional email.`);
      const failure = {
        campaignId,
        recipientEmail,
        recipientUserId,
        templateType,
        subject,
        status: 'failed',
        errorMessage: prefs ? 'User preference disabled this email.' : 'Email preference lookup failed; optional delivery was blocked.',
        idempotencyKey
      };
      if (retryLog) await db.query(`UPDATE email_logs SET status = 'failed', error_message = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2;`, [failure.errorMessage, retryLog.id]);
      else await recordEmailLog(failure);
      if (durableLog && emailLogClient) await emailLogClient.from('email_logs').update({ status: 'failed', error_message: failure.errorMessage, updated_at: new Date().toISOString() }).eq('id', durableLog.id);
      return { success: false, optedOut: true, error: 'User unsubscribed from promotions.' };
    }
  }

  // 3. Dispatch through Resend SDK or Test Runner Log
  const client = getResendClient();
  let resendMessageId = null;
  let status = 'pending';
  let errorMsg = null;
  let providerStatusCode = null;
  let log = durableLog ? null : retryLog || await recordEmailLog({ campaignId, recipientEmail, recipientUserId, templateType, subject, status, idempotencyKey });
  if (!log && !durableLog) return { success: false, error: 'Could not reserve email audit record.' };

  if (client && FROM_EMAIL.trim()) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await client.emails.send({
          from: FROM_EMAIL,
          to: recipientEmail,
          subject,
          html,
          text,
          reply_to: replyTo
        }, idempotencyKey ? { idempotencyKey } : undefined);

        if (response.error) throw response.error;
        resendMessageId = response.data?.id || null;
        status = 'sent';
        errorMsg = null;
        break;
      } catch (apiErr) {
        const statusCode = Number(apiErr?.statusCode || apiErr?.status || 0);
        providerStatusCode = statusCode || null;
        const transient = !statusCode || statusCode === 429 || statusCode >= 500;
        errorMsg = apiErr?.message || 'Resend API returned an error.';
        if (!transient || attempt === 2) {
          status = 'failed';
          console.error('[EmailService] Resend dispatch failed:', { statusCode: providerStatusCode, error: errorMsg });
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250 * (2 ** attempt)));
      }
    }
  } else {
    status = 'failed';
    errorMsg = !RESEND_API_KEY
      ? 'Resend API key is not configured on the server.'
      : 'Resend sender address is not configured on the server.';
    console.error(`[EmailService] ${errorMsg}`);
  }

  if (log) await db.query(
    `UPDATE email_logs SET resend_message_id = $1, status = $2, error_message = $3,
      sent_at = $4, updated_at = CURRENT_TIMESTAMP WHERE id = $5;`,
    [resendMessageId, status, errorMsg, status === 'sent' ? new Date().toISOString() : null, log.id]
  );
  if (durableLog && emailLogClient) {
    const { error: persistError } = await emailLogClient.from('email_logs').update({
      resend_message_id: resendMessageId,
      status,
      error_message: errorMsg,
      sent_at: status === 'sent' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq('id', durableLog.id);
    if (persistError) console.error('[EmailService] Supabase delivery status update failed:', persistError.message);
  }
  if (log) log = { ...log, resend_message_id: resendMessageId, status };

  return {
    success: status === 'sent',
    messageId: resendMessageId,
    logId: durableLog?.id || log?.id,
    error: errorMsg,
    code: status !== 'sent'
      ? (!RESEND_API_KEY ? 'RESEND_API_KEY_MISSING' : !FROM_EMAIL.trim() ? 'RESEND_SENDER_MISSING' : providerStatusCode === 401 ? 'RESEND_AUTH_FAILED' : [403, 422].includes(providerStatusCode) ? 'RESEND_SENDER_REJECTED' : 'RESEND_DELIVERY_FAILED')
      : undefined,
    retryable: status !== 'sent' && Boolean(RESEND_API_KEY && FROM_EMAIL.trim()) && (!providerStatusCode || providerStatusCode === 429 || providerStatusCode >= 500)
  };
}

/**
 * Audit log helper
 */
async function recordEmailLog({
  campaignId,
  recipientEmail,
  recipientUserId,
  templateType,
  subject,
  resendMessageId,
  status,
  errorMessage,
  sentAt,
  idempotencyKey
}) {
  try {
    const id = crypto.randomUUID();

    // Check if recipientUserId actually exists in users table to prevent FK violation
    let verifiedUserId = null;
    if (recipientUserId) {
      const uCheck = await db.query(`SELECT 1 FROM users WHERE id = $1 LIMIT 1;`, [recipientUserId]);
      if (uCheck.rows.length > 0) {
        verifiedUserId = recipientUserId;
      }
    }

    const res = await db.query(
      `INSERT INTO email_logs (
        id, campaign_id, recipient_email, recipient_user_id,
        template_type, subject, resend_message_id, status, error_message, sent_at, idempotency_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING *;`,
      [
        id,
        campaignId || null,
        recipientEmail,
        verifiedUserId,
        templateType,
        subject,
        resendMessageId || null,
        status,
        errorMessage || null,
        sentAt || null,
        idempotencyKey || null
      ]
    );
    return res.rows[0];
  } catch (err) {
    console.error('[EmailService] Failed to record email log:', err.message);
    return null;
  }
}

// =============================================================================
// HIGH-LEVEL TRANSACTIONAL WORKFLOW METHODS
// =============================================================================

export async function sendStudentWelcomeEmail({ email, firstName, userId = null }) {
  const tpl = templateWelcomeStudent({ firstName, destinationUrl: `${APP_URL}/dashboard` });
  return sendEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    templateType: 'welcome_student',
    recipientUserId: userId,
    isPromotional: false,
    idempotencyKey: userId ? `welcome:${userId}` : null
  });
}

export async function sendTutorWelcomeEmail({ email, firstName, userId = null }) {
  const tpl = templateWelcomeTutor({ firstName, destinationUrl: `${APP_URL}/tutor-dashboard` });
  return sendEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    templateType: 'welcome_tutor',
    recipientUserId: userId,
    isPromotional: false,
    idempotencyKey: userId ? `welcome:${userId}` : null
  });
}

export async function sendAdminWelcomeEmail({ email, firstName, userId = null }) {
  const tpl = templateWelcomeAdmin({ firstName, destinationUrl: `${APP_URL}/admin` });
  return sendEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    templateType: 'welcome_admin',
    recipientUserId: userId,
    isPromotional: false,
    idempotencyKey: userId ? `welcome:${userId}` : null
  });
}

export async function sendTutorApplicationStatusEmail({ email, applicantName, decision, reason = null, userId = null, applicationId = null }) {
  let tpl;
  let type;
  if (decision === 'approved' || decision === 'approve') {
    tpl = templateTutorApplicationApproved({ applicantName, dashboardUrl: `${APP_URL}/tutor-dashboard` });
    type = 'tutor_application_approved';
  } else if (decision === 'received') {
    tpl = templateTutorApplicationReceived({ applicantName });
    type = 'tutor_application_received';
  } else {
    tpl = templateTutorApplicationRejected({ applicantName, reason });
    type = 'tutor_application_rejected';
  }

  return sendEmail({
    to: email,
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    templateType: type,
    isPromotional: false,
    preferenceKey: 'tutor_updates_opt_in',
    recipientUserId: userId,
    idempotencyKey: applicationId ? `tutor_application:${applicationId}:${type}` : null
  });
}

export async function sendBookingNotifications({
  studentEmail,
  studentName,
  tutorEmail,
  tutorName,
  subject,
  bookingTime = null,
  bookingId = null,
  studentUserId = null,
  tutorUserId = null
}) {
  const results = { student: null, tutor: null };

  if (studentEmail) {
    const sTpl = templateBookingConfirmedStudent({
      studentName,
      tutorName,
      subject,
      bookingTime,
      sessionUrl: `${APP_URL}/messages`
    });
    results.student = await sendEmail({
      to: studentEmail,
      subject: sTpl.subject,
      html: sTpl.html,
      text: sTpl.text,
      templateType: 'booking_confirmed_student',
      recipientUserId: studentUserId,
      preferenceKey: 'payment_notifications_opt_in',
      idempotencyKey: bookingId ? `booking_confirmed_student:${bookingId}` : null
    });
  }

  if (tutorEmail) {
    const tTpl = templateBookingReceivedTutor({
      tutorName,
      studentName,
      subject,
      bookingTime,
      dashboardUrl: `${APP_URL}/tutor-dashboard`
    });
    results.tutor = await sendEmail({
      to: tutorEmail,
      subject: tTpl.subject,
      html: tplToText(tTpl),
      text: tTpl.text,
      templateType: 'booking_received_tutor',
      recipientUserId: tutorUserId,
      preferenceKey: 'booking_notifications_opt_in',
      idempotencyKey: bookingId ? `booking_received_tutor:${bookingId}` : null
    });
  }

  return results;
}

function tplToText(tpl) {
  return tpl.html;
}

// =============================================================================
// AUDIENCE TARGETING & CAMPAIGN DISPATCH
// =============================================================================

export async function resolveCampaignAudience(targetAudience, isPromotional = false, preferenceKey = null) {
  let query = '';
  const params = [];

  switch (targetAudience) {
    case 'students_only':
      query = `SELECT u.id, u.email, u.display_name, p.full_name 
               FROM users u
               LEFT JOIN profiles p ON p.user_id = u.id
               WHERE u.role = 'student' AND u.status = 'active';`;
      break;

    case 'tutors_only':
      query = `SELECT u.id, u.email, u.display_name, p.full_name 
               FROM users u
               LEFT JOIN profiles p ON p.user_id = u.id
               WHERE u.role = 'tutor' AND u.status = 'active';`;
      break;

    case 'admins_only':
      query = `SELECT u.id, u.email, u.display_name, p.full_name 
               FROM users u
               LEFT JOIN profiles p ON p.user_id = u.id
               WHERE u.role IN ('admin', 'ADMIN') AND u.status = 'active';`;
      break;

    case 'all_users':
    default:
      // All active students and tutors. Admins are excluded unless explicitly requested
      query = `SELECT u.id, u.email, u.display_name, p.full_name 
               FROM users u
               LEFT JOIN profiles p ON p.user_id = u.id
               WHERE u.role IN ('student', 'tutor') AND u.status = 'active';`;
      break;
  }

  const res = await db.query(query, params);
  const eligible = [];
  const seenEmails = new Set();

  for (const row of res.rows) {
    const email = (row.email || '').toLowerCase().trim();
    if (!email || seenEmails.has(email)) continue;
    seenEmails.add(email);

    // Filter suppressions
    if (await isEmailSuppressed(email)) continue;

    // Filter promotional opt-outs if promotional
    let preference = null;
    if (isPromotional) {
      preference = await getOrCreateEmailPreferences(row.id, email);
      if (!preference || preference.promotional_opt_in === false) continue;
    } else if (preferenceKey) {
      preference = await getOrCreateEmailPreferences(row.id, email);
      if (!preference || preference[preferenceKey] === false) continue;
    }

    eligible.push({
      userId: row.id,
      email,
      name: row.full_name || row.display_name || email.split('@')[0],
      unsubscribeToken: preference?.unsubscribe_token || null
    });
  }

  return eligible;
}

/**
 * Execute a campaign in safe controlled batches (10 per batch, 500ms delay)
 */
export async function executeCampaign(campaignId) {
  const campRes = await db.query(`SELECT * FROM email_campaigns WHERE id = $1;`, [campaignId]);
  if (campRes.rows.length === 0) throw new Error('Campaign not found.');
  const campaign = campRes.rows[0];

  if (campaign.status === 'completed' || campaign.status === 'sending') {
    return { message: 'Campaign is already processing or completed.' };
  }

  const isPromotional = campaign.campaign_type === 'promotional';
  const preferenceKey = campaign.campaign_type === 'general_announcement' ? 'general_announcements_opt_in' : null;
  const recipients = await resolveCampaignAudience(campaign.target_audience, isPromotional, preferenceKey);

  await db.query(
    `UPDATE email_campaigns 
     SET status = 'sending', total_recipients = $1, started_at = CURRENT_TIMESTAMP
     WHERE id = $2;`,
    [recipients.length, campaignId]
  );

  let sentCount = 0;
  let failedCount = 0;

  // Process in batches
  const batchSize = 10;
  for (let i = 0; i < recipients.length; i += batchSize) {
    const batch = recipients.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (r) => {
        try {
          const unsubUrl = `${APP_URL}/api/email/unsubscribe?token=${encodeURIComponent(r.unsubscribeToken || '')}`;
          const tpl = templateCampaignAnnouncement({
            title: campaign.subject,
            bodyHtml: campaign.content_html,
            campaignType: campaign.campaign_type,
            unsubscribeUrl: isPromotional ? unsubUrl : null,
            recipientEmail: r.email
          });

          const result = await sendEmail({
            to: r.email,
            subject: campaign.subject,
            html: tpl.html,
            templateType: `campaign_${campaign.campaign_type}`,
            campaignId,
            recipientUserId: r.userId,
            isPromotional,
            preferenceKey,
            idempotencyKey: `campaign:${campaignId}:${r.userId}`
          });

          if (result.success) sentCount++;
          else failedCount++;
        } catch (err) {
          failedCount++;
        }
      })
    );

    // Rate limit buffer between batches
    if (i + batchSize < recipients.length) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  await db.query(
    `UPDATE email_campaigns 
     SET status = 'completed', sent_count = $1, failed_count = $2, completed_at = CURRENT_TIMESTAMP
     WHERE id = $3;`,
    [sentCount, failedCount, campaignId]
  );

  return { success: true, total: recipients.length, sent: sentCount, failed: failedCount };
}

// =============================================================================
// WEBHOOK EVENT PROCESSOR
// =============================================================================

export async function processResendWebhook(payload) {
  if (!payload || !payload.type) {
    throw new Error('Invalid webhook payload structure.');
  }

  const eventType = payload.type; // email.sent, email.delivered, email.bounced, email.complained
  const data = payload.data || {};
  const messageId = data.email_id || data.id;
  const recipient = (data.to && data.to[0]) ? data.to[0].toLowerCase().trim() : null;

  console.log(`[EmailService] Processing webhook event: ${eventType} for message: ${messageId}`);

  const eventStatuses = {
    'email.sent': 'sent',
    'email.delivered': 'delivered',
    'email.delivery_delayed': 'delayed',
    'email.bounced': 'bounced',
    'email.complained': 'complaint',
    'email.failed': 'failed'
  };
  const newStatus = eventStatuses[eventType];
  if (!newStatus) return { received: true, event: eventType, ignored: true };

  const durableClient = getEmailLogClient();
  let duplicateEvent = false;
  if (payload.id && durableClient) {
    const { error: eventError } = await durableClient.from('email_webhook_events').insert({
      event_id: payload.id,
      resend_message_id: messageId || null,
      event_type: eventType,
    });
    if (eventError?.code === '23505') duplicateEvent = true;
    if (eventError) throw new Error('Could not persist Resend webhook event.');
  }

  if (payload.id) {
    const eventInsert = await db.query(
      `INSERT INTO email_webhook_events (event_id, resend_message_id, event_type)
       VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING RETURNING event_id;`,
      [payload.id, messageId || null, eventType]
    );
    if (!eventInsert.rows[0]) duplicateEvent = true;
  }

  let updatedCampaignId = null;
  if (messageId) {
    const logRes = await db.query(
      `SELECT id, campaign_id, status, events_timeline FROM email_logs WHERE resend_message_id = $1 LIMIT 1;`,
      [messageId]
    );
    const logRow = logRes.rows[0];
    if (logRow) {
      let timeline = logRow.events_timeline;
      if (typeof timeline === 'string') {
        try { timeline = JSON.parse(timeline); } catch { timeline = []; }
      }
      if (!Array.isArray(timeline)) timeline = [];
      if (!payload.id || !timeline.some((item) => item.eventId === payload.id)) {
        timeline.push({ eventId: payload.id || null, type: eventType, receivedAt: new Date().toISOString() });
      }
      const terminalStatuses = ['delivered', 'bounced', 'complaint', 'failed'];
      const isTerminal = terminalStatuses.includes(logRow.status);
      const changedStatus = !isTerminal && logRow.status !== newStatus;
      const updateRes = await db.query(
        `UPDATE email_logs SET
           status = CASE WHEN status IN ('delivered', 'bounced', 'complaint', 'failed') THEN status ELSE $1 END,
           delivered_at = CASE WHEN $1 = 'delivered' THEN COALESCE(delivered_at, CURRENT_TIMESTAMP) ELSE delivered_at END,
           events_timeline = $2,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $3 RETURNING campaign_id;`,
        [newStatus, JSON.stringify(timeline), logRow.id]
      );
      if (changedStatus) updatedCampaignId = updateRes.rows[0]?.campaign_id || null;
    }

    if (durableClient) {
      const { data: durableRow, error: durableLookupError } = await durableClient.from('email_logs')
        .select('id, status, events_timeline').eq('resend_message_id', messageId).maybeSingle();
      if (durableLookupError) throw new Error('Could not read durable Resend email status.');
      if (durableRow) {
        const timeline = Array.isArray(durableRow.events_timeline) ? durableRow.events_timeline : [];
        const durableTimeline = payload.id && timeline.some((item) => item.eventId === payload.id)
          ? timeline
          : [...timeline, { eventId: payload.id || null, type: eventType, receivedAt: new Date().toISOString() }];
        const terminalStatuses = ['delivered', 'bounced', 'complaint', 'failed'];
        const status = terminalStatuses.includes(durableRow.status) ? durableRow.status : newStatus;
        const { error: durableUpdateError } = await durableClient.from('email_logs').update({
          status,
          delivered_at: status === 'delivered' ? new Date().toISOString() : undefined,
          events_timeline: durableTimeline,
          updated_at: new Date().toISOString(),
        }).eq('id', durableRow.id);
        if (durableUpdateError) throw new Error('Could not update durable Resend email status.');
      }
    }
  }

  if (updatedCampaignId) {
    const metricByStatus = {
      delivered: 'delivered_count',
      bounced: 'bounced_count',
      complaint: 'complaint_count',
      failed: 'failed_count'
    };
    const metric = metricByStatus[newStatus];
    if (metric) {
      await db.query(`UPDATE email_campaigns SET ${metric} = ${metric} + 1 WHERE id = $1;`, [updatedCampaignId]);
    }
  }

  // Handle suppression automatically on bounce or complaint
  if ((newStatus === 'bounced' || newStatus === 'complaint') && recipient) {
    await db.query(
      `INSERT INTO email_suppressions (id, email, reason, details)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING;`,
      [
        crypto.randomUUID(),
        recipient,
        newStatus === 'bounced' ? 'bounce' : 'complaint',
        `Provider reported ${eventType} event.`
      ]
    );
  }

  return { received: true, event: eventType, ...(duplicateEvent ? { duplicate: true } : {}) };
}
