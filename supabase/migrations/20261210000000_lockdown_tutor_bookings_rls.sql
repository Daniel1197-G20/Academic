-- Lock down public.tutor_bookings against direct client INSERT/UPDATE/DELETE.
-- All booking creation, payment confirmation, tutor acceptance/rejection, and
-- session completion must go through SECURITY DEFINER RPCs or service_role.

REVOKE INSERT, UPDATE, DELETE ON TABLE public.tutor_bookings FROM anon, authenticated;

DROP POLICY IF EXISTS "Students can create bookings" ON public.tutor_bookings;
DROP POLICY IF EXISTS "Students and tutors can update their bookings" ON public.tutor_bookings;
