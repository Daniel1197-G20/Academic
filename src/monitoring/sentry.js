import * as Sentry from '@sentry/react';
import { supabase } from '../lib/supabase/client';

const dsn = import.meta.env.VITE_SENTRY_DSN;
const enabled = Boolean(dsn);
const sampleRate = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : fallback;
};

function scrubText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/\bBearer\s+[\w.-]+/gi, 'Bearer [Filtered]')
    .replace(/(access|refresh)?_?token[=: ]+[^\s&,;]+/gi, '$1token=[Filtered]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[Email]');
}

function scrubEvent(event) {
  if (event.request) {
    const requestUrl = event.request.url;
    if (requestUrl) {
      try {
        const url = new URL(requestUrl);
        url.search = '';
        url.hash = '';
        event.request.url = url.toString();
      } catch {
        event.request.url = '[Filtered URL]';
      }
    }
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
  }
  delete event.user;
  if (event.extra) delete event.extra;
  for (const exception of event.exception?.values || []) {
    if (exception.value) exception.value = event.tags?.feature === 'nexa-ai'
      ? 'NEXA operation failed.'
      : scrubText(exception.value);
  }
  for (const breadcrumb of event.breadcrumbs || []) {
    if (breadcrumb.data) delete breadcrumb.data;
    if (breadcrumb.message) breadcrumb.message = scrubText(breadcrumb.message);
  }
  return event;
}

if (enabled) {
  Sentry.init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
    sendDefaultPii: false,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true }),
    ],
    tracesSampleRate: sampleRate(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE, 0.05),
    replaysSessionSampleRate: sampleRate(import.meta.env.VITE_SENTRY_REPLAYS_SESSION_SAMPLE_RATE, 0),
    replaysOnErrorSampleRate: sampleRate(import.meta.env.VITE_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE, 0.1),
    beforeSend: scrubEvent,
    beforeSendTransaction: (event) => {
      if (event.request?.url) {
        try {
          const url = new URL(event.request.url);
          url.search = '';
          url.hash = '';
          event.request.url = url.toString();
        } catch {
          event.request.url = '[Filtered URL]';
        }
      }
      delete event.user;
      return event;
    },
  });
  Sentry.instrumentSupabaseClient(supabase, { tracing: true, breadcrumbs: true });
}

export { Sentry };
