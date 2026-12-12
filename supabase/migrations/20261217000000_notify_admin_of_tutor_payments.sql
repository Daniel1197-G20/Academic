BEGIN;

CREATE OR REPLACE FUNCTION public.notify_admin_tutor_payment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE admin_user_id UUID;
BEGIN
  IF NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid' THEN
    FOR admin_user_id IN
      SELECT id FROM public.profiles WHERE role = 'admin'
    LOOP
      INSERT INTO public.notifications (user_id, event_key, category, title, message, action_path)
      VALUES (
        admin_user_id,
        'admin:tutor-payment:' || NEW.id,
        'payment',
        'Tutor session payment received',
        'A student payment of ₦' || to_char(NEW.session_price_kobo::numeric / 100, 'FM999,999,999,990.00') ||
          ' was verified. Studora commission: ₦' || to_char(NEW.platform_commission_amount_kobo::numeric / 100, 'FM999,999,999,990.00') || '.',
        '/payments'
      )
      ON CONFLICT (user_id, event_key) DO NOTHING;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_admin_tutor_payment ON public.tutor_bookings;
CREATE TRIGGER trg_notify_admin_tutor_payment
  AFTER UPDATE OF payment_status ON public.tutor_bookings
  FOR EACH ROW EXECUTE FUNCTION public.notify_admin_tutor_payment();
REVOKE EXECUTE ON FUNCTION public.notify_admin_tutor_payment()
  FROM PUBLIC, anon, authenticated, service_role;

-- Ensure the just-completed live payment is visible as an admin alert too.
INSERT INTO public.notifications (user_id, event_key, category, title, message, action_path)
SELECT admin.id,
  'admin:tutor-payment:' || booking.id,
  'payment',
  'Tutor session payment received',
  'A student payment of ₦' || to_char(booking.session_price_kobo::numeric / 100, 'FM999,999,999,990.00') ||
    ' was verified. Studora commission: ₦' || to_char(booking.platform_commission_amount_kobo::numeric / 100, 'FM999,999,999,990.00') || '.',
  '/payments'
FROM public.tutor_bookings booking
CROSS JOIN public.profiles admin
WHERE admin.role = 'admin'
  AND booking.payment_status = 'paid'
  AND booking.updated_at >= now() - interval '30 minutes'
ON CONFLICT (user_id, event_key) DO NOTHING;

COMMIT;
