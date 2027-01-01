-- Allow students to explicitly abandon an in-progress assessment attempt.
-- Abandoned attempts cannot subsequently be answered or submitted as completed.

CREATE OR REPLACE FUNCTION public.abandon_student_assessment(p_attempt_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user UUID := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.student_practice_attempts
  SET status = 'abandoned'
  WHERE id = p_attempt_id
    AND student_id = v_user
    AND status = 'in_progress';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.abandon_student_assessment(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.abandon_student_assessment(TEXT) TO authenticated;
