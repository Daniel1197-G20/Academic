# Studora Mobile Stability Audit Report

**Audit date:** 2026-11-21  
**Scope:** Student application only. Admin application was not modified.  
**Evidence limitation:** The three screen recordings referenced in the request were not present in the workspace, and no production browser console, network capture, server logs, or test account was supplied.

## 1. Executive summary

Inspected the Vite/React student application, its custom History API route handling, Supabase session restoration, storage compatibility wrapper, page error boundaries, API request timeout handling, and Vercel rewrite configuration. The production build succeeds. The Vercel configuration contains a catch-all rewrite to `/index.html`, so nested URLs are configured for SPA fallback.

One recovery defect was confirmed by source inspection and fixed: the existing error boundary's retry cleared its error flag but did not remount the failed page subtree. The boundary now increments a retry key to remount its children. This code change builds successfully, but an actual component crash/retry could not be exercised because browser automation and recordings were unavailable.

No production crash, infinite loading state, mobile-specific defect, or backend failure could be reproduced from available evidence. The acceptance criteria requiring authenticated browser workflows and real Android/tablet verification remain open.

## 2. Confirmed bugs

### STAB-001 — Page retry did not remount failed content

- **Reproduction steps:** Trigger a render-time exception in a page wrapped by `ErrorBoundary`, then select “Try again”. A forced runtime reproduction was not run; the failure follows directly from the inspected recovery implementation.
- **Actual behavior:** The boundary cleared `hasError`, rendering the same failed child instance/tree again. Component state and effects were not reset, so recovery could immediately return to the same error state.
- **Expected behavior:** Retry starts a fresh render of the failed page subtree.
- **Root cause:** `handleReset` changed only the boundary error state.
- **Affected file:** `src/components/common/ErrorBoundary.jsx`.
- **Fix implemented:** Added a retry generation key and use it on a fragment around the children, forcing the subtree to remount. Existing console reporting in `componentDidCatch` remains available for debugging.
- **Verification:** `npm run build` passes after the change. No browser-driven fault injection was available; functional retry verification remains pending.

## 3. Bugs that could not be reproduced

The reported persistent error screen, navigation crashes, blank pages, inconsistent dashboard, unreliable browser refresh, infinite loaders, and mobile bottom-navigation failures were not reproduced. The referenced recordings were not found among workspace files (`.mp4`, `.mov`, `.webm` search). No deployment URL, authenticated test account, live console/network evidence, or server log access was available.

## 4. Root-cause investigation findings

- **Routing:** The app uses a custom `window.history.pushState`/`popstate` router, not React Router. `vercel.json` rewrites non-API paths to `/index.html`. The local preview server could not bind to loopback (`listen EPERM`), so direct nested-route HTTP refresh was not runtime-verified.
- **Authentication:** Supabase is authoritative, with persisted sessions and `safeStorage`. Initial session restoration queries profile and user settings; a four-second splash safety timeout prevents the splash from remaining indefinitely. Real refresh/session persistence was not tested against credentials.
- **Storage compatibility:** Supabase client uses the existing localStorage-to-memory fallback. This logic was not replaced. `api/client.js` has a separate guarded legacy token storage implementation; memory fallback lasts only for the page lifetime, so persistence in a browser that blocks storage cannot be guaranteed by that fallback. No evidence ties it to the reported crashes.
- **Request handling:** Fetch-based API requests use an `AbortController` timeout (12 seconds by default) and clear the timer. Supabase calls are separate and do not inherit that timeout. No live request failures or hangs could be inspected.
- **Error boundaries:** A top-level boundary and route-level boundaries exist. Route boundary is keyed by active route, which resets it on route changes. The broken retry behavior was fixed as STAB-001.
- **Hosting:** The Vercel catch-all rewrite is present and excludes `/api/`. Deployment behavior still depends on the deployed configuration matching this repository.
- **Mobile lifecycle and listeners:** Inspected existing cleanup for app `popstate`, sidebar resize, session tracker listeners, and chat observer. No confirmed leak was demonstrated.
- **Browser logs/network/server logs:** Unavailable in this environment; no claims are made about production exceptions, Supabase permissions, Stream, Paystack, or other external services.

## 5. Files modified

- `src/components/common/ErrorBoundary.jsx` — retry now remounts failed children.
- `STUDORA_MOBILE_STABILITY_AUDIT_REPORT.md` — this report.
- `STUDORA_MOBILE_BUG_TRACKER.md` — issue tracking status.

No admin files, admin routes, admin authentication, or admin database protections were changed. Existing uncommitted user changes were present before this audit; they were preserved. No changes to Supabase schema, backend integrations, or user data were made.

## 6. Fixes implemented

The route-level error boundary now gives child content a new React key on retry, which causes a clean mount and reruns page effects. If that remount throws again, the boundary catches it again rather than automatically retrying in a loop. The boundary's existing generic user-facing message and console error details remain intact.

## 7. Tests performed

- Inspected routing, auth restoration, safe storage, request timeout, route boundary, and mobile navigation implementations.
- Searched the workspace for supplied video recordings; none were present.
- `npm run build` — executed before and after the fix.
- `git diff --check` — passed.
- Attempted local Vite preview for direct nested route checks; the environment denied opening the loopback listener (`listen EPERM`). No route HTTP response could be obtained.

## 8. Test results

- **Build:** Passed. Vite reports large JavaScript chunks (>500 kB), including main and chat bundles; this is a performance warning, not a build failure.
- **Diff whitespace check:** Passed.
- **Nested route refresh/direct URL:** Not runtime tested. `vercel.json` rewrite inspected and configured for SPA fallback.
- **Error-boundary retry under a real render exception:** Not browser tested; source fix is in place, functional verification pending.
- **Authentication refresh, login/logout, profile consistency, dashboard, NEXA, assessments, courses, study plans, tutor/chat/call, notifications, and billing regression:** Not tested; requires browser automation plus appropriate test account and service availability.
- **Android Chrome / physical device / tablet / desktop:** Not tested. No physical devices or browser automation were available.
- **Network interruption and recovery:** Not tested.
- **Configured unit/integration/E2E scripts:** None are defined in the root `package.json`.

## 9. Remaining risks

- The initiating errors may be in production-only session state, browser behavior, deployed hosting, RLS, or external services; current evidence cannot distinguish these.
- Supabase requests do not use the fetch API client's 12-second timeout. Whether this causes a visible indefinite loader depends on each call site's error and loading handling and was not established as a reported issue.
- Memory-only storage fallback cannot preserve an authenticated session across reloads when browser storage is unavailable. This is an inherent limitation of the current fallback, not a reason to silently substitute local user data.
- The large main and chat bundles may make first load more sensitive to slow mobile networks, but no causal link to the reported errors was established.
- A local Vercel deployment or production smoke test is needed to verify actual rewrite behavior and browser-level navigation.

## 10. Recommended next steps

1. Provide the three recordings or a production URL with timestamps, plus browser console/network exports around each failure.
2. Run the student workflows with an approved test account on Android Chrome and a desktop browser, including reloads on `/dashboard`, `/learning`, `/test-prep`, `/study`, and `/profile`.
3. Inject a page render failure in a browser session and verify retry remounts once and catches a repeated failure without looping.
4. Inspect Supabase request durations/errors and hosting logs during the reproduced failures before changing integrations or database policies.
5. Add browser-level automated route, reload, auth persistence, and recovery coverage when an existing test harness/environment is available.

**Completion status:** Partial. The verified retry defect is fixed and the build passes. The full acceptance criteria cannot be marked complete without the missing reproduction evidence and browser/device/service validation.

## 11. Follow-up verification (2026-11-21)

This section supersedes earlier statements that browser automation and route runtime checks were unavailable. A constrained production-preview browser run became possible after identifying the sandbox restriction; the original evidence and remaining limitations above are retained.

### Environment and local preview limitation

- Verified environment flag: `CODEX_SANDBOX_NETWORK_DISABLED=1`.
- In the ordinary sandbox, loopback listener creation returned `listen EPERM`, local `curl` connections returned `Operation not permitted`, and `ss` could not open netlink. `ps` showed no preview process at the time of inspection, so a persistent competing process was not established as the cause. Port 4173 had one transient collision in a later attempt; using an ephemeral port worked.
- A Vite preview and Chromium browser were then run together in an approved elevated command. That allowed local static-bundle checks without changing Vite host settings or unrelated configuration. This is evidence of a sandbox network restriction, not proof about the deployed Vercel environment.

### Error boundary browser check

The real `ErrorBoundary` component was mounted in an isolated production-mode React browser fixture. A render exception was injected and the user retry action was exercised. The fixture then injected a repeated exception and recovered successfully.

- Initial mount: one component render, one effect setup, one live subscription, and one fixture request.
- First caught error: the boundary displayed its fallback; the failed effect cleaned up and the live subscription count returned to zero.
- Retry with another render error: the error remained caught, with no automatic retry loop and no extra mount-side request.
- Successful retry: a new subtree mount re-established exactly one subscription and one additional fixture request. The authentication marker held outside the boundary remained unchanged.
- No uncaught browser `pageerror` event occurred in the production-mode check. `componentDidCatch` retained its error and component stack logging.

This verifies the boundary remount/recovery mechanics in isolation. It does not prove recovery for every real Studora page or external request. The fixture was temporary and removed from the workspace.

### Routes, direct loading, and browser navigation

Headless Chromium at a 390 × 844 touch-enabled viewport tested these direct URLs against Vite preview: `/`, `/dashboard`, `/learning`, `/ai`, `/test-prep`, `/study`, `/cgpa`, `/profile`, `/tutors`, `/messages`, `/settings/subscription`, `/billing/callback`, `/privacy`, `/terms`, and `/pricing`. All returned HTTP 200 from the local preview server. Protected paths without an authenticated session settled at `/login`; public pages remained on their own paths. `/learning` was reloaded directly and returned HTTP 200 again. From `/`, the actual “Log in” navigation action reached `/login`, and browser Back returned to `/`. No browser `pageerror` event was observed in these route checks.

This validates Vite's local SPA fallback and unauthenticated route handling. The Vercel catch-all rewrite was also inspected in the repository, but no deployed URL was supplied, so production hosting rewrite behavior remains unverified. No authenticated test account was available; session persistence, authenticated direct routes, and real account data consistency were not tested.

### Additional confirmed request-failure presentation defects and fixes

Static inspection confirmed three student UI paths that could hide failed requests behind empty/default content. Targeted fixes were made:

- `src/pages/study/LearningWorkspacePage.jsx`: replaced swallowed request rejections with settled-result handling, visible loading/error/retry UI, and a request generation guard so an earlier response cannot overwrite a later retry.
- `src/pages/study/AiTutorPage.jsx`: added saved-chat loading and error states, an explicit retry action, response-shape validation, and request generation handling. A failed history request no longer appears as a successful “No saved chats yet” result.
- `src/components/study/DailyStudyCoachSection.jsx`: added visible plan/preferences/practice loading failure and retry handling, with a request generation guard. Rejected optional practice questions are logged and reported instead of silently omitted.

These are confirmed code-path defects but no production API failure was available for reproduction. Their new UI paths were not exercised against an authenticated live backend. Do not interpret these changes as evidence that Supabase, AI, or other backend services were tested.

### Current test record

| Check | Result | Scope / limitation |
|---|---|---|
| `npm run build` | Passed after follow-up changes. | Vite production build; large main and chat bundle warnings remain. |
| `git diff --check` | Passed. | Whitespace/conflict-marker hygiene only. |
| ErrorBoundary injected failure/retry | Passed in production-mode Chromium fixture. | Isolated component fixture; not a deployed app session. |
| Direct route and nested URL HTTP status | Passed for listed paths against local Vite preview. | Not a Vercel deployment test; no authenticated session. |
| Mobile viewport route/reload and public back navigation | Passed in Chromium emulation. | Simulated viewport, not Android hardware. |
| Loading-error UI with authenticated API failures | Not tested. | No authenticated browser session or API test account. |
| Login, registration, logout, dashboard data, profile, tutor booking, calls/chat, NEXA responses, assessments, study plans, courses, notifications, and payment flows | Not tested end to end. | Requires approved account, production-like services, and/or payment test configuration. |
| Android/iOS physical device, tablet, network loss/reconnect | Not tested. | No physical devices or production access provided. |

### Updated completion status and next verification

The original page-retry defect is now **fixed and verified in isolated browser testing**. Local direct route, reload, and unauthenticated navigation checks also pass. Three confirmed silent-failure presentation paths now have targeted recovery UI, but their browser failure/retry behavior against real authenticated APIs is not verified. The reported production crashes remain unreproduced. Therefore the mobile stability audit remains **partial and not complete**.

To complete the remaining high-priority checks, run the deployed student app on a physical Android phone in Chrome with an approved test account. Record a screen capture and browser console/network logs while: (1) signing in and refreshing `/dashboard`, `/learning`, `/test-prep`, `/study`, and `/profile`; (2) switching between those sections quickly and using Back/Forward; (3) retrying after disabling and restoring connectivity; and (4) verifying the same profile/course/progress data after reopening. Also capture the deployed URL's response for direct nested-route loads and obtain equivalent tablet/desktop regression evidence. Do not mark these items resolved until those tests pass.

## 12. Targeted Profile, NEXA, icon, and deployment follow-up (2026-11-21)

This section records the latest targeted repairs. It supersedes any earlier claim that Profile had not been browser-tested and updates the earlier worker/icon verification. The production-authenticated NEXA/API cause and whether the supplied production screen belongs to this repository remain unresolved.

### Confirmed Profile crash and repair

The real `ProfilePage` component was mounted in Chromium at a 390 × 844 mobile viewport inside its actual `ErrorBoundary`. The browser captured `useEffect is not defined`, and the boundary rendered the same “Something went wrong” fallback reported by the user. Source inspection confirmed `ProfilePage` called `useEffect` in its subject-load effect but imported only `useState` and `useRef`. This is a confirmed root cause in this repository, independent of a build result.

Fixed the missing `useEffect` import. The same browser fixture then mounted successfully for a complete profile, a profile with malformed `academic_interests`, and a missing profile object. No uncaught page errors occurred. Malformed interest text remains visible in the editable field and is logged for diagnosis rather than being silently replaced or crashing the page. The fixture used no persisted user data and was removed after the test.

### NEXA analysis and daily-practice request handling

The page makes two separate requests: `GET /api/academic/analysis` and `GET /api/study/daily-questions`. The repository's actual handlers require an authenticated user and return a 401 without one. On success, each returns a separate `{ success: true, ... }` response. Daily Study Coach additionally calls `GET /api/study/daily-plan` and `GET /api/study/preferences`; those handlers also require authentication. The deterministic analysis engine queries profile, subject, topic, practice-attempt, mastery, session, study-log, and trend data through the repository DB layer. Daily questions call that analysis and preferences service, then query the question bank. There is no evidence from this inspection that an AI provider failure is responsible for the displayed analysis/practice message.

In the workspace, academic analysis and daily practice now have separate loading flags, error notices, request-generation checks, and retry functions. The two successful/failed results no longer share a single error condition, and retrying one endpoint does not reissue the other. A mobile Chromium fixture injected independent HTTP 503 failures: both endpoint notices appeared; clicking “Retry analysis” incremented only the analysis request count (1 → 2) and left the practice count at 1. This verifies the UI/request separation, not the live backend cause or successful authenticated data retrieval.

The API client's timeout previously cleared as soon as response headers arrived, leaving JSON/body reads outside the timeout. It now keeps the timer active through body parsing and propagates aborts as HTTP-status-like `408` timeout errors. A local test endpoint flushed headers, held its JSON body, and used a 100 ms request timeout; the browser received `Request to /api/slow-body timed out.` with status 408 at approximately 101 ms. This is a controlled timeout test, not evidence of a production slow response.

### Exact historical icon restored

Git history shows the pre-PWA page favicon was the inline SVG using the same three `StudoraMark` paths in `src/components/ui/StudoraLogo.jsx`: green `#176B4D` strokes, width 2.2, rounded caps/joins, transparent mark, and the small rising terminal. The pre-PWA icon existed as that embedded SVG, not as earlier raster assets. That exact mark is now the source for the favicon/app SVG and raster icon assets. The maskable raster uses the same geometry scaled and padded on the existing ivory canvas; no alternate mark was introduced.

Verified manifest URLs and actual loaded dimensions in mobile Chromium: 192 × 192 standard icon, 512 × 512 standard icon, and 512 × 512 maskable icon all returned HTTP 200; Apple touch icon is 180 × 180 and favicon is 32 × 32. The installation suggestion rendered `/icons/studora-app.svg`. The static launch splash also uses that mark. These tests validate the local built source; they cannot verify an installed icon on a physical Android/iOS launcher.

### Deployment and service-worker investigation

The public `studora.app` deployment is not serving this React/Vite app. Live responses identify a Next.js deployment (`/_next/static/...` assets); `/profile`, `/learning`, `/ai`, `/dashboard`, `/test-prep`, `/study`, and `/settings` each return 404. Its manifest references a different icon set under `/icons/icon-*.webp`, and `/sw.js` returns a 404 HTML document. The public root uses `/auth/signin`, whereas this repository's router uses `/login`. `.vercel/repo.json` contains project association metadata, but `.vercel/project.json` is absent and available evidence does not establish that this public domain deploys the current worktree. Thus the observed production Profile/NEXA screens cannot be tied to this worktree or repaired by changing this app unless the correct production deployment/source is identified.

Unauthenticated probes to the public `/api/academic/analysis` and `/api/study/daily-questions` returned 401 JSON. Since no test account/session was provided, this is expected unauthenticated behavior and says nothing about the authenticated failures. No Supabase logs, authenticated request headers/statuses, query errors, or production browser trace were available. The NEXA backend root cause therefore remains **unknown**, not “fixed.”

No service-worker caching defect was found in this repository's code path: `public/sw.js` uses network-only navigation with an offline fallback, cache-first only for hashed build assets and static public assets, and bypasses API/auth/storage/function/realtime paths. The cache name was bumped from `studora-static-v2` to `studora-static-v3` so the active worker deletes older Studora caches after the icon replacement. A production bundle controlled the browser, cached the offline document, did not cache `/api/profile`, showed the offline page when the local preview server was stopped, then reopened `/login` after the server was restarted and the user selected Retry. This is local Chromium network simulation, not physical-device testing. The `studora.app` deployment has no accessible worker at `/sw.js`, so its offline behavior is outside this repository's implementation.

### Issue-level result table

| Issue | Root cause | Fix | Test performed | Result |
|---|---|---|---|---|
| Profile crash | Missing `useEffect` import used by the actual component; reproduced browser exception: `useEffect is not defined`. | Imported `useEffect`. | Actual Profile component in mobile viewport, valid and malformed profile values. | Fixed and verified locally; deployed screen equivalence unverified because public `/profile` is a 404 on the separate deployment. |
| Malformed Profile interests | Unguarded JSON parse and `.join()` assumed a JSON array. | Preserve raw malformed text for editing; log parse issue. | Mobile browser with invalid JSON, valid array, and no profile object. | Fixed and verified; no fallback/error boundary/page error. |
| NEXA analysis and practice failure presentation | One combined loading/error state hid which independent endpoint failed and retried both. | Separate endpoint loading/error/retry and stale-response guards. | Injected independent 503 responses; retried analysis only. | UI isolation/retry verified; authenticated production API cause unknown. |
| API response-body timeout | Timeout was cleared after `fetch()` headers, before JSON/body consumption. | Keep abort timer active through response parsing; surface abort as timeout. | Controlled 100 ms delayed-body endpoint. | Verified 408 timeout at about 101 ms. |
| PWA icon | New PWA mark replaced pre-PWA embedded Studora mark. | Restore exact pre-PWA mark paths, stroke, and color across app/favicon/manifest/Apple/install UI assets; scale/pad same mark for maskable use. | Manifest/assets HTTP and dimensions; install suggestion image inspection. | Local source verified. Physical launcher and current public deployment icon not changed/verified. |
| Worker/cache update | No worker failure reproduced locally; old cache version needed invalidation after icon change. | Bump cache namespace to v3; old Studora static caches are deleted on activation. | Built bundle worker, API cache exclusion, simulated offline and reconnection. | Verified in local mobile Chromium emulation; physical-device behavior and remote deployment remain unverified. |

### Current completion status

The repository's Profile mount crash is fixed and browser-verified. Malformed optional profile interests no longer crash. The NEXA frontend now distinguishes request failures and retries only the failed endpoint, and its API-body timeout is covered by a controlled browser check. The historical pre-PWA icon is restored and the local PWA/offline path works in emulation.

**The mobile stability audit is still incomplete.** The public production domain does not serve this repository's application routes, no authenticated account or matching deployed URL was supplied, and no real Supabase/production logs or physical device were available. The NEXA backend failure, authenticated refresh/session persistence, live Profile route, deployed icon, and end-to-end student workflows remain unverified. Identify the correct live deployment (or link this repository to its intended Vercel project) and provide an authorized test account plus the failure recording/network log to complete those checks.

### Final verification after icon raster restoration

- `npm run build` — passed after the final icon raster conversion. Vite reports that the main and chat bundles exceed 500 kB; this remains a performance warning.
- `git diff --check` — passed after the final changes.
- `identify` — confirmed the final PNG dimensions: standard icons 192 × 192 and 512 × 512, maskable 512 × 512, Apple touch icon 180 × 180, and favicon 32 × 32.
- Manifest JSON points to the standard and maskable icon files listed above; all referenced local files exist. The mobile Chromium manifest/icon load and install-prompt image checks were run against the same paths before the final PNG alpha-channel conversion. The final PNGs were dimension-checked and included in the successful production build; a physical launcher was not available.
- No source or report changes were committed or pushed. The pre-existing `.env.example` modification was preserved.

## 13. Browser refresh/reload investigation (2026-11-21)

### Findings

- The production service worker in `public/sw.js` does not cache navigation documents. For a navigation request, it calls `fetch(request, { cache: 'no-store' })`; only a failed network navigation uses the cached `/offline.html`. It caches hashed `/assets/` build files and selected static public assets cache-first. API/auth/storage/realtime routes bypass the worker. Thus the inspected worker does not serve a stale cached `index.html` during a normal online refresh.
- Worker registration is production-only in `src/main.jsx`. Updates wait for the existing user-controlled update flow; activation has no automatic reload loop. No refresh-related worker code change was justified by the local evidence.
- `vercel.json` has an API rewrite (`/api/(.*)` → `/api`) and a catch-all non-API rewrite to `/index.html`. `.vercel/repo.json` records project association metadata, but the actual production deployment for this worktree/domain could not be established or tested.
- Startup restores Supabase auth through `supabase.auth.getSession()` and an auth-state listener, then resolves the splash/auth-checking state. The app has a four-second splash safety timeout. Supabase uses the existing persisted `safeStorage` implementation. No auth architecture or storage changes were made.
- The public `studora.app` still serves a Next.js document at `/`, returns 404 for `/dashboard`, `/learning`, and `/ai`, and returns 404 HTML at `/sw.js` (one `/profile` probe failed at transport). `.vercel/repo.json` records project association metadata, but there is no `.vercel/project.json` and no evidence tying this public domain to this Vite build. This is a confirmed app/deployment mismatch; it does not establish why refresh fails in the unrelated deployed app.

### Browser reproduction against this repository

Ran the built production bundle with headless Chromium at 390 × 844 and service workers allowed. The active worker controlled the page (`/sw.js`). Results:

| Test | Result |
|---|---|
| Homepage direct load and document reload (`page.reload`, browser reload protocol) | HTTP 200 before and after; stayed at `/`. |
| Ctrl+R on homepage | Reloaded successfully; stayed at `/`. |
| F5 on homepage | Reloaded successfully; stayed at `/`. |
| Direct `/dashboard`, `/profile`, `/learning`, `/ai`, `/study`, `/test-prep`, then reload | Navigation document returned HTTP 200; with no signed-in session, the app correctly settled at `/login`; reload continued to return HTTP 200 and `/login`. |
| Worker interception | Worker controlled the page; code path confirms network-only navigation. No stale `index.html` was returned from the worker cache. |
| Browser errors / failed requests | No page errors, console errors, or failed requests recorded in this run; 15 document navigation responses observed. |

This was real Chromium browser automation against the local production build, not physical Android or the deployed Vercel site. The browser chrome refresh button was not clicked because headless Chromium exposes no browser toolbar; `page.reload`, Ctrl+R, and F5 exercised document reload. No authenticated account was available, so valid signed-in session survival/expiry behavior is **not tested**. A multi-deployment update and chunk compatibility test is also **not tested**. Previous local worker offline/reconnect testing is recorded above and remains simulated.

### Outcome and scope

No reload defect was reproduced in this repository's built app, and no evidence implicated its network-only service-worker navigation strategy. No source code or Vercel rewrite was changed speculatively. This iteration updated only `STUDORA_MOBILE_BUG_TRACKER.md` and this report. The tracker records the successful local signed-out refresh checks and the outstanding public deployment mismatch.

**Refresh issue status: not marked fixed.** Local homepage and nested-route refresh pass in signed-out Chromium emulation, but the correct production app/domain, an authenticated test account, deployed Vercel rewrite behavior, and physical Android browser/PWA behavior are not verified. The public domain's nested student routes currently return 404 for this repository's route names, so production nested-route refresh cannot pass there until the intended deployment is identified and its routing serves this app.
