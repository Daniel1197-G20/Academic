-- Supabase is the source of truth for course CBT questions and student attempts.
ALTER TABLE public.question_bank ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE public.question_bank ALTER COLUMN question_type DROP NOT NULL;
ALTER TABLE public.question_bank ALTER COLUMN question_type SET DEFAULT 'multiple_choice';
ALTER TABLE public.question_bank DROP CONSTRAINT IF EXISTS question_bank_question_type_check;
ALTER TABLE public.question_bank DROP CONSTRAINT IF EXISTS question_bank_difficulty_check;
ALTER TABLE public.question_bank ALTER COLUMN question_type SET NOT NULL;

ALTER TABLE public.student_practice_attempts
  ADD COLUMN IF NOT EXISTS duration_minutes INT NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

UPDATE public.student_practice_attempts
SET expires_at = started_at + duration_minutes * INTERVAL '1 minute'
WHERE expires_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_question_bank_cbt_course_topic
  ON public.question_bank(subject_id, topic_id, status);
CREATE INDEX IF NOT EXISTS idx_student_question_history_recent
  ON public.student_practice_answers(student_id, question_id, answered_at DESC);
CREATE INDEX IF NOT EXISTS idx_student_cbt_attempts_active
  ON public.student_practice_attempts(student_id, started_at DESC)
  WHERE status = 'in_progress';

-- Students can read their own records, while all attempt mutations run through
-- the authenticated SECURITY DEFINER functions below.
DROP POLICY IF EXISTS "Students can insert own practice attempts" ON public.student_practice_attempts;
DROP POLICY IF EXISTS "Students can update own practice attempts" ON public.student_practice_attempts;
DROP POLICY IF EXISTS "Students can insert own practice answers" ON public.student_practice_answers;
REVOKE INSERT, UPDATE, DELETE ON public.student_practice_attempts FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.student_practice_answers FROM authenticated;

CREATE OR REPLACE FUNCTION public.get_student_assessment_courses()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user UUID := auth.uid();
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'code', s.code, 'title', s.name, 'description', s.description,
      'question_count', q.question_count, 'previous_assessments', COALESCE(a.attempt_count, 0),
      'best_percentage', a.best_percentage, 'last_assessed_at', a.last_assessed_at
    ) ORDER BY s.display_order, s.code)
    FROM public.profiles p
    CROSS JOIN LATERAL unnest(COALESCE(p.registered_subject_ids, ARRAY[]::TEXT[])) AS registered(subject_id)
    JOIN public.subjects s ON s.id = registered.subject_id AND s.is_active
    CROSS JOIN LATERAL (
      SELECT count(*)::INT AS question_count FROM public.question_bank qb
      WHERE qb.subject_id = s.id AND qb.status = 'active'
    ) q
    LEFT JOIN LATERAL (
      SELECT count(*)::INT AS attempt_count, max(score) AS best_percentage,
        max(completed_at) AS last_assessed_at
      FROM public.student_practice_attempts pa
      WHERE pa.student_id = v_user AND pa.subject_id = s.id AND pa.status IN ('completed', 'timed_out')
    ) a ON true
    WHERE p.id = v_user AND q.question_count > 0
  ), '[]'::JSONB);
END;
$$;

CREATE OR REPLACE FUNCTION public.student_assessment_payload(p_attempt_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_attempt public.student_practice_attempts%ROWTYPE; v_questions JSONB;
BEGIN
  SELECT * INTO v_attempt FROM public.student_practice_attempts
  WHERE id = p_attempt_id AND student_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Assessment not found' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', qb.id, 'subjectId', qb.subject_id, 'topicId', qb.topic_id,
    'topicName', t.name, 'question', qb.question, 'questionType', qb.question_type,
    'difficulty', qb.difficulty, 'options', COALESCE((
      SELECT jsonb_agg(option_row.value ORDER BY random())
      FROM jsonb_array_elements(qb.options) AS option_row(value)
    ), '[]'::JSONB)
  ) ORDER BY random()), '[]'::JSONB) INTO v_questions
  FROM public.question_bank qb
  LEFT JOIN public.topics t ON t.id = qb.topic_id
  WHERE qb.id IN (SELECT value::UUID FROM jsonb_array_elements_text(v_attempt.question_ids));
  RETURN jsonb_build_object(
    'attemptId', v_attempt.id, 'subjectId', v_attempt.subject_id,
    'courseCode', (SELECT code FROM public.subjects WHERE id = v_attempt.subject_id),
    'courseTitle', (SELECT name FROM public.subjects WHERE id = v_attempt.subject_id),
    'topicId', v_attempt.topic_id,
    'startedAt', v_attempt.started_at, 'expiresAt', v_attempt.expires_at,
    'durationMinutes', v_attempt.duration_minutes, 'totalQuestions', v_attempt.total_questions,
    'questions', v_questions,
    'savedAnswers', COALESCE((SELECT jsonb_agg(jsonb_build_object('question_id', question_id, 'selected_option', selected_option))
      FROM public.student_practice_answers WHERE attempt_id = v_attempt.id), '[]'::JSONB)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.start_student_assessment(
  p_subject_id TEXT, p_question_count INT, p_duration_minutes INT,
  p_topic_id TEXT DEFAULT NULL, p_feature_code TEXT DEFAULT 'TEST_PREP_BASIC'
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user UUID := auth.uid(); v_attempt_id TEXT := gen_random_uuid()::TEXT;
  v_question_ids JSONB; v_available INT;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_question_count IS NULL OR p_question_count < 1 OR p_question_count > 100 THEN RAISE EXCEPTION 'Question count must be from 1 to 100' USING ERRCODE = '22023'; END IF;
  IF p_duration_minutes IS NULL OR p_duration_minutes NOT IN (15, 30, 45, 60, 90) THEN RAISE EXCEPTION 'Unsupported assessment duration' USING ERRCODE = '22023'; END IF;
  IF p_subject_id IS NULL THEN RAISE EXCEPTION 'Choose a course' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user AND p_subject_id = ANY(COALESCE(p.registered_subject_ids, ARRAY[]::TEXT[]))) THEN
    RAISE EXCEPTION 'Course is not registered to this student' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.subjects WHERE id = p_subject_id AND is_active) THEN
    RAISE EXCEPTION 'Course is unavailable' USING ERRCODE = '22023';
  END IF;
  IF p_feature_code NOT IN ('TEST_PREP_BASIC', 'TEST_PREP_ADVANCED') THEN RAISE EXCEPTION 'Invalid assessment allowance' USING ERRCODE = '22023'; END IF;
  IF p_topic_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.topics WHERE id = p_topic_id AND subject_id = p_subject_id AND is_active) THEN
    RAISE EXCEPTION 'Topic is not part of this course' USING ERRCODE = '22023';
  END IF;
  PERFORM public.consume_feature_usage(p_feature_code);
  SELECT count(*)::INT INTO v_available FROM public.question_bank
  WHERE subject_id = p_subject_id AND status = 'active' AND (p_topic_id IS NULL OR topic_id = p_topic_id);
  IF v_available < p_question_count THEN RAISE EXCEPTION 'Only % questions are available', v_available USING ERRCODE = '22023'; END IF;

  WITH candidates AS (
    SELECT qb.id, qb.topic_id, max(hist.answered_at) AS last_attempted,
      row_number() OVER (PARTITION BY qb.topic_id
        ORDER BY max(hist.answered_at) ASC NULLS FIRST, random()) AS topic_rank
    FROM public.question_bank qb
    LEFT JOIN public.student_practice_answers hist
      ON hist.question_id = qb.id AND hist.student_id = v_user
    WHERE qb.subject_id = p_subject_id AND qb.status = 'active'
      AND (p_topic_id IS NULL OR qb.topic_id = p_topic_id)
    GROUP BY qb.id, qb.topic_id
  ), chosen AS (
    SELECT id FROM candidates ORDER BY topic_rank, random() LIMIT p_question_count
  )
  SELECT jsonb_agg(id::TEXT ORDER BY random()) INTO v_question_ids FROM chosen;

  INSERT INTO public.student_practice_attempts (
    id, student_id, subject_id, topic_id, status, total_questions, correct_answers_count,
    question_ids, source, duration_minutes, started_at, expires_at
  ) VALUES (
    v_attempt_id, v_user, p_subject_id, p_topic_id, 'in_progress', p_question_count, 0,
    COALESCE(v_question_ids, '[]'::JSONB), 'course_cbt', p_duration_minutes,
    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + p_duration_minutes * INTERVAL '1 minute'
  );
  RETURN public.student_assessment_payload(v_attempt_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_student_assessment_answer(
  p_attempt_id TEXT, p_question_id UUID, p_selected_option TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_attempt public.student_practice_attempts%ROWTYPE; v_answer_id TEXT;
BEGIN
  SELECT * INTO v_attempt FROM public.student_practice_attempts
  WHERE id = p_attempt_id AND student_id = auth.uid() AND status = 'in_progress' FOR UPDATE;
  IF NOT FOUND OR v_attempt.expires_at <= CURRENT_TIMESTAMP THEN RAISE EXCEPTION 'Assessment is no longer active' USING ERRCODE = '22023'; END IF;
  IF NOT (v_attempt.question_ids @> jsonb_build_array(p_question_id::TEXT)) THEN RAISE EXCEPTION 'Question is not part of this assessment' USING ERRCODE = '22023'; END IF;
  IF p_selected_option IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.question_bank qb, jsonb_array_elements(qb.options) opt
    WHERE qb.id = p_question_id AND opt->>'id' = p_selected_option
  ) THEN RAISE EXCEPTION 'Invalid answer option' USING ERRCODE = '22023'; END IF;
  SELECT id INTO v_answer_id FROM public.student_practice_answers
  WHERE attempt_id = p_attempt_id AND question_id = p_question_id ORDER BY answered_at DESC LIMIT 1;
  IF v_answer_id IS NULL THEN
    INSERT INTO public.student_practice_answers (id, attempt_id, student_id, question_id, selected_option, is_correct)
    VALUES ('ans_' || p_attempt_id || '_' || p_question_id::TEXT, p_attempt_id, auth.uid(), p_question_id, p_selected_option, false);
  ELSE
    UPDATE public.student_practice_answers SET selected_option = p_selected_option, is_correct = false, answered_at = CURRENT_TIMESTAMP
    WHERE id = v_answer_id;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_student_assessment(p_attempt_id TEXT, p_answers JSONB DEFAULT '{}'::JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_attempt public.student_practice_attempts%ROWTYPE; v_q UUID; v_selected TEXT;
  v_correct TEXT; v_explanation TEXT; v_topic TEXT; v_topic_name TEXT;
  v_correct_count INT := 0; v_unanswered INT := 0; v_total INT;
  v_results JSONB := '[]'::JSONB; v_breakdown JSONB; v_score NUMERIC(5,2); v_status TEXT;
BEGIN
  SELECT * INTO v_attempt FROM public.student_practice_attempts
  WHERE id = p_attempt_id AND student_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assessment not found' USING ERRCODE = '42501'; END IF;
  IF v_attempt.status IN ('completed', 'timed_out') THEN
    RETURN jsonb_build_object('attemptId', v_attempt.id, 'score', v_attempt.score,
      'correctCount', v_attempt.correct_answers_count, 'totalQuestions', v_attempt.total_questions,
      'status', v_attempt.status, 'alreadySubmitted', true);
  END IF;
  v_total := jsonb_array_length(v_attempt.question_ids);
  FOR v_q IN SELECT value::UUID FROM jsonb_array_elements_text(v_attempt.question_ids) LOOP
    SELECT qb.correct_answer, qb.explanation, qb.topic_id, t.name
      INTO v_correct, v_explanation, v_topic, v_topic_name
      FROM public.question_bank qb LEFT JOIN public.topics t ON t.id = qb.topic_id WHERE qb.id = v_q;
    SELECT COALESCE(p_answers->>v_q::TEXT,
      (SELECT selected_option FROM public.student_practice_answers WHERE attempt_id = p_attempt_id AND question_id = v_q ORDER BY answered_at DESC LIMIT 1))
      INTO v_selected;
    IF v_selected IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.question_bank qb, jsonb_array_elements(qb.options) opt
      WHERE qb.id = v_q AND opt->>'id' = v_selected
    ) THEN RAISE EXCEPTION 'Invalid answer option' USING ERRCODE = '22023'; END IF;
    IF v_selected IS NULL THEN v_unanswered := v_unanswered + 1;
    ELSIF upper(v_selected) = upper(v_correct) THEN v_correct_count := v_correct_count + 1;
    END IF;
    INSERT INTO public.student_practice_answers (id, attempt_id, student_id, question_id, selected_option, is_correct)
    VALUES ('ans_' || p_attempt_id || '_' || v_q::TEXT, p_attempt_id, auth.uid(), v_q, v_selected, v_selected IS NOT NULL AND upper(v_selected) = upper(v_correct))
    ON CONFLICT (id) DO UPDATE SET selected_option = EXCLUDED.selected_option, is_correct = EXCLUDED.is_correct, answered_at = CURRENT_TIMESTAMP;
    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'questionId', v_q, 'topicId', v_topic, 'topicName', v_topic_name,
      'selectedOption', v_selected, 'correctAnswer', v_correct, 'isCorrect', v_selected IS NOT NULL AND upper(v_selected) = upper(v_correct),
      'unanswered', v_selected IS NULL, 'explanation', v_explanation
    ));
  END LOOP;
  v_score := CASE WHEN v_total = 0 THEN 0 ELSE round(v_correct_count * 100.0 / v_total, 2) END;
  v_status := CASE WHEN v_attempt.expires_at <= CURRENT_TIMESTAMP THEN 'timed_out' ELSE 'completed' END;
  UPDATE public.student_practice_attempts SET status = v_status, score = v_score, passed = v_score >= 60,
    correct_answers_count = v_correct_count, time_spent_seconds = greatest(0, extract(epoch FROM (CURRENT_TIMESTAMP - started_at))::INT), completed_at = CURRENT_TIMESTAMP
  WHERE id = p_attempt_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('topicId', topic_id, 'topicName', topic_name, 'correct', correct, 'total', total,
    'percentage', round(correct * 100.0 / nullif(total, 0), 1))), '[]'::JSONB) INTO v_breakdown
  FROM (SELECT qb.topic_id, t.name AS topic_name, count(*)::INT AS total,
    count(*) FILTER (WHERE a.is_correct)::INT AS correct
    FROM public.student_practice_answers a JOIN public.question_bank qb ON qb.id = a.question_id
    LEFT JOIN public.topics t ON t.id = qb.topic_id WHERE a.attempt_id = p_attempt_id GROUP BY qb.topic_id, t.name) by_topic;
  RETURN jsonb_build_object('attemptId', p_attempt_id, 'status', v_status, 'score', v_score, 'passed', v_score >= 60,
    'correctCount', v_correct_count, 'incorrectCount', v_total - v_correct_count - v_unanswered,
    'unansweredCount', v_unanswered, 'totalQuestions', v_total,
    'timeSpentSeconds', greatest(0, extract(epoch FROM (CURRENT_TIMESTAMP - v_attempt.started_at))::INT),
    'gradedResults', v_results, 'topicBreakdown', v_breakdown);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_active_student_assessment()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_attempt TEXT; v_expiry TIMESTAMPTZ;
BEGIN
  SELECT id, expires_at INTO v_attempt, v_expiry FROM public.student_practice_attempts
  WHERE student_id = auth.uid() AND status = 'in_progress' AND source = 'course_cbt'
  ORDER BY started_at DESC LIMIT 1;
  IF v_attempt IS NULL THEN RETURN NULL; END IF;
  IF v_expiry <= CURRENT_TIMESTAMP THEN PERFORM public.submit_student_assessment(v_attempt, '{}'::JSONB); RETURN NULL; END IF;
  RETURN public.student_assessment_payload(v_attempt);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_student_assessment_history()
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'id', a.id, 'subject_id', a.subject_id, 'subject_code', s.code, 'subject_name', s.name,
    'score', a.score, 'passed', a.passed, 'total_questions', a.total_questions,
    'correct_answers_count', a.correct_answers_count, 'time_spent_seconds', a.time_spent_seconds,
    'completed_at', a.completed_at, 'status', a.status
  ) ORDER BY a.completed_at DESC)
  FROM public.student_practice_attempts a LEFT JOIN public.subjects s ON s.id = a.subject_id
  WHERE a.student_id = auth.uid() AND a.source = 'course_cbt' AND a.status IN ('completed', 'timed_out')), '[]'::JSONB);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_daily_student_questions(p_limit INT DEFAULT 5)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user UUID := auth.uid(); v_questions JSONB;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 20 THEN RAISE EXCEPTION 'Question preview limit must be from 1 to 20' USING ERRCODE = '22023'; END IF;
  WITH registered AS (
    SELECT unnest(COALESCE(p.registered_subject_ids, ARRAY[]::TEXT[])) AS subject_id
    FROM public.profiles p WHERE p.id = v_user
  ), candidates AS (
    SELECT qb.id, qb.subject_id, qb.topic_id, qb.question, qb.question_type, qb.difficulty,
      s.name AS subject_name, t.name AS topic_name, max(hist.answered_at) AS last_attempted,
      row_number() OVER (PARTITION BY qb.topic_id ORDER BY max(hist.answered_at) ASC NULLS FIRST, random()) AS topic_rank
    FROM registered r JOIN public.question_bank qb ON qb.subject_id = r.subject_id AND qb.status = 'active'
    JOIN public.subjects s ON s.id = qb.subject_id
    LEFT JOIN public.topics t ON t.id = qb.topic_id
    LEFT JOIN public.student_practice_answers hist ON hist.question_id = qb.id AND hist.student_id = v_user
    GROUP BY qb.id, s.name, t.name
  ), selected AS (
    SELECT * FROM candidates ORDER BY topic_rank, random() LIMIT p_limit
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', q.id, 'subjectId', q.subject_id, 'subjectName', q.subject_name,
    'topicId', q.topic_id, 'topicName', q.topic_name, 'question', q.question,
    'questionType', q.question_type, 'difficulty', q.difficulty,
    'options', COALESCE((SELECT jsonb_agg(option_row.value ORDER BY random())
      FROM jsonb_array_elements(q.options) AS option_row(value)), '[]'::JSONB)
  ) ORDER BY random()), '[]'::JSONB) INTO v_questions
  FROM selected q JOIN public.question_bank qb ON qb.id = q.id;
  RETURN jsonb_build_object('rationale', 'Questions from your registered courses, balanced across available topics.', 'questions', v_questions);
END;
$$;

REVOKE ALL ON FUNCTION public.get_student_assessment_courses() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.student_assessment_payload(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_student_assessment_answer(TEXT, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_student_assessment(TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_active_student_assessment() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_student_assessment_history() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_daily_student_questions(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_assessment_courses() TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_student_assessment_answer(TEXT, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_student_assessment(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_active_student_assessment() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_student_assessment_history() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_student_questions(INT) TO authenticated;
