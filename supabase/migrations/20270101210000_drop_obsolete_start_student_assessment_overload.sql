-- Resolve PostgREST RPC overload ambiguity by dropping the obsolete 5-parameter
-- start_student_assessment overload while preserving the canonical 6-parameter
-- function (where p_difficulty defaults to NULL).

DROP FUNCTION IF EXISTS public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT);

REVOKE ALL ON FUNCTION public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_student_assessment(TEXT, INT, INT, TEXT, TEXT, TEXT) TO authenticated;
