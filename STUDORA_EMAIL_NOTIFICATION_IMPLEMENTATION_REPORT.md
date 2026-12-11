# Studora Email Notification Implementation Report

Date: 2026-12-01

## Executive status

The repository already contained a server-side Resend dispatcher, branded templates, email preferences, suppression checks, idempotency logging, a signed webhook handler, authenticated welcome/application routes, booking-payment dispatch, and an in-app notification system. This turn aligned welcome timing and idempotency with the requested first-sign-in/once-per-user behavior and changed email links/defaults to the stated `studora.online` domain.

This is **not production ready**. `studora.online` is now registered in the connected Resend account and the delivery webhook has been created, but Hostinger DNS has not been changed and Resend reports the domain as `not_started`. The sender is not verified, the webhook signing secret is not configured in the server deployment, and live delivery/webhook handling cannot be confirmed.

## Existing functionality found

- `server/email-service.js` is the single server-side Resend send path. It checks recipient syntax, suppression, optional preferences, records `email_logs`, uses provider idempotency keys, and processes webhook delivery events.
- `server/email-templates.js` contains Studora welcome, tutor application, booking, and campaign templates with HTML and plain-text content.
- Supabase migration `20261111200000_studora_resend_email_infrastructure.sql` defines preferences, suppressions, campaigns, and logs. Node/PGlite has a parallel email data store in `server/db.js`.
- The in-progress `20261201000000_studora_notifications.sql` migration defines user-owned in-app notifications and database event triggers. Existing notification history remains in place.
- Welcome is requested after an authenticated app load at `/api/email/welcome`; account verification remains handled by Supabase Auth.
- Booking notification dispatch is connected to the server-verified Paystack booking payment path. It runs asynchronously, so mail errors do not fail the booking response.
- Tutor application received mail checks the persisted applicant-owned submission. Decision mail checks the persisted decision and derives the recipient from trusted user records.
- Email settings and unsubscribe handling exist. Security preference is forced on; optional categories are checked before sending.

## Changes made in this turn

- Removed the legacy registration-time welcome send. Registration alone no longer triggers this message; the authenticated app load route is the trigger.
- Unified role welcome idempotency keys as `welcome:<userId>`, so a role change cannot make another role-specific welcome send eligible.
- Set server sample configuration and email links to `https://studora.online`; the sample sender is `Studora <notifications@studora.online>`. The live sender remains dependent on a verified Resend domain and must be configured only after verification.
- Added the existing Studora PNG mark to the shared email header at `https://studora.online/icons/studora-192.png`, alongside the Studora wordmark and tagline. All email templates using `renderEmailLayout()` inherit this branding. The PNG is used for email-client compatibility; its public URL must resolve from the deployed site for remote image display.
- No production credentials, database, DNS, domain, webhook, or real recipient were modified by these code changes.
- In this activation turn, registered `studora.online` for sending in Resend (region `us-east-1`, tracking disabled) and created the enabled webhook `https://studora.online/api/email/webhook/resend` for `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, and `email.failed`.
- No Hostinger DNS records were changed. Resend returned a signing secret for the new webhook; it must be set as `RESEND_WEBHOOK_SECRET` in the server deployment. It is not stored in this report or repository.

## Resend account and DNS

| Item | Observed status |
|---|---|
| `studora.online` registered in connected Resend account | Yes; sending enabled, receiving disabled, `us-east-1` |
| Domain verification | `not_started`; waiting for Hostinger DNS records |
| Resend webhook | Enabled at `https://studora.online/api/email/webhook/resend` with six delivery lifecycle events |
| Hostinger DNS changes | None made |

### Exact Hostinger DNS entries

In Hostinger hPanel → Domains → `studora.online` → DNS / Nameservers → DNS records, add these records. Use the record name/host exactly as shown (Hostinger appends the domain):

| Type | Name / Host | Value / Target | Priority | TTL |
|---|---|---|---:|---|
| TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDhEuaFoEkFxeAdHP8O2cEkQxxpGkTteFQdWPs8bnQVkGlJDZ+5MPszOmbmSI5guAYTb4Rm2GairjaxKH4bUdRnuPE9VkiozAKMa83Up7lK5WtMgz6/Lz48Es0/MO+qQwsyA9uLpW2YUbWDHod0Po48OpmYJTqQJOCRK1gy9YlroQIDAQAB` | — | Auto |
| MX | `send` | `feedback-smtp.us-east-1.amazonses.com` | 10 | Auto |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` | — | Auto |
| CNAME | `rsend` | `send.forge.rmta.net` | — | Auto |

These values came directly from the Resend domain record. They do not replace root (`@`) website records. Before adding, check for existing records at the same names. Do not create a second SPF value at `send`; if one already exists, stop and reconcile it rather than overwriting it. Likewise, do not replace an existing MX record at `send` without reviewing its use. Keep records DNS-only (no proxy/CDN). After all four records are saved and DNS has propagated, tell the agent; then trigger Resend verification and wait for `verified` before enabling the official sender.

## Environment configuration

Required server-only variables:

| Variable | Purpose |
|---|---|
| `RESEND_API_KEY` | Resend API access; keep server-side only |
| `RESEND_FROM_EMAIL` | Set to `Studora <notifications@studora.online>` only after the domain is verified |
| `RESEND_WEBHOOK_SECRET` | Verify Resend webhook signatures |
| `APP_URL` | Studora public application origin; currently defaulted to `https://studora.online` |
| `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` | Server-side recipient resolution where the existing server code requires Auth Admin access; never expose service role credentials to the browser |

`RESEND_REPLY_TO` is optional and defaults to `support@studora.online`. The local `.env` has a Resend key value present but the configured sender does not match the official identity. Presence of a key does not establish that it is valid. Do not copy any server credential into client-side variables.

Vercel CLI access is available for the linked production project `academic`. The following were added to its Production environment: `RESEND_API_KEY` (copied from the local server-only `.env` and stored as a hidden Secret), `RESEND_WEBHOOK_SECRET` (stored as a hidden Secret), `APP_URL` (`https://studora.online`), and `SUPABASE_URL` (matching the linked project). The following are **not** configured in production: `RESEND_FROM_EMAIL` (held until domain verification) and `SUPABASE_SERVICE_ROLE_KEY` (not present in local configuration; needs to be entered from Supabase project secrets). The environment changes take effect in a subsequent deployment; no deployment was made.

The Supabase project reference in `supabase/.temp/project-ref` matches the host in `.env` (`ermkkjkkxlqjrgpinrjt.supabase.co`). No value from `.env` credentials is reproduced here. The repository is configured for imperative migrations (`schema_paths` is empty). The Supabase CLI is v2.116.0; `supabase migration list --linked` could not read remote history because no Supabase CLI access token is available. The existing notification migration follows the existing email infrastructure migration and references its `user_email_preferences` and `email_logs` tables; its prerequisites exist in the repository. The migration is prepared locally but has not been applied.

## Event-to-email matrix

| Event | Recipient | Template / content | Existing trigger | Status |
|---|---|---|---|---|
| New account welcome | New authenticated user | Role-specific welcome | First authenticated app load calls `/api/email/welcome`; common user idempotency key | Connected in code; live send unverified |
| Account verification | New account | Supabase Auth configured message | Supabase Auth | Separate from Studora welcome; deployment settings unverified |
| New paid tutor booking | Tutor | Booking received | Server verifies Paystack payment and reads persisted booking | Connected in code; only after verified paid booking |
| Booking/payment confirmation | Student | Booking confirmed | Same verified payment path | Connected in code; live send unverified |
| Booking accepted | Student | No dedicated decision template | Tutor status changes through client/RPC | In-app status notification exists; email unsupported |
| Booking rejected/cancelled | Student | No dedicated decision template | Tutor status changes through client/RPC | In-app status notification exists; email unsupported |
| Booking cancelled by student | Tutor | No dedicated cancellation template/producer found | No reliable cancellation email producer found | Unsupported |
| Booking rescheduled | Student and tutor | No reschedule template/producer found | No supported reschedule event found | Unsupported |
| Payment failed | Relevant user | No dedicated failure template | No verified booking payment-failure event path found | Unsupported; no speculative email added |
| Upcoming booking reminder | Student and tutor | No reminder template | No reliable scheduler found | Unsupported |
| Tutor application submitted | Applicant | Application received | Client calls authenticated endpoint after persisted submission | Connected in code; live send unverified |
| Tutor application approved/rejected | Applicant | Approved/rejected template | Admin event path checks saved application state | Connected in code; recipient service lookup needs production credentials |
| Payout update | Tutor | No payout email template/event connection found | Payout financial state exists, but no email producer found | Unsupported |
| Security/account changes | User | No complete event/template mapping found | No corresponding event producers found in inspected paths | Unsupported beyond existing security preference setting |
| Academic/study updates | User | No email template/event producer found | Study features exist, but no email event producer found | Unsupported |
| Product announcements | Eligible users | Existing campaign template | Admin campaign dispatcher | Connected in code; preference/suppression rules apply; live send unverified |

In-app notifications and email are separate: the in-app notification table/history remains available even when a user disables optional email categories.

## Central dispatch, preferences, and security

- Resend SDK and API key are referenced from server code only.
- The implemented transactional email paths converge on `server/email-service.js::sendEmail()`: welcome (`/api/email/welcome`), booking/payment (`/api/tutors/booking/verify` → `sendBookingNotifications`), tutor application submission/decision (`/api/tutors/applications/notify-received` and `/api/admin/tutor-applications/notify` → `sendTutorApplicationStatusEmail`), and campaign sends. No direct Resend SDK calls outside the central email service were found in the server event producers inspected.
- Supabase Auth verification mail is an intentional provider-auth flow and stays distinct from Studora's post-auth welcome. In-app database triggers create notification history only; they do not send email.
- Persisted tutor booking accept/reject status changes are performed from the client through the `tutor_respond_booking` RPC (with a direct Supabase update fallback). They bypass email dispatch today. The current migration creates in-app booking notifications, but there is no booking decision/cancellation email handler. This remains an identified producer gap; no duplicate trigger or speculative notification was added.
- Existing tutor application submission and admin decision paths call the central dispatcher after checking persisted state. Payout, payment failure, account-change, and academic event producers do not currently have email connections in the inspected flows.
- Accepted mail is logged as `sent`; `delivered` is set only after the corresponding verified provider webhook event. This avoids treating API acceptance as inbox delivery.
- Existing event ledger deduplicates webhook IDs. The webhook route verifies the raw body using Resend's Svix headers and `RESEND_WEBHOOK_SECRET`.
- Suppression lookup fails closed; invalid recipients are blocked. Optional sends are blocked when preferences cannot be resolved.
- Email logs, preference rows, idempotency state, and the Supabase business data currently span Supabase and Node/PGlite. There is no durable Supabase transactional email outbox/worker. This split and the recovery of stuck `pending` records remain reliability risks.
- The Resend webhook exists and is enabled, but its endpoint has not been verified with a signed delivery request. Store its signing secret as `RESEND_WEBHOOK_SECRET` in the production server environment; do not place it in frontend variables or source control.
- The current in-progress notification migration has not been applied to a live Supabase project. Its RLS/Realtime runtime behavior remains unverified.

## Verification evidence

Performed in this turn:

- `node --check server/api.js`, `node --check server/email-service.js`, and `node --check server/email-templates.js` passed.
- `npm run build` passed. Vite reported the existing large-chunk warning.
- `git diff --check` identified trailing spaces in two edited template lines; those spaces were removed. Re-run before handoff.
- Resend MCP inspection confirmed `studora.online` status `not_started`, returned the four exact DNS records above, and confirmed the webhook endpoint and event subscriptions.
- Vercel production variable listing confirmed the four added variable names and their Production scope without printing stored values. `RESEND_FROM_EMAIL` and `SUPABASE_SERVICE_ROLE_KEY` are still absent.
- Supabase project link metadata and `.env` URL host match. Remote migration history could not be queried because the CLI access token is unavailable.

Not performed: live registration/sign-in with controlled accounts, real Resend email delivery, booking/payment lifecycle end-to-end, valid/invalid signed HTTP webhook requests, live Supabase migration/RLS/Realtime, preference/unsubscribe delivery checks, and transient-provider retry exercises. No production/test accounts or real users were emailed in this turn. The existing `STUDORA_NOTIFICATION_SYSTEM_REPORT.md` records earlier isolated PGlite checks; those checks do not prove production Supabase or Resend behavior.

Local dry-run after Resend/Vercel activation: an in-memory (`NODE_ENV=test`) API flow created a temporary `.invalid` account, confirmed registration produced zero email logs, logged in, called the authenticated welcome endpoint twice, and confirmed both requests reused one `welcome:<userId>` log. `RESEND_API_KEY` and sender were explicitly blank and the only mocked fetch was the local Supabase-profile lookup. The dispatcher recorded a local failed attempt because Resend was disabled; no provider connection or email send occurred. The test database was closed and discarded, so no account remains.

## Remaining work before production

1. Add the four exact DNS records above in Hostinger after checking same-name records; tell the agent once saved so Resend verification can be started.
2. Set `RESEND_FROM_EMAIL=Studora <notifications@studora.online>` in Vercel Production only after Resend verifies the domain. Add `SUPABASE_SERVICE_ROLE_KEY` from the linked Supabase project's server-side secrets so existing tutor recipient resolution works.
3. Verify that the deployed public app origin routes `/api/email/webhook/resend` to this repository's `api/index.js` handler. The Resend webhook has been created, but endpoint reachability/signature acceptance has not been tested.
4. Authenticate Supabase CLI for project `ermkkjkkxlqjrgpinrjt`, inspect the remote migration list to confirm prerequisites/order, then apply the existing notification migration and verify RLS, Realtime publication, and preferences against the live project.
5. Connect persisted booking decisions/cancellations and any supported reschedule, payment failure/refund, payout, security, and academic events through a reliable server/outbox path. Current client-originated state changes can bypass server-side dispatch.
6. Consolidate email preferences, idempotency, suppression, delivery logs, and retry/outbox state into one durable production store and add safe transient retry/reconciliation behavior.
7. Run the requested controlled end-to-end tests using test accounts/provider test recipients, including deduplication, preferences, suppression, and webhook replay. No delivery should be called successful until provider webhook evidence supports that status.

## Acceptance

Partial implementation only. The domain is registered and the webhook configured, but DNS is pending, sender verification and production environment configuration are incomplete, remote migration history is unauthenticated, event gaps remain, and live database/provider flows have not been tested. Do not treat this system as production-ready yet.
