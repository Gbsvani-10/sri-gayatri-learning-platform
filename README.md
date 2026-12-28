# Sri Gayatri Tuition Center

Full-stack multi-user education management platform built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Express**, **Firebase (Auth + Firestore)**, **Resend** (email notifications), **Razorpay** (optional payment integration), and **Google Gemini AI**.

> **Operational Status:** Historically, Sri Gayatri Tuition Center provided tuition from school level through M.Tech., with teaching support in English and Telugu (approximately 1995–2012, Visweswarayapuram, Andhra Pradesh). The centre is **currently not operating**, and any future reopening remains undecided. Admissions, classes, online/offline payments, and bulk announcement dispatch are **disabled by default**.

## Route Map (Verified from `src/App.tsx`)

### Public Website — 19 Routes
- `/` — Home (configurable closed-admissions operational status notice, historical overview, and FAQ).
- `/about` — Heritage & teaching philosophy.
- `/courses` — Course catalog (live Firestore courses + fallback catalog).
- `/contact` — Contact information (closed-centre guidance).
- `/enquiry` — Interest registration form (`POST /api/enquiries`).
- `/apply` — Formal admission application form (`POST /api/admissions`, blocked when admissions are closed).
- `/waiting-list` — Waiting-list request form (`POST /api/waiting-list`, blocked unless enabled by Head).
- `/get-started` — Portal sign-in hub.
- `/unsubscribe` — Signed email unsubscribe page (`GET`/`POST /api/announcements/unsubscribe`).
- `/programs/kindergarten` — *Proposed future category (LKG–UKG)*, not part of the verified historical record.
- `/programs/primary` — Primary Education (Classes 1–5).
- `/programs/school` — School Education (Classes 6–10).
- `/programs/intermediate` — Intermediate Education (Classes 11–12).
- `/programs/undergraduate` — Undergraduate Education.
- `/programs/postgraduate` — Postgraduate Education (through M.Tech.).
- `/methodology`, `/individual-learning`, `/group-learning`, `/doubt-clearing` — Teaching approach pages.
- Catch-all `*` redirects to `/`.

### Authentication & Approval Gate — 2 Routes (`noindex`)
- `/login/:role` — Portal sign-in & registration page.
- `/pending` — Pending/unverified account status gate.

### Role-Protected Portals — 4 Routes (`noindex`)
- `/portal/head` — Tuition Center Head & verified `/admins/{uid}` administrators: user approvals, enquiries, admissions, waiting list, student records, courses/batches, enrollments, parent-child links, fee ledgers & offline payment verification, teacher rates & payout approvals, public faculty consent registry, multi-admin access, operational settings, audit logs, official announcements, and AI assistant.
- `/portal/student` — Approved students: enrolled classes, attendance, assignments/submissions, marks chart, study materials, offline payment submission (when enabled), Razorpay order trigger (when enabled), receipts, notifications, and AI learning assistant.
- `/portal/teacher` — Approved teachers: assigned active classes, attendance, assignments/grading, exam marks, study materials, teaching sessions/compensation, and AI teaching assistant.
- `/portal/parent` — Approved parents linked via `/parentStudentLinks/{parentId}_{studentId}`: child switcher, attendance, marks chart, fee payments (when enabled), receipts, and notifications.

## Backend API (`server.ts`)
- **Public intake (durable Firestore rate limiting, strict Zod schema, honeypot, deduplication):**
  - `POST /api/enquiries` — Interest registration (requires `interestRegistrationEnabled != false`).
  - `POST /api/admissions` — Admission application (requires authoritative `admissionStatus == 'open'`; rejects forged privileged fields; verifies optional Bearer token for `submittedByUid`).
  - `POST /api/waiting-list` — Waiting-list entry (requires authoritative `waitingListEnabled == true`; rejects forged privileged fields).
- **Email unsubscribe & webhooks:**
  - `GET /api/announcements/unsubscribe`, `POST /api/announcements/unsubscribe` — HMAC-signed unsubscribe with distributed rate limits and fail-closed `503` when secrets are missing.
  - `POST /api/webhooks/email` — Raw-body Resend/Svix HMAC-SHA256 webhook verification (`24–64` decoded bytes in production), idempotent event tracking, and hashed suppression list updates.
- **Head/Admin official announcements (`requireAuth` + `requireHeadOrAdmin` + distributed rate limits):**
  - `GET /api/announcements/status`, `GET /api/announcements`, `POST /api/announcements/eligible-preview`, `POST /api/announcements`, `POST /api/announcements/:id/send`, `POST /api/announcements/:id/retry`, `POST /api/announcements/:id/recover`, `POST /api/announcements/:id/cancel`, `GET /api/announcements/:id/deliveries`.
- **AI assistant:**
  - `POST /api/ai/chat` — Server-side Gemini (`@google/genai`), verified Firebase ID token, Firestore-derived role check, distributed rate limits.
- **Payments (disabled by default):**
  - `GET /api/payments/razorpay/config` (authenticated), `POST /api/payments/razorpay/create-order` (server-authoritative fee balance; blocked when `onlinePaymentsEnabled` is false unless `ALLOW_ADMIN_PAYMENT_TEST=true` for admins), `POST /api/payments/razorpay/verify`, `POST /api/payments/razorpay/webhook` (raw-body HMAC-SHA256 verification).
- **Directory & health:**
  - `GET /api/public-teachers` — Projects only public, Head-approved, consented teacher profiles.
  - `GET /api/health` — Minimal public liveness probe (`{ "status": "ok" }`, `Cache-Control: no-store`).
  - `GET /api/admin/diagnostics` — Head/Admin-only boolean configuration status (`requireAuth` + `requireHeadOrAdmin` + rate limit; never returns secret values, prefixes, or hashes).

## Feature Status Matrix

| Area | Status | Notes |
|---|---|---|
| Public website, closed-state banner, heritage pages | **Implemented** | Historical range: school level through M.Tech., English & Telugu (~1995–2012). |
| Backend intake APIs (`/api/enquiries`, `/api/admissions`, `/api/waiting-list`) | **Implemented (Requires Production Config)** | Requires durable Firestore Admin credentials and `RATE_LIMIT_SALT`. |
| Admissions & Waiting List intake | **Disabled by Default** | Blocked server-side and in Firestore rules until explicitly enabled by Head. |
| Online & Offline Fee Payments | **Disabled by Default** | `onlinePaymentsEnabled` and `offlinePaymentsEnabled` default to `false`; Razorpay also requires keys, webhook secret, and Admin IAM. |
| Official Announcement & Email System | **Implemented (Requires Production Config)** | Requires `EMAIL_API_KEY`, `EMAIL_FROM_EMAIL`, `EMAIL_WEBHOOK_SECRET` (24–64 decoded bytes in prod), `UNSUBSCRIBE_TOKEN_SECRET`, `EMAIL_SUPPRESSION_SALT`, `PUBLIC_APP_URL`, verified Resend DNS (`SPF/DKIM/DMARC`), and Admin IAM. |
| Gemini AI Assistant | **Implemented (Requires Production Config)** | Requires `GEMINI_API_KEY` and durable store for rate limiting. |
| Kindergarten (LKG–UKG) category | **Planned / Proposed** | Kept as a proposed future category only; not part of verified historical operation. |
| External PostgreSQL migration (`supabase/schema.sql`) | **Reference Only / Not Active** | Active database is Firebase Firestore (`ai-studio-59904631-4aed-418a-8022-2664887d89f4`). |

## Package Manager & Reproducible Installation
**`bun.lock` is the authoritative lockfile** for this repository (audited with `bun audit`: 0 vulnerabilities across 459 packages).

```bash
bun install --frozen-lockfile   # Recommended reproducible install (Windows & Linux)
bun run dev                     # Starts Express + Vite middleware on port 3000
bun run typecheck               # TypeScript checking (tsc --noEmit)
bun run test:security           # Security unit & invariant tests
bun run test:announcements      # Announcement & email system tests
bun run test:rules:emulator     # Firestore Emulator rules tests (requires Java + Firebase CLI)
bun run build                   # Cross-platform production build (cross-env)
```

> If running with **npm** in a local environment without Bun, note that no `package-lock.json` is committed; `npm install` resolves against `package.json`, and scripts (`build` via `cross-env`, `clean` via Node `fs.rmSync`) work on both Windows PowerShell 5.1 and Linux/macOS.

### Reviewed Lifecycle Scripts
Direct and transitive packages that declare install/lifecycle scripts (Bun blocks untrusted scripts by default during `bun install`):
- `@google/genai@2.32.0` (`preinstall: echo 'preinstall: no-op'`; `prepare` dev-only) — no-op; **keep blocked**.
- `protobufjs@7.6.6` *(transitive via `@google/genai`)* (`postinstall: node scripts/postinstall`) — checks `versionScheme` mismatch and only prints a warning to `stderr`; **keep blocked**.
- `@firebase/util@1.15.4` *(transitive via `firebase` / `@firebase/*`)* (`postinstall: node ./postinstall.js`) — reads `FIREBASE_WEBAPP_CONFIG` if set, optionally fetches Firebase web config, and writes `dist/postinstall.{js,mjs}`. Not needed here because the app uses explicit config from `firebase-applet-config.json`; **keep blocked**.
- `esbuild@0.28.2` (`postinstall: node install.js`) — validates/links the platform-specific `esbuild` binary used by Vite and `tsx`.
- `firebase-admin@14.7.0` (`prepare` dev-only) and `recharts@3.11.3` (`prepare: husky || true` dev-only) — do not run on consumer installs.

Blocked lifecycle scripts are intentionally **not** auto-trusted or executed by default. Only approve `esbuild` if your platform requires its install check.

## Environment Variables
See `.env.example` for placeholders (never commit real secrets). Key server-only variables include `GEMINI_API_KEY`, `RATE_LIMIT_SALT`, `PUBLIC_APP_URL`, `EMAIL_API_KEY`, `EMAIL_FROM_EMAIL`, `EMAIL_WEBHOOK_SECRET`, `UNSUBSCRIBE_TOKEN_SECRET`, `EMAIL_SUPPRESSION_SALT`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `ALLOW_ADMIN_PAYMENT_TEST=false`.

## Authentication Notes
- **Google Sign-In** is supported via Firebase Auth.
- **Bootstrapped Head Administrator**: Verified `email_verified == true` workspace owner account configured in `firestore.rules`; additional administrators require an explicit `/admins/{uid}` document.
- **Email/Password Sign-In**: Supported in UI; enable *Email/Password* in Firebase Console if used.

## Production Readiness Notice
Code-level implementation and automated tests do **not** constitute production readiness. Before any live launch, verify:
- Firestore Emulator rules suite passes on a Java-enabled host (`npm run test:rules:emulator` / `bun run test:rules:emulator`).
- Production secrets, IAM permissions for Admin Firestore, and Resend DNS (`SPF/DKIM/DMARC`) are configured and tested with dedicated test accounts.
- `firestore.rules` and `security_spec.md` are reviewed and approved before deploying or enabling admissions/payments/emails.
