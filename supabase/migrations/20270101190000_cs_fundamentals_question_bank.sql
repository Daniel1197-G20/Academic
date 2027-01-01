-- Computer Science Fundamentals Question Bank support
-- Additive migration: preserves existing question_bank, RLS, and assessment RPCs.

ALTER TABLE public.question_bank
  ADD COLUMN IF NOT EXISTS external_id TEXT,
  ADD COLUMN IF NOT EXISTS source_repo TEXT,
  ADD COLUMN IF NOT EXISTS source_attribution TEXT,
  ADD COLUMN IF NOT EXISTS option_explanations JSONB DEFAULT '[]'::JSONB,
  ADD COLUMN IF NOT EXISTS concept_summary TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_question_bank_source_external_id
  ON public.question_bank (source_repo, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_question_bank_cs_filter
  ON public.question_bank (subject_id, topic_id, difficulty, status);

CREATE OR REPLACE FUNCTION public.get_cs_practice_catalog()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_subjects JSONB;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(subj_row ORDER BY subj_row->>'name'), '[]'::JSONB)
  INTO v_subjects
  FROM (
    SELECT jsonb_build_object(
      'id', s.id,
      'code', s.code,
      'name', s.name,
      'questionCount', COUNT(qb.id),
      'difficulties', COALESCE(
        (SELECT jsonb_agg(DISTINCT d ORDER BY d)
         FROM public.question_bank qb2
         CROSS JOIN LATERAL (SELECT COALESCE(qb2.difficulty, 'medium') AS d) sub
         WHERE qb2.subject_id = s.id
           AND qb2.source_repo = 'AlexGalhardo/computer-science-fundamentals'
           AND qb2.status = 'active'),
        '[]'::JSONB
      ),
      'topics', COALESCE(
        (SELECT jsonb_agg(jsonb_build_object(
          'id', t.id,
          'name', t.name,
          'questionCount', (
            SELECT COUNT(*)
            FROM public.question_bank qb3
            WHERE qb3.topic_id = t.id
              AND qb3.source_repo = 'AlexGalhardo/computer-science-fundamentals'
              AND qb3.status = 'active'
          )
        ) ORDER BY t.name)
         FROM public.topics t
         WHERE t.subject_id = s.id),
        '[]'::JSONB
      )
    ) AS subj_row
    FROM public.subjects s
    JOIN public.question_bank qb
      ON qb.subject_id = s.id
      AND qb.source_repo = 'AlexGalhardo/computer-science-fundamentals'
      AND qb.status = 'active'
    GROUP BY s.id, s.code, s.name
  ) t;

  RETURN jsonb_build_object(
    'sourceRepo', 'AlexGalhardo/computer-science-fundamentals',
    'license', 'MIT',
    'subjects', v_subjects
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_cs_practice_catalog() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_cs_practice_catalog() TO authenticated;
