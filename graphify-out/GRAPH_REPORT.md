# Graph Report - Academic-platform  (2026-12-10)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 868 nodes · 2442 edges · 48 communities (38 shown, 10 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 3 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `572280f8`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- ref_react
- admin/src/App.jsx
- api.js
- ApiClient
- nexa-ai/index.ts
- PlatformStore
- db.js
- src/App.jsx
- package.json
- StudoraChat.jsx
- email-service.js
- document-learning-service.js
- BecomeTutorPage.jsx
- phase51_verify.mjs
- admin/package.json
- cgpaEngine.js
- billing-service.js
- generateStudentAcademicAnalysis
- dependencies
- db
- study-coach-service.js
- devDependencies
- PWAExperience.jsx
- UniversalSyncEngine
- TopHeader.jsx
- runtime_acceptance_5_1.js
- test-booking-price-privacy.js
- firebaseConfig.js
- StudoraMark
- vite.config.js
- phase51_provision.mjs
- stream-service.js
- zego.js
- AuthPage.jsx
- ErrorBoundary
- Card.jsx
- scripts
- vercel.json
- scripts
- test-academic-phase4.js
- imports
- imports
- @supabase/supabase-js
- MyCoursesPage.jsx
- sw.js

## God Nodes (most connected - your core abstractions)
1. `handleApiRequest()` - 96 edges
2. `Button()` - 71 edges
3. `Badge()` - 53 edges
4. `ApiClient` - 45 edges
5. `AppContent()` - 41 edges
6. `PlatformStore` - 31 edges
7. `api` - 25 edges
8. `Modal()` - 24 edges
9. `initializeDatabase()` - 23 edges
10. `useBilling()` - 19 edges

## Surprising Connections (you probably didn't know these)
- `handler()` --calls--> `handleApiRequest()`  [EXTRACTED]
  api/index.js → server/api.js
- `MyCoursesPage()` --calls--> `CgpaPage()`  [EXTRACTED]
  src/pages/courses/MyCoursesPage.jsx → src/pages/cgpa/CgpaPage.jsx
- `runTestSuite()` --calls--> `calculateCumulativeMetrics()`  [EXTRACTED]
  server/test-suite.js → src/services/academic/cgpaEngine.js
- `runTestSuite()` --calls--> `calculateRequiredGpaForTarget()`  [EXTRACTED]
  server/test-suite.js → src/services/academic/cgpaEngine.js
- `handler()` --calls--> `initializeDatabase()`  [EXTRACTED]
  api/index.js → server/db.js

## Import Cycles
- None detected.

## Communities (48 total, 10 thin omitted)

### Community 0 - "ref_react"
Cohesion: 0.05
Nodes (77): FeatureGate(), UpgradePrompt(), CookieSettingsModal(), EmailPreferencesPanel(), options, AcademicAnalysisSection(), DailyStudyCoachSection(), DocumentLearningSection() (+69 more)

### Community 1 - "admin/src/App.jsx"
Cohesion: 0.11
Nodes (30): App(), AdminGuard(), AdminSidebar(), NAV_ITEMS, AdminAuthProvider(), AuthContext, useAdminAuth(), AdminLayout() (+22 more)

### Community 2 - "api.js"
Cohesion: 0.10
Nodes (42): completeStudySession(), pauseStudySession(), processSessionHeartbeat(), recordSessionEvent(), recordSessionVisibilityChange(), resumeStudySession(), startStudentPracticeAttempt(), startStudySession() (+34 more)

### Community 4 - "nexa-ai/index.ts"
Cohesion: 0.06
Nodes (16): corsHeaders, fail(), json(), corsHeaders, createConversation(), encoder, fail(), json() (+8 more)

### Community 5 - "PlatformStore"
Cohesion: 0.11
Nodes (3): INITIAL_STATE, PlatformStore, platformStore

### Community 6 - "db.js"
Cohesion: 0.13
Nodes (19): handler(), closeDatabase(), hashPassword(), initializeDatabase(), seedAcademicCurriculumAndQuestions(), verifyPassword(), start(), getDailyPersonalizedQuestions() (+11 more)

### Community 7 - "src/App.jsx"
Cohesion: 0.11
Nodes (29): AiTutorPage, AppContent(), AUTH_ROUTES, BecomeTutorPage, BillingCallbackPage, CgpaPage, CookieSettingsPage, DashboardPage (+21 more)

### Community 8 - "package.json"
Cohesion: 0.09
Nodes (30): dependencies, clsx@^2.1.1, @electric-sql/pglite@^0.5.8, firebase@^12.19.0, react@^18.3.1, react-markdown@^9.1.0, react-syntax-highlighter@^16.1.2, remark-gfm@^4.0.1 (+22 more)

### Community 9 - "StudoraChat.jsx"
Cohesion: 0.15
Nodes (19): @stream-io/video-react-sdk, ActiveCallContent(), StudoraCallModal(), formatRelativeTime(), StudoraChat(), StudoraConversationHeader(), Avatar(), clientConfig (+11 more)

### Community 10 - "email-service.js"
Cohesion: 0.23
Nodes (24): executeCampaign(), getOrCreateEmailPreferences(), getResendClient(), isEmailSuppressed(), recordEmailLog(), resolveCampaignAudience(), sendAdminWelcomeEmail(), sendBookingNotifications() (+16 more)

### Community 11 - "document-learning-service.js"
Cohesion: 0.15
Nodes (23): ALLOWED_MIME_TYPES, createStudentDocument(), deleteStudentDocument(), extractImportantDefinitions(), extractKeyConcepts(), extractKeyFormulas(), extractSectionHeading(), extractTopicsFromText() (+15 more)

### Community 12 - "BecomeTutorPage.jsx"
Cohesion: 0.19
Nodes (18): pickWritable(), STUDENT_WRITABLE_FIELDS, useTutorApplication(), ApplicationStatusView(), AssessmentTimer(), AssessmentView(), BecomeTutorPage(), ErrorAlert() (+10 more)

### Community 13 - "phase51_verify.mjs"
Cohesion: 0.28
Nodes (19): checkAdminGuard(), checkApprovalAndRejection(), checkConnectivity(), checkHotfix(), checkLiveAssessment(), checkMigrationHistory(), checkRetryLimit(), checkStatusWriteProtection() (+11 more)

### Community 14 - "admin/package.json"
Cohesion: 0.13
Nodes (18): devDependencies, autoprefixer@^10.4.20, postcss@^8.5.2, tailwindcss@^3.4.17, @types/react@^18.3.18, vite@^6.1.0, postcss, vite (+10 more)

### Community 15 - "cgpaEngine.js"
Cohesion: 0.14
Nodes (10): MockRequest, MockResponse, runApi(), runTestSuite(), calculateCoursePoints(), calculateCumulativeMetrics(), calculateRequiredGpaForTarget(), calculateSemesterMetrics() (+2 more)

### Community 16 - "billing-service.js"
Cohesion: 0.22
Nodes (14): applyRenewalCharge(), atomicIncrementUsage(), cancelSubscription(), getAdminBillingMetrics(), getBillingHistory(), getSubscriptionPlans(), getUserEntitlements(), getUserSubscription() (+6 more)

### Community 17 - "generateStudentAcademicAnalysis"
Cohesion: 0.27
Nodes (13): analyzeLearningBehavior(), analyzeProgressTrends(), analyzeSubjectPerformance(), analyzeTopicMastery(), formatAcademicContextForAi(), generateStudentAcademicAnalysis(), getStudentAcademicProfile(), createSessionToken() (+5 more)

### Community 18 - "dependencies"
Cohesion: 0.13
Nodes (15): dependencies, clsx@^2.1.1, lucide-react@^0.475.0, react@^18.3.1, react-dom@^18.3.1, react-router-dom@^7.18.4, tailwind-merge@^2.6.0, clsx (+7 more)

### Community 19 - "db"
Cohesion: 0.27
Nodes (11): callGroqApi(), generateAiTutorResponse(), generateFallbackAcademicAnswer(), db, formatVideoRecommendationsForAi(), getPersonalizedEducationalVideos(), trackVideoProgress(), VERIFIED_EDUCATIONAL_VIDEOS (+3 more)

### Community 20 - "study-coach-service.js"
Cohesion: 0.31
Nodes (13): completeDailyStudyTask(), fetchPlanWithTasks(), generateDailyCoachingNote(), getDailyCoachingPromptContext(), getOrCreateDailyStudyPlan(), getStudentStudyPreferences(), parseJsonSafe(), prioritizeLearningTasks() (+5 more)

### Community 21 - "devDependencies"
Cohesion: 0.15
Nodes (13): @types/react-dom@^18.3.5, @vitejs/plugin-react@^4.3.4, devDependencies, postcss@^8.5.2, supabase@^2.120.0-beta.1, @types/react-dom@^18.3.5, vite@^6.1.0, @vitejs/plugin-react@^4.3.4 (+5 more)

### Community 22 - "PWAExperience.jsx"
Cohesion: 0.18
Nodes (7): App(), isAppleMobileDevice(), isRunningStandalone(), PWAExperience(), ToastContext, ToastProvider(), useToast()

### Community 24 - "TopHeader.jsx"
Cohesion: 0.31
Nodes (5): BottomNav(), TopHeader(), isSupabaseUserId(), NotificationCenter(), relativeTime()

### Community 25 - "runtime_acceptance_5_1.js"
Cohesion: 0.36
Nodes (8): clientFor(), fail(), failures, ok(), run(), section(), summarize(), TS

### Community 26 - "test-booking-price-privacy.js"
Cohesion: 0.25
Nodes (5): booking, clientResponse, paystackDataMock, paystackPayload, requestBodySection

### Community 27 - "firebaseConfig.js"
Cohesion: 0.25
Nodes (5): checkAuth(), authSubscribers, firebaseConfig, notifyAuthStateChange(), onAuthStateChangedListener()

### Community 28 - "StudoraMark"
Cohesion: 0.36
Nodes (5): NotFoundPage(), PageLoader(), Sidebar(), StudoraLogo(), StudoraMark()

### Community 30 - "phase51_provision.mjs"
Cohesion: 0.48
Nodes (6): client(), main(), missing, provisionAdmin(), provisionStudent(), REQUIRED_VARS

### Community 31 - "stream-service.js"
Cohesion: 0.76
Nodes (6): generateStreamUserToken(), getOrCreateDirectConversation(), getStreamApiKey(), getStreamApiSecret(), getStreamServerClient(), isStreamConfigured()

### Community 32 - "zego.js"
Cohesion: 0.48
Nodes (6): aesEncrypt(), generateRandomIv(), generateToken04(), getCipherAlgorithm(), normalizeSecretKey(), ZegoErrorCode

### Community 33 - "AuthPage.jsx"
Cohesion: 0.48
Nodes (6): AuthPage, Footer(), AuthPage(), mapAuthError(), NeuCheckbox(), NeuInput()

### Community 36 - "scripts"
Cohesion: 0.33
Nodes (6): scripts, admin:build, admin:dev, build, dev, preview

### Community 37 - "vercel.json"
Cohesion: 0.33
Nodes (5): maxDuration, functions, api/index.js, headers, rewrites

### Community 38 - "scripts"
Cohesion: 0.50
Nodes (4): scripts, build, dev, preview

### Community 39 - "test-academic-phase4.js"
Cohesion: 0.83
Nodes (3): assert(), createMockHttp(), run()

### Community 40 - "imports"
Cohesion: 0.50
Nodes (3): imports, @supabase/functions-js, @supabase/server

### Community 41 - "imports"
Cohesion: 0.50
Nodes (3): imports, @supabase/functions-js, @supabase/server

### Community 42 - "@supabase/supabase-js"
Cohesion: 0.67
Nodes (3): @supabase/supabase-js@^2.117.2, @supabase/supabase-js@^2.117.2, @supabase/supabase-js

## Knowledge Gaps
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `handleApiRequest()` connect `api.js` to `zego.js`, `db.js`, `email-service.js`, `document-learning-service.js`, `cgpaEngine.js`, `billing-service.js`, `generateStudentAcademicAnalysis`, `db`, `study-coach-service.js`, `stream-service.js`?**
  _High betweenness centrality (0.101) - this node is a cross-community bridge._
- **Should `ref_react` be split into smaller, more focused modules?**
  _Cohesion score 0.054304635761589407 - nodes in this community are weakly interconnected._
- **Why does `ApiClient` connect `ApiClient` to `ref_react`?**
  _High betweenness centrality (0.084) - this node is a cross-community bridge._
- **Should `admin/src/App.jsx` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._
- **Why does `@electric-sql/pglite` connect `package.json` to `db.js`?**
  _High betweenness centrality (0.035) - this node is a cross-community bridge._
- **Should `api.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09948979591836735 - nodes in this community are weakly interconnected._
- **Should `ApiClient` be split into smaller, more focused modules?**
  _Cohesion score 0.11594202898550725 - nodes in this community are weakly interconnected._