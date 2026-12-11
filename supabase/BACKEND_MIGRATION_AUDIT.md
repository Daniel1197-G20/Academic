# Supabase Backend Migration Audit

Audit date: 2026-11-18

This is a working migration record. It records repository changes and the linked `studora` Supabase deployments completed on 2026-11-18. No secret values are included.

## Target architecture

- Supabase Auth owns registration, login, sessions, identity and recovery.
- Supabase Postgres is the sole durable application database.
- Browser code uses the Supabase URL and publishable/anon key only; RLS enforces user-level access for browser queries.
- Supabase Edge Functions own privileged server operations, external-provider calls and webhooks. Function secrets hold provider credentials and any necessary server-only Supabase credential.
- Vite frontend is static and calls Supabase directly for RLS-safe operations, and Edge Functions for privileged or workflow operations.

## Current state found in the repository

| Area | Current implementation | Migration status |
|---|---|---|
| Browser Supabase client | `src/lib/supabase/client.js` uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` | Client setup exists; safe public credential pattern |
| Frontend API | `src/services/api/client.js` uses Supabase for academic, study planner, profile and billing slices when a Supabase session exists; several route families still call `/api/*` | Partial cutover; Node API remains necessary |
| API runtime | `server/api.js`, dispatched by `api/index.js` / `server/index.js` | Node request/response API; not Fetch-style Edge Function handlers |
| Runtime database | `server/db.js` creates PGlite and the live API services issue SQL against it | Not yet Supabase Postgres; Vercel path is ephemeral `/tmp` |
| Supabase schema | 25 local SQL migrations and seed data | All migrations are applied to the linked `studora` project; academic/study RPCs, security grants, billing fulfillment and recurring-renewal RPCs, and Paystack test-plan mappings are included |
| Edge Functions | `billing` handles authenticated subscription actions; `paystack-webhook` accepts Paystack callbacks with JWT verification disabled and HMAC verification required | Both are deployed and active; webhook signing secret is not configured yet; tutor payout webhook events remain on Node |
| Auth | `AuthPage.jsx` uses Supabase Auth for registration and login; one development demo fallback still calls the local API | Supabase Auth is the primary identity path; legacy fallback and downstream API routes remain |
| Secrets | `.env*` is ignored by Git; provider secrets are stored in Supabase Function secrets | The Paystack test key, all three test-plan codes, and valid webhook signing secret are stored remotely; plan rows are mapped. Paystack still returns HTTP 403 to read-only plan lookups, so checkout is unverified. Resend and Stream server secrets remain configured remotely |
| Payments | Subscription Paystack API calls are in the deployed Edge Function; fulfillment uses a transactional service-role-only RPC; tutor finance and webhook processing remain on Node | Billing subscription slice deployed; sandbox payment flow and webhook migration still need acceptance checks |

The linked active project is `studora`. On 2026-11-18, remote migration history showed seven local migrations pending; all seven were applied, followed by six RPC/security/configuration migrations. The first push stopped on an unqualified `pgcrypto` function; it was fixed to use `extensions.gen_random_bytes`, and the remaining migrations then applied. A follow-up security migration revoked anonymous execution from privileged financial RPCs and removed the trigger that auto-confirmed all new email addresses. The billing and renewal RPCs were deployed, and three user-confirmed Paystack test-plan codes were mapped to their matching database plans. Remote history was rechecked: all 25 local migrations match remote history. The `billing` function is active with JWT verification enabled; `paystack-webhook` is active with JWT verification disabled. Remote privilege query confirmed only `service_role` can execute payment fulfillment and renewal RPCs.

The linked project currently has no physical backups listed and PITR is disabled. Eight Auth users and matching profiles existed during the initial check; academic and payment tables were empty. Schema changes applied above were additive, but a production data migration still requires a backup/export plan.

## API route inventory

`server/api.js` contains 64 route families (including dynamic route families). All currently pass through the Node API. Grouped migration units:

| Group | Route families | Suggested backend treatment |
|---|---|---|
| Identity and privacy | auth register/login/me/export/account, consent, profile | Supabase Auth plus RLS-safe profile/consent operations; account deletion and export need explicit policy/workflow |
| Academic records | scales, records, settings, semesters, courses, academic profile/curriculum/analysis | Direct PostgREST for simple owned data; SQL RPC or function for multi-step/derived workflows |
| Study planning | plans, logs, streak, preferences, daily questions/plans/tasks | Postgres/RLS for stored state; Edge Function or RPC for generation and multi-row state transitions |
| Study sessions and practice | session start/history/heartbeat/pause/resume/complete/visibility, practice start/submit | RPCs/transactional DB functions for atomic transitions; verify ownership on each call |
| Documents and learning | documents list/upload/search/reprocess/resources and per-document read/update/delete | Private Storage for files, Postgres metadata/chunks, functions for extraction/embedding/search and provider calls |
| AI | query/chat/conversations/messages, prep | Edge Functions for model calls; persist conversations and messages with ownership policies |
| Billing | plans/subscription/entitlements/checkout/verify/cancel/history/admin billing; Paystack webhook | User billing history now reads through RLS; subscription mutations use `billing`; subscription webhook events use `paystack-webhook`. Tutor payout webhook events remain on Node |
| Tutor marketplace finance | banks, booking initialize/verify/complete, earnings, withdrawal, admin payout review, booking | Functions/RPCs; high-risk money movement, role checks, idempotency and audit log required |
| Communications | Resend webhook/unsubscribe/admin notify/campaigns; Stream token/conversation; video token | Edge Functions for provider secrets and authorization; webhook signature validation and replay protection |
| Analytics | advanced analytics | RLS-safe queries or restricted RPC; define data minimization and admin access |

The route list is based on the route conditions in `server/api.js`; it is an inventory, not proof that every branch has been exercised or that its authorization is correct.

## Schema and identity findings

- A name-level comparison found **38 tables created by `server/db.js`**. **35 names** also occur in migrations; the absent runtime names are `users`, `ai_chat_conversations`, and `ai_chat_messages`.
- Name matches do not establish column, type, constraint, index, trigger, seed-data, or policy compatibility.
- The current PGlite schema uses text IDs in `users` and text foreign keys to `users`. Supabase migrations commonly use UUIDs referencing `auth.users`. This is a breaking identity and foreign-key model mismatch, not a simple connection-string replacement.
- Current registration stores custom `scrypt` password hashes, while Supabase Auth owns passwords and sessions. Decide account linking and password reset/import behavior before moving accounts.
- The migration note flags later migrations mixing `auth.users` and `public.users` assumptions. Reconcile those migrations and inspect remote history before applying any of them.
- The migrations include RLS policies, but this repository audit did not verify coverage and behavior for every exposed table, view, function, and Storage bucket. Do not treat table-name coverage as security approval.
- PGlite seed/demo records must not be copied into production as real users or real financial state.

## Secret-handling findings

- `VITE_*` values are bundled into browser code. Keep only public identifiers and publishable/anon credentials there.
- The browser client currently consumes the anon key, which is an expected public credential when RLS is correct.
- Server code reads service-role and provider keys from process environment. The tutor finance service has a server-only service-role client, but other server paths can fall back from service-role to anon. That fallback can silently change authorization behavior; replace it with explicit least-privilege behavior during migration.
- The server code contains mock/test credential fallbacks. Ensure production fails closed when required provider secrets are absent; never let a mock credential path enable production payment or webhook behavior.
- `.env` and `.env.local` are ignored in this checkout. This does not prove that every local value is safe, that a value was never committed historically, or that hosted environment variables are correctly scoped. Local values were inspected programmatically without printing them.
- Supabase Edge Function secrets should hold third-party secrets (Paystack, Resend, AI provider, Stream, video provider). Use Supabase-managed function credentials for Supabase access where possible; do not copy a service-role or secret key into Vite variables, SQL migrations, logs, or source control.
- A follow-up key audit found a duplicate placeholder Paystack entry and a non-placeholder test key in local `.env`. The placeholder and placeholder webhook value were cleared; the test key was uploaded to Supabase secrets. The Paystack test API returned HTTP 403 during a read-only plans request. The repository history does not list `.env` or `.env.local` as tracked paths, and no private local provider credential was found in the built browser JavaScript.
- `PAYSTACK_WEBHOOK_SECRET`, `STREAM_API_SECRET`, and `RESEND_API_KEY` are server-only. Stream and Resend secrets are in Supabase Function secrets, but their current Node API consumers have not all been migrated to Edge Functions. `GROK_API_KEY`, `ZEGOCLOUD_SERVER_SECRET`, `RESEND_WEBHOOK_SECRET`, and a usable Paystack key are not configured in this local environment.
- Browser values prefixed `VITE_` are public by design. This checkout uses Supabase anon/publishable, Paystack public, Stream API, Firebase project API, and Zego app ID values only as client identifiers; keep RLS/provider rules and key restrictions in place. Supabase secret/service-role keys and Paystack/Stream server secrets must never use a `VITE_` prefix.
- The Node tutor-finance service now fails startup in production unless a live Paystack secret and a separate webhook signing secret are present; this prevents the development mock credential from enabling production payment flows.

## Recommended migration order and exit criteria

1. **Environment and baseline:** target project and remote migration history confirmed; current app behavior is inventoried. Still required: staging environment and recoverable backup/export plan.
2. **Identity and schema decision:** `auth.users` is the canonical identity for existing Supabase data. Core schema migrations are applied, but the complete legacy data map and password/account-linking plan remain open; `users`, `ai_chat_conversations`, and `ai_chat_messages` need explicit migration or retirement decisions.
3. **Supabase Auth cutover:** migrate signup/login/session refresh/logout/recovery, admin roles and deletion/export. Exit when legacy and new-account scenarios work in staging and authorization derives from verified Auth identity.
4. **Core data:** migrate profiles, preferences, semesters, courses, plans, logs and consent; switch frontend paths from `/api` to RLS-safe PostgREST/RPC. Exit when CRUD, ownership boundaries and data reconciliation pass.
5. **Study, practice, documents and AI:** move transactional study workflows into RPCs/functions; move document files to private Storage; move AI and other provider calls into Edge Functions. Exit when data ownership, limits, retries and failure paths are verified.
6. **Tutor/payments:** subscription checkout, verification, cancellation and admin metrics are now in the billing function; still migrate the Paystack webhook, tutor booking/ledger/payout and admin money actions. Add idempotency and signature checks; test provider sandbox and duplicate/out-of-order events. Exit only after balances and booking state reconcile.
7. **Communications and remaining routes:** migrate email, Stream/video token issuance, campaigns, unsubscribe, analytics and admin routes. Remove Node/PGlite dependencies only after route parity is confirmed.
8. **Staging and production rollout:** test against a staging Supabase project, validate backups/restore and monitoring, reconcile migrated records, then use a controlled cutover with a rollback path. Remove old runtime only after the rollback window closes.

## Estimate

For one experienced full-stack engineer working full time, a reasonable planning range is **15–25 working days** for implementation, staging verification and a controlled cutover, assuming the current business behavior is retained and no large production data cleanup is needed. Identity, schema reconciliation, and payments account for most uncertainty. A second engineer or parallel work can reduce calendar time, but does not remove integration and cutover checks.

This is not a guarantee of zero defects. A safer release target is no known critical authorization/data-loss/payment defects, validated restore capability, and passing acceptance checks in staging before production cutover. The exact estimate should be revised after inspecting the deployed project, actual user/data volume, hosting configuration, and provider webhook configuration.

## Scope of this audit

Migration is partial. Remote schema and function deployment are complete for the migrated slices, and the frontend production build succeeds. The test-format Paystack key, all three confirmed sandbox plan codes and webhook signing secret are stored remotely. The deployed subscription webhook passed a synthetic signed ping (HTTP 200), but this does not verify Paystack API authorization; Paystack plan lookups still return HTTP 403, so no payment test has succeeded. Tutor payout webhooks remain on Node; no real webhook event was exercised; no backup/PITR was enabled; no static frontend deployment or full Node/PGlite retirement was performed. Remaining backend route families and data reconciliation must be completed before calling the migration finished.
