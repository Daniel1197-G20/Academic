import React, { useEffect, useState } from 'react';
import { ArrowLeft, Calendar, Clock, Video, Monitor, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';
import { startTutorPayment } from '../../services/tutorPayments';
import { api } from '../../services/api/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';
import { SubscriptionQuotaPanel } from '../../components/billing/SubscriptionQuotaPanel';
import { CardSkeleton } from '../../components/ui';
import { useBilling } from '../../context/BillingContext';

const statusText = {
  pending: 'Pending Confirmation',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  completed: 'Completed',
};

function countdown(date, now) {
  const distance = new Date(date).getTime() - now;
  if (!Number.isFinite(distance) || distance <= 0) return null;
  const days = Math.floor(distance / 86_400_000);
  const hours = Math.floor((distance % 86_400_000) / 3_600_000);
  const minutes = Math.floor((distance % 3_600_000) / 60_000);
  return days ? `In ${days}d ${hours}h` : hours ? `In ${hours}h ${minutes}m` : `In ${Math.max(1, minutes)}m`;
}

export function StudentBookingsPage({ onNavigate, showToast }) {
  const { refetchBilling } = useBilling();
  const [bookings, setBookings] = useState([]);
  const [tutors, setTutors] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [cancellingId, setCancellingId] = useState(null);
  const [checkoutId, setCheckoutId] = useState(null);

  useEffect(() => {
    let mounted = true;

    async function loadBookings(showLoading = false) {
      if (showLoading && mounted) setLoading(true);
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error('Sign in to view your bookings.');
        let { data, error: queryError } = await supabase.from('tutor_bookings')
          .select('id, subject, slot_time, scheduled_at, session_started_at, session_duration_hours, status, payment_status, mode, tutor_id, session_price_kobo, currency, created_at')
          .eq('student_id', user.id).order('created_at', { ascending: false }).limit(50);
        if (queryError) {
          const fallback = await supabase.from('tutor_bookings')
            .select('id, subject, slot_time, status, payment_status, mode, tutor_id, session_price_kobo, currency, created_at')
            .eq('student_id', user.id).order('created_at', { ascending: false }).limit(50);
          data = fallback.data;
          queryError = fallback.error;
        }
        if (queryError) throw queryError;

        const ids = [...new Set((data || []).map((booking) => booking.tutor_id).filter(Boolean))];
        let tutorMap = {};
        if (ids.length) {
          const { data: rows, error: profileError } = await supabase.from('profiles')
            .select('id, full_name, avatar_url').in('id', ids);
          if (profileError) throw profileError;
          tutorMap = Object.fromEntries((rows || []).map((row) => [row.id, row]));
        }
        if (mounted) {
          setBookings(data || []);
          setTutors(tutorMap);
          setError('');
        }
      } catch (err) {
        if (mounted && showLoading) setError(err.message || 'Could not load your bookings.');
      } finally {
        if (mounted && showLoading) setLoading(false);
      }
    }

    const unsubscribeBooking = syncEngine.subscribe(SYNC_EVENTS.BOOKING_UPDATED, () => {
      loadBookings();
      refetchBilling();
    });
    const unsubscribeRecovery = syncEngine.subscribe('recovery', () => loadBookings());
    const channel = supabase
      .channel('student-bookings-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tutor_bookings' },
        () => loadBookings()
      )
      .subscribe();
    loadBookings(true);
    const clock = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      mounted = false;
      window.clearInterval(clock);
      unsubscribeBooking();
      unsubscribeRecovery();
      supabase.removeChannel(channel);
    };
  }, [refetchBilling]);

  const cancelBooking = async (booking) => {
    if (!window.confirm('Cancel this tutor booking? The tutor will be notified.')) return;
    setCancellingId(booking.id);
    try {
      const { error: cancelError } = await supabase.rpc('student_cancel_tutor_booking', { p_booking_id: booking.id });
      if (cancelError) throw cancelError;
      setBookings((current) => current.map((item) => item.id === booking.id ? { ...item, status: 'cancelled' } : item));
      showToast?.({ type: 'success', title: 'Booking cancelled', message: 'The tutor has been notified.' });
    } catch (err) {
      showToast?.({ type: 'error', title: 'Could not cancel booking', message: err.message });
    } finally {
      setCancellingId(null);
    }
  };

  const payForBooking = async (bookingId) => {
    setCheckoutId(bookingId);
    try {
      const result = await startTutorPayment(bookingId);
      if (!result?.authorizationUrl) throw new Error(result?.error || 'Unable to start payment.');
      window.location.assign(result.authorizationUrl);
    } catch (err) {
      showToast?.({ type: 'error', title: 'Payment unavailable', message: err.message });
      setCheckoutId(null);
    }
  };

  const joinSession = async (booking) => {
    try {
      const result = await api.getOrCreateStreamConversation({ bookingId: booking.id });
      onNavigate(`messages?channel_id=${encodeURIComponent(result.channelId)}&channel_type=${encodeURIComponent(result.channelType || 'messaging')}`);
    } catch (err) {
      showToast?.({ type: 'error', title: 'Could not open session', message: err.message || 'Please try again.' });
    }
  };

  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5 dark:border-white/10">
        <div>
          <button type="button" onClick={() => onNavigate('dashboard')} className="mb-3 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-muted hover:bg-ink/5 dark:hover:bg-white/5"><ArrowLeft className="h-4 w-4" />Dashboard</button>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-academic dark:text-[#9FD0B5]">Tutor sessions</p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-ink dark:text-white">My Bookings</h1>
          <p className="mt-1 text-sm text-muted dark:text-white/60">Check tutor responses, session times, and countdowns.</p>
        </div>
        <button type="button" onClick={() => onNavigate('tutors')} className="min-h-11 rounded-xl bg-academic px-4 text-sm font-bold text-white hover:bg-academic-700">Find a tutor</button>
      </header>

      <SubscriptionQuotaPanel featureCode="TUTOR_BOOKING" title="Monthly tutor booking allowance" compact />

      {loading ? (
        <div className="space-y-3" aria-label="Loading bookings..." role="status">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      )
        : error ? <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">{error}</div>
          : bookings.length === 0 ? <div className="rounded-2xl border border-dashed border-border p-10 text-center dark:border-white/15"><Calendar className="mx-auto h-8 w-8 text-academic" /><p className="mt-3 font-semibold text-ink dark:text-white">No tutor bookings yet</p><p className="mt-1 text-sm text-muted">Your booking requests and confirmed sessions will appear here.</p></div>
            : <div className="space-y-3">{bookings.map((booking) => {
              const sessionAt = booking.scheduled_at || booking.slot_time;
              const time = new Date(sessionAt);
              const isFuture = Number.isFinite(time.getTime()) && time.getTime() > now;
              const isCancellable = ['pending', 'confirmed'].includes(booking.status)
                && !['paid', 'refunded', 'reversed'].includes(booking.payment_status);
              const canPay = booking.status === 'confirmed'
                && !['paid', 'pending', 'refunded', 'reversed'].includes(booking.payment_status);
              const canJoin = booking.status === 'confirmed' && booking.payment_status === 'paid'
                && !!booking.session_started_at && Number.isFinite(time.getTime()) && time.getTime() <= now;
              const displayStatus = booking.status === 'confirmed' && booking.session_started_at && time.getTime() <= now
                ? 'Session starting'
                : booking.status === 'confirmed' && canPay
                  ? 'Confirmed / Awaiting Payment'
                  : statusText[booking.status] || booking.status;
              const paymentLabel = booking.payment_status === 'paid' ? 'Paid'
                : booking.payment_status === 'pending' ? 'Payment processing'
                  : booking.payment_status === 'failed' ? 'Payment failed'
                    : 'Awaiting payment';
              const VenueIcon = booking.mode === 'physical' ? Monitor : Video;
              const price = Number.isFinite(Number(booking.session_price_kobo)) ? `₦${(Number(booking.session_price_kobo) / 100).toLocaleString()}` : null;
              return <article key={booking.id} className="rounded-2xl border border-border bg-white/70 p-4 shadow-sm dark:border-white/10 dark:bg-white/5 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-academic-100 text-academic dark:bg-white/10 dark:text-[#B9E4CB]"><VenueIcon className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold text-ink dark:text-white">{booking.subject || 'Tutoring'} session</h2><span className="rounded-full bg-academic/10 px-2.5 py-1 text-[11px] font-bold text-academic dark:text-[#9FD0B5]">{displayStatus}</span></div>
                    <p className="mt-1 text-sm text-muted dark:text-white/60">Tutor: {tutors[booking.tutor_id]?.full_name || 'Tutor'}</p>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted dark:text-white/60">
                      <span className="inline-flex items-center gap-1.5"><Calendar className="h-3.5 w-3.5" />{Number.isFinite(time.getTime()) ? time.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : booking.slot_time}</span>
                      {isFuture && <span className="inline-flex items-center gap-1.5 font-semibold text-academic dark:text-[#9FD0B5]"><Clock className="h-3.5 w-3.5" />{countdown(sessionAt, now)}</span>}
                      <span>{booking.session_duration_hours || 1}h session</span>
                      {price && <span>{price} total</span>}
                      {booking.status === 'confirmed' && <span className={booking.payment_status === 'paid' ? 'font-semibold text-academic' : 'font-semibold text-amber-700 dark:text-amber-300'}>{paymentLabel}</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {canPay && <button type="button" disabled={checkoutId === booking.id || cancellingId === booking.id} onClick={() => payForBooking(booking.id)} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-academic px-3 text-xs font-bold text-white hover:bg-academic-700 disabled:opacity-50">{checkoutId === booking.id ? 'Opening Paystack…' : 'Pay Now'}</button>}
                    {canJoin && <button type="button" onClick={() => joinSession(booking)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-academic px-3 text-xs font-bold text-white hover:bg-academic-700"><Video className="h-4 w-4" />Join session</button>}
                    {isCancellable && <button type="button" disabled={cancellingId === booking.id || checkoutId === booking.id} onClick={() => cancelBooking(booking)} className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-red-200 px-3 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30"><XCircle className="h-4 w-4" />{cancellingId === booking.id ? 'Cancelling…' : 'Cancel Booking'}</button>}
                  </div>
                </div>
              </article>;
            })}</div>}
    </main>
  );
}
