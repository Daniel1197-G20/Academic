# Studora PWA Implementation Report

**Date:** 2026-11-21  
**Scope:** Main student application. The `admin/` application was excluded and not modified.

## Latest audit and hardening pass (2026-12-02)

### Short audit

- **Already present:** Vite production build, one root-scoped manifest and service worker, approved Studora icon assets, branded offline fallback, install guidance, explicit user-controlled update UI, safe-area responsive shell, Supabase auth, custom History API routing, and Vercel SPA/API rewrites.
- **Notification architecture:** Supabase-backed in-app notifications and Resend email notifications/preferences exist. A repository scan found no browser `PushManager` subscription flow, VAPID configuration, subscription storage, or push delivery path. Email delivery does not provide browser push.
- **Issues addressed in this pass:** the worker previously cached build assets only as they were first requested, so a first install could leave the app entry bundle unavailable offline until another visit. Also, Vercel had no explicit revalidation headers for the worker or manifest. The worker now discovers and precaches the current entry bundles during install, and deployment headers were added.
- **Still outside verified behavior:** authenticated Supabase workflows, deployed Vercel headers/routing, real push delivery, and physical Android/iOS installation were not available to validate in this workspace.

### Changes in this pass

- `public/sw.js`: bumped the cache namespace to `studora-static-v4`; installation now fetches the current root document and caches its built `/assets/` entry JS/CSS where possible. Optional asset failures do not block installation. Existing network-first navigation/offline fallback, API bypass, version cleanup, and user-approved update activation remain in place.
- `vercel.json`: added no-store worker and revalidation manifest headers while retaining existing rewrites.

### Push architecture recommendation

Web Push is not implemented and no push permission is requested. A secure implementation should use authenticated server endpoints for subscription creation/removal, store each user’s endpoint and encryption keys in a dedicated Supabase table with owner-scoped RLS, and use a server-only service-role client for delivery. Keep the VAPID private key server-side; expose only the public key to authenticated clients. Send only when the corresponding notification preference is enabled, deduplicate using the existing notification event key, and delete subscriptions when a provider returns `404` or `410`. The service worker should validate notification click destinations against same-origin Studora paths before navigating. This keeps Resend email separate and avoids duplicate browser alerts.

If/when that work is implemented, deployment configuration will need server-only `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` values (along with the existing Supabase server credentials). No VAPID keys or push-specific credentials are required for the current PWA behavior.

### Verification performed in this pass

- `npm run build` — passed. Vite emitted its existing large-chunk warning for the main and chat bundles.
- `node --check public/sw.js` — passed.
- Manifest JSON parse and all three declared PNG icon paths — passed.
- `git diff --check` — passed.
- Local production browser check — passed in headless Chromium using the system browser: production page title and manifest identity were correct; all declared icons loaded; the root-scoped worker activated and controlled the page; cache `studora-static-v4` was created; `/profile` served the SPA shell; after stopping the preview server, offline navigation returned the branded offline document; no page errors were observed. This verifies local browser behavior only.
- Vercel response headers and rewrites — JSON syntax passed, but the deployed response headers/routing were not tested against a linked Vercel project.
- Physical iOS/Android installation, Web Push delivery, authenticated Supabase regression, and live Vercel behavior — not tested.

### Current files changed in this pass

- `public/sw.js`
- `vercel.json`
- `STUDORA_PWA_IMPLEMENTATION_REPORT.md`

## 1. Existing architecture assessment

- The main app is React 18, built with Vite 6. It uses a custom History API router in `src/App.jsx`, with Vercel rewrites in `vercel.json` for the SPA entry.
- Supabase is the authoritative auth/data backend. Session persistence is configured in `src/lib/supabase/client.js` through the existing `safeStorage` abstraction. That implementation was preserved.
- The app already had `public/manifest.webmanifest`, SVG icon files, a service worker registered from `src/main.jsx`, and `public/sw.js`.
- The previous worker cached `/` and `/index.html`, stored navigation responses, and used cache-first runtime handling for `/assets/`. It had no branded offline document, no update interaction, and no explicit same-origin Supabase path exclusions. This could allow browser HTTP caching and service-worker caching to interact during reloads.
- The app already had a mobile bottom navigation dock and safe-area CSS in `src/styles/index.css`. The HTML viewport previously disabled user zoom.
- No `beforeinstallprompt`, `appinstalled`, Push API, PushManager subscription, or Web Push endpoint was found. Existing in-app notification behavior is not evidence of push support.

## 2. PWA features implemented

- Updated the manifest to the requested Studora name, short name, description, `/` start URL and scope, standalone display, green theme, and ivory background.
- Restored the exact pre-PWA Studora mark from the former inline SVG favicon and `StudoraMark` component paths. Raster launcher icons, a safely padded maskable variant, Apple touch icon, and PNG/SVG favicons all use that mark.
- Added a dismissible Android/Chromium installation prompt using `beforeinstallprompt` and `appinstalled`. It waits eight seconds, remembers dismissal for 30 days when browser storage works, and does not claim success before the browser reports installation.
- Added an iPhone/iPad install guide with Safari, Share, and Add to Home Screen steps. It does not claim the app is installed.
- Preserved the current viewport-fit and safe-area design while removing the `user-scalable=no` restriction.
- Replaced decorative splash progress animation with the app icon and a lightweight brand loading state. The existing authentication restoration logic and safety timeout remain in place.
- Added a connectivity notice in the running app, a reconnect notice, and a static offline page with retry and reconnect guidance.
- Added a controlled worker update flow. New versions wait until the user elects to prepare them; the page is not automatically reloaded. Once prepared, the user can reload when safe.
- Kept push notifications at readiness assessment only; no credentials or backend behavior were invented.

## 3. Icon concept and final artwork

The former app mark is the continuous geometric S already embedded in the pre-PWA `index.html` favicon and implemented by `StudoraMark` in `src/components/ui/StudoraLogo.jsx`: three rounded paths, `#176B4D` stroke, width 2.2, and no baked-in rounded-corner mask. That exact path geometry was restored; it was not redesigned. The maskable variant scales and pads the same mark on the existing ivory canvas.

## 4. Icon file paths and dimensions

- `public/icons/studora-192.png` — 192 × 192.
- `public/icons/studora-512.png` — 512 × 512.
- `public/icons/studora-maskable-512.png` — 512 × 512; same historical mark scaled and padded for safe masking.
- `public/icons/apple-touch-icon.png` — 180 × 180.
- `public/icons/favicon-32.png` — 32 × 32.
- `public/icons/studora-app.svg` and `public/icons/studora-favicon.svg` — vector sources.

All manifest icon URLs were checked to exist and return HTTP 200 in mobile Chromium; natural image dimensions were 192 × 192, 512 × 512, and 512 × 512. The Apple touch icon is 180 × 180 and favicon is 32 × 32.

## 5. Manifest

`public/manifest.webmanifest` defines `name` and `short_name` as `Studora`, the requested description, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `theme_color: "#176B4D"`, and `background_color: "#F6F7F3"`. The root entry is consistent with the existing auth restoration and SPA route behavior; protected routes remain governed by the existing app router.

## 6. Installation experience

- Chromium-family browsers: captures the browser-provided install event, calls the native prompt only after the user presses Install, observes the browser's result, and listens for `appinstalled` and standalone display mode.
- iPhone/iPad: provides Safari-specific manual steps because iOS does not expose the Chromium install prompt event.
- Other browsers that provide neither a native install event nor iOS guidance do not receive a false install CTA.
- Actual Android installation and iOS Add to Home Screen were not available to test here.

## 7. Service worker and cache strategy

`public/sw.js` is the only worker in this repository. It now uses `studora-static-v3`, precaches the offline document, manifest, and icons, and removes prior Studora shell cache versions on activation. First install activates automatically; subsequent workers wait for a user action.

- Navigations are network-first with `cache: "no-store"`; a failed request receives `/offline.html`. This avoids treating a browser-cached old index document as a successful online response.
- Hashed build assets, fonts, icons, and campus background assets are cache-first and stored only after successful same-origin responses.
- Non-GET requests and external origins are not intercepted.
- `/api/`, `/auth/`, `/rest/v1/`, `/storage/v1/`, `/functions/v1/`, and `/realtime/v1/` are explicitly bypassed. Supabase requests to an external origin are also outside the worker's origin and bypassed.
- No user-specific application data, credentials, payments, bookings, or conversations are deliberately cached.

## 8. Offline experience

`public/offline.html` is a small, cached, branded document that states the connection is unavailable, explains that private academic data is not stored offline, and offers a retry action. It updates its status when connectivity returns and waits for the user to retry instead of auto-reloading. In the running React app, a connectivity banner appears on offline/online events.

Offline academic data and offline writes are not implemented or claimed.

## 9. Update management

`src/main.jsx` registers the root-scoped worker in production, checks for an update, and announces a waiting version to the app. `PWAExperience` lets the user prepare the update, then separately reload when ready. There is no automatic refresh loop. Unsaved-state detection is not present in the app; the UI tells the user to reload when it is safe.

## 10. Notification readiness

The repository contains no verified Web Push subscription flow, PushManager subscription persistence, VAPID configuration, or push-delivery endpoint. No push permission is requested. End-to-end push requires a separately scoped implementation: server-held VAPID private key, public key delivery, user-consented browser subscription, authenticated subscription storage with existing RLS protections, unsubscribe handling, and a server delivery path. None of those were introduced here.

## 11. Security and compatibility considerations

- Existing Supabase session persistence and safe storage were not changed.
- Private API paths and non-GET calls are excluded from service-worker caching. No RLS or backend security changes were made.
- Vercel's root SPA rewrite and `/api` rewrite remain unchanged. The local Vite preview accepts `/learning` directly; deployed Vercel behavior was not tested.
- The app still needs HTTPS for service workers and installability in production. A production domain/certificate was not supplied, so deployed HTTPS was not independently checked.
- Tablet and desktop interfaces continue to use the existing responsive app shell; only installation/connectivity affordances were added.

## 12. Files changed

- `index.html` — PWA/Apple/favicon metadata, accessible viewport, theme-aware pre-render state, branded static splash.
- `public/manifest.webmanifest` — app identity, standalone settings, icons.
- `public/sw.js` — versioned safe caching, update activation, API bypass, offline fallback.
- `public/offline.html` — offline/reconnect screen.
- `public/icons/*` — restored historical Studora mark source and PNG exports.
- `src/main.jsx` — production worker registration and update detection.
- `src/App.jsx` — global PWA status/install experience mount.
- `src/components/common/PWAExperience.jsx` — install guidance, update notice, connectivity UI.
- `src/components/ui/AppSplashScreen.jsx` — lightweight icon-based splash.
- `STUDORA_PWA_IMPLEMENTATION_REPORT.md` and `STUDORA_MOBILE_BUG_TRACKER.md` — audit records.

No dependencies were added. No admin, backend, Supabase, or notification-service files were changed.

## 13. Tests executed and results

- `npm run build` — passed. Vite still warns that the main and chat JavaScript chunks exceed 500 kB.
- `git diff --check` — passed.
- `node --check public/sw.js` — passed.
- Manifest JSON and referenced paths — passed; all icon files exist.
- Raster dimensions via ImageMagick `identify` — passed for 192, 512, maskable 512, Apple 180, favicon 32.
- Headless Chromium at a 390 × 844 mobile viewport against the built app — root and `/profile` direct navigation HTTP 200, worker activated and controlled the reloaded page, manifest and every manifest icon loaded with expected dimensions, and no page errors were observed.
- Headless Chromium UI smoke test — a synthetic `beforeinstallprompt` event invoked the native prompt handler once, the iOS Safari user-agent emulation showed the manual install guide, and synthetic offline/online events displayed the offline and reconnect notices. This validates UI event handling, not actual browser installation or device network behavior.
- Service-worker handler simulation in Node — passed for first-install activation, cleanup of the old Studora cache, API bypass, successful static-asset caching, and offline navigation resolving to the branded fallback.
- Browser offline/reconnect emulation — passed locally by stopping and restarting the Vite preview server while a controlled mobile Chromium page was open: cached offline document displayed and Retry reopened the app. This is not physical-device verification.

### Follow-up status (2026-11-21)

The PWA icon concept initially documented above was replaced after approval feedback. The current local files contain the former pre-PWA mark described in Section 3. The cache namespace is `studora-static-v3`. Live deployment validation is blocked: `studora.app` serves a separate Next.js app, its manifest points to another icon set, `/sw.js` returns 404 HTML, and this workspace has no linked Vercel project. Local checks do not prove that those assets are deployed to that public domain.
- Installation prompt lifecycle, installed PWA launch, actual Vercel routing, session persistence, private workflows, physical Android, iOS, and tablet behavior — not tested.

## 14. Outstanding configuration and limitations

- Deploy over HTTPS and confirm the manifest and `/sw.js` are served from the production origin with correct content types.
- Verify actual Android install prompt and iOS Safari Add to Home Screen on physical devices.
- Verify offline refresh and reconnect on physical Android/iOS devices; browser emulation was inconclusive as described above.
- Test update flow with two deployed builds and multiple open tabs, including unsaved forms and call/payment screens.
- Test auth persistence and all student workflows with approved test credentials.
- Add a secure server-backed Web Push design only after VAPID and subscription storage requirements are approved.
- Production browser console/network logs and deployment headers were unavailable.

## 15. Recommended next steps

1. Deploy to the HTTPS production domain and run Lighthouse/PWA installability checks.
2. Test Android Chrome install, launch, offline refresh, reconnect, and update on a physical device.
3. Test iOS Safari Add to Home Screen, standalone status/safe areas, close/reopen, and network recovery on a physical iPhone/iPad.
4. Exercise the update flow across multiple builds and ensure open tabs remain stable.
5. Run authenticated student regression workflows and inspect production console/network errors.
6. Scope push notifications separately with the backend/security design described above.

**Completion status:** The repository PWA implementation is in place and build/static/browser smoke checks pass. Physical installation, deployed HTTPS, authenticated regression, and physical-device offline/update acceptance criteria remain unverified.
