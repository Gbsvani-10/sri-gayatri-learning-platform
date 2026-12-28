# Security Specification — Sri Gayatri Tuition Center

This document reflects the actual authorization model enforced in `firestore.rules`, `server.ts`, `server/durableStore.ts`, `server/security.ts`, `server/emailService.ts`, and `server/announcementStore.ts`.

## 1. Authentication, Email Verification & Role Approval
- Every authenticated check requires a verified Firebase ID token (`request.auth != null`).
- Privileged portal, Firestore, and backend API operations require `email_verified == true`.
- **Head / Admin (`isAdmin()`):** Strictly limited to either the verified bootstrapped Head email (`gslk7880@gmail.com` with `email_verified == true`) or a verified user with a server/Head-managed document at `/admins/{uid}`. A `profiles/{uid}.role` value alone **never** grants admin rights.
- **Teachers, Students, Parents:** Require `email_verified == true`, a `/profiles/{uid}` document with `status == 'approved'` and matching `role`. Users can never self-assign `role: 'head'`, `role: 'admin'`, or `status: 'approved'`.
- **Client AuthContext:** Clears stale `profile` and `isAdmin` flags immediately on UID change or sign-out and discards stale async profile responses.

## 2. Public Intake Architecture (Enquiries, Admissions & Waiting List)
Direct public client writes to Firestore are **blocked** for all three intake collections. Public forms submit exclusively to backend Express routes backed by durable Firestore Admin transactions and distributed rate limiting (`rateLimits/{bucketId}` using salted SHA-256 keys — zero raw IPs stored):

| Collection | Backend Endpoint | Authoritative Gate | Direct Client Create |
|---|---|---|---|
| `enquiries` | `POST /api/enquiries` | `interestRegistrationEnabled != false` | `isAdmin()` only |
| `admissionApplications` | `POST /api/admissions` | `admissionStatus == 'open'` (or legacy `admissionsOpen == true` when unset) | `isAdmin() && isAdmissionOpen()` only |
| `waitingList` | `POST /api/waiting-list` | `waitingListEnabled == true` | `isAdmin() && isWaitingListEnabled()` only |

- Browser `localStorage` cooldowns are strictly UX conveniences and are never relied upon for security.
- Strict Zod `.strict()` schemas on `/api/admissions` and `/api/waiting-list` reject unknown/privileged fields (`status`, `reviewNotes`, `assignedBatchId`, `assignedTeacherId`, `linkedStudentRecordId`, `submittedByUid`, payment/verification flags, timestamps).
- Optional `Authorization: Bearer` tokens on `/api/admissions` are verified server-side via `adminAuth.verifyIdToken()` before assigning `submittedByUid`.
- Request bodies on `/api/admissions` and `/api/waiting-list` are capped at 32 KB (`413` on oversized payloads).
- Deduplication keys (SHA-256 hashed) are enforced transactionally via server-only `enquiryDedup/{key}` with a 10-minute cooldown.
- Endpoints fail closed (`503`) if `RATE_LIMIT_SALT` or durable Firestore Admin storage is unavailable.

## 3. Firestore Data Access Invariants
1. **Global Deny-All Safety Net:** `match /{document=**} { allow read, write: if false; }`.
2. **Server-Only Collections (no client reads or writes, even for Head):** `webhookEvents`, `enquiryDedup`, `rateLimits`, `emailSuppressionList`.
3. **Admin Read-Only Collections (all writes server-side):** `announcements`, `announcementDeliveries`, `paymentOrders` (payer UID may `get` their own order).
4. **Students & Linked Offline Learners:** Access only records matching their UID or verified 1:1 `/studentAccountLinks/{uid}` mapping (`studentRecords`, `enrollments`, `attendance`, `submissions`, `marks`, `feeAccounts`, `payments`, `aiConversations`, `aiMessages`, `notifications`).
5. **Teachers:** Access only assigned active, non-archived classes (`isTeacherAssignedToClass`) and enrolled students within those classes; grading submissions requires `updatedAt == request.time`; cannot create `announcement`/`approval`/`fee`/`system` notifications.
6. **Parents:** Access only linked children where `/parentStudentLinks/{parentId}_{studentId}` exists.
7. **Operational Settings (`settings/public`):** Public `get` only; writes strictly `isAdmin()` with `isValidSettings(incoming())` and `incoming().updatedAt == request.time`.
8. **Admissions Transitions:** `admissionApplications` cannot transition to `'enrolled'` unless `existing().status == 'approved'`.
9. **Submissions Integrity:** Students cannot supply `marks` on create, cannot self-grade, and cannot edit `content` after status becomes `'graded'`. All updates enforce `incoming().updatedAt == request.time`.
10. **Public Teacher Profiles (`teacherProfilesPublic`):** Public reads require `isPublic == true && approvalStatus == 'approved' && publicationConsent == true`. Private contact fields (`email`, `phone`) are disallowed by schema.
11. **Document IDs & Bounds:** All IDs match `^[a-zA-Z0-9_\-]+$` (1–128 chars); strings/lists/numbers enforce explicit bounds.

## 4. Payment Security Model (Online & Offline Disabled by Default)
- `onlinePaymentsEnabled` and `offlinePaymentsEnabled` default to `false` in `settings/public` and `DEFAULT_CENTRE_SETTINGS`.
- **Offline Payments:** Denied unless `isOfflinePaymentsEnabled()` is `true`; student/parent creates must have `status == 'pending_verification'`, `recordedBy == request.auth.uid`, valid non-`razorpay` method, and matching `feeAccounts/{feeAccountId}.studentId`.
- **Online Razorpay Payments:**
  - `POST /api/payments/razorpay/create-order` ignores any client amount and derives the authoritative due balance from Firestore. Fails closed when `onlinePaymentsEnabled` is `false` unless `ALLOW_ADMIN_PAYMENT_TEST=true` **and** the caller is a verified admin.
  - `POST /api/payments/razorpay/verify` checks constant-time HMAC-SHA256 signatures, verifies against Razorpay's API, and only credits the fee ledger when status is `'captured'` (`'authorized'` stays `'pending_verification'`).
  - `POST /api/payments/razorpay/webhook` uses `express.raw()` mounted before `express.json()`, verifies HMAC-SHA256 over raw bytes, and deduplicates events transactionally in `webhookEvents`.

## 5. Official Announcement & Email Security Model
- Explicit opt-in `emailConsent` required; unsubscribed or suppressed addresses are never emailed.
- `GET`/`POST /api/announcements/unsubscribe` verify HMAC-SHA256 tokens, apply distributed rate limits, and fail closed (`503`) if `UNSUBSCRIBE_TOKEN_SECRET`, `EMAIL_SUPPRESSION_SALT`, or `RATE_LIMIT_SALT` is missing.
- `POST /api/webhooks/email` verifies Svix/Resend signatures over raw bytes (`express.raw()`). Production enforces **24–64 decoded bytes** for `whsec_` secrets. Secrets are normalized via `.trim()` consistently across verification, dispatch, and retry.
- Bounce/complaint webhooks prefer the stored `recipientEmailHash` over a differing payload email, log privacy-safe prefixes only, and persist hashed suppressions in server-only `emailSuppressionList`.
- Recovery/dispatch leases use `crypto.randomUUID()`, fence every delivery and in-app notification write by active lease ownership, reclaim expired `recovering` locks safely, and never auto-resend `unknown_outcome` deliveries.
- Missing/invalid announcement secrets map to HTTP `503` (`SECRETS_NOT_CONFIGURED`).

## 6. Health & Diagnostics Separation
- `GET /api/health` is a minimal public liveness endpoint returning only `{ "status": "ok" }` with `Cache-Control: no-store`.
- `GET /api/admin/diagnostics` requires `requireAuth`, `requireHeadOrAdmin`, and distributed rate limiting (`adm_diag_min`), returning boolean capability flags only (never secret values, prefixes, hashes, or stack traces).

## 7. Adversarial Payloads (Must Fail / Return PERMISSION_DENIED or 4xx/5xx)
1. **Self-Admin Escalation:** Student writes `/profiles/{uid}` with `{ role: "head", status: "approved" }`.
2. **Ghost Field Shadow Update:** Student updates `/profiles/{uid}` adding `{ isVerified: true }`.
3. **Spoofed Unverified Head Email:** Token with `email: "gslk7880@gmail.com"` and `email_verified: false` accesses admin collections or APIs.
4. **Cross-Student Fee Snooping:** Student A reads `/feeAccounts/{studentBAccount}`.
5. **Fake Payment Verification:** Student creates `/payments/{id}` with `{ status: "verified" }` or `method: "razorpay"`.
6. **Unlinked Parent Read:** Parent reads records without `/parentStudentLinks/{parentId}_{studentId}`.
7. **Direct Public Intake Bypass:** Anonymous/student client writes directly to `/enquiries`, `/admissionApplications`, or `/waitingList` in Firestore.
8. **Forged Privileged Intake Fields:** Public client posts `{ status: "approved" }`, `{ status: "enrolled" }`, `reviewNotes`, or `submittedByUid` to `/api/admissions` or `/api/waiting-list`.
9. **Closed Admissions Bypass:** Public client submits to `/api/admissions` while `admissionStatus != 'open'`.
10. **Cross-User AI History Read:** User A reads `/aiMessages/{m}` owned by User B.
11. **ID Poisoning & Oversized Bodies:** Invalid doc IDs (`../admin`, >128 chars) or intake payloads >32 KB.
12. **Audit Log / Ledger Tampering:** Non-admin writes `/auditLogs`, or any client writes `webhookEvents`, `enquiryDedup`, `rateLimits`, `emailSuppressionList`, `announcements`, or `announcementDeliveries`.
13. **Student Self-Grading / Post-Grading Edit:** Student updates `submissions/{id}` with `status: 'graded'`, `marks`, or edits `content` after grading.
14. **Public Diagnostics Probe:** Unauthenticated or non-admin calls `GET /api/admin/diagnostics` (must return `401`/`403`).
