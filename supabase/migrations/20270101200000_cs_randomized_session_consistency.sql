-- Deterministic per-session question & option shuffling + optional difficulty filter
-- Preserves existing start_student_assessment callers and server-side grading.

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
      SELECT jsonb_agg(option_row.value ORDER BY md5(v_attempt.id || ':' || qb.id::TEXT || ':' || option_row.value::TEXT))
      FROM jsonb_array_elements(qb.options) AS option_row(value)
    ), '[]'::JSONB)
  ) ORDER BY q_ord.ord), '[]'::JSONB) INTO v_questions
  FROM jsonb_array_elements_text(v_attempt.question_ids) WITH ORDINALITY AS q_ord(q_id, ord)
  JOIN public.question_bank qb ON qb.id = q_ord.q_id::UUID
  LEFT JOIN public.topics t ON t.id = qb.topic_id;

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
  p_topic_id TEXT DEFAULT NULL, p_feature_code TEXT DEFAULT 'TEST_PREP_BASIC',
  p_difficulty TEXT DEFAULT NULL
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
  IF p_duration_minutes IS NULL OR p_duration_minutes NOT IN (10, 15, 25, 30, 45, 60, 90) THEN RAISE EXCEPTION 'Unsupported assessment duration' USING ERRCODE = '22023'; END IF;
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
  IF p_difficulty IS NOT NULL AND p_difficulty NOT IN ('easy', 'medium', 'hard') THEN
    RAISE EXCEPTION 'Invalid difficulty filter' USING ERRCODE = '22023';
  END IF;

  PERFORM public.consume_feature_usage(p_feature_code);

  SELECT count(*)::INT INTO v_available FROM public.question_bank
  WHERE subject_id = p_subject_id AND status = 'active'
    AND (p_topic_id IS NULL OR topic_id = p_topic_id)
    AND (p_difficulty IS NULL OR difficulty = p_difficulty);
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
      AND (p_difficulty IS NULL OR qb.difficulty = p_difficulty)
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

REVOKE ALL ON FUNCTION public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT, TEXT) TO authenticated;
