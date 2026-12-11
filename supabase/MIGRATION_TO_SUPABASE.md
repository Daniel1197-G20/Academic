# Migration to Supabase

## Target deployment

- Supabase Postgres for persistent application data.
- Supabase Auth for user authentication as the legacy Firebase/custom session flows are migrated.
- Supabase Edge Functions for server API routes and webhooks.
- Supabase Function secrets for server-only credentials.
- A static frontend host for the built Vite application. The browser will use only public configuration values.

The current Vercel API handler initializes PGlite from `server/db.js`. On Vercel, its data path is under `/tmp`, which is ephemeral. The existing Supabase migrations already define a substantial part of the target schema, but the API still reads and writes through PGlite and therefore is not yet using those migrations in production.

## Repository findings

- `supabase/config.toml` and a set of SQL migrations are already present.
- `api/index.js` initializes PGlite and dispatches all `/api/*` requests through `server/api.js`.
- `server/api.js` has a large Node-style router and reads request streams with `.on('data')`; an Edge Function needs a Fetch `Request`/`Response` boundary.
- `server/db.js` creates the PGlite schema and demo seed records. Production must use hosted Postgres and must not run demo-user seeding.
- `server/billing-service.js` and `server/tutor-financial-service.js` contain Paystack operations. These are good early candidates for Edge Function migration, but their current code depends on the existing database adapter and Node APIs.
- Some tables and RLS rules exist in migrations, but that does not prove the full runtime schema is covered. Compare all runtime-created tables and constraints against migrations before switching any traffic.

The Supabase CLI is authenticated and this repository is linked to the active project named `studora`. A read-only migration-history check found the remote database is applied through `20261106211500`; seven later migrations present locally are not yet applied remotely (`20261110000000`, `20261111000000`, `20261111010000`, `20261111200000`, `20261113000000`, `20261114000000`, and `20261114010000`). Do not run `db push` yet: the unapplied migrations mix references to `auth.users` and `public.users`, while the existing core migration uses UUID `auth.users` relationships and does not create the PGlite-style text `public.users` table. The local Supabase stack also cannot start in this environment because Docker/Podman is unavailable.

An initial name-level comparison found 35 of the 38 tables created by `server/db.js` also have a `CREATE TABLE` statement in the migrations. The missing runtime table names are `users`, `ai_chat_conversations`, and `ai_chat_messages`. The first needs an explicit decision about whether the app will use `auth.users` directly or retain a public profile/account mapping table. The two AI conversation tables need migration definitions or a documented replacement. This comparison does not yet validate columns, constraints, seed rows, or RLS policies.

There is also an identity incompatibility across tables whose names do match: the PGlite schema uses `users.id TEXT` and user foreign keys referencing that table, while the existing Supabase core and financial migrations reference UUIDs in `auth.users`. The PGlite account model also stores Firebase UIDs and custom `scrypt` password hashes. Therefore, the 35/38 result is only a table-name comparison, not evidence that those schemas can be used together. Do not apply a compatibility table or point the API at the existing schema until account identity, password migration/reset, and foreign-key ownership are designed together.

## Environment variable inventory

### Supabase Function secrets (server only)

Set these values in the Supabase Dashboard under Edge Function Secrets. Never add actual values to this file, source control, browser code, or chat.

- `PAYSTACK_SECRET_KEY`
- `PAYSTACK_WEBHOOK_SECRET`
- `PAYSTACK_PLAN_STUDENT_CODE`
- `PAYSTACK_PLAN_PRO_CODE`
- `PAYSTACK_PLAN_PREMIUM_CODE`
- `RESEND_API_KEY`
- `RESEND_WEBHOOK_SECRET`
- `STREAM_API_SECRET`
- `ZEGOCLOUD_SERVER_SECRET`
- `XAI_API_KEY` and/or `GROK_API_KEY` (confirm which provider variable is active before setting one)
- `APP_SECRET` (legacy application session signing; remove after Supabase Auth migration)
- `SUPABASE_JWT_SECRET` (legacy custom JWT verification; remove after Supabase Auth migration)
- `FIREBASE_MOCK_SECRET` (development/mock only; do not set in production)

`PAYSTACK_PUBLIC_KEY` is also read by the server billing module, but it is a public credential. It may be configured as server runtime config; the frontend uses `VITE_PAYSTACK_PUBLIC_KEY`.

Set non-secret server configuration as Function environment values only where required:

- `PAYSTACK_BASE_URL` (normally the Paystack API URL)
- `PAYSTACK_TUTOR_CALLBACK_URL`
- `PAYSTACK_LIVE_HTTP` (legacy test-mode override; do not enable in production without reviewing its behavior)
- `RESEND_FROM_EMAIL`
- `RESEND_REPLY_TO`
- `STREAM_API_KEY` (provider identifier; not a secret)
- `ZEGOCLOUD_APP_ID` (identifier; not a secret)
- `FIREBASE_PROJECT_ID` (only while legacy Firebase auth remains)
- `APP_URL` and `VITE_APP_URL` (application URL configuration; use the appropriate server/frontend name)

Supabase injects its own project URL and API keys into Edge Functions. Do not manually copy service-role or secret keys into frontend configuration.

### Browser-visible frontend configuration

These are public by design and are embedded in the built frontend. They are not secrets:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (or the current Supabase publishable key)
- `VITE_PAYSTACK_PUBLIC_KEY`
- `VITE_APP_URL`
- `VITE_STREAM_API_KEY`
- `VITE_ZEGOCLOUD_APP_ID`
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET` (only while Firebase is still used)

Never use a `VITE_` prefix for a secret. Vite exposes all `VITE_` values to browser code.

## Migration sequence

1. **Schema and data audit:** map every table, index, trigger, RPC, and RLS policy used by `server/db.js` and the server services to the existing migrations. Decide how current PGlite data will be exported and imported into Supabase Postgres.
2. **Authentication:** migrate sign-up, login, session validation, account recovery, and authorization to Supabase Auth. Choose and document how existing Firebase and custom-password accounts map into `auth.users`, including password reset or account-linking behavior. Preserve referential integrity; do not silently create duplicate users.
3. **Database cutover layer:** move runtime reads and writes from PGlite to Supabase Postgres. Keep privileged operations server-side and validate RLS for all client-accessible tables.
4. **Payments:** migrate Paystack checkout, verification, subscription events, tutor booking payments, payouts, and webhooks into Edge Functions. Keep webhook idempotency and signature verification, and point Paystack webhook configuration at the deployed function URL.
5. **Remaining API routes:** migrate academic, study, documents, AI, email, video, and chat endpoints in small route groups. Keep Node-only work that does not fit Edge Functions in a suitable worker until adapted.
6. **Frontend and rollout:** build the Vite frontend on a static host, set only public frontend values there, exercise the new backend against a staging Supabase project, then switch production traffic after data and payment reconciliation.

## Deployment prerequisites

Before deploying migrations or functions, select the Supabase project and link the local CLI to its project reference. Enter secret values directly in the Supabase Dashboard or use a local ignored env file with `supabase secrets set --env-file`; never commit that file. A production cutover also needs a verified backup/export of the existing database and a rollback plan.

