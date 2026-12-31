import * as Sentry from '@sentry/node';

const dsn = process.env.SENTRY_BACKEND_DSN || process.env.SENTRY_DSN;
const sampleRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.05);

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    release: process.env.SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA || undefined,
    sendDefaultPii: false,
    tracesSampleRate: Number.isFinite(sampleRate) ? Math.min(1, Math.max(0, sampleRate)) : 0.05,
    beforeSend(event) {
      if (event.request) {
        const req = event.request;
        if (req.url) {
          try {
            const url = new URL(req.url);
            url.search = '';
            url.hash = '';
            req.url = url.toString();
          } catch {
            req.url = '[Filtered URL]';
          }
        }
        delete req.data;
        delete req.cookies;
        delete req.headers;
        delete req.query_string;
      }
      delete event.user;
      delete event.extra;
      for (const item of event.exception?.values || []) {
        if (item.value) item.value = event.tags?.feature === 'nexa-ai'
          ? 'NEXA operation failed.'
          : item.value.replace(/\bBearer\s+[\w.-]+/gi, 'Bearer [Filtered]');
      }
      return event;
    },
  });
}

export { Sentry };
