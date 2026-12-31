import { createClient } from 'npm:@supabase/supabase-js@2';
import { withSentry } from '../_shared/sentry.ts';
import { StreamChat } from 'npm:stream-chat@9.54.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-signature, x-webhook-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

const fail = (message: string, status = 400, code?: string) =>
  json({ error: message, ...(code ? { code } : {}) }, status);

function createAdminClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
  const key = secretKeys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Supabase function credentials are not configured.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function createStreamClient() {
  const key = Deno.env.get('STREAM_API_KEY');
  const secret = Deno.env.get('STREAM_API_SECRET');
  if (!key || !secret) return null;
  return { key, client: StreamChat.getInstance(key, secret) };
}

async function getUser(request: Request, admin: ReturnType<typeof createAdminClient>) {
  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.replace(/^Bearer\s+/i, '');
  if (!token || token === authorization) return null;
  const { data, error } = await admin.auth.getUser(token);
  return error ? null : data.user;
}

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : 'Stream request failed.';
  console.error('[stream] Request failed:', message);
  return fail('Stream communication could not be completed. Please try again.', 502, 'STREAM_REQUEST_FAILED');
}

Deno.serve(withSentry('stream', async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return fail('Method not allowed.', 405);

  try {
    const stream = createStreamClient();
    if (!stream) return fail('Stream communication service is not configured.', 503, 'STREAM_NOT_CONFIGURED');
    const admin = createAdminClient();

    // Stream sends Chat and Video events to this endpoint. Verify the raw
    // request body before parsing it; browser calls continue through Supabase
    // authentication below.
    const signature = request.headers.get('x-signature');
    if (signature) {
      const rawBody = await request.text();
      let event: any;
      try {
        event = stream.client.verifyAndParseWebhook(rawBody, signature);
      } catch {
        return fail('Invalid Stream webhook signature.', 401, 'INVALID_WEBHOOK_SIGNATURE');
      }

      if (event.type === 'message.new') {
        const message = event.message || {};
        const messageId = String(message.id || '');
        const senderId = String(message.user?.id || event.user?.id || '');
        const channelId = String(event.channel_id || event.channel?.id || String(event.cid || '').split(':').slice(1).join(':'));
        const channelType = String(event.channel_type || String(event.cid || '').split(':')[0] || 'messaging');
        if (!messageId || !senderId || !channelId) return json({ success: true, ignored: true });

        const members = Array.isArray(event.members) ? event.members : [];
        let recipientIds = [...new Set(members
          .map((member: any) => String(member.user_id || member.user?.id || ''))
          .filter((id: string) => id && id !== senderId))];
        if (!recipientIds.length) return json({ success: true, ignored: true });

        const { data: settings, error: settingsError } = await admin.from('user_settings')
          .select('user_id, muted_notification_channel_ids').in('user_id', recipientIds);
        if (settingsError) throw settingsError;
        const mutedForChannel = new Set((settings || [])
          .filter((setting: any) => Array.isArray(setting.muted_notification_channel_ids) && setting.muted_notification_channel_ids.includes(channelId))
          .map((setting: any) => String(setting.user_id)));
        recipientIds = recipientIds.filter((id) => !mutedForChannel.has(id));
        if (!recipientIds.length) return json({ success: true, ignored: true, muted: true });

        const { data: sender } = await admin.from('profiles')
          .select('full_name').eq('id', senderId).maybeSingle();
        const senderName = String(sender?.full_name || message.user?.name || 'Someone').slice(0, 80);
        const rawText = typeof message.text === 'string' ? message.text : '';
        const preview = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
          || (Array.isArray(message.attachments) && message.attachments.length ? 'Sent an attachment' : 'Sent you a message');
        const path = `/messages?channel_id=${encodeURIComponent(channelId)}&channel_type=${encodeURIComponent(channelType)}`;
        const results = await Promise.all(recipientIds.map((recipientId) => admin.rpc('create_notification', {
          p_user_id: recipientId,
          p_event_key: `message:${messageId}`,
          p_category: 'message',
          p_title: `New message from ${senderName}`,
          p_message: preview,
          p_action_path: path,
        })));
        if (results.some((result) => result.error)) throw new Error('Could not persist Stream message notification.');
        return json({ success: true, created: recipientIds.length });
      }

      if (event.type === 'call.ring_settled' && ['missed_all', 'mixed'].includes(event.outcome)) {
        const targets = event.targets && typeof event.targets === 'object' ? event.targets : {};
        const missedIds = Object.entries(targets)
          .filter(([, value]: [string, any]) => String(value?.state || '').toLowerCase() === 'missed')
          .map(([id]) => id);
        if (missedIds.length) {
          const callerId = String(event.initiated_by || '');
          const { data: caller } = callerId
            ? await admin.from('profiles').select('full_name').eq('id', callerId).maybeSingle()
            : { data: null };
          const callerName = String(caller?.full_name || 'A Sabihub user').slice(0, 80);
          const callId = String(event.call_cid || '').split(':').slice(1).join(':');
          const callType = String(event.call_cid || '').split(':')[0];
          const results = await Promise.all(missedIds.map((recipientId) => admin.rpc('create_notification', {
            p_user_id: recipientId,
            p_event_key: `call:missed:${String(event.ring_id || event.session_id || callId)}:${recipientId}`,
            p_category: 'call',
            p_title: 'Missed call',
            p_message: `You missed a ${callType.includes('video') ? 'video' : 'voice'} call from ${callerName}.`,
            p_action_path: `/calls?call_id=${encodeURIComponent(callId)}`,
          })));
          if (results.some((result) => result.error)) throw new Error('Could not persist Stream missed-call notification.');
        }
        return json({ success: true, created: missedIds.length });
      }

      return json({ success: true, ignored: true });
    }

    const user = await getUser(request, admin);
    if (!user) return fail('Authentication required. Please provide a valid session token.', 401, 'AUTH_REQUIRED');

    const body = await request.json().catch(() => ({}));
    const action = body?.action || 'token';

    if (action === 'classroom') {
      const studentIds = [...new Set(Array.isArray(body.studentIds)
        ? body.studentIds.map((value: unknown) => String(value || '').trim()).filter(Boolean)
        : [])];
      if (studentIds.length < 2 || studentIds.length > 8 || studentIds.includes(user.id)) {
        return fail('Select between two and eight distinct booked students.', 400, 'INVALID_CLASS_MEMBERS');
      }
      const { data: bookings, error: bookingError } = await admin.from('tutor_bookings')
        .select('id, student_id, tutor_id, subject, status, payment_status')
        .eq('tutor_id', user.id).in('student_id', studentIds)
        .eq('status', 'confirmed').eq('payment_status', 'paid');
      if (bookingError) throw bookingError;
      const bookingByStudent = new Map<string, any>();
      for (const booking of bookings || []) if (!bookingByStudent.has(booking.student_id)) bookingByStudent.set(booking.student_id, booking);
      if (studentIds.some((studentId) => !bookingByStudent.has(studentId))) {
        return fail('Every group class participant must have a paid, confirmed booking with this tutor.', 403, 'BOOKING_REQUIRED');
      }
      const selectedBookings = studentIds.map((studentId) => bookingByStudent.get(studentId));
      const bookingIds = selectedBookings.map((booking) => String(booking.id)).sort();
      const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bookingIds.join(':')));
      const hash = Array.from(new Uint8Array(hashBuffer), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 24);
      const channelId = `class_${hash}`;
      const memberIds = [user.id, ...studentIds];
      const { data: profiles } = await admin.from('profiles').select('id, full_name, avatar_url').in('id', memberIds);
      const profileById = new Map((profiles || []).map((profile: any) => [profile.id, profile]));
      await stream.client.upsertUsers(memberIds.map((id: string) => {
        const profile = profileById.get(id) as any;
        return { id, name: profile?.full_name || 'Sabihub participant', ...(profile?.avatar_url ? { image: profile.avatar_url } : {}) };
      }));
      const channel = stream.client.channel('messaging', channelId, {
        members: memberIds,
        created_by_id: user.id,
        name: selectedBookings.every((booking: any) => booking.subject === selectedBookings[0].subject)
          ? `Class: ${selectedBookings[0].subject}` : 'Sabihub Group Class',
        classroom: true,
        classroom_booking_ids: bookingIds,
      });
      await channel.create();
      return json({ success: true, channelId, channelType: 'messaging', members: memberIds, bookingIds });
    }

    if (action === 'token') {
      const { data: profile } = await admin.from('profiles')
        .select('full_name, avatar_url').eq('id', user.id).maybeSingle();
      const streamUserId = user.id;
      const token = stream.client.createToken(streamUserId);

      if (profile?.full_name || profile?.avatar_url) {
        try {
          await stream.client.upsertUser({
            id: streamUserId,
            ...(profile.full_name ? { name: profile.full_name } : {}),
            ...(profile.avatar_url ? { image: profile.avatar_url } : {}),
          });
        } catch (error) {
          console.warn('[stream] Non-fatal profile sync failure:', error instanceof Error ? error.message : 'unknown error');
        }
      }

      return json({ success: true, token, apiKey: stream.key, userId: streamUserId });
    }

    if (action === 'conversation') {
      const targetUserId = body.recipientId || body.tutorId || body.userId;
      let participantA = user.id;
      let participantB = targetUserId;
      let subject = body.subject || null;
      const bookingId = body.bookingId || null;

      if (bookingId) {
        const { data: booking, error } = await admin.from('tutor_bookings')
          .select('id, student_id, tutor_id, subject, status, payment_status')
          .eq('id', bookingId).maybeSingle();
        if (error) throw error;
        if (booking) {
          if (booking.student_id !== user.id && booking.tutor_id !== user.id) {
            return fail('You are not an authorized participant for this booking.', 403, 'FORBIDDEN_BOOKING_PARTICIPANT');
          }
          const normalizedStatus = String(booking.status || '').toLowerCase();
          if (['cancelled', 'rejected', 'declined'].includes(normalizedStatus)) {
            return fail('This booking is no longer active.', 403, 'BOOKING_NOT_ACTIVE');
          }
          if (String(booking.payment_status || '').toLowerCase() !== 'paid') {
            return fail('Payment is required before accessing this booking conversation.', 403, 'BOOKING_PAYMENT_REQUIRED');
          }
          participantA = booking.student_id;
          participantB = booking.tutor_id;
          subject = booking.subject;
        } else {
          return fail('Booking was not found.', 404, 'BOOKING_NOT_FOUND');
        }
      } else {
        if (!targetUserId) {
          return fail('recipientId or tutorId is required to start a conversation.', 400, 'MISSING_TUTOR_ID');
        }
        const { data: recipient, error } = await admin.from('profiles')
          .select('id, is_public').eq('id', targetUserId).maybeSingle();
        if (error) throw error;
        if (!recipient || recipient.is_public !== true) {
          return fail('Recipient not found or unavailable for new conversations.', 404, 'RECIPIENT_NOT_AVAILABLE');
        }
      }

      if (!participantB) return fail('recipientId or tutorId is required to start a conversation.', 400, 'MISSING_TUTOR_ID');
      if (participantA === participantB) return fail('Cannot start a conversation with yourself.', 400, 'SELF_CONVERSATION_DISALLOWED');

      const members = [...new Set([participantA, participantB])];
      const { data: profiles, error: profileError } = await admin.from('profiles')
        .select('id, full_name, avatar_url').in('id', members);
      if (profileError) throw profileError;

      const profileById = new Map((profiles || []).map((profile: any) => [profile.id, profile]));
      const usersToUpsert = members.map((id) => {
        const profile = profileById.get(id);
        return {
          id,
          name: profile?.full_name || 'Sabihub User',
          ...(profile?.avatar_url ? { image: profile.avatar_url } : {}),
        };
      });
      await stream.client.upsertUsers(usersToUpsert);

      const channelId = bookingId
        ? `booking_${String(bookingId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50)}`
        : `dm_${await pairHash(members)}`;
      const channel = stream.client.channel('messaging', channelId, {
        members,
        created_by_id: user.id,
        ...(bookingId ? { booking_id: bookingId } : {}),
        ...(subject ? { subject } : {}),
        name: body.channelName || (subject ? `Subject: ${subject}` : 'Direct Conversation'),
      });
      await channel.create();

      return json({ success: true, channelId, channelType: 'messaging', members });
    }

    return fail('Unsupported Stream action.', 400, 'INVALID_ACTION');
  } catch (error) {
    return errorResponse(error);
  }
}));

async function pairHash(members: string[]) {
  const sorted = [...members].sort();
  const bytes = new TextEncoder().encode(`${sorted[0]}:${sorted[1]}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 24);
}
