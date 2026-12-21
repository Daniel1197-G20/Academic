-- Store the ID name checked by an administrator when verifying a payout account.
ALTER TABLE public.tutor_payout_profiles
  ADD COLUMN IF NOT EXISTS identity_verified_name TEXT;

COMMENT ON COLUMN public.tutor_payout_profiles.identity_verified_name IS
  'Full name on the tutor government ID, entered by an administrator after checking it against the Paystack-resolved bank account name.';

CREATE OR REPLACE FUNCTION public.protect_payout_identity_name()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.identity_verified_name IS DISTINCT FROM OLD.identity_verified_name AND
     auth.role() = 'authenticated' AND NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Forbidden: verified identity names are controlled by administrators.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_payout_identity_name ON public.tutor_payout_profiles;
CREATE TRIGGER trg_protect_payout_identity_name
BEFORE UPDATE ON public.tutor_payout_profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_payout_identity_name();
