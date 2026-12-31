-- Extend the existing student drill records for timed CBT sessions.
-- Questions, answers, topic taxonomy and RLS ownership already exist in the
-- academic intelligence foundation; this migration preserves those records.
ALTER TABLE public.student_practice_attempts
  ADD COLUMN IF NOT EXISTS duration_minutes INT NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

UPDATE public.student_practice_attempts
SET expires_at = started_at + (duration_minutes * INTERVAL '1 minute')
WHERE expires_at IS NULL;

ALTER TABLE public.student_practice_attempts
  ALTER COLUMN expires_at SET DEFAULT (CURRENT_TIMESTAMP + INTERVAL '15 minutes');

CREATE INDEX IF NOT EXISTS idx_student_practice_attempts_active_expiry
  ON public.student_practice_attempts(student_id, expires_at)
  WHERE status = 'in_progress';

CREATE INDEX IF NOT EXISTS idx_question_bank_subject_topic_active
  ON public.question_bank(subject_id, topic_id, id)
  WHERE status = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_practice_answers_attempt_question
  ON public.student_practice_answers(attempt_id, question_id);
