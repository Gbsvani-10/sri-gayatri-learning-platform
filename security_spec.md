# Security Specification — Sri Gayatri Tuition Center

## Data Invariants
1. No user can self-assign `role: 'head'` or `role: 'admin'`, nor approve their own registration (`status: 'approved'`). Only the verified bootstrapped Head (`gslk7880@gmail.com` with `email_verified == true`) or an existing record in `/admins/{uid}` may approve users or mutate roles.
2. Public visitors may create `/enquiries/{enquiryId}` documents with `status == 'new'`, but cannot read, list, update, or delete enquiries.
3. Students access only their own `/profiles/{uid}`, `/enrollments`, `/attendance`, `/submissions`, `/marks`, `/feeAccounts`, `/payments`, `/aiConversations`, `/aiMessages`, and `/notifications`.
4. Teachers access only their assigned `/classes`, `/enrollments`, `/attendance`, `/assignments`, `/submissions`, `/marks`, `/studyMaterials`, `/teacherRates`, `/teachingSessions`, and their own AI assistant chats.
5. Parents access only linked children's records where `/parentStudentLinks/{parentId}_{studentId}` exists and `parentId == request.auth.uid`.
6. Fee payments submitted by students/parents always start with `status == 'pending_verification'`; only Head/Admin can verify payments or update `/feeAccounts` balances.
7. All document IDs are validated (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and every string field enforces explicit `.size()` bounds.

## Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Self-Admin Escalation**: Student writes `/profiles/{uid}` with `{ role: "head", status: "approved" }`.
2. **Ghost Field Shadow Update**: Student updates `/profiles/{uid}` adding `{ isVerified: true, permissions: ["all"] }`.
3. **Spoofed Email Unverified**: Token with `email: "gslk7880@gmail.com"` and `email_verified: false` reads `/enquiries`.
4. **Cross-Student Fee Snooping**: Student A executes `get /feeAccounts/{studentBAccount}`.
5. **Fake Payment Verification**: Student creates `/payments/{id}` with `{ status: "verified", amount: 5000 }`.
6. **Unlinked Parent Child Read**: Parent P reads `/marks/{m}` where `/parentStudentLinks/{P}_{studentX}` does not exist.
7. **Public Enquiry Dump**: Unauthenticated or Student user runs `list /enquiries`.
8. **Cross-User AI History Read**: User A reads `/aiMessages/{m}` owned by User B.
9. **ID Poisoning**: Creating `/courses/` with a 1500-char document ID or invalid characters `../admin`.
10. **Audit Log Tampering**: Non-admin creates/updates/deletes `/auditLogs/{id}`.
11. **Enquiry Status Spoofing**: Public visitor submits `/enquiries/{id}` with `{ status: "closed" }`.
12. **Teacher Rate Self-Edit**: Teacher updates `/teacherRates/{teacherId}` to inflate `rateAmount`.
