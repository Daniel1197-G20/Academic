BEGIN;

-- PostgreSQL may render UTC timestamptz values with a short +00 suffix.
-- Accept that form so new bookings populate scheduled_at and existing rows
-- with the same representation can be repaired.
UPDATE public.tutor_bookings
SET scheduled_at = slot_time::timestamptz
WHERE scheduled_at IS NULL
  AND slot_time ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$';

CREATE OR REPLACE FUNCTION public.set_tutor_booking_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.slot_time ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$' THEN
    NEW.scheduled_at := NEW.slot_time::timestamptz;
  ELSE
    NEW.scheduled_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_tutor_booking_schedule()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
