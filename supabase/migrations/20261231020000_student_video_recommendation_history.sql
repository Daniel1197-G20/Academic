-- Persist each student's deterministic daily video set without replacing the
-- existing verified catalog or student_video_progress records.
CREATE TABLE IF NOT EXISTS public.student_video_recommendations (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  recommendation_date DATE NOT NULL,
  position SMALLINT NOT NULL CHECK (position BETWEEN 0 AND 11),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, video_id, recommendation_date),
  UNIQUE (user_id, recommendation_date, position)
);

CREATE INDEX IF NOT EXISTS idx_student_video_recommendations_history
  ON public.student_video_recommendations (user_id, recommendation_date DESC);

ALTER TABLE public.student_video_recommendations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Students read their video recommendation history"
  ON public.student_video_recommendations;
CREATE POLICY "Students read their video recommendation history"
  ON public.student_video_recommendations
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Students save their video recommendation history"
  ON public.student_video_recommendations;
CREATE POLICY "Students save their video recommendation history"
  ON public.student_video_recommendations
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

GRANT SELECT, INSERT ON public.student_video_recommendations TO authenticated;
GRANT ALL ON public.student_video_recommendations TO service_role;
