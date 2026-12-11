# Studora Notification System Report

Date: 2026-12-01

## Audit findings

- The main app had a notification badge and cross-device `syncEngine` count message, but no `public.notifications` table, notification API, durable history, or real unread-count query. `platformStore` contains seeded demo notification rows and booking-generated local mock rows; these are not used for the authenticated bell.
- The app authenticates with Supabase. Tutor applications, bookings, and payment confirmation are persisted in Supabase. Legacy server routes bridge authenticated Supabase IDs into local PGlite for older endpoints.
- The existing Resend migration defines `user_email_preferences`, `email_suppressions`, `email_campaigns`, and `email_logs`, with RLS and an auth-user preference trigger. Campaign dispatch and templates exist in the Node server. No notification schema was present before this change.
- The tutor-application email endpoint was administrator-only and accepted its recipient address from the request body. The booking email code only ran when `result.booking` existed, while the payment verifier returned only a booking ID, so that path did not dispatch.
- The Resend webhook retained the raw request body and used the SDK signature verifier, but it also required a sending API key unnecessarily. The verifier now requires the signing secret and verifies the raw body through Resend's SDK.

## Implemented in this change

- Added a Supabase notification table migration with per-user ownership, event-key uniqueness, unread indexes, restricted `read_at` updates, and conditional Realtime publication membership.
- Added database-generated alerts for account welcome, paid tutor bookings, payment confirmation, booking status changes, and tutor application submission and decisions. Creation is idempotent by `(user_id, event_key)`.
- Added a responsive bell dropdown and `/notifications` history view. It reads actual user rows, queries exact unread count, supports loading/error/retry/empty states, read-one/read-all, action navigation, and a user-filtered Realtime subscription with cleanup.
- The dropdown reloads when opened as a fallback if Realtime is not enabled; the migration only adds the table to `supabase_realtime` when that publication already exists.
- Extended the existing email-preference row for tutor updates, general announcements, payment messages, and in-app category switches. Security alerts are forced on. The profile settings panel allows users to edit email and in-app preferences.
- Preference edits are saved to Supabase and mirrored to the existing Node/PGlite sender through an authenticated allowlisted route, so optional email checks see the user's change despite the current split data stores.
- Added database uniqueness for email idempotency keys, Resend provider idempotency keys for welcome, booking, application, and campaign mail, pre-send audit reservation, and recorded accepted/failed states. `sent` means Resend accepted the request; `delivered` is only set after a verified webhook event.
- Added a provider webhook event ledger so webhook event IDs are processed once, and delivery transitions are appended to each email log's `events_timeline`.
- Made suppression lookup fail closed, blocked optional mail if preference lookup fails, validates recipient email format, corrected campaign unsubscribe links to use the stored unsubscribe token, and restricted unsubscribe updates to that token.
- Unsubscribe updates the email-service preference row and mirrors the opt-out to Supabase by the token-resolved user ID when the server-only service-role credential is configured.
- Added authenticated welcome and tutor-application-received dispatch paths. Tutor application approval/rejection mail now resolves the application and decision from the database and resolves the recipient from trusted server data; it no longer trusts a request-supplied recipient address.
- The verified Paystack payment path now returns stored booking details and resolves the tutor's email through Supabase Admin Auth when server-side credentials are available. Email dispatch remains asynchronous and idempotent.
- Extended webhook event processing to record `email.delivery_delayed` and `email.failed` statuses and update campaign failure metrics. Terminal delivery, bounce, complaint, and failure statuses are protected from later nonterminal events.

## Resend templates and event connections

| Event | In-app | Email status |
|---|---|---|
| Supabase account creation | Welcome notification from auth trigger | Role welcome is requested after authenticated app load; Resend result is recorded |
| Tutor application submitted | Triggered after saved status transition | Authenticated endpoint verifies submitted row before sending the existing received template |
| Tutor application approved/rejected | Triggered from saved status transition | Admin route checks saved decision and uses existing decision templates |
| Tutor booking/payment | Triggered only after persisted `payment_status = 'paid'` | API sends existing student/tutor booking templates after Paystack verification |
| Campaign promotional | No in-app row by default | Promotional opt-in, suppression, stored unsubscribe token, and idempotency are applied |
| General announcement | No in-app row by default | General-announcement preference is applied |
| Operational urgent campaign | No in-app row by default | Not controlled by optional marketing preferences; suppression still applies |

The templates in use are the existing welcome, tutor application received/approved/rejected, booking-confirmed student, booking-received tutor, and campaign announcement templates. No new email template was invented.

## Security and RLS

- Notification SELECT and UPDATE policies require `auth.uid() = user_id`. Authenticated users receive column-level UPDATE only for `read_at`; clients cannot insert/delete notifications or edit their ownership/content.
- Trusted `SECURITY DEFINER` database triggers create notifications; helper execution is revoked from client roles. Existing notification ownership policies are not weakened.
- Email campaigns and suppression data remain admin/server controlled under existing policies. Provider API keys remain server-side; no `VITE_` Resend secret was added.
- The webhook endpoint verifies Resend's `svix-id`, `svix-timestamp`, and `svix-signature` against the raw payload and configured signing secret before processing.
- Existing HTML templates escape names, rejection reasons, and URL fields. Campaign body HTML remains administrator-authored rich content and needs an explicit sanitization policy if untrusted users can author it.

## Files changed

- `supabase/migrations/20261201000000_studora_notifications.sql`
- `src/components/notifications/NotificationCenter.jsx`
- `src/components/notifications/EmailPreferencesPanel.jsx`
- `src/components/navigation/TopHeader.jsx`
- `src/App.jsx`
- `src/pages/profile/ProfilePage.jsx`
- `src/pages/tutor/BecomeTutorPage.jsx`
- `server/email-service.js`
- `server/tutor-financial-service.js`
- `server/api.js`
- `server/db.js`
- `admin/src/pages/ApplicationReviewPage.jsx`
- `admin/src/pages/CampaignsPage.jsx`

Existing user changes in `src/services/api/client.js` and pre-existing untracked audit documents were preserved.

## Verification performed

- `npm run build` passed. Vite emitted its existing large-chunk warning; no build errors occurred.
- `npm run admin:build` passed with the same large-chunk warning.
- `node --check` passed for the changed server modules.
- An isolated PGlite run applied the final migration and exercised the auth welcome, unverified-payment suppression, paid booking, application submission/approval transitions, in-app category preference, event uniqueness, and forced-on security preference.
- A no-credentials PGlite mail run verified failed-send logging, retry reuse of one idempotency row, duplicate-send suppression, webhook delivery transition, event timeline recording, and webhook replay deduplication.
- Source and migration inspection verified there was no pre-existing notification table and the Resend secret is referenced only by server-side code.
- No live Supabase migration was applied and no real Resend delivery, signed HTTP webhook request, mobile browser, or controlled Supabase account flow was executed. Those production paths remain unverified in this environment.
- The isolated PGlite setup verified migration syntax and trusted trigger behavior, but did not establish RLS isolation because its superuser connection context bypasses table policies. Confirm owner/foreign-user SELECT and UPDATE behavior against the deployed Supabase project before treating RLS as runtime-verified.

## Production steps and outstanding work

1. Apply the new Supabase migration to the target project and verify the `supabase_realtime` publication contains `public.notifications` (the migration adds it only if the publication already exists).
2. Configure server-only `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and `RESEND_WEBHOOK_SECRET`; point the Resend webhook to `/api/email/webhook/resend` and subscribe to sent, delivered, delivery delayed, bounced, complained, and failed events.
3. Ensure the server has `SUPABASE_SERVICE_ROLE_KEY` for tutor recipient resolution and secure admin-auth user lookup. It must not be exposed to Vite.
4. Run controlled student/tutor/admin account flows after migration: welcome, application submission and decisions, a verified test payment, preference changes, suppression, repeated event delivery, and valid/invalid signed webhooks. Use provider test recipients; do not use real users.
5. Email sending remains split between Supabase auth/application/booking persistence and the Node/PGlite email log/preferences implementation. The server bridges users when authenticated API requests arrive, but production should converge these records on the Supabase database or use a transactional outbox so recipient preferences, logs, idempotency, and provider delivery share one durable store.
6. There is no background outbox worker. Failed sends can be retried with the same idempotency key, while a process crash that leaves a row `pending` requires operational reconciliation; campaign jobs left `sending` also need a recovery path.
7. Account welcome mail fires on authenticated app load, not at the exact auth-user insert time. Accounts requiring email confirmation receive Supabase's configured verification message first; the Studora welcome message is sent after first authenticated load.
8. Booking change/cancellation transactional emails and a dedicated payment email template are not currently connected. In-app status updates are covered; email beyond the existing booking-confirmation templates remains outstanding.
9. The email preferences UI and server checks cover preference fields, but academic-reminder email producers do not yet exist. No speculative reminder emails were added.

## Acceptance status

The authenticated notification bell, persistent history, read actions, event-generated records, ownership RLS, and Realtime client subscription are implemented in code. The project build passes. Full acceptance is **not yet verified**: the migration has not been applied to a live Supabase project, live RLS/Realtime and mobile behavior were not exercised, Resend production configuration/delivery is unverified, and the PGlite/Supabase outbox split plus the outstanding event emails listed above still need production integration work.
