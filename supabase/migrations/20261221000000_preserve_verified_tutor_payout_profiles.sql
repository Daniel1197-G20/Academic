-- Keep a verified payout profile verified when the same destination is saved
-- again, and invalidate server-issued payout credentials when it changes.
CREATE OR REPLACE FUNCTION public.protect_payout_profile_verification()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Clients cannot set verification or Paystack credentials themselves.
  IF NEW.is_verified IS DISTINCT FROM OLD.is_verified AND NEW.is_verified = true THEN
    IF auth.role() = 'authenticated' AND NOT public.is_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Forbidden: Payout account verification is controlled server-side only.';
    END IF;
  END IF;

  IF (NEW.paystack_recipient_code IS DISTINCT FROM OLD.paystack_recipient_code OR
      NEW.paystack_subaccount_code IS DISTINCT FROM OLD.paystack_subaccount_code) THEN
    IF auth.role() = 'authenticated' AND NOT public.is_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Forbidden: Paystack integration codes are controlled server-side only.';
    END IF;
  END IF;

  -- A changed destination must be re-verified and receive a fresh recipient.
  IF NEW.bank_code IS DISTINCT FROM OLD.bank_code OR
     NEW.account_number IS DISTINCT FROM OLD.account_number THEN
    NEW.is_verified := false;
    NEW.verified_at := NULL;
    NEW.paystack_recipient_code := NULL;
    NEW.paystack_subaccount_code := NULL;
  END IF;

  NEW.updated_at := CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;
