-- Repair deployments where the original lifecycle migration did not leave
-- the authenticated client role with access to the tutor session RPC.
REVOKE EXECUTE ON FUNCTION public.start_tutor_booking_session(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_tutor_booking_session(TEXT) TO authenticated;
