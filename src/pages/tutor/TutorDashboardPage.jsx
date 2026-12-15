/**
 * TutorDashboardPage
 *
 * Authoritative workspace for approved Studora tutors (role === 'tutor').
 *
 * Displays:
 *  - Authoritative metrics starting at genuine zero for new tutors:
 *    • Total students (0)
 *    • Total bookings (0)
 *    • Pending bookings (0)
 *    • Accepted bookings (0)
 *    • Completed sessions (0)
 *    • Average rating ("No rating yet")
 *    • Total reviews (0)
 *    • Total earnings (₦0)
 *  - Booking management (requests, accept/reject, student details, notes)
 *  - Session management (upcoming, completed, cancelled, Stream meeting link)
 *  - Tutor pricing management (view published price, update price)
 *  - Genuine student ratings and reviews display
 *  - Earnings & withdrawal management
 *  - Verified public marketplace identity
 *
 * Security:
 *  - Only reads the tutor's own profile and bookings (id = userProfile.id).
 *  - Zero fabricated data or artificial demonstration values.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../../services/api/client';
import {
  Award,
  BookOpen,
  Users,
  Video,
  Calendar,
  MessageSquare,
  ShieldCheck,
  Compass,
  Clock,
  Star,
  ArrowRight,
  Loader2,
  AlertCircle,
  RefreshCw,
  DollarSign,
  Building2,
  CheckCircle2,
  XCircle,
  ChevronRight,
  PhoneCall,
  UserCheck,
  Plus,
  Trash2
} from 'lucide-react';
import { Button, Badge, Avatar } from '../../components/ui';
import { supabase } from '../../lib/supabase/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';
import { EarningsSection } from './EarningsSection';
import { PayoutSetupSection } from './PayoutSetupSection';
import { validateAvailabilityRange } from '../../lib/tutor/availability';
import { getStreamVideoClient } from '../../lib/stream/client';
import {
  clearStoredTutorCallId,
  getStoredTutorCallId,
  getTutorSessionCall,
  setTutorSessionCall,
  storeTutorCallId,
} from '../../lib/stream/sessionCallStore';

// ── Helpers ───────────────────────────────────────────────────────────────────

function StatCard({ label, value, sub, icon: Icon, accent = 'academic' }) {
  const accentMap = {
    academic: 'bg-academic-50 border-academic-200 text-academic',
    gold: 'bg-gold-50 border-gold-200 text-gold-700',
    navy: 'bg-navy-50 border-navy-200 text-navy-700',
    muted: 'bg-canvas border-border text-muted',
  };
  return (
    <div className="bg-white dark:bg-navy-800 border border-border dark:border-gray-800 rounded-card p-5 shadow-tactile-surface flex flex-col justify-between gap-3">
      <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${accentMap[accent]}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <p className="text-2xl font-extrabold text-ink dark:text-white font-mono tracking-tight">{value}</p>
        <p className="text-xs font-semibold text-ink dark:text-gray-200 mt-0.5">{label}</p>
        {sub && <p className="text-[11px] text-muted dark:text-gray-400 mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

function SectionHeader({ title, subtitle, action }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
      <div>
        <h2 className="text-base font-bold text-ink dark:text-white">{title}</h2>
        {subtitle && <p className="text-xs text-muted dark:text-gray-400 mt-0.5">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

const AVAILABILITY_CONTROL = 'min-h-11 w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-ink outline-none focus:border-academic focus:ring-2 focus:ring-academic/15 dark:border-white/10 dark:bg-navy-900 dark:text-white';
const WEEK_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ── Main Page ─────────────────────────────────────────────────────────────────

export function TutorDashboardPage({ userProfile, onNavigate, showToast }) {
  const [tutorProfile, setTutorProfile] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [studentProfiles, setStudentProfiles] = useState({});
  const [reviews, setReviews] = useState([]);
  const [reviewerProfiles, setReviewerProfiles] = useState({});
  const [sessions, setSessions] = useState([]);
  const [availability, setAvailability] = useState([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(true);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityFormError, setAvailabilityFormError] = useState('');
  const [availabilityDay, setAvailabilityDay] = useState('1');
  const [availabilityStart, setAvailabilityStart] = useState('16:00');
  const [availabilityEnd, setAvailabilityEnd] = useState('18:00');
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const [savingAvailabilityId, setSavingAvailabilityId] = useState(null);
  const [bookingFilter, setBookingFilter] = useState('all'); // 'all' | 'pending' | 'confirmed' | 'completed' | 'cancelled'
  const [respondingBookingId, setRespondingBookingId] = useState(null);
  const [outgoingSessionCall, setOutgoingSessionCall] = useState(null);
  const [endedSessionCallBookingId, setEndedSessionCallBookingId] = useState(null);
  const startingSessionCallIds = useRef(new Set());

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const tutorId = userProfile?.id;
  const handleSessionCallEnded = useCallback(({ bookingId, connected }) => {
    if (bookingId && connected) setEndedSessionCallBookingId(bookingId);
    setOutgoingSessionCall(null);
  }, []);

  const fetchAvailability = useCallback(async () => {
    if (!tutorId) return;
    setAvailabilityLoading(true);
    try {
      const { data, error: queryError } = await supabase.from('tutor_availability')
        .select('id, day_of_week, start_time, end_time, is_active')
        .eq('tutor_id', tutorId)
        .order('day_of_week')
        .order('start_time');
      if (queryError) throw queryError;
      setAvailability(data || []);
      setAvailabilityError('');
    } catch (err) {
      setAvailabilityError(err.message || 'Could not load your availability.');
    } finally {
      setAvailabilityLoading(false);
    }
  }, [tutorId]);

  useEffect(() => { fetchAvailability(); }, [fetchAvailability]);

  const handleAddAvailability = async (event) => {
    event.preventDefault();
    if (availabilityLoading || availabilityError) return;
    const day = Number(availabilityDay);
    const validationError = validateAvailabilityRange(availability, day, availabilityStart, availabilityEnd);
    if (validationError) {
      setAvailabilityFormError(validationError);
      return;
    }
    setAvailabilitySaving(true);
    setAvailabilityFormError('');
    try {
      const { data, error: insertError } = await supabase.from('tutor_availability').insert({
        id: crypto.randomUUID(),
        tutor_id: tutorId,
        day_of_week: day,
        start_time: availabilityStart,
        end_time: availabilityEnd,
        is_active: true
      }).select('id, day_of_week, start_time, end_time, is_active').single();
      if (insertError) throw insertError;
      setAvailability((rows) => [...rows, data].sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time)));
      setAvailabilityFormError('');
      showToast?.({ type: 'success', title: 'Availability added', message: 'Students can now request sessions during these hours.' });
    } catch (err) {
      setAvailabilityFormError(err.message || 'Could not save this availability.');
    } finally {
      setAvailabilitySaving(false);
    }
  };

  const handleAvailabilityActive = async (row) => {
    setSavingAvailabilityId(row.id);
    try {
      const { data, error: updateError } = await supabase.from('tutor_availability')
        .update({ is_active: !row.is_active })
        .eq('id', row.id)
        .eq('tutor_id', tutorId)
        .select('id')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!data) throw new Error('Availability entry not found. Refresh and try again.');
      setAvailability((rows) => rows.map((item) => item.id === row.id ? { ...item, is_active: !row.is_active } : item));
      setAvailabilityFormError('');
    } catch (err) {
      setAvailabilityFormError(err.message || 'Could not update this availability.');
    } finally {
      setSavingAvailabilityId(null);
    }
  };

  const handleRemoveAvailability = async (row) => {
    setSavingAvailabilityId(row.id);
    try {
      const { data, error: deleteError } = await supabase.from('tutor_availability')
        .delete()
        .eq('id', row.id)
        .eq('tutor_id', tutorId)
        .select('id')
        .maybeSingle();
      if (deleteError) throw deleteError;
      if (!data) throw new Error('Availability entry not found. Refresh and try again.');
      setAvailability((rows) => rows.filter((item) => item.id !== row.id));
      setAvailabilityFormError('');
    } catch (err) {
      setAvailabilityFormError(err.message || 'Could not remove this availability.');
    } finally {
      setSavingAvailabilityId(null);
    }
  };

  const fetchTutorData = useCallback(async ({ background = false } = {}) => {
    if (!tutorId) return;
    if (!background) {
      setLoading(true);
      setError(null);
    }
    try {
      // 1. Fetch own tutor profile — id is the user's UUID
      let { data: profileData, error: profErr } = await supabase
        .from('tutor_profiles')
        .select(`
          id,
          title,
          bio,
          teaching_approach,
          rating,
          review_count,
          is_verified,
          is_active,
          is_visible,
          academic_level,
          institution,
          department,
          hourly_rate,
          session_price_kobo,
          session_price_2h_kobo,
          session_price_3h_kobo,
          approved_at
        `)
        .eq('id', tutorId)
        .maybeSingle();

      if (profErr && /session_price_[23]h_kobo/.test(profErr.message)) {
        const fallback = await supabase.from('tutor_profiles')
          .select('id, title, bio, teaching_approach, rating, review_count, is_verified, is_active, is_visible, academic_level, institution, department, hourly_rate, session_price_kobo, approved_at')
          .eq('id', tutorId)
          .maybeSingle();
        profileData = fallback.data;
        profErr = fallback.error;
      }
      if (profErr) throw new Error(profErr.message);
      setTutorProfile(profileData || null);

      // 2. Fetch approved subjects
      const { data: subjectRows } = await supabase
        .from('tutor_subjects')
        .select(`
          proficiency_level,
          subjects!inner (
            id,
            name,
            code,
            category
          )
        `)
        .eq('tutor_id', tutorId);

      setSubjects(
        (subjectRows || []).map((r) => ({
          name: r.subjects.name,
          code: r.subjects.code,
          category: r.subjects.category,
          proficiency: r.proficiency_level,
        }))
      );

      // 3. Fetch real bookings belonging to this tutor
      let { data: bookingRows, error: bErr } = await supabase
        .from('tutor_bookings')
        .select('id, student_id, tutor_id, subject, slot_time, scheduled_at, session_duration_hours, status, notes, created_at, updated_at, mode, session_started_at, session_completed_at, session_price_kobo, currency, payment_reference, payment_status')
        .eq('tutor_id', tutorId)
        .order('created_at', { ascending: false });

      let lifecycleFieldsUnavailable = false;
      if (bErr) {
        console.warn('Retrying tutor bookings without optional session lifecycle fields:', bErr.message);
        const fallback = await supabase
          .from('tutor_bookings')
          .select('id, student_id, tutor_id, subject, slot_time, status, notes, created_at, updated_at, mode, session_price_kobo, currency, payment_reference, payment_status')
          .eq('tutor_id', tutorId)
          .order('created_at', { ascending: false });
        bookingRows = fallback.data;
        bErr = fallback.error;
        lifecycleFieldsUnavailable = !bErr;
      }
      if (bErr) throw new Error(`Could not load booking requests: ${bErr.message}`);
      const bList = bookingRows || [];
      setBookings(lifecycleFieldsUnavailable
        ? bList.map((booking) => ({ ...booking, lifecycleFieldsUnavailable: true }))
        : bList);

      // Fetch student profiles for these bookings
      if (bList.length > 0) {
        const studentIds = [...new Set(bList.map((b) => b.student_id).filter(Boolean))];
        if (studentIds.length > 0) {
          const { data: profs } = await supabase
            .from('profiles')
            .select('id, full_name, avatar_url, institution, department')
            .in('id', studentIds);

          const pMap = {};
          (profs || []).forEach((p) => { pMap[p.id] = p; });
          setStudentProfiles(pMap);
        }
      }

      // 4. Fetch real reviews for this tutor
      const { data: revRows, error: rErr } = await supabase
        .from('tutor_reviews')
        .select('id, student_id, booking_id, rating, comment, is_published, created_at')
        .eq('tutor_id', tutorId)
        .eq('is_published', true)
        .order('created_at', { ascending: false });

      if (rErr) console.warn('Notice loading reviews:', rErr.message);
      const rList = revRows || [];
      setReviews(rList);

      // Fetch reviewer profiles
      if (rList.length > 0) {
        const reviewerIds = [...new Set(rList.map((r) => r.student_id).filter(Boolean))];
        if (reviewerIds.length > 0) {
          const { data: rProfs } = await supabase
            .from('profiles')
            .select('id, full_name, avatar_url')
            .in('id', reviewerIds);

          const rpMap = {};
          (rProfs || []).forEach((p) => { rpMap[p.id] = p; });
          setReviewerProfiles(rpMap);
        }
      }

      // 5. Fetch tutoring sessions
      const { data: sessRows } = await supabase
        .from('tutoring_sessions')
        .select('*')
        .eq('tutor_id', tutorId)
        .order('created_at', { ascending: false });

      setSessions(sessRows || []);

    } catch (err) {
      if (!background) setError(err.message);
    } finally {
      if (!background) setLoading(false);
    }
  }, [tutorId]);

  useEffect(() => {
    fetchTutorData();
    const onCallEnded = (event) => handleSessionCallEnded(event.detail || {});
    const onSessionStarted = () => fetchTutorData({ background: true });
    window.addEventListener('studora:session-call-ended', onCallEnded);
    window.addEventListener('studora:booking-session-started', onSessionStarted);

    // Subscribe to tutor updates across devices
    const unsub = syncEngine.subscribe(SYNC_EVENTS.TUTOR_DATA_UPDATED, () => {
      fetchTutorData({ background: true });
    });
    const unsubRecovery = syncEngine.subscribe('recovery', () => fetchTutorData({ background: true }));

    return () => {
      unsub();
      unsubRecovery();
      window.removeEventListener('studora:session-call-ended', onCallEnded);
      window.removeEventListener('studora:booking-session-started', onSessionStarted);
    };
  }, [fetchTutorData, handleSessionCallEnded, tutorId]);

  // Handle Accept / Reject booking
  const handleBookingResponse = async (bookingId, action) => {
    setRespondingBookingId(bookingId);
    try {
      const { error: rpcErr } = await supabase.rpc('tutor_respond_booking', {
        p_booking_id: bookingId,
        p_action: action,
      });
      if (rpcErr) throw new Error(rpcErr.message);

      showToast?.({
        type: 'success',
        title: action === 'accept' ? 'Booking Confirmed' : 'Booking Declined',
        message: action === 'accept'
          ? 'You have accepted the booking request.'
          : 'You have declined the booking request.',
      });

      // Refresh list
      await fetchTutorData({ background: true });
    } catch (err) {
      showToast?.({
        type: 'error',
        title: 'Action Failed',
        message: err.message,
      });
    } finally {
      setRespondingBookingId(null);
    }
  };

  // Handle Mark Session Completed
  const handleCompleteBooking = async (bookingId) => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const jwt = sessionData?.session?.access_token;

      // Call authoritative backend endpoint
      const res = await fetch('/api/tutors/booking/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({ bookingId }),
      });

      const resData = await res.json();
      if (!res.ok) {
        throw new Error(resData.error || 'Failed to complete booking session.');
      }

      showToast?.({
        type: 'success',
        title: 'Session Completed',
        message: 'The tutoring session has been marked as completed.',
      });
      fetchTutorData({ background: true });
    } catch (err) {
      showToast?.({
        type: 'error',
        title: 'Completion Failed',
        message: err.message,
      });
    }
  };

  const handleStartBooking = async (bookingId) => {
    const existingCall = getTutorSessionCall();
    if (existingCall?.ownerId === tutorId && existingCall.bookingId === bookingId) {
      setOutgoingSessionCall(existingCall.call);
      window.dispatchEvent(new CustomEvent('studora:restore-call'));
      return;
    }
    if (startingSessionCallIds.current.has(bookingId)) return;
    startingSessionCallIds.current.add(bookingId);
    setRespondingBookingId(bookingId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in again.');
      const response = await fetch('/api/tutors/booking/validate-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ bookingId })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to start session.');
      const booking = bookings.find((item) => item.id === bookingId);
      if (!booking?.student_id) throw new Error('The booked student could not be found.');
      const student = studentProfiles[booking?.student_id];
      const client = await getStreamVideoClient({
        id: tutorId,
        name: userProfile?.full_name || 'Tutor',
        image: userProfile?.avatar_url || '',
      });
      if (!client) throw new Error('Could not connect to Stream Video.');
      let call;
      let callId = getStoredTutorCallId(bookingId);
      if (callId) {
        const existing = client.call('default', callId);
        try {
          await existing.get();
        } catch (error) {
          setTutorSessionCall({ call: existing, ownerId: tutorId, bookingId, student, subject: booking.subject, phase: 'failed', error: error.message || 'Could not restore the existing Stream call.' });
          throw new Error(`Could not restore the existing Stream call: ${error.message || 'Please retry.'}`);
        }
        const ringSession = existing.state.session;
        const alreadyResolved = ringSession?.rejected_by?.[booking.student_id] || ringSession?.missed_by?.[booking.student_id];
        if (ringSession?.ended_at || existing.state.endedAt || alreadyResolved) {
          clearStoredTutorCallId(bookingId, callId);
          callId = null;
        } else {
          call = existing;
          const hasStudentAccepted = Boolean(ringSession?.accepted_by?.[booking.student_id] || ringSession?.participants?.some((participant) => participant.user_id === booking.student_id));
          setTutorSessionCall({
            call,
            ownerId: tutorId,
            bookingId,
            student,
            subject: booking.subject,
            phase: hasStudentAccepted ? 'connecting' : 'ringing',
          });
          if (hasStudentAccepted) {
            try {
              await existing.join();
            } catch (error) {
              setTutorSessionCall({ call, ownerId: tutorId, bookingId, student, subject: booking.subject, phase: 'failed', error: error.message || 'Stream could not reconnect to the session.' });
              throw error;
            }
          } else {
            // `get()` restores state but does not install Stream's ringing event
            // handlers. Re-enable ringing on this same call ID so acceptance
            // is reconciled and the creator auto-joins through the SDK.
            await existing.get({ ring: true });
            if (getTutorSessionCall()?.cancelRequested) {
              await existing.leave({ reject: true, reason: 'cancel' });
              clearTutorSessionCall(existing.id);
              clearStoredTutorCallId(bookingId, existing.id);
              return;
            }
          }
        }
      }
      if (!call) {
        callId = `tutor-session-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
          .replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
        call = client.call('default', callId);
        storeTutorCallId(bookingId, callId);
        const sessionCall = { call, ownerId: tutorId, bookingId, student, subject: booking.subject, phase: 'initiating' };
        setTutorSessionCall(sessionCall);
        try {
          await call.getOrCreate({
            ring: true,
            video: true,
            data: {
              members: [{ user_id: tutorId, role: 'call_member' }, { user_id: booking.student_id, role: 'call_member' }],
              custom: { bookingId, bookingSubject: booking.subject, callType: 'video', startedBy: tutorId },
            },
          });
          if (getTutorSessionCall()?.cancelRequested) {
            await call.leave({ reject: true, reason: 'cancel' });
            clearTutorSessionCall(call.id);
            clearStoredTutorCallId(bookingId, call.id);
            return;
          }
          setTutorSessionCall({ ...sessionCall, phase: 'ringing' });
        } catch (error) {
          setTutorSessionCall({ ...sessionCall, phase: 'failed', error: error.message || 'Stream could not start the call.' });
          throw error;
        }
      }
      setOutgoingSessionCall(call);
      if (!getTutorSessionCall()) setTutorSessionCall({ call, ownerId: tutorId, bookingId, student, subject: booking.subject, phase: 'ringing' });
      showToast?.({ type: 'success', title: 'Calling student', message: 'The student is being notified in Studora.' });
      await fetchTutorData({ background: true });
    } catch (err) {
      const pendingCall = getTutorSessionCall();
      if (pendingCall?.bookingId === bookingId && pendingCall.cancelRequested) {
        try { await pendingCall.call.leave({ reject: true, reason: 'cancel' }); }
        catch (cancelError) { console.warn('[TutorDashboard] Call cancellation cleanup warning:', cancelError); }
        clearTutorSessionCall(pendingCall.call.id);
        clearStoredTutorCallId(bookingId, pendingCall.call.id);
        setOutgoingSessionCall(null);
        return;
      }
      showToast?.({ type: 'error', title: 'Session could not start', message: err.message });
      void fetchTutorData({ background: true });
    } finally {
      startingSessionCallIds.current.delete(bookingId);
      setRespondingBookingId(null);
    }
  };

  const openBookingChat = async (booking) => {
    try {
      const result = await api.getOrCreateStreamConversation({ bookingId: booking.id });
      onNavigate(`messages?channel_id=${encodeURIComponent(result.channelId)}&channel_type=${encodeURIComponent(result.channelType || 'messaging')}`);
    } catch (err) {
      showToast?.({ type: 'error', title: 'Could not open booking chat', message: err.message || 'Please try again.' });
    }
  };

  const tutorFirstName = userProfile?.full_name?.split(' ')[0] || 'Tutor';
  const [sessionClock, setSessionClock] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setSessionClock(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // ── Compute Genuine Zero-Based Metrics ─────────────────────────────────────
  const totalBookings = bookings.length;
  const pendingBookings = bookings.filter((b) => b.status === 'pending').length;
  const acceptedBookings = bookings.filter((b) => b.status === 'confirmed').length;
  const completedSessions = bookings.filter((b) => b.status === 'completed').length;
  
  // Distinct students who have booked this tutor
  const distinctStudents = new Set(bookings.map((b) => b.student_id).filter(Boolean)).size;

  // Genuine ratings calculation
  const totalReviews = reviews.length;
  const avgRating = totalReviews > 0
    ? (reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / totalReviews).toFixed(1)
    : null;

  // Session price display
  const sessionPriceFormatted = tutorProfile?.session_price_kobo && tutorProfile.session_price_kobo > 0
    ? `₦${(Number(tutorProfile.session_price_kobo) / 100).toLocaleString()}`
    : 'Not Set';

  const isProfileActive = tutorProfile?.is_active && tutorProfile?.is_verified;

  const filteredBookings = bookings.filter((b) => {
    if (bookingFilter === 'all') return true;
    return b.status === bookingFilter;
  });

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <Loader2 className="w-8 h-8 text-academic animate-spin" />
        <p className="text-sm text-muted">Loading your tutor workspace…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-md mx-auto bg-white dark:bg-navy-800 border border-danger-100 rounded-card p-6 text-center space-y-3 shadow-tactile-surface">
        <AlertCircle className="w-8 h-8 text-danger mx-auto" />
        <p className="text-sm font-semibold text-ink dark:text-white">Could not load tutor workspace</p>
        <p className="text-xs text-muted dark:text-gray-400">{error}</p>
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={fetchTutorData}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <>
    <div className="max-w-6xl space-y-8 pb-20 md:pb-8">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4 border-b border-border dark:border-gray-800 pb-5">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-academic-100 dark:bg-academic/20 border border-academic-200 dark:border-academic/30 flex items-center justify-center text-academic shrink-0 shadow-tactile-surface">
            <Award className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 mb-0.5 flex-wrap">
              <Badge variant="academic">Tutor Workspace</Badge>
              {isProfileActive && (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-academic-50 dark:bg-academic/20 border border-academic-200 dark:border-academic/30 text-academic">
                  <ShieldCheck className="w-3 h-3" /> Active Tutor
                </span>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-ink dark:text-white tracking-tight">
              Welcome back, {tutorFirstName}.
            </h1>
            <p className="text-xs sm:text-sm text-muted dark:text-gray-400 mt-0.5">
              Your Studora tutor workspace — manage session pricing, student bookings, ratings, and genuine earnings.
            </p>
          </div>
        </div>

        <div className="w-full sm:w-auto shrink-0 flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onNavigate('messages')}
            icon={MessageSquare}
            className="flex-1 sm:flex-none justify-center"
          >
            Messages & Chat
          </Button>
          <Button
            variant="academic"
            size="sm"
            onClick={() => onNavigate('tutors')}
            icon={Compass}
            className="flex-1 sm:flex-none justify-center shadow-tactile-btn"
          >
            View Marketplace
          </Button>
        </div>
      </div>

      {/* ── 4. Authoritative Overview Metrics (Zero Activity Initial State) ── */}
      <div>
        <SectionHeader
          title="Tutor Overview"
          subtitle="Real, verified statistics based on actual student tutoring records"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <StatCard
            label="Total Students"
            value={distinctStudents}
            sub={distinctStudents === 0 ? "You haven't taught any students yet" : `${distinctStudents} distinct student${distinctStudents === 1 ? '' : 's'}`}
            icon={Users}
            accent="academic"
          />
          <StatCard
            label="Total Bookings"
            value={totalBookings}
            sub={`${pendingBookings} pending • ${acceptedBookings} accepted`}
            icon={Calendar}
            accent="academic"
          />
          <StatCard
            label="Completed Sessions"
            value={completedSessions}
            sub={completedSessions === 0 ? "You haven't completed any sessions yet." : `${completedSessions} verified completed`}
            icon={CheckCircle2}
            accent="academic"
          />
          <StatCard
            label="Average Rating"
            value={avgRating ? `${avgRating}★` : 'No rating yet'}
            sub={totalReviews === 0 ? 'Your first student review will appear here.' : `From ${totalReviews} verified review${totalReviews === 1 ? '' : 's'}`}
            icon={Star}
            accent="gold"
          />
        </div>
      </div>

      {/* ── Tutor weekly availability ── */}
      <section className="rounded-card border border-border bg-white p-5 shadow-tactile-surface dark:border-gray-800 dark:bg-navy-800 sm:p-6">
        <SectionHeader
          title="Weekly Availability"
          subtitle="Set the days and times students can request. Times are in West Africa Time (WAT)."
        />
        {availabilityError && <div role="alert" className="mb-4 flex flex-col gap-2 rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-red-200 sm:flex-row sm:items-center sm:justify-between"><span>{availabilityError}</span><Button type="button" variant="secondary" size="sm" disabled={availabilityLoading} onClick={fetchAvailability}>Retry</Button></div>}
        {availabilityFormError && <p role="alert" className="mb-4 rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-red-200">{availabilityFormError}</p>}
        <form onSubmit={handleAddAvailability} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_auto]">
          <label className="block text-xs font-semibold text-ink dark:text-white">
            Day
            <select value={availabilityDay} onChange={(event) => setAvailabilityDay(event.target.value)} className={`${AVAILABILITY_CONTROL} mt-1.5`}>
              {WEEK_DAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}
            </select>
          </label>
          <label className="block text-xs font-semibold text-ink dark:text-white">
            Start time
            <input type="time" required value={availabilityStart} onChange={(event) => setAvailabilityStart(event.target.value)} className={`${AVAILABILITY_CONTROL} mt-1.5`} />
          </label>
          <label className="block text-xs font-semibold text-ink dark:text-white">
            End time
            <input type="time" required value={availabilityEnd} onChange={(event) => setAvailabilityEnd(event.target.value)} className={`${AVAILABILITY_CONTROL} mt-1.5`} />
          </label>
          <Button type="submit" variant="academic" loading={availabilitySaving} disabled={availabilitySaving || availabilityLoading || Boolean(availabilityError) || !tutorId} icon={Plus} className="min-h-11 justify-center">
            Add hours
          </Button>
        </form>

        {availabilityLoading ? (
          <p role="status" className="mt-5 flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading your hours…</p>
        ) : availability.length === 0 ? (
          <p className="mt-5 rounded-xl bg-canvas px-4 py-3 text-sm text-muted dark:bg-white/[0.04] dark:text-white/60">No hours published yet. Add a day and time range so students can book you.</p>
        ) : (
          <ul className="mt-5 divide-y divide-border rounded-xl border border-border dark:divide-white/10 dark:border-white/10">
            {availability.map((row) => (
              <li key={row.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <span className={`h-2.5 w-2.5 rounded-full ${row.is_active ? 'bg-emerald-500' : 'bg-gray-400'}`} aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-ink dark:text-white">{WEEK_DAYS[Number(row.day_of_week)]}</p>
                    <p className="text-xs text-muted dark:text-gray-400">{String(row.start_time).slice(0, 5)}–{String(row.end_time).slice(0, 5)} · {row.is_active ? 'Published' : 'Paused'}</p>
                  </div>
                </div>
                <div className="flex gap-2 sm:justify-end">
                  <Button type="button" variant="secondary" size="sm" disabled={savingAvailabilityId === row.id} onClick={() => handleAvailabilityActive(row)}>
                    {row.is_active ? 'Pause' : 'Publish'}
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={savingAvailabilityId === row.id} icon={Trash2} onClick={() => handleRemoveAvailability(row)}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── 6. Booking Management ── */}
      <div>
        <SectionHeader
          title="Student Bookings"
          subtitle="Manage incoming session requests and scheduled lessons"
          action={
            <div className="flex items-center gap-1 bg-canvas dark:bg-navy-900 border border-border dark:border-gray-800 p-1 rounded-xl text-xs overflow-x-auto max-w-full scrollbar-none">
              {['all', 'pending', 'confirmed', 'completed', 'cancelled'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setBookingFilter(tab)}
                  className={`px-2.5 py-1 rounded-lg font-semibold capitalize whitespace-nowrap transition-all ${
                    bookingFilter === tab
                      ? 'bg-academic text-white shadow-sm'
                      : 'text-muted dark:text-gray-400 hover:text-ink dark:hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          }
        />

        {filteredBookings.length === 0 ? (
          <div className="bg-white dark:bg-navy-800 border border-border dark:border-gray-800 rounded-card p-10 text-center space-y-3">
            <Calendar className="w-10 h-10 text-muted mx-auto opacity-50" />
            <h3 className="text-sm font-bold text-ink dark:text-white">
              {bookingFilter === 'all'
                ? "You haven't received your first booking yet."
                : `No ${bookingFilter} bookings found.`}
            </h3>
            <p className="text-xs text-muted dark:text-gray-400 max-w-sm mx-auto">
              When students find you in the Tutor Marketplace and request a session, their booking requests will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredBookings.map((b) => {
              const student = studentProfiles[b.student_id];
              const isActioning = respondingBookingId === b.id;

              const statusBadgeVariants = {
                pending: 'academic',
                confirmed: 'success',
                completed: 'default',
                cancelled: 'danger',
              };

              return (
                <div
                  key={b.id}
                  className="bg-white dark:bg-navy-800 border border-border dark:border-gray-800 rounded-card p-5 shadow-tactile-surface flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <Avatar
                      name={student?.full_name || 'Student'}
                      src={student?.avatar_url}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="font-bold text-sm text-ink dark:text-white">
                          {student?.full_name || 'Student'}
                        </span>
                        <Badge variant={statusBadgeVariants[b.status] || 'default'}>
                          {b.status}
                        </Badge>
                        <span className="text-[11px] font-mono text-muted dark:text-gray-400">
                          ID: {b.id.slice(0, 10)}…
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted dark:text-gray-400">
                        <span className="font-semibold text-ink dark:text-gray-200">
                          Subject: {b.subject}
                        </span>
                        <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" />{b.scheduled_at ? new Date(b.scheduled_at).toLocaleDateString([], { dateStyle: 'medium' }) : b.slot_time}</span>
                        <span className="flex items-center gap-1 font-mono"><Clock className="w-3.5 h-3.5" />{b.scheduled_at ? new Date(b.scheduled_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Time unavailable'}</span>
                        <span>Duration: {b.session_duration_hours || 1} hour{(b.session_duration_hours || 1) > 1 ? 's' : ''}</span>
                        <span>Call: {b.session_started_at ? 'Initiated' : b.status === 'confirmed' ? 'Scheduled' : 'Not started'}</span>
                        {student?.institution && (
                          <span>{student.institution}</span>
                        )}
                      </div>

                      {b.notes && (
                        <p className="text-xs text-muted dark:text-gray-400 mt-2 bg-canvas dark:bg-navy-900 p-2 rounded-btn border border-border/60 dark:border-gray-800/60 leading-relaxed">
                          <strong className="text-ink dark:text-gray-200">Student note:</strong> {b.notes}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Actions depending on booking status */}
                  <div className="shrink-0 flex items-center gap-2 pt-3 md:pt-0 border-t md:border-t-0 border-border dark:border-gray-800 w-full md:w-auto justify-end">
                    {b.status === 'pending' && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isActioning}
                          onClick={() => handleBookingResponse(b.id, 'reject')}
                          className="flex-1 md:flex-none justify-center text-danger hover:bg-danger-50 dark:hover:bg-danger/20"
                        >
                          Reject
                        </Button>
                        <Button
                          variant="academic"
                          size="sm"
                          disabled={isActioning}
                          icon={isActioning ? Loader2 : CheckCircle2}
                          onClick={() => handleBookingResponse(b.id, 'accept')}
                          className="flex-1 md:flex-none justify-center"
                        >
                          Accept Booking
                        </Button>
                      </>
                    )}

                    {b.status === 'confirmed' && (
                      <>
                        {b.payment_status !== 'paid' && (
                          <span className="rounded-full bg-warning-50 px-2.5 py-1.5 text-[11px] font-semibold text-warning-800 dark:bg-amber-500/10 dark:text-amber-200">
                            Awaiting student payment
                          </span>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={MessageSquare}
                          onClick={() => openBookingChat(b)}
                          className="flex-1 md:flex-none justify-center"
                        >
                          Chat
                        </Button>
                        {b.payment_status === 'paid' && !b.lifecycleFieldsUnavailable && (
                          <Button variant="academic" size="sm" icon={isActioning ? Loader2 : Video}
                            onClick={() => handleStartBooking(b.id)} className="flex-1 md:flex-none justify-center"
                            disabled={isActioning || outgoingSessionCall?.state?.custom?.bookingId === b.id || !b.scheduled_at || new Date(b.scheduled_at).getTime() > sessionClock}>
                            {isActioning ? 'Connecting…' : !b.scheduled_at || new Date(b.scheduled_at).getTime() > sessionClock ? 'Session not started yet' : b.session_started_at ? 'Reopen Call' : 'Start Session'}
                          </Button>
                        )}
                        {b.payment_status === 'paid' && !b.lifecycleFieldsUnavailable && b.session_started_at && endedSessionCallBookingId === b.id && (
                          <Button variant="academic" size="sm" disabled={isActioning} icon={isActioning ? Loader2 : CheckCircle2}
                            onClick={() => handleCompleteBooking(b.id)} className="flex-1 md:flex-none justify-center">
                            Complete Session
                          </Button>
                        )}
                      </>
                    )}

                    {b.status === 'completed' && (
                      <span className="text-xs font-semibold text-academic flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" /> Completed
                      </span>
                    )}

                    {b.status === 'cancelled' && (
                      <span className="text-xs font-semibold text-muted flex items-center gap-1">
                        <XCircle className="w-4 h-4" /> Cancelled
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── 5. Pricing & Payout Setup ── */}
      <div>
        <SectionHeader
          title="Tutor Pricing & Payouts"
          subtitle="Configure your published session fee and bank account"
        />
        <PayoutSetupSection
          tutorProfile={tutorProfile}
          userProfile={userProfile}
          showToast={showToast}
          onProfileUpdated={fetchTutorData}
        />
      </div>

      {/* ── 8. Genuine Student Ratings & Reviews ── */}
      <div>
        <SectionHeader
          title="Student Reviews & Feedback"
          subtitle="Genuine ratings submitted by students who completed tutoring sessions with you"
        />
        {reviews.length === 0 ? (
          <div className="bg-white dark:bg-navy-800 border border-border dark:border-gray-800 rounded-card p-8 text-center space-y-2">
            <Star className="w-8 h-8 text-gold-400 mx-auto opacity-50" />
            <h3 className="text-sm font-bold text-ink dark:text-white">
              Your first student review will appear here.
            </h3>
            <p className="text-xs text-muted dark:text-gray-400 max-w-sm mx-auto">
              Reviews can only be submitted by verified students following a successfully completed tutoring session.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {reviews.map((r) => {
              const reviewer = reviewerProfiles[r.student_id];
              return (
                <div
                  key={r.id}
                  className="bg-white dark:bg-navy-800 border border-border dark:border-gray-800 rounded-card p-5 shadow-tactile-surface space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <Avatar
                        name={reviewer?.full_name || 'Student'}
                        src={reviewer?.avatar_url}
                        size="sm"
                      />
                      <div>
                        <p className="text-xs font-bold text-ink dark:text-white">
                          {reviewer?.full_name || 'Verified Student'}
                        </p>
                        <p className="text-[10px] text-muted dark:text-gray-400">
                          {new Date(r.created_at).toLocaleDateString('en-GB', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-xs font-bold text-gold-600 bg-gold-50 dark:bg-gold-500/20 px-2 py-0.5 rounded-full border border-gold-200 dark:border-gold-500/30">
                      <Star className="w-3.5 h-3.5 fill-gold-400 text-gold-500" />
                      <span>{r.rating}.0</span>
                    </div>
                  </div>
                  {r.comment && (
                    <p className="text-xs text-ink dark:text-gray-300 leading-relaxed italic">
                      "{r.comment}"
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── 9. Earnings & Withdrawals ── */}
      <div>
        <SectionHeader
          title="Earnings & Withdrawals"
          subtitle="Track your tutor balance and request Paystack transfers"
        />
        <EarningsSection userProfile={userProfile} showToast={showToast} />
      </div>

      {/* ── Tutor Profile Details ── */}
      <div>
        <SectionHeader title="Public Profile" subtitle="Your public marketplace presence seen by students" />
        <div className="bg-white dark:bg-navy-800 border border-border dark:border-gray-800 rounded-card p-6 shadow-tactile-raised">
          <div className="flex flex-col sm:flex-row items-start gap-5">
            <div className="relative shrink-0">
              <Avatar
                name={userProfile?.full_name || 'Tutor'}
                src={userProfile?.avatar_url}
                size="xl"
              />
              {isProfileActive && (
                <div
                  className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-academic border-2 border-white flex items-center justify-center"
                  title="Verified Studora Tutor"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-white" />
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-3">
              <div>
                <h3 className="text-lg font-bold text-ink dark:text-white">
                  {userProfile?.full_name || 'Studora Tutor'}
                </h3>
                <p className="text-xs text-muted dark:text-gray-400 mt-0.5">
                  {tutorProfile?.title || 'Verified Studora Tutor'}
                </p>
              </div>

              {tutorProfile?.bio && (
                <p className="text-xs text-muted dark:text-gray-400 leading-relaxed line-clamp-3">
                  {tutorProfile.bio}
                </p>
              )}

              {/* Approved Subjects */}
              {subjects.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {subjects.map((s) => (
                    <span
                      key={s.name}
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-academic-50 dark:bg-academic/20 border border-academic-200 dark:border-academic/30 text-academic"
                    >
                      {s.name}
                    </span>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-border dark:border-gray-800 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] font-mono text-muted dark:text-gray-400">
                {tutorProfile?.institution && (
                  <div>
                    <span className="text-muted dark:text-gray-400">Institution</span>
                    <p className="text-ink dark:text-white font-medium truncate">{tutorProfile.institution}</p>
                  </div>
                )}
                {tutorProfile?.academic_level && (
                  <div>
                    <span className="text-muted dark:text-gray-400">Level</span>
                    <p className="text-ink dark:text-white font-medium">{tutorProfile.academic_level}</p>
                  </div>
                )}
                <div>
                  <span className="text-muted dark:text-gray-400">Session Rate</span>
                  <p className="text-ink dark:text-white font-medium font-mono">{sessionPriceFormatted}</p>
                </div>
                {tutorProfile?.approved_at && (
                  <div>
                    <span className="text-muted dark:text-gray-400">Approved</span>
                    <p className="text-ink dark:text-white font-medium">
                      {new Date(tutorProfile.approved_at).toLocaleDateString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>
    </>
  );
}
