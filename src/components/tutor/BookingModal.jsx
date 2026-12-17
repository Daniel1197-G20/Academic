import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  Check,
  Clock3,
  Loader2,
  MapPin,
  ShieldCheck,
  Star,
  Video,
  WalletCards
} from 'lucide-react';
import { Avatar, Button, Modal } from '../ui';
import { useBilling } from '../../context/BillingContext';
import { supabase } from '../../lib/supabase/client';
import {
  availabilityDayForDate,
  isSessionWithinAvailability,
  tutorLocalDateTimeToIso,
  TUTOR_AVAILABILITY_TIME_ZONE
} from '../../lib/tutor/availability';

const CONTROL = 'min-h-12 w-full rounded-xl border border-border bg-white px-3.5 py-3 text-base text-ink outline-none transition focus:border-[#176B4D] focus:ring-2 focus:ring-[#176B4D]/15 dark:border-white/10 dark:bg-[#0B1C15] dark:text-white';

const timeValue = (value = '') => String(value).slice(0, 5);
const todayLocal = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TUTOR_AVAILABILITY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const dateLabel = (value) => value
  ? new Date(`${value}T12:00:00Z`).toLocaleDateString('en-NG', { timeZone: TUTOR_AVAILABILITY_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  : 'Choose a date';
const timeLabel = (value) => value
  ? new Date(tutorLocalDateTimeToIso('2000-01-01', value) || `2000-01-01T${value}:00Z`).toLocaleTimeString('en-NG', { timeZone: TUTOR_AVAILABILITY_TIME_ZONE, hour: 'numeric', minute: '2-digit' })
  : 'Choose a start time';

function getInitials(name = '') {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'T';
}

export function BookingModal({ tutor, isOpen, onClose, onPaymentInitialized, onNavigate, showToast }) {
  const { getLimit, getUsage, loading: billingLoading, refetchBilling } = useBilling();
  const tutorId = tutor?.tutorId || tutor?.id;
  const [subject, setSubject] = useState('');
  const [slotDate, setSlotDate] = useState('');
  const [slotTime, setSlotTime] = useState('');
  const [durationHours, setDurationHours] = useState(1);
  const [mode, setMode] = useState('virtual');
  const [notes, setNotes] = useState('');
  const [availability, setAvailability] = useState([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [createdBooking, setCreatedBooking] = useState(null);
  const [closing, setClosing] = useState(false);
  const [bookingQuotaLoading, setBookingQuotaLoading] = useState(false);
  const closeTimer = useRef(null);
  const requestId = useRef(0);
  const bookingFormId = useId();
  const bookingLimit = getLimit('TUTOR_BOOKING');
  const bookingUsage = getUsage('TUTOR_BOOKING');
  const bookingQuotaReached = bookingLimit != null && bookingUsage >= bookingLimit;

  useEffect(() => {
    if (!isOpen) return undefined;
    let current = true;
    setBookingQuotaLoading(true);
    refetchBilling().finally(() => { if (current) setBookingQuotaLoading(false); });
    return () => { current = false; };
  }, [isOpen, refetchBilling]);

  useEffect(() => {
    if (!isOpen || !tutorId) return undefined;
    const currentRequest = ++requestId.current;
    setSubject(tutor?.subjectNames?.[0] || '');
    setSlotDate('');
    setSlotTime('');
    setDurationHours(1);
    setMode('virtual');
    setNotes('');
    setError('');
    setCreatedBooking(null);
    setClosing(false);
    clearTimeout(closeTimer.current);
    setAvailability([]);
    setAvailabilityError('');
    setAvailabilityLoading(true);

    supabase.from('tutor_availability')
      .select('day_of_week, start_time, end_time')
      .eq('tutor_id', tutorId)
      .eq('is_active', true)
      .order('day_of_week')
      .then(({ data, error: queryError }) => {
        if (currentRequest !== requestId.current) return;
        if (queryError) setAvailabilityError('Weekly hours could not be loaded. Please try again later.');
        else setAvailability(data || []);
      })
      .catch(() => {
        if (currentRequest === requestId.current) setAvailabilityError('Weekly hours could not be loaded. Please try again later.');
      })
      .finally(() => {
        if (currentRequest === requestId.current) setAvailabilityLoading(false);
      });

    return () => { requestId.current += 1; };
  }, [isOpen, tutorId]);

  const rangesForDate = useMemo(() => {
    const day = availabilityDayForDate(slotDate);
    return availability.filter(item => Number(item.day_of_week) === day);
  }, [availability, slotDate]);

  const timeIsAvailable = useMemo(() => {
    if (!slotDate || !slotTime || availabilityLoading) return true;
    return isSessionWithinAvailability(availability, slotDate, slotTime, durationHours);
  }, [availability, availabilityLoading, durationHours, slotDate, slotTime]);

  const availableSessionLengths = [1, 2, 3].filter((hours) => {
    const amount = Number(tutor?.sessionPricesKobo?.[hours] ?? (hours === 1 ? tutor?.sessionPriceKobo : null));
    return Number.isSafeInteger(amount) && amount > 0;
  });
  const payableAmountKobo = Number(tutor?.sessionPricesKobo?.[durationHours] ?? (durationHours === 1 ? tutor?.sessionPriceKobo : null));
  const hasPrice = Number.isSafeInteger(payableAmountKobo) && payableAmountKobo > 0;
  const priceLabel = hasPrice
    ? (payableAmountKobo / 100).toLocaleString('en-NG', { style: 'currency', currency: 'NGN' })
    : 'Price unavailable';
  const reviewCount = Number(tutor?.reviewCount) || 0;
  const rating = Number(tutor?.rating);

  const handleClose = () => {
    if (loading || closing) return;
    setClosing(true);
    closeTimer.current = setTimeout(() => onClose?.(), 180);
  };

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    if (bookingQuotaReached) return setError('You have used this month’s tutor booking allowance. It resets on the 1st.');
    if (!hasPrice) return setError('This tutor has not listed a session price yet.');
    if (!availableSessionLengths.includes(durationHours)) return setError('This tutor has not set a price for that session length.');
    if (availabilityError) return setError('Tutor availability could not be loaded. Please try again later.');
    if (!availability.length) return setError('This tutor has not published weekly availability yet.');
    if (!subject.trim()) return setError('Choose the subject you would like help with.');
    if (!slotDate || !slotTime) return setError('Choose a preferred date and start time.');
    const slotTimeIso = tutorLocalDateTimeToIso(slotDate, slotTime);
    if (!slotTimeIso || new Date(slotTimeIso) <= new Date()) return setError('Choose a future date and time.');
    if (availability.length && !rangesForDate.length) return setError('This date is outside the tutor’s published weekly availability.');
    if (availability.length && !timeIsAvailable) return setError('Choose a start time within the tutor’s published hours.');

    setLoading(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Please sign in to request a tutoring session.');

      const response = await fetch('/api/tutors/booking/create', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          tutorId,
          subject: subject.trim(),
          slotTime: slotTimeIso,
          durationHours,
          mode,
          notes: notes.trim() || null
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Your booking could not be created. Please try again.');
      if (result.success !== true || !result.bookingId || result.booking?.id !== result.bookingId) throw new Error('The booking was not confirmed by Studora. Please try again.');
      const amount = Number(result.booking.sessionPriceKobo ?? result.grossAmountKobo);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('The tutor’s price could not be confirmed. Please try again.');

      const booking = {
        ...result,
        ...result.booking,
        amountKobo: amount,
        slotTime: result.booking.slotTime,
        subject: result.booking.subject,
        mode,
        tutorName: tutor.fullName,
        tutorId
      };
      setCreatedBooking(booking);
      onPaymentInitialized?.(result);
      showToast?.({ type: 'success', title: 'Booking requested', message: 'Your tutor will review the request. Payment is due before the session begins.' });
    } catch (requestError) {
      setError(requestError.name === 'AbortError'
        ? 'The request took too long to respond. Check your bookings before trying again.'
        : requestError.message || 'A network error interrupted the request. Please try again.');
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  };

  if (!tutor) return null;

  const ratingIsReal = reviewCount > 0 && Number.isFinite(rating) && rating > 0;
  const title = createdBooking ? 'Booking request received' : `Book a session`;

  return (
    <Modal
      isOpen={isOpen}
      closing={closing}
      onClose={handleClose}
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      mobileSheet
      title={title}
      description={createdBooking ? 'Your session is awaiting tutor confirmation.' : 'Choose a time that works for your learning goals.'}
      headerIcon={<CalendarDays className="h-5 w-5" />}
      maxWidth="max-w-5xl"
      bodyClassName="no-scrollbar p-0"
      footerClassName="px-5 py-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-7"
      className={createdBooking ? 'h-auto' : 'h-[min(820px,calc(100dvh-32px))]'}
      footer={createdBooking ? (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" className="min-h-11" onClick={handleClose}>Back to tutors</Button>
          {onNavigate && <Button type="button" variant="academic" className="min-h-11" onClick={() => onNavigate('my-bookings')}>View my bookings</Button>}
        </div>
      ) : (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="hidden text-xs text-muted dark:text-white/50 sm:block">No payment is taken when you request a session.</p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={handleClose} disabled={loading} className="min-h-12 sm:min-h-11">Cancel</Button>
            <Button type="submit" form={bookingFormId} variant="academic" loading={loading} disabled={billingLoading || bookingQuotaLoading || bookingQuotaReached || !hasPrice || availabilityLoading || Boolean(availabilityError) || !availability.length} className="min-h-12 min-w-44 px-6 sm:min-h-11">
              {loading ? 'Sending request…' : bookingQuotaLoading ? 'Checking allowance…' : bookingQuotaReached ? 'Monthly allowance used' : 'Request Session'}
            </Button>
          </div>
        </div>
      )}
    >
      {createdBooking ? (
        <div className="space-y-5 px-5 py-6 sm:px-7">
            <div className="flex items-center gap-3 rounded-2xl border border-[#176B4D]/15 bg-[#176B4D]/[0.045] p-4 dark:border-[#8FC9AE]/20 dark:bg-[#8FC9AE]/[0.07]">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#176B4D] text-white"><Check className="h-5 w-5" /></span>
              <div>
                <p className="text-sm font-bold text-ink dark:text-white">Request submitted</p>
                <p className="mt-0.5 text-sm text-muted dark:text-white/65">Book now and pay before the session begins.</p>
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-white p-4 dark:border-white/10 dark:bg-white/[0.035]">
              <div className="flex items-center gap-3">
                <Avatar name={tutor.fullName} src={tutor.avatarUrl} size="lg" className="h-12 w-12" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-ink dark:text-white">{tutor.fullName}</p>
                  <p className="truncate text-xs text-muted dark:text-white/60">{subject} · {mode === 'virtual' ? 'Online session' : 'In-person session'}</p>
                </div>
                <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-300/10 dark:text-amber-200">Awaiting response</span>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-4 dark:border-white/10 sm:grid-cols-2">
                <div><dt className="text-[11px] font-medium text-muted dark:text-white/55">Date</dt><dd className="mt-1 text-sm font-semibold text-ink dark:text-white">{dateLabel(slotDate)}</dd></div>
                <div><dt className="text-[11px] font-medium text-muted dark:text-white/55">Preferred start time</dt><dd className="mt-1 text-sm font-semibold text-ink dark:text-white">{timeLabel(slotTime)}</dd></div>
                <div><dt className="text-[11px] font-medium text-muted dark:text-white/55">Session length</dt><dd className="mt-1 text-sm font-semibold text-ink dark:text-white">{createdBooking.durationHours} hour{createdBooking.durationHours > 1 ? 's' : ''}</dd></div>
                <div><dt className="text-[11px] font-medium text-muted dark:text-white/55">Session price</dt><dd className="mt-1 text-sm font-semibold text-ink dark:text-white">{(createdBooking.amountKobo / 100).toLocaleString('en-NG', { style: 'currency', currency: 'NGN' })}</dd></div>
              </dl>
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#F6F7F3] px-3 py-2.5 text-xs font-semibold text-[#176B4D] dark:bg-white/[0.05] dark:text-[#B8E5C8]">
                <WalletCards className="h-4 w-4" /> Payment status: Pay later, before your session
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-muted dark:text-white/55">Booking reference: <span className="font-mono font-semibold text-ink dark:text-white">{createdBooking.bookingId}</span></p>
            </div>

            <div className="flex gap-3 text-xs leading-relaxed text-muted dark:text-white/60">
              <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-[#176B4D] dark:text-[#A7F3D0]" />
              <p>Next: your tutor will accept or decline the request. Once accepted, you can pay from your bookings. Payment must be verified before the session can start.</p>
            </div>
        </div>
      ) : (
        <form id={bookingFormId} onSubmit={handleSubmit} className="min-w-0">
          <div className="grid min-w-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_310px]">
            <section className="min-w-0 space-y-5 px-5 py-5 sm:px-7 sm:py-6 lg:pr-6">
              {error && <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger-200 bg-danger-50 px-3.5 py-3 text-sm text-danger dark:border-danger-500/25 dark:bg-danger-500/10 dark:text-red-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>}

              <div>
                <label htmlFor="booking-subject" className="mb-2 block text-sm font-semibold text-ink dark:text-white">Subject or course</label>
                {tutor.subjectNames?.length ? (
                  <select id="booking-subject" value={subject} onChange={event => setSubject(event.target.value)} className={CONTROL} required>
                    {tutor.subjectNames.map(name => <option key={name} value={name}>{name}</option>)}
                  </select>
                ) : (
                  <input id="booking-subject" value={subject} onChange={event => setSubject(event.target.value)} className={CONTROL} placeholder="For example, Organic Chemistry" required />
                )}
              </div>

              <fieldset>
                <legend className="mb-2 block text-sm font-semibold text-ink dark:text-white">Session format</legend>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    ['virtual', Video, 'Online', 'Meet by video'],
                    ['physical', MapPin, 'In person', 'Meet face to face']
                  ].map(([value, Icon, label, detail]) => (
                    <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`group flex min-h-[76px] cursor-pointer items-center gap-3 rounded-2xl border px-3.5 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#10231B] ${mode === value ? 'border-[#176B4D]/45 bg-[#176B4D]/[0.055] shadow-[0_4px_14px_-10px_rgba(23,107,77,.55)] dark:border-[#8FC9AE]/35 dark:bg-[#8FC9AE]/[0.08]' : 'border-border bg-white hover:border-[#176B4D]/25 hover:bg-[#176B4D]/[0.025] dark:border-white/10 dark:bg-white/[0.025] dark:hover:border-[#8FC9AE]/25'}`}>
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors ${mode === value ? 'bg-[#176B4D] text-white dark:bg-[#8FC9AE] dark:text-[#10231B]' : 'bg-canvas text-muted group-hover:text-[#176B4D] dark:bg-white/[0.06] dark:text-white/65'}`}><Icon className="h-[18px] w-[18px]" /></span>
                      <span className="min-w-0"><span className="block text-sm font-semibold text-ink dark:text-white">{label}</span><span className="mt-0.5 block truncate text-xs text-muted dark:text-white/55">{detail}</span></span>
                      {mode === value && <Check className="ml-auto h-4 w-4 shrink-0 text-[#176B4D] dark:text-[#A7F3D0]" />}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="booking-duration" className="mb-2 block text-sm font-semibold text-ink dark:text-white">Session length</label>
                <select id="booking-duration" value={durationHours} onChange={(event) => setDurationHours(Number(event.target.value))} className={CONTROL}>
                  {availableSessionLengths.map((hours) => {
                    const amount = Number(tutor.sessionPricesKobo?.[hours] ?? (hours === 1 ? tutor.sessionPriceKobo : 0));
                    return <option key={hours} value={hours}>{hours} hour{hours > 1 ? 's' : ''} · {(amount / 100).toLocaleString('en-NG', { style: 'currency', currency: 'NGN' })}</option>;
                  })}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="booking-date" className="mb-2 block text-sm font-semibold text-ink dark:text-white">Preferred date</label>
                  <div className="relative">
                    <CalendarDays className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                    <input id="booking-date" type="date" min={todayLocal()} value={slotDate} onChange={event => { setSlotDate(event.target.value); setSlotTime(''); }} className={`${CONTROL} pl-10`} required />
                  </div>
                </div>
                <div>
                  <label htmlFor="booking-time" className="mb-2 block text-sm font-semibold text-ink dark:text-white">Preferred time</label>
                  <div className="relative">
                    <Clock3 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                    <input id="booking-time" type="time" value={slotTime} onChange={event => setSlotTime(event.target.value)} className={`${CONTROL} pl-10`} required />
                  </div>
                </div>
              </div>

              {availabilityLoading ? (
                <div role="status" className="flex min-h-12 items-center gap-2 rounded-xl bg-canvas px-3.5 text-xs text-muted dark:bg-white/[0.04] dark:text-white/60"><Loader2 className="h-4 w-4 animate-spin" />Loading tutor availability…</div>
              ) : availabilityError ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-200/10 dark:bg-amber-300/[0.07] dark:text-amber-100">{availabilityError}</p>
              ) : availability.length ? (
                <div className={`flex gap-2.5 rounded-xl px-3.5 py-3 text-xs leading-relaxed ${slotDate && (!rangesForDate.length || (slotTime && !timeIsAvailable)) ? 'bg-amber-50 text-amber-900 dark:bg-amber-300/[0.07] dark:text-amber-100' : 'bg-[#176B4D]/[0.045] text-[#355C4A] dark:bg-[#8FC9AE]/[0.07] dark:text-[#B8E5C8]'}`}>
                  <Clock3 className="mt-0.5 h-4 w-4 shrink-0" />
                  <div><p className="font-semibold">Tutor availability</p><p className="mt-0.5">{availability.map(item => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][Number(item.day_of_week)]} ${timeValue(item.start_time)}–${timeValue(item.end_time)}`).join(' · ')}</p>{slotDate && <p className="mt-1">{!rangesForDate.length ? 'This date is outside the tutor’s published hours.' : slotTime && !timeIsAvailable ? `Choose a start time that fits the full ${durationHours}-hour session within the tutor’s hours.` : `Hours for this day: ${rangesForDate.map(item => `${timeValue(item.start_time)}–${timeValue(item.end_time)}`).join(', ')}`}</p>}</div>
                </div>
              ) : (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-200/10 dark:bg-amber-300/[0.07] dark:text-amber-100">This tutor has not published weekly availability yet. Booking will be available after they add hours.</p>
              )}

              <div>
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <label htmlFor="booking-notes" className="text-sm font-semibold text-ink dark:text-white">Learning goals <span className="font-normal text-muted dark:text-white/55">(optional)</span></label>
                  <span className="shrink-0 text-xs tabular-nums text-muted dark:text-white/50">{notes.length}/1000</span>
                </div>
                <textarea id="booking-notes" rows={3} maxLength={1000} value={notes} onChange={event => setNotes(event.target.value)} className={`${CONTROL} min-h-[88px] resize-y text-sm leading-relaxed`} placeholder="What would you like to work on together?" />
              </div>
            </section>

            <aside className="min-w-0 border-t border-border bg-[#F7F9F6] px-5 py-5 dark:border-white/10 dark:bg-white/[0.025] sm:px-7 lg:border-l lg:border-t-0 lg:px-5 lg:py-5">
              <div className="relative h-36 overflow-hidden rounded-2xl bg-gradient-to-br from-[#DCEDE3] via-[#B7DCC6] to-[#176B4D]/70 dark:from-[#234D39] dark:via-[#1A3E2E] dark:to-[#10231B]">
                {tutor.avatarUrl ? (
                  <Avatar name={tutor.fullName} src={tutor.avatarUrl} size="xl" className="h-full w-full rounded-none" border={false} />
                ) : (
                  <span className="grid h-full w-full place-items-center text-4xl font-bold tracking-tight text-[#176B4D] dark:text-[#B8E5C8]">{getInitials(tutor.fullName)}</span>
                )}
                {tutor.isVerified && <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-[#0E5A3C] px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm"><ShieldCheck className="h-3.5 w-3.5" />Verified Tutor</span>}
              </div>
              <div className="mt-3 min-w-0">
                <h3 className="break-words text-xl font-bold leading-tight tracking-tight text-ink dark:text-white">{tutor.fullName}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted dark:text-white/60">{tutor.title || tutor.subjectNames?.[0] || 'Academic tutor'}</p>
              </div>

              {ratingIsReal && <div className="mt-4 flex items-center gap-2 text-sm"><span className="inline-flex items-center gap-1.5 font-bold text-ink dark:text-white"><Star className="h-4 w-4 fill-amber-400 text-amber-500" />{rating.toFixed(1)}</span><span className="text-xs text-muted dark:text-white/55">{reviewCount} {reviewCount === 1 ? 'review' : 'reviews'}</span></div>}

              {(tutor.subjectNames?.length > 0 || tutor.department || tutor.academicLevel) && <div className="mt-4 border-t border-border pt-4 dark:border-white/10"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted dark:text-white/50">Expertise</p><div className="mt-2 flex flex-wrap gap-1.5">{tutor.subjectNames?.slice(0, 4).map(name => <span key={name} className="rounded-lg border border-[#176B4D]/10 bg-white px-2 py-1 text-[11px] font-medium text-[#315B48] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#C8E6D5]">{name}</span>)}{tutor.department && <span className="rounded-lg border border-[#176B4D]/10 bg-white px-2 py-1 text-[11px] font-medium text-[#315B48] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#C8E6D5]">{tutor.department}</span>}{tutor.academicLevel && <span className="rounded-lg border border-[#176B4D]/10 bg-white px-2 py-1 text-[11px] font-medium text-[#315B48] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#C8E6D5]">{tutor.academicLevel}</span>}</div></div>}

              {(tutor.bio || tutor.teachingApproach) && <div className="mt-3 border-t border-border pt-3 dark:border-white/10"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted dark:text-white/50">About your tutor</p><p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted dark:text-white/65">{tutor.bio || tutor.teachingApproach}</p></div>}

              <div className="mt-3 rounded-2xl border border-[#176B4D]/12 bg-white p-3.5 shadow-[0_6px_20px_-18px_rgba(12,54,36,.45)] dark:border-white/10 dark:bg-[#10231B]">
                <div className="flex items-center justify-between gap-2"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted dark:text-white/50">Session summary</p><span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800 dark:bg-amber-300/10 dark:text-amber-200">Pay later</span></div>
                <p className="mt-3 text-xs text-muted dark:text-white/55">{subject || 'Choose a subject'} · {mode === 'virtual' ? 'Online' : 'In person'}</p>
                <p className="mt-1 text-xs font-medium text-ink dark:text-white">{slotDate ? `${dateLabel(slotDate)}${slotTime ? ` · ${timeLabel(slotTime)}` : ''}` : 'Choose a preferred date and time'}</p>
                <div className="mt-3 flex items-end justify-between gap-3 border-t border-border pt-3 dark:border-white/10"><span className="text-xs text-muted dark:text-white/55">Session price</span><span className="text-lg font-bold tracking-tight text-[#176B4D] dark:text-[#B8E5C8]">{priceLabel}</span></div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted dark:text-white/55">Book now and pay before the session begins. No payment is taken yet.</p>
              </div>

              <p className="mt-3 flex gap-2 text-[11px] leading-relaxed text-muted dark:text-white/55"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#176B4D] dark:text-[#A7F3D0]" />Your request goes to a verified Studora tutor. You’ll pay securely before the session.</p>
            </aside>
          </div>

        </form>
      )}
    </Modal>
  );
}
