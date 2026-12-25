# Security Summary

This walkthrough summarizes the security hardening, performance optimization, SEO, accessibility, and business accuracy updates completed for the **Sri Gayatri Tuition Center** platform.

## Key Issues Fixed & Areas Safeguarded

1. **Authoritative Server-Side Fee Payments (`server.ts`, `server/security.ts`, `src/pages/portals/StudentPortal.tsx`)**
   - Removed client-supplied `amountInr` and `receiptNumber` trust from `POST /api/payments/razorpay/create-order`.
   - The server now accepts only `{ feeAccountId }`, fetches the authoritative `feeAccounts/{id}` record and `parentStudentLinks/{uid}_{studentId}` via Firestore REST using the caller's verified Firebase ID token, confirms ownership (student, linked parent, or admin), computes the true balance due (capped by `totalFee - paidAmount`), and cross-checks Razorpay's order and payment API records during `POST /api/payments/razorpay/verify`.
   - Added constant-time HMAC-SHA256 signature verification and in-memory idempotency ledgers to block replay submissions.

2. **Server-Derived AI Assistant Authorization (`server.ts`, `server/security.ts`, `src/components/AiAssistantPanel.tsx`)**
   - Removed `portalRole` from the client request payload sent to `POST /api/ai/chat`.
   - The server verifies the Firebase ID token, requires a verified email, reads `profiles/{uid}` and `admins/{uid}` directly from Firestore using the caller's token, enforces `status === 'approved'`, allows only `student`, `teacher`, `head`, and `admin` roles, and enforces per-UID sliding-window rate limits (15/minute, 120/day).

3. **Raw-Body Razorpay Webhook Verification (`server.ts`, `server/security.ts`)**
   - Mounted `POST /api/payments/razorpay/webhook` with `express.raw({ type: 'application/json', limit: '1mb' })` **before** `express.json()`.
   - Verifies the `x-razorpay-signature` HMAC-SHA256 directly against the exact received raw `Buffer` bytes using `crypto.timingSafeEqual`, never reconstructing JSON via `JSON.stringify(req.body)`, and deduplicates event IDs idempotently.

4. **Accurate Business & Operational Status (`src/lib/constants.ts`, `index.html`, `src/pages/HomePage.tsx`, `src/pages/InfoPages.tsx`, `src/pages/CoursesPage.tsx`, `src/pages/EnquiryPage.tsx`)**
   - Removed fictional Hyderabad address, phone, email, and unverified monthly course prices.
   - Updated public copy, defaults, and structured metadata to accurately reflect that Sri Gayatri Tuition Center historically operated in **Visweswarayapuram, Andhra Pradesh**, is **not currently operating**, and reopening has not been decided. Course fees default to `Upon enquiry` until configured by the Head.

5. **Database Access Rules Audit (`firestore.rules`)**
   - Confirmed deny-by-default fallback rule (`allow read, write: if false`).
   - Confirmed bootstrapped Head requires verified email, user profile creation is locked to `pending`/`pending` (no self-approval or role escalation), owner profile updates cannot modify `role` or `status`, student/parent payment creations are restricted to `pending_verification`, and parent reads remain scoped to explicitly linked children.

6. **Hosting-Compatible Security Headers, Caching & Compression (`server.ts`)**
   - Applied CSP (with `frame-ancestors` allowlist for AI Studio preview hosting), HSTS on HTTPS, `COOP: same-origin-allow-popups` (preserving Firebase popup sign-in), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
   - Added gzip compression for compressible responses above 1 KiB (excluding raw webhook payloads) and explicit `Cache-Control` policies.

7. **Performance, SEO & Accessibility**
   - Generated responsive AVIF/WebP/JPEG image sets in `public/images/` (`4.3M` originals → `2.1M` total; mobile hero `480w` AVIF is `21K` vs `933K`).
   - Shrunk `public/favicon.ico` from `92,254 bytes` to `766 bytes`.
   - Added `React.lazy` + `Suspense` route splitting for all pages and portals, and isolated Recharts inside a lazy `LazyBarChart` chunk (`1.1M` raw / `243.7 KB` gzip) no longer preloaded on the homepage.
   - Added valid `public/robots.txt`, `public/sitemap.xml`, canonical URLs, dynamic Open Graph / page titles via `usePageMeta`, and `noindex, nofollow` on `/login/*`, `/pending`, and `/portal/*`.
   - Upgraded low-contrast gold text on light backgrounds (`#A8832E` → `#8A6A1E`), brightened dark footer text (`text-slate-300`), kept skip-to-content link, and preserved reduced-motion styling.

## PoC Verification

All automated checks were executed locally against the updated repository:

1. **Automated Security & Accuracy Regression Suite (`npx tsx --test tests/security.test.ts`)**
   - Result: **10/10 tests passed** (`0` failures, `520 ms`).
   - Verified:
     - Constant-time hex comparison rejects empty, shortened, and bit-flipped values.
     - Payment HMAC verification accepts valid signatures and rejects tampered order IDs, payment IDs, or secrets.
     - Webhook HMAC verification passes on exact raw bytes and **rejects** whitespace-stripped `JSON.stringify(JSON.parse(...))` bodies.
     - `IdempotencyLedger` rejects duplicate replay event IDs.
     - `SlidingWindowRateLimiter` blocks requests exceeding the window quota per UID without blocking other users, and resets after expiry.
     - `authorizeAiRole` rejects unverified emails, missing profiles, `pending`/`rejected`/`suspended` accounts, and `parent` accounts; permits verified approved `student`/`teacher` and admins/bootstrapped Head.
     - `validateAuthoritativePayment` blocks cross-student payment attempts, permits owner student / linked parent / admin, caps tampered stored `dueAmount` to `totalFee - paidAmount`, and rejects zero-balance accounts.
     - `extractFirestoreField` parses typed Firestore REST fields safely.
     - `DEFAULT_CENTRE_SETTINGS` and `CATALOG_FALLBACK_COURSES` match the accurate Visweswarayapuram historical status with zero fictional fees or contacts.
     - `server.ts` mounts `express.raw()` for the webhook before `express.json()`, `AiAssistantPanel.tsx` omits `portalRole`, and `StudentPortal.tsx` omits `amountInr`.

2. **Type Check, Production Build & Secret Scan**
   - `tsc --noEmit` (`lint_applet`): **Passed with 0 errors**.
   - `vite build` (`compile_applet`): **Succeeded**.
   - `dist/index.html` modulepreload check: Confirmed **only** `rolldown-runtime`, `vendor-icons`, `vendor-react`, and `vendor-firebase` are preloaded; Recharts (`LazyBarChart-BNduLA--.js`) is strictly lazy-loaded on portal chart tabs.
   - Secret scan on `dist/`: **No server secrets found**.
   - Dependency audit (`bun audit`): **0 vulnerabilities across 450 packages** (checked earlier in this session).

3. **Remaining Risks & Operational Notes**
   - **Starter-Tier Firestore IAM**: Hosted AI Studio Firebase projects do not grant server-side Firestore write IAM credentials (`roles/datastore.user`). Automated server-side ledger updates from Razorpay webhooks/captures require moving to a user-owned Firebase project with appropriate service account IAM. Meanwhile, students/parents can submit offline references (`pending_verification`) for Head verification.
   - **In-Memory Rate Limiter & Idempotency Ledgers**: Reset on server restart or across horizontally scaled instances. For multi-instance production deployments, back them with Redis or Firestore transactions.
   - **Live Lighthouse Score**: Local file and bundle measurements are verified; live mobile Lighthouse scores must be re-measured after deploying to `https://srigayatrilearning.ai.studio/`.
