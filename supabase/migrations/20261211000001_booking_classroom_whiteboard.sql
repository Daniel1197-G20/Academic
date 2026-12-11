-- Persist collaborative boards against one or more existing paid bookings.
CREATE TABLE IF NOT EXISTS public.classroom_whiteboards (
  classroom_id TEXT PRIMARY KEY,
  booking_ids TEXT[] NOT NULL CHECK (cardinality(booking_ids) BETWEEN 1 AND 9),
  page_count INT NOT NULL DEFAULT 1 CHECK (page_count BETWEEN 1 AND 100),
  allowed_student_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.classroom_whiteboard_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  classroom_id TEXT NOT NULL,
  booking_ids TEXT[] NOT NULL,
  page_number INT NOT NULL DEFAULT 1 CHECK (page_number BETWEEN 1 AND 100),
  item JSONB NOT NULL CHECK (pg_catalog.pg_column_size(item) <= 65536),
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_classroom_whiteboard_items_page
  ON public.classroom_whiteboard_items (classroom_id, page_number, updated_at);

CREATE OR REPLACE FUNCTION public.can_access_classroom_whiteboard(p_booking_ids TEXT[], p_tutor_only BOOLEAN DEFAULT false)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(
    cardinality(p_booking_ids) BETWEEN 1 AND 9
    AND (
      SELECT count(*) = cardinality(p_booking_ids)
        AND count(DISTINCT b.tutor_id) = 1
        AND bool_and(b.status = 'confirmed' AND b.payment_status = 'paid')
        AND (bool_and(b.tutor_id = auth.uid()) OR (NOT p_tutor_only AND bool_or(b.student_id = auth.uid())))
      FROM public.tutor_bookings b
      WHERE b.id = ANY(p_booking_ids)
    ), false
  );
$$;
REVOKE ALL ON FUNCTION public.can_access_classroom_whiteboard(TEXT[], BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_classroom_whiteboard(TEXT[], BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_draw_on_classroom_whiteboard(p_classroom_id TEXT, p_booking_ids TEXT[])
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.classroom_whiteboards w
    WHERE w.classroom_id = p_classroom_id
      AND w.booking_ids = p_booking_ids
      AND (public.can_access_classroom_whiteboard(p_booking_ids, true)
        OR (auth.uid() = ANY(w.allowed_student_ids) AND public.can_access_classroom_whiteboard(p_booking_ids, false)))
  );
$$;
REVOKE ALL ON FUNCTION public.can_draw_on_classroom_whiteboard(TEXT, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_draw_on_classroom_whiteboard(TEXT, TEXT[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_set_classroom_whiteboard_students(p_booking_ids TEXT[], p_student_ids UUID[])
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.can_access_classroom_whiteboard(p_booking_ids, true)
    AND COALESCE(
      p_student_ids <@ ARRAY(
        SELECT DISTINCT b.student_id FROM public.tutor_bookings b WHERE b.id = ANY(p_booking_ids)
      ), false
    );
$$;
REVOKE ALL ON FUNCTION public.can_set_classroom_whiteboard_students(TEXT[], UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_set_classroom_whiteboard_students(TEXT[], UUID[]) TO authenticated;

ALTER TABLE public.classroom_whiteboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classroom_whiteboard_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Booking participants read classroom whiteboards" ON public.classroom_whiteboards;
CREATE POLICY "Booking participants read classroom whiteboards"
  ON public.classroom_whiteboards FOR SELECT TO authenticated
  USING (public.can_access_classroom_whiteboard(booking_ids));

DROP POLICY IF EXISTS "Tutors create classroom whiteboards" ON public.classroom_whiteboards;
CREATE POLICY "Tutors create classroom whiteboards"
  ON public.classroom_whiteboards FOR INSERT TO authenticated
  WITH CHECK (public.can_access_classroom_whiteboard(booking_ids, true));

DROP POLICY IF EXISTS "Tutors update classroom whiteboards" ON public.classroom_whiteboards;
CREATE POLICY "Tutors update classroom whiteboards"
  ON public.classroom_whiteboards FOR UPDATE TO authenticated
  USING (public.can_access_classroom_whiteboard(booking_ids, true))
  WITH CHECK (public.can_set_classroom_whiteboard_students(booking_ids, allowed_student_ids));

DROP POLICY IF EXISTS "Booking participants read classroom board items" ON public.classroom_whiteboard_items;
CREATE POLICY "Booking participants read classroom board items"
  ON public.classroom_whiteboard_items FOR SELECT TO authenticated
  USING (public.can_draw_on_classroom_whiteboard(classroom_id, booking_ids)
    OR public.can_access_classroom_whiteboard(booking_ids));

DROP POLICY IF EXISTS "Allowed participants create classroom board items" ON public.classroom_whiteboard_items;
CREATE POLICY "Allowed participants create classroom board items"
  ON public.classroom_whiteboard_items FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid() AND public.can_draw_on_classroom_whiteboard(classroom_id, booking_ids));

DROP POLICY IF EXISTS "Owners or tutors update classroom board items" ON public.classroom_whiteboard_items;
CREATE POLICY "Owners or tutors update classroom board items"
  ON public.classroom_whiteboard_items FOR UPDATE TO authenticated
  USING (public.can_access_classroom_whiteboard(booking_ids, true)
    OR (created_by = auth.uid() AND public.can_draw_on_classroom_whiteboard(classroom_id, booking_ids)))
  WITH CHECK (public.can_access_classroom_whiteboard(booking_ids, true)
    OR (created_by = auth.uid() AND public.can_draw_on_classroom_whiteboard(classroom_id, booking_ids)));

GRANT SELECT, INSERT, UPDATE ON public.classroom_whiteboards TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.classroom_whiteboard_items TO authenticated;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.classroom_whiteboard_items;
    ALTER PUBLICATION supabase_realtime ADD TABLE public.classroom_whiteboards;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
