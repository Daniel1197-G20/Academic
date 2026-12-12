BEGIN;

DO $$
DECLARE
  function_oid OID := 'public.initialize_booking_payment(uuid, text, text, text, text)'::regprocedure;
  function_row RECORD;
BEGIN
  SELECT p.proowner, p.prosecdef, p.proconfig, p.prosrc
  INTO function_row
  FROM pg_proc p WHERE p.oid = function_oid;

  IF NOT has_function_privilege('authenticated', function_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated cannot execute initialize_booking_payment';
  END IF;
  IF has_function_privilege('anon', function_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'anon or PUBLIC can execute initialize_booking_payment';
  END IF;
  IF has_function_privilege('service_role', function_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role has unnecessary direct execution of initialize_booking_payment';
  END IF;
  IF NOT function_row.prosecdef THEN
    RAISE EXCEPTION 'initialize_booking_payment is not SECURITY DEFINER';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM unnest(function_row.proconfig) AS setting
    WHERE setting = 'search_path=pg_catalog, public, pg_temp'
  ) THEN
    RAISE EXCEPTION 'initialize_booking_payment has an unexpected search_path';
  END IF;
  IF function_row.prosrc NOT ILIKE '%auth.uid()%' THEN
    RAISE EXCEPTION 'initialize_booking_payment does not validate the caller identity';
  END IF;
  IF function_row.proowner IN (
    SELECT oid FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
  ) THEN
    RAISE EXCEPTION 'initialize_booking_payment is owned by an API role';
  END IF;
END;
$$;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
  BEGIN
    PERFORM public.initialize_booking_payment(NULL, NULL, NULL);
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'authenticated was denied EXECUTE on initialize_booking_payment';
    WHEN raise_exception THEN
      IF SQLERRM = 'Authentication required.' THEN RETURN; END IF;
      RAISE;
  END;
  RAISE EXCEPTION 'unauthenticated call unexpectedly passed the RPC auth check';
END;
$$;

RESET ROLE;
SET LOCAL ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM public.initialize_booking_payment(NULL, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN;
  END;
  RAISE EXCEPTION 'anon unexpectedly executed initialize_booking_payment';
END;
$$;

ROLLBACK;
