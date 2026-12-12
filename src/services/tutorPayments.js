import { supabase } from '../lib/supabase/client';

async function invokeTutorPayment(body) {
  const { data, error } = await supabase.functions.invoke('tutor-payments', { body });
  if (!error) return data;

  let message = error.message || 'Tutor payment request failed.';
  try {
    const response = error.context;
    if (response && typeof response.json === 'function') {
      const payload = await response.json();
      if (payload?.error) message = payload.error;
    }
  } catch {
    // Use the Functions client message when the response has no JSON body.
  }
  throw new Error(message);
}

export async function startTutorPayment(bookingId) {
  return invokeTutorPayment({ action: 'checkout', bookingId });
}

export async function verifyTutorPayment(reference) {
  return invokeTutorPayment({ action: 'verify', reference });
}
