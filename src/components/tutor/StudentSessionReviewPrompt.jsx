import React, { useCallback, useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { supabase } from '../../lib/supabase/client';

export function StudentSessionReviewPrompt({ userId }) {
  const [review, setReview] = useState(null);
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadReview = useCallback(async () => {
    if (!userId) return;
    const { data: bookings, error: bookingsError } = await supabase.from('tutor_bookings')
      .select('id, subject, tutor_id').eq('student_id', userId).eq('status', 'completed').order('updated_at', { ascending: false }).limit(20);
    if (bookingsError || !bookings?.length) return;
    const pendingBookings = bookings.filter((booking) => !sessionStorage.getItem(`studora-review-dismissed:${booking.id}`));
    if (!pendingBookings.length) return;
    const { data: reviews, error: reviewsError } = await supabase.from('tutor_reviews')
      .select('booking_id').eq('student_id', userId).in('booking_id', pendingBookings.map((booking) => booking.id));
    if (reviewsError) return;
    const reviewed = new Set((reviews || []).map((item) => item.booking_id));
    const booking = pendingBookings.find((item) => !reviewed.has(item.id));
    if (!booking) return;
    const { data: tutor } = await supabase.from('profiles').select('full_name').eq('id', booking.tutor_id).maybeSingle();
    setReview({ ...booking, tutorName: tutor?.full_name || 'your tutor' });
  }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    void loadReview();
    const channel = supabase.channel(`student-completed-booking-review-${userId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tutor_bookings', filter: `student_id=eq.${userId}` }, (event) => {
        if (event.new?.status === 'completed') void loadReview();
      }).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [userId, loadReview]);

  const dismiss = () => {
    if (review) sessionStorage.setItem(`studora-review-dismissed:${review.id}`, 'true');
    setReview(null);
    setRating(5);
    setFeedback('');
    setError('');
    void loadReview();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!review) return;
    setSaving(true);
    setError('');
    try {
      const { error: submitError } = await supabase.rpc('submit_tutor_review', {
        p_booking_id: review.id,
        p_rating: rating,
        p_comment: feedback.trim() || null,
      });
      if (submitError) throw submitError;
      setReview(null);
      setRating(5);
      setFeedback('');
      void loadReview();
    } catch (submitError) {
      setError(submitError.message || 'Could not submit your feedback. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={Boolean(review)} onClose={dismiss} title="How was your session?" description={`${review?.subject || 'Your tutoring'} session with ${review?.tutorName || 'your tutor'} is complete.`} headerIcon={<Star className="h-5 w-5" />} maxWidth="max-w-md">
      <form onSubmit={submit} className="space-y-5">
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink dark:text-white">Your rating</legend>
          <div className="flex gap-2" role="radiogroup" aria-label="Session rating">
            {[1, 2, 3, 4, 5].map((value) => (
              <button key={value} type="button" role="radio" aria-checked={rating === value} aria-label={`${value} star${value === 1 ? '' : 's'}`} onClick={() => setRating(value)} className="rounded-lg p-1 text-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-academic">
                <Star className={`h-7 w-7 ${value <= rating ? 'fill-current' : ''}`} />
              </button>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-semibold text-ink dark:text-white">Feedback <span className="font-normal text-muted">(optional)</span>
          <textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} maxLength={2000} rows={3} className="mt-2 w-full rounded-xl border border-border bg-white p-3 text-sm font-normal text-ink outline-none focus:border-academic dark:border-white/10 dark:bg-white/5 dark:text-white" placeholder="What went well?" />
        </label>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={dismiss}>Later</Button>
          <Button type="submit" variant="academic" loading={saving}>Submit feedback</Button>
        </div>
      </form>
    </Modal>
  );
}
