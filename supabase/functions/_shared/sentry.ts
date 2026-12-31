import * as Sentry from 'npm:@sentry/deno@^8';

const dsn = Deno.env.get('SENTRY_EDGE_DSN') || Deno.env.get('SENTRY_DSN');
if (dsn) {
  Sentry.init({
    dsn,
    environment: Deno.env.get('SENTRY_ENVIRONMENT') || 'production',
    release: Deno.env.get('SENTRY_RELEASE') || undefined,
    defaultIntegrations: false,
    sendDefaultPii: false,
    tracesSampleRate: Number(Deno.env.get('SENTRY_TRACES_SAMPLE_RATE') || '0.05'),
  });
}

export function withSentry(feature: string, handler: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const requestId = request.headers.get('x-request-id') || request.headers.get('sb-request-id') || undefined;
    try {
      const run = () => handler(request);
      const response = dsn
        ? await Sentry.startSpan({ name: `${feature} ${request.method}`, op: 'http.server' }, run)
        : await run();
      if (response.status >= 500 && dsn) {
        Sentry.withScope((scope) => {
          scope.setTag('feature', feature);
          scope.setTag('http.method', request.method);
          scope.setTag('http.status_code', String(response.status));
          scope.setContext('request', { function: feature, request_id: requestId });
          Sentry.captureMessage(`Supabase Edge Function ${feature} returned ${response.status}`, 'error');
        });
        await Sentry.flush(1500);
      }
      return response;
    } catch (error) {
      if (dsn) {
        Sentry.withScope((scope) => {
          scope.setTag('feature', feature);
          scope.setTag('http.method', request.method);
          scope.setContext('request', { function: feature, request_id: requestId });
          Sentry.captureException(feature === 'nexa-ai' ? new Error('NEXA operation failed.') : error);
        });
        await Sentry.flush(1500);
      }
      return new Response(JSON.stringify({ error: 'Internal function error.' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }
  };
}
