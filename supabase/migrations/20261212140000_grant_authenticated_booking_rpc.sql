-- Booking requests run with the student's JWT, so PostgREST executes this RPC
-- as authenticated. Payment checkout remains a separate server route.
REVOKE ALL ON FUNCTION public.initialize_booking_payment(UUID, TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.initialize_booking_payment(UUID, TEXT, TEXT, TEXT, TEXT)
  TO authenticated;

ALTER FUNCTION public.initialize_booking_payment(UUID, TEXT, TEXT, TEXT, TEXT)
  SET search_path = pg_catalog, public, pg_temp;
