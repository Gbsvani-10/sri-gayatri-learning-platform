import crypto from 'node:crypto';
import { type App } from 'firebase-admin/app';
import { FieldPath, FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { DurableStoreUnavailableError, getAdminFirestoreIfConfigured } from './durableStore.ts';
import {
  buildAnnouncementEmailContent,
  buildAnnouncementIdempotencyKey,
  createUnsubscribeToken,
  evaluateEnquiryEligibility,
  getEmailConfigStatus,
  hashEmailForSuppression,
  maskEmail,
  normalizeEmail,
  sendEmailWithResend,
  sleepMs,
  validateSafeHttpUrl,
  type AnnouncementTargetMode,
  type AnnouncementType,
  type EligibleEnquiryCandidate,
  type RecipientTargetFilter,
} from './emailService.ts';
import { logStructured } from './logger.ts';

export const DEFAULT_SEND_LEASE_MS = 2 * 60 * 1000;
const ENQUIRY_PAGE_SIZE = 250;
const SUPPRESSION_PAGE_SIZE = 500;
const DELIVERY_PAGE_SIZE = 500;

function requireAdminDb(adminApp: App): Firestore {
  const db = getAdminFirestoreIfConfigured(adminApp);
  if (!db) {
    throw new DurableStoreUnavailableError(
      'Server-side Firestore Admin storage is unavailable because credentials are not configured in this environment.',
    );
  }
  return db;
}

const MIN_STORE_SECRET_LEN = 16;

function generateLeaseOwner(prefix: string, actorUid: string, nowMs: number): string {
  const suffix =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : crypto.randomBytes(16).toString('hex');
  return `${prefix}_${actorUid.slice(0, 24)}_${nowMs.toString(36)}_${suffix}`;
}

export function assertValidStoreSecrets(params: {
  unsubscribeSecret?: string;
  suppressionSalt?: string;
  disallowedSalts?: string[];
  env?: NodeJS.ProcessEnv;
}): { unsubscribeSecret?: string; suppressionSalt?: string } {
  const env = params.env ?? process.env;
  const isProd = (env.NODE_ENV || '').toLowerCase() === 'production';
  const minLen = isProd ? 32 : MIN_STORE_SECRET_LEN;
  const disallowed = new Set((params.disallowedSalts || []).map((s) => s.trim()).filter(Boolean));
  const normalized: { unsubscribeSecret?: string; suppressionSalt?: string } = {};

  if (params.unsubscribeSecret !== undefined) {
    const val = params.unsubscribeSecret.trim();
    if (val.length < minLen || disallowed.has(val)) {
      throw new Error('SECRETS_NOT_CONFIGURED');
    }
    normalized.unsubscribeSecret = val;
  }
  if (params.suppressionSalt !== undefined) {
    const val = params.suppressionSalt.trim();
    if (val.length < minLen || disallowed.has(val)) {
      throw new Error('SECRETS_NOT_CONFIGURED');
    }
    normalized.suppressionSalt = val;
  }
  return normalized;
}

export async function isEmailSuppressed(
  adminApp: App,
  email: string,
  suppressionSalt: string,
  options?: { disallowedSalts?: string[]; env?: NodeJS.ProcessEnv },
): Promise<boolean> {
  const { suppressionSalt: normalizedSalt } = assertValidStoreSecrets({
    suppressionSalt,
    disallowedSalts: options?.disallowedSalts,
    env: options?.env,
  });
  const db = requireAdminDb(adminApp);
  const hash = hashEmailForSuppression(email, normalizedSalt!);
  const snap = await db.doc(`emailSuppressionList/${hash}`).get();
  return snap.exists;
}

const DELIVERY_STATUS_RANK: Record<string, number> = {
  pending: 0,
  in_flight: 1,
  unknown_outcome: 2,
  failed: 2,
  accepted: 3,
  delivered: 4,
  bounced: 5,
  complained: 6,
};

/**
 * Ensures out-of-order provider webhooks never downgrade terminal delivery/suppression states.
 * - `bounced` and `complained` can never regress to `delivered`, `accepted`, or `failed`.
 * - `delivered` can only be superseded by `bounced` or `complained`.
 * - `unknown_outcome` may be resolved by any confirmed webhook state.
 */
export function isDeliveryWebhookTransitionAllowed(
  currentStatus: string | undefined,
  nextStatus: 'delivered' | 'bounced' | 'complained' | 'failed',
): boolean {
  const cur = String(currentStatus || 'pending');
  if (cur === nextStatus) return false;
  if (cur === 'complained') return false;
  if (cur === 'bounced') return nextStatus === 'complained';
  if (cur === 'delivered') return nextStatus === 'bounced' || nextStatus === 'complained';
  if (cur === 'unknown_outcome') return true;
  return (DELIVERY_STATUS_RANK[nextStatus] ?? 0) >= (DELIVERY_STATUS_RANK[cur] ?? 0);
}

export async function appendServerAuditLog(
  db: Firestore,
  entry: {
    actorId: string;
    actorEmail: string;
    action: string;
    targetType: string;
    targetId: string;
    details: string;
  },
): Promise<void> {
  try {
    await db.collection('auditLogs').add({
      actorId: entry.actorId.slice(0, 128),
      actorEmail: entry.actorEmail.slice(0, 180),
      action: entry.action.slice(0, 80),
      targetType: entry.targetType.slice(0, 60),
      targetId: entry.targetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120) || 'ref',
      details: entry.details.slice(0, 480),
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    logStructured('warn', 'server_audit_log_failed', {
      action: entry.action,
      reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
  }
}

/**
 * Loads ALL salted SHA-256 suppression hashes via document-ID cursor pagination.
 */
export async function loadAllSuppressionHashes(
  db: Firestore,
  pageSize = SUPPRESSION_PAGE_SIZE,
): Promise<Set<string>> {
  const hashes = new Set<string>();
  const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
  let lastDocId: string | null = null;

  while (true) {
    let q = db
      .collection('emailSuppressionList')
      .orderBy(FieldPath.documentId())
      .limit(safePageSize);
    if (lastDocId) {
      q = q.startAfter(lastDocId);
    }
    const snap = await q.get();
    if (snap.empty) break;

    for (const doc of snap.docs) {
      hashes.add(doc.id);
    }
    lastDocId = snap.docs[snap.docs.length - 1].id;
    if (snap.docs.length < safePageSize) break;
  }

  return hashes;
}

function docToCandidate(id: string, d: Record<string, unknown>): EligibleEnquiryCandidate {
  return {
    id,
    fullName: typeof d.fullName === 'string' ? d.fullName : 'Student',
    parentName: typeof d.parentName === 'string' ? d.parentName : undefined,
    email: typeof d.email === 'string' ? d.email : undefined,
    educationLevel: typeof d.educationLevel === 'string' ? d.educationLevel : '',
    consentToContact: d.consentToContact === true,
    emailConsent: d.emailConsent === true,
    emailUnsubscribed: d.emailUnsubscribed === true,
    emailSuppressed: d.emailSuppressed === true,
  };
}

/**
 * Cursor-paginated traversal over ALL enquiry documents without any fixed 500-doc cap.
 * Deduplicates by document ID across page boundaries.
 */
export async function forEachEnquiryPage(
  db: Firestore,
  pageSize: number,
  onPage: (candidates: EligibleEnquiryCandidate[]) => Promise<void> | void,
): Promise<number> {
  const safePageSize = Math.max(1, Math.min(500, Math.floor(pageSize)));
  const seenIds = new Set<string>();
  let lastDocId: string | null = null;
  let totalVisited = 0;

  while (true) {
    let q = db
      .collection('enquiries')
      .orderBy(FieldPath.documentId())
      .limit(safePageSize);
    if (lastDocId) {
      q = q.startAfter(lastDocId);
    }
    const snap = await q.get();
    if (snap.empty) break;

    const pageCandidates: EligibleEnquiryCandidate[] = [];
    for (const doc of snap.docs) {
      if (seenIds.has(doc.id)) continue;
      seenIds.add(doc.id);
      pageCandidates.push(docToCandidate(doc.id, doc.data() as Record<string, unknown>));
      totalVisited += 1;
    }

    if (pageCandidates.length > 0) {
      await onPage(pageCandidates);
    }

    lastDocId = snap.docs[snap.docs.length - 1].id;
    if (snap.docs.length < safePageSize) break;
  }

  return totalVisited;
}

export interface EligiblePreviewResult {
  totalScanned: number;
  eligibleCount: number;
  totalExcluded: number;
  excludedCounts: Record<string, number>;
  recipients: Array<{ id: string; studentName: string; educationLevel: string; maskedEmail: string }>;
  nextCursor: string | null;
}

export async function computeEligiblePreviewWithDb(
  db: Firestore,
  filter: RecipientTargetFilter,
  suppressionSalt: string,
  options?: {
    pageSize?: number;
    previewLimit?: number;
    cursor?: string | null;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<EligiblePreviewResult> {
  const { suppressionSalt: normalizedSalt } = assertValidStoreSecrets({
    suppressionSalt,
    disallowedSalts: options?.disallowedSalts,
    env: options?.env,
  });
  const suppressedHashes = await loadAllSuppressionHashes(db, SUPPRESSION_PAGE_SIZE);
  const scanPageSize = options?.pageSize ?? ENQUIRY_PAGE_SIZE;
  const previewLimit = Math.max(1, Math.min(500, Math.floor(options?.previewLimit ?? 100)));
  const startAfterCursor = options?.cursor || null;

  const excludedCounts: Record<string, number> = {};
  const recipients: Array<{ id: string; studentName: string; educationLevel: string; maskedEmail: string }> = [];
  let eligibleCount = 0;
  let totalExcluded = 0;
  let passedCursor = !startAfterCursor;
  let nextCursor: string | null = null;
  let hasMoreAfterLimit = false;

  const totalScanned = await forEachEnquiryPage(db, scanPageSize, (page) => {
    for (const c of page) {
      const check = evaluateEnquiryEligibility(c, filter, suppressedHashes, normalizedSalt!);
      if (check.eligible) {
        eligibleCount += 1;
        if (!passedCursor) {
          if (c.id === startAfterCursor) passedCursor = true;
          continue;
        }
        if (recipients.length < previewLimit) {
          recipients.push({
            id: c.id,
            studentName: c.fullName,
            educationLevel: c.educationLevel,
            maskedEmail: maskEmail(c.email),
          });
          nextCursor = c.id;
        } else {
          hasMoreAfterLimit = true;
        }
      } else {
        totalExcluded += 1;
        const reason = check.reason || 'ineligible';
        excludedCounts[reason] = (excludedCounts[reason] || 0) + 1;
      }
    }
  });

  return {
    totalScanned,
    eligibleCount,
    totalExcluded,
    excludedCounts,
    recipients,
    nextCursor: hasMoreAfterLimit ? nextCursor : null,
  };
}

export async function computeEligiblePreview(
  adminApp: App,
  filter: RecipientTargetFilter,
  suppressionSalt: string,
  options?: {
    previewLimit?: number;
    cursor?: string | null;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<EligiblePreviewResult> {
  const db = requireAdminDb(adminApp);
  return computeEligiblePreviewWithDb(db, filter, suppressionSalt, options);
}

export async function createAnnouncementDraft(
  adminApp: App,
  params: {
    type: AnnouncementType;
    title: string;
    body: string;
    applicationUrl: string;
    targetMode: AnnouncementTargetMode;
    targetLevels: string[];
    selectedEnquiryIds: string[];
    notifyInApp: boolean;
    actorUid: string;
    actorEmail: string;
    suppressionSalt: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ id: string; eligibleCount: number; excludedCount: number; totalScanned: number }> {
  const { suppressionSalt: normalizedSalt } = assertValidStoreSecrets({
    suppressionSalt: params.suppressionSalt,
    disallowedSalts: params.disallowedSalts,
    env: params.env,
  });
  const db = requireAdminDb(adminApp);
  const preview = await computeEligiblePreviewWithDb(
    db,
    {
      targetMode: params.targetMode,
      targetLevels: params.targetLevels,
      selectedEnquiryIds: params.selectedEnquiryIds,
    },
    normalizedSalt!,
    {
      previewLimit: 1,
      disallowedSalts: params.disallowedSalts,
      env: params.env,
    },
  );

  const ref = db.collection('announcements').doc();
  const cfg = getEmailConfigStatus(params.env ?? process.env, params.disallowedSalts);
  const safeAppUrl = validateSafeHttpUrl(params.applicationUrl, `${cfg.publicAppUrl}/apply`);

  await ref.set({
    type: params.type,
    title: params.title,
    body: params.body,
    applicationUrl: safeAppUrl,
    targetMode: params.targetMode,
    targetLevels: params.targetLevels.slice(0, 10),
    selectedEnquiryIds: params.selectedEnquiryIds.slice(0, 500),
    notifyInApp: params.notifyInApp,
    status: 'draft',
    createdByUid: params.actorUid,
    createdByEmail: params.actorEmail,
    totalScannedCount: preview.totalScanned,
    eligibleCount: preview.eligibleCount,
    excludedCount: preview.totalExcluded,
    processedCount: 0,
    acceptedCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    bouncedCount: 0,
    complainedCount: 0,
    unknownOutcomeCount: 0,
    inFlightCount: 0,
    pendingCount: preview.eligibleCount,
    inAppCreatedCount: 0,
    recoveryCount: 0,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await appendServerAuditLog(db, {
    actorId: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'announcement_created',
    targetType: 'announcements',
    targetId: ref.id,
    details: `type=${params.type}, mode=${params.targetMode}, scanned=${preview.totalScanned}, eligible=${preview.eligibleCount}, excluded=${preview.totalExcluded}`,
  });

  return {
    id: ref.id,
    eligibleCount: preview.eligibleCount,
    excludedCount: preview.totalExcluded,
    totalScanned: preview.totalScanned,
  };
}

export async function listAnnouncements(adminApp: App, maxItems = 50): Promise<Array<Record<string, unknown>>> {
  const db = requireAdminDb(adminApp);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(maxItems)));
  const snap = await db
    .collection('announcements')
    .orderBy('createdAt', 'desc')
    .limit(safeLimit)
    .get();
  return snap.docs.map((doc) => {
    const d = doc.data() as Record<string, unknown>;
    return {
      id: doc.id,
      ...d,
      createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : d.createdAt ?? null,
      updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : d.updatedAt ?? null,
      approvedAt: d.approvedAt instanceof Timestamp ? d.approvedAt.toDate().toISOString() : d.approvedAt ?? null,
      sentAt: d.sentAt instanceof Timestamp ? d.sentAt.toDate().toISOString() : d.sentAt ?? null,
      lastRecoveredAt:
        d.lastRecoveredAt instanceof Timestamp ? d.lastRecoveredAt.toDate().toISOString() : d.lastRecoveredAt ?? null,
    };
  });
}

export interface PaginatedDeliveriesResult {
  deliveries: Array<Record<string, unknown>>;
  nextCursor: string | null;
  truncated: boolean;
}

export async function listAnnouncementDeliveriesWithDb(
  db: Firestore,
  announcementId: string,
  options?: { limit?: number; cursor?: string | null },
): Promise<PaginatedDeliveriesResult> {
  const pageSize = Math.max(1, Math.min(500, Math.floor(options?.limit ?? 100)));
  let q = db
    .collection('announcementDeliveries')
    .where('announcementId', '==', announcementId)
    .orderBy(FieldPath.documentId())
    .limit(pageSize + 1);
  if (options?.cursor) {
    q = q.startAfter(options.cursor);
  }
  const snap = await q.get();
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  const deliveries = pageDocs.map((doc) => {
    const d = doc.data() as Record<string, unknown>;
    return {
      id: doc.id,
      ...d,
      createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : null,
      updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : null,
      lastAttemptAt: d.lastAttemptAt instanceof Timestamp ? d.lastAttemptAt.toDate().toISOString() : null,
    };
  });
  return {
    deliveries,
    nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null,
    truncated: hasMore,
  };
}

export async function listAnnouncementDeliveries(
  adminApp: App,
  announcementId: string,
  options?: number | { limit?: number; cursor?: string | null },
): Promise<PaginatedDeliveriesResult> {
  const db = requireAdminDb(adminApp);
  const resolved = typeof options === 'number' ? { limit: options } : options;
  return listAnnouncementDeliveriesWithDb(db, announcementId, resolved);
}

async function createInAppAnnouncements(
  db: Firestore,
  announcementId: string,
  title: string,
  body: string,
): Promise<number> {
  let created = 0;
  let lastDocId: string | null = null;
  const pageSize = 200;

  while (true) {
    let q = db
      .collection('profiles')
      .orderBy(FieldPath.documentId())
      .limit(pageSize);
    if (lastDocId) q = q.startAfter(lastDocId);
    const snap = await q.get();
    if (snap.empty) break;

    const recipients = snap.docs.filter((doc) => {
      const data = doc.data() as { role?: string; status?: string };
      return data.status === 'approved' && (data.role === 'parent' || data.role === 'student');
    });

    if (recipients.length > 0) {
      const batch = db.batch();
      for (const r of recipients) {
        const notifId = `ann_${announcementId}_${r.id}`.slice(0, 120);
        batch.set(
          db.doc(`notifications/${notifId}`),
          {
            recipientId: r.id,
            title: title.slice(0, 120),
            message: body.replace(/\[Application Link\]/g, '/apply').slice(0, 480),
            category: 'announcement',
            isRead: false,
            createdAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        created += 1;
      }
      await batch.commit();
    }

    lastDocId = snap.docs[snap.docs.length - 1].id;
    if (snap.docs.length < pageSize) break;
  }

  return created;
}

export interface AnnouncementCounters {
  acceptedCount: number;
  deliveredCount: number;
  failedCount: number;
  bouncedCount: number;
  complainedCount: number;
  unknownOutcomeCount: number;
  inFlightCount: number;
  pendingCount: number;
  processedCount: number;
  status: string;
}

async function forEachAnnouncementDeliveryPage(
  db: Firestore,
  announcementId: string,
  pageSize: number,
  onPage: (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => Promise<void> | void,
): Promise<void> {
  const safePageSize = Math.max(1, Math.min(500, Math.floor(pageSize)));
  let lastDocId: string | null = null;

  while (true) {
    let q = db
      .collection('announcementDeliveries')
      .where('announcementId', '==', announcementId)
      .orderBy(FieldPath.documentId())
      .limit(safePageSize);
    if (lastDocId) q = q.startAfter(lastDocId);
    const snap = await q.get();
    if (snap.empty) break;

    await onPage(snap.docs);
    lastDocId = snap.docs[snap.docs.length - 1].id;
    if (snap.docs.length < safePageSize) break;
  }
}

export async function recomputeAnnouncementCounters(
  db: Firestore,
  announcementId: string,
  options?: {
    clearLease?: boolean;
    preserveActiveStatus?: boolean;
    expectedLeaseOwner?: string;
    inAppCreatedCount?: number;
  },
): Promise<AnnouncementCounters & { skippedLeaseMismatch?: boolean }> {
  let acceptedCount = 0;
  let deliveredCount = 0;
  let failedCount = 0;
  let bouncedCount = 0;
  let complainedCount = 0;
  let unknownOutcomeCount = 0;
  let inFlightCount = 0;
  let pendingCount = 0;

  await forEachAnnouncementDeliveryPage(db, announcementId, DELIVERY_PAGE_SIZE, (docs) => {
    for (const doc of docs) {
      const st = (doc.data() as { status?: string }).status;
      if (st === 'accepted') acceptedCount += 1;
      else if (st === 'delivered') deliveredCount += 1;
      else if (st === 'failed') failedCount += 1;
      else if (st === 'bounced') bouncedCount += 1;
      else if (st === 'complained') complainedCount += 1;
      else if (st === 'unknown_outcome') unknownOutcomeCount += 1;
      else if (st === 'in_flight') inFlightCount += 1;
      else if (st === 'pending') pendingCount += 1;
    }
  });

  const processedCount =
    acceptedCount + deliveredCount + failedCount + bouncedCount + complainedCount + unknownOutcomeCount;

  const computedStatus =
    pendingCount > 0 || inFlightCount > 0
      ? 'sending'
      : failedCount > 0 || bouncedCount > 0 || unknownOutcomeCount > 0
        ? 'completed_with_errors'
        : 'completed';

  const annRef = db.doc(`announcements/${announcementId}`);
  const txResult = await db.runTransaction(async (tx) => {
    const annSnap = await tx.get(annRef);
    if (!annSnap.exists) {
      return { status: computedStatus, skippedLeaseMismatch: true };
    }
    const annData = annSnap.data() as { status?: string; leaseOwner?: string };
    const currentStatus = String(annData.status || '');

    if (options?.expectedLeaseOwner && annData.leaseOwner !== options.expectedLeaseOwner) {
      return { status: currentStatus || computedStatus, skippedLeaseMismatch: true };
    }

    const keepActiveStatus =
      Boolean(options?.preserveActiveStatus) && (currentStatus === 'sending' || currentStatus === 'recovering');
    const nextStatus = keepActiveStatus ? currentStatus : computedStatus;

    const patch: Record<string, unknown> = {
      acceptedCount,
      deliveredCount,
      failedCount,
      bouncedCount,
      complainedCount,
      unknownOutcomeCount,
      inFlightCount,
      pendingCount,
      processedCount,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (options?.inAppCreatedCount !== undefined) {
      patch.inAppCreatedCount = options.inAppCreatedCount;
    }
    if (!keepActiveStatus) {
      patch.status = nextStatus;
    }
    if (options?.clearLease && nextStatus !== 'sending' && nextStatus !== 'recovering') {
      patch.leaseOwner = FieldValue.delete();
      patch.leaseExpiresAtMs = FieldValue.delete();
    }

    tx.update(annRef, patch);
    return { status: nextStatus, skippedLeaseMismatch: false };
  });

  return {
    acceptedCount,
    deliveredCount,
    failedCount,
    bouncedCount,
    complainedCount,
    unknownOutcomeCount,
    inFlightCount,
    pendingCount,
    processedCount,
    status: txResult.status,
    ...(txResult.skippedLeaseMismatch ? { skippedLeaseMismatch: true } : {}),
  };
}

async function renewLeaseIfOwnedTx(
  db: Firestore,
  annRef: FirebaseFirestore.DocumentReference,
  leaseOwner: string,
  leaseExpiresAtMs: number,
): Promise<boolean> {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(annRef);
    if (!snap.exists) return false;
    const data = snap.data() as { status?: string; leaseOwner?: string };
    if (data.status !== 'sending' || data.leaseOwner !== leaseOwner) {
      return false;
    }
    tx.update(annRef, {
      leaseExpiresAtMs,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });
}

async function finalizeDeliveryIfOwnedTx(
  db: Firestore,
  delivRef: FirebaseFirestore.DocumentReference,
  leaseOwner: string,
  patch: Record<string, unknown>,
  enquiryRefToStamp?: FirebaseFirestore.DocumentReference,
): Promise<boolean> {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(delivRef);
    if (!snap.exists) return false;
    const data = snap.data() as { status?: string; leaseOwner?: string };
    if (data.status !== 'in_flight' || data.leaseOwner !== leaseOwner) {
      return false;
    }
    tx.update(delivRef, {
      ...patch,
      leaseOwner: FieldValue.delete(),
      leaseExpiresAtMs: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (enquiryRefToStamp) {
      const enqSnap = await tx.get(enquiryRefToStamp);
      if (enqSnap.exists) {
        tx.update(enquiryRefToStamp, { lastNotificationSentAt: FieldValue.serverTimestamp() });
      }
    }
    return true;
  });
}

export interface DispatchSendParams {
  announcementId: string;
  actorUid: string;
  actorEmail: string;
  unsubscribeSecret: string;
  suppressionSalt: string;
  leaseMs?: number;
  env?: NodeJS.ProcessEnv;
  disallowedSalts?: string[];
  sendEmailFn?: typeof sendEmailWithResend;
  nowFn?: () => number;
  skipSpacing?: boolean;
}

export async function dispatchAnnouncementSendWithDb(
  db: Firestore,
  params: DispatchSendParams,
): Promise<{
  alreadySent?: boolean;
  cancelled?: boolean;
  notFound?: boolean;
  leaseLost?: boolean;
  counters: {
    eligibleCount: number;
    excludedCount: number;
    totalScannedCount: number;
    processedCount: number;
    acceptedCount: number;
    deliveredCount: number;
    failedCount: number;
    bouncedCount: number;
    complainedCount: number;
    unknownOutcomeCount: number;
    inFlightCount: number;
    pendingCount: number;
    inAppCreatedCount: number;
  };
  status: string;
}> {
  const cfg = getEmailConfigStatus(params.env ?? process.env, params.disallowedSalts);
  if (!cfg.configured) {
    throw new Error('EMAIL_NOT_CONFIGURED');
  }
  const validatedSecrets = assertValidStoreSecrets({
    unsubscribeSecret: params.unsubscribeSecret,
    suppressionSalt: params.suppressionSalt,
    disallowedSalts: params.disallowedSalts,
    env: params.env,
  });
  const normalizedUnsubSecret = validatedSecrets.unsubscribeSecret!;
  const normalizedSuppSalt = validatedSecrets.suppressionSalt!;

  const sendFn = params.sendEmailFn ?? sendEmailWithResend;
  const nowFn = params.nowFn ?? Date.now;
  const annRef = db.doc(`announcements/${params.announcementId}`);
  const startNowMs = nowFn();
  const leaseOwner = generateLeaseOwner('worker', params.actorUid, startNowMs);
  const leaseMs = Math.max(30_000, params.leaseMs ?? DEFAULT_SEND_LEASE_MS);

  const locked = await db.runTransaction(async (tx) => {
    const snap = await tx.get(annRef);
    if (!snap.exists) return { state: 'not_found' as const };
    const data = snap.data() as Record<string, unknown>;
    const st = String(data.status || 'draft');
    if (st === 'cancelled') return { state: 'cancelled' as const };
    if (st === 'sending' || st === 'recovering' || st === 'completed' || st === 'completed_with_errors') {
      return { state: 'already_sent' as const, data };
    }
    tx.update(annRef, {
      status: 'sending',
      leaseOwner,
      leaseExpiresAtMs: startNowMs + leaseMs,
      sendingStartedAtMs: startNowMs,
      approvedByUid: params.actorUid,
      approvedByEmail: params.actorEmail,
      approvedAt: FieldValue.serverTimestamp(),
      sentAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { state: 'locked' as const, data };
  });

  const emptyCounters = {
    eligibleCount: 0,
    excludedCount: 0,
    totalScannedCount: 0,
    processedCount: 0,
    acceptedCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    bouncedCount: 0,
    complainedCount: 0,
    unknownOutcomeCount: 0,
    inFlightCount: 0,
    pendingCount: 0,
    inAppCreatedCount: 0,
  };

  if (locked.state === 'not_found') {
    return { notFound: true, status: 'not_found', counters: emptyCounters };
  }
  if (locked.state === 'cancelled') {
    return { cancelled: true, status: 'cancelled', counters: emptyCounters };
  }
  if (locked.state === 'already_sent') {
    const d = locked.data;
    return {
      alreadySent: true,
      status: String(d.status || 'completed'),
      counters: {
        eligibleCount: Number(d.eligibleCount || 0),
        excludedCount: Number(d.excludedCount || 0),
        totalScannedCount: Number(d.totalScannedCount || 0),
        processedCount: Number(d.processedCount || 0),
        acceptedCount: Number(d.acceptedCount || 0),
        deliveredCount: Number(d.deliveredCount || 0),
        failedCount: Number(d.failedCount || 0),
        bouncedCount: Number(d.bouncedCount || 0),
        complainedCount: Number(d.complainedCount || 0),
        unknownOutcomeCount: Number(d.unknownOutcomeCount || 0),
        inFlightCount: Number(d.inFlightCount || 0),
        pendingCount: Number(d.pendingCount || 0),
        inAppCreatedCount: Number(d.inAppCreatedCount || 0),
      },
    };
  }

  const ann = locked.data;
  const annType = String(ann.type || 'admissions_reopening') as AnnouncementType;
  const title = String(ann.title || '');
  const body = String(ann.body || '');
  const applicationUrl = String(ann.applicationUrl || `${cfg.publicAppUrl}/apply`);
  const targetMode = String(ann.targetMode || 'all') as AnnouncementTargetMode;
  const targetLevels = Array.isArray(ann.targetLevels) ? ann.targetLevels.map(String) : [];
  const selectedEnquiryIds = Array.isArray(ann.selectedEnquiryIds) ? ann.selectedEnquiryIds.map(String) : [];
  const notifyInApp = ann.notifyInApp === true;
  const targetFilter: RecipientTargetFilter = { targetMode, targetLevels, selectedEnquiryIds };

  await appendServerAuditLog(db, {
    actorId: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'announcement_approved',
    targetType: 'announcements',
    targetId: params.announcementId,
    details: `Approved for sending: type=${annType}, mode=${targetMode}, leaseOwner=${leaseOwner}`,
  });

  // Pass 1: Load ALL suppression hashes via pagination and pre-create ledger entries
  const suppressedHashes = await loadAllSuppressionHashes(db, SUPPRESSION_PAGE_SIZE);
  const eligibleIds = new Set<string>();
  let totalExcluded = 0;
  let leaseLost = false;

  const totalScannedCount = await forEachEnquiryPage(db, ENQUIRY_PAGE_SIZE, async (page) => {
    if (leaseLost) return;
    const stillOwned = await renewLeaseIfOwnedTx(db, annRef, leaseOwner, nowFn() + leaseMs);
    if (!stillOwned) {
      leaseLost = true;
      return;
    }

    const eligibleInPage: EligibleEnquiryCandidate[] = [];
    for (const c of page) {
      if (eligibleIds.has(c.id)) continue;
      const check = evaluateEnquiryEligibility(c, targetFilter, suppressedHashes, normalizedSuppSalt);
      if (check.eligible) {
        eligibleIds.add(c.id);
        eligibleInPage.push(c);
      } else {
        totalExcluded += 1;
      }
    }

    if (eligibleInPage.length > 0) {
      const batch = db.batch();
      for (const c of eligibleInPage) {
        const delivId = `${params.announcementId}_${c.id}`.slice(0, 128);
        batch.set(
          db.doc(`announcementDeliveries/${delivId}`),
          {
            announcementId: params.announcementId,
            enquiryId: c.id,
            studentName: c.fullName.slice(0, 120),
            educationLevel: c.educationLevel,
            recipientMasked: maskEmail(c.email),
            recipientEmailHash: hashEmailForSuppression(c.email!, normalizedSuppSalt),
            status: 'pending',
            attempts: 0,
            idempotencyKey: buildAnnouncementIdempotencyKey(params.announcementId, c.id, 1),
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
      await batch.commit();
    }
  });

  if (leaseLost) {
    return { leaseLost: true, status: 'recovering', counters: emptyCounters };
  }

  const updatedTotals = await db.runTransaction(async (tx) => {
    const snap = await tx.get(annRef);
    if (!snap.exists) return false;
    const data = snap.data() as { status?: string; leaseOwner?: string };
    if (data.status !== 'sending' || data.leaseOwner !== leaseOwner) return false;
    tx.update(annRef, {
      totalScannedCount,
      eligibleCount: eligibleIds.size,
      excludedCount: totalExcluded,
      pendingCount: eligibleIds.size,
      leaseExpiresAtMs: nowFn() + leaseMs,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });
  if (!updatedTotals) {
    return { leaseLost: true, status: 'recovering', counters: emptyCounters };
  }

  const minSpacingMs = params.skipSpacing ? 0 : Math.ceil(1000 / Math.max(1, cfg.rateLimitPerSec));

  // Pass 2: Dispatch page-by-page with atomic lease-owner fencing AND live consent/suppression re-check
  await forEachEnquiryPage(db, cfg.batchSize, async (page) => {
    for (const c of page) {
      if (leaseLost) return;
      if (!eligibleIds.has(c.id)) continue;

      const delivId = `${params.announcementId}_${c.id}`.slice(0, 128);
      const delivRef = db.doc(`announcementDeliveries/${delivId}`);
      const enqRef = db.doc(`enquiries/${c.id}`);

      const claimOutcome = await db.runTransaction(async (tx) => {
        const [annSnap, dSnap, liveEnqSnap] = await Promise.all([
          tx.get(annRef),
          tx.get(delivRef),
          tx.get(enqRef),
        ]);
        if (!annSnap.exists) return { state: 'lease_lost' as const };
        const aData = annSnap.data() as { status?: string; leaseOwner?: string };
        if (aData.status !== 'sending' || aData.leaseOwner !== leaseOwner) {
          return { state: 'lease_lost' as const };
        }
        if (!dSnap.exists) return { state: 'skip' as const };
        const dStatus = String((dSnap.data() as { status?: string }).status || '');
        if (dStatus !== 'pending') return { state: 'skip' as const };

        if (!liveEnqSnap.exists) {
          tx.update(delivRef, {
            status: 'failed',
            retryable: false,
            errorCode: 'RECIPIENT_INELIGIBLE_AT_SEND',
            errorMessage: 'Enquiry record was removed before dispatch.',
            leaseOwner: FieldValue.delete(),
            leaseExpiresAtMs: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { state: 'skip' as const };
        }

        const liveCandidate = docToCandidate(c.id, liveEnqSnap.data() as Record<string, unknown>);
        const emailHash = liveCandidate.email
          ? hashEmailForSuppression(liveCandidate.email, normalizedSuppSalt)
          : '';
        const suppSnap = emailHash ? await tx.get(db.doc(`emailSuppressionList/${emailHash}`)) : null;
        const liveSuppSet = suppSnap?.exists ? new Set([emailHash]) : new Set<string>();
        const liveCheck = evaluateEnquiryEligibility(
          liveCandidate,
          targetFilter,
          liveSuppSet,
          normalizedSuppSalt,
        );
        if (!liveCheck.eligible || !liveCandidate.email) {
          tx.update(delivRef, {
            status: 'failed',
            retryable: false,
            errorCode: 'RECIPIENT_INELIGIBLE_AT_SEND',
            errorMessage: `Skipped before sending: ${(liveCheck.reason || 'ineligible').replace(/_/g, ' ')}.`,
            leaseOwner: FieldValue.delete(),
            leaseExpiresAtMs: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { state: 'skip' as const };
        }

        const nextLeaseExpiresAtMs = nowFn() + leaseMs;
        tx.update(delivRef, {
          status: 'in_flight',
          leaseOwner,
          leaseExpiresAtMs: nextLeaseExpiresAtMs,
          recipientMasked: maskEmail(liveCandidate.email),
          recipientEmailHash: emailHash,
          attempts: 1,
          lastAttemptAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.update(annRef, {
          leaseExpiresAtMs: nextLeaseExpiresAtMs,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { state: 'claimed' as const, email: liveCandidate.email };
      });

      if (claimOutcome.state === 'lease_lost') {
        leaseLost = true;
        return;
      }
      if (claimOutcome.state !== 'claimed') {
        continue;
      }

      const freshEmail = claimOutcome.email;
      const unsubToken = createUnsubscribeToken(c.id, freshEmail, normalizedUnsubSecret);
      const unsubscribeUrl = `${cfg.publicAppUrl}/unsubscribe?token=${encodeURIComponent(unsubToken)}`;
      const content = buildAnnouncementEmailContent({
        announcementType: annType,
        title,
        body,
        applicationUrl,
        unsubscribeUrl,
        publicAppUrl: cfg.publicAppUrl,
      });
      const idempotencyKey = buildAnnouncementIdempotencyKey(params.announcementId, c.id, 1);

      const res = await sendFn({
        to: freshEmail,
        subject: content.subject,
        html: content.html,
        text: content.text,
        unsubscribeUrl,
        idempotencyKey,
        tags: [
          { name: 'announcement_id', value: params.announcementId.slice(0, 64) },
          { name: 'type', value: annType.slice(0, 40) },
        ],
        env: params.env,
        disallowedSalts: params.disallowedSalts,
      });

      if (res.ok && res.providerMessageId) {
        const finalized = await finalizeDeliveryIfOwnedTx(
          db,
          delivRef,
          leaseOwner,
          {
            status: 'accepted',
            providerMessageId: res.providerMessageId,
            retryable: false,
          },
          enqRef,
        );
        if (!finalized) {
          leaseLost = true;
          return;
        }
      } else if (res.errorCode === 'PROVIDER_TIMEOUT') {
        const finalized = await finalizeDeliveryIfOwnedTx(db, delivRef, leaseOwner, {
          status: 'unknown_outcome',
          retryable: false,
          errorCode: 'PROVIDER_TIMEOUT',
          errorMessage: (res.errorMessage || 'Provider request timed out; outcome uncertain.').slice(0, 240),
        });
        if (!finalized) {
          leaseLost = true;
          return;
        }
      } else {
        const finalized = await finalizeDeliveryIfOwnedTx(db, delivRef, leaseOwner, {
          status: 'failed',
          retryable: res.retryable,
          errorCode: res.errorCode || 'SEND_FAILED',
          errorMessage: (res.errorMessage || 'Provider rejected message').slice(0, 240),
        });
        if (!finalized) {
          leaseLost = true;
          return;
        }
        await appendServerAuditLog(db, {
          actorId: params.actorUid,
          actorEmail: params.actorEmail,
          action: 'email_delivery_failed',
          targetType: 'announcementDeliveries',
          targetId: delivId,
          details: `code=${res.errorCode || 'SEND_FAILED'}, retryable=${res.retryable}`,
        });
      }

      if (minSpacingMs > 0) await sleepMs(minSpacingMs);
    }
  });

  if (leaseLost) {
    return { leaseLost: true, status: 'recovering', counters: emptyCounters };
  }

  let inAppCreatedCount = 0;
  if (notifyInApp) {
    // I1: Verify lease ownership before writing in-app notifications to avoid unnecessary writes after lease loss.
    const stillOwnedBeforeInApp = await renewLeaseIfOwnedTx(db, annRef, leaseOwner, nowFn() + leaseMs);
    if (!stillOwnedBeforeInApp) {
      return { leaseLost: true, status: 'recovering', counters: emptyCounters };
    }
    try {
      inAppCreatedCount = await createInAppAnnouncements(db, params.announcementId, title, body);
    } catch (err) {
      logStructured('warn', 'announcement_inapp_failed', {
        announcementId: params.announcementId,
        reason: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
      });
    }
  }

  const finalCounts = await recomputeAnnouncementCounters(db, params.announcementId, {
    clearLease: true,
    expectedLeaseOwner: leaseOwner,
    inAppCreatedCount,
  });
  if (finalCounts.skippedLeaseMismatch) {
    return { leaseLost: true, status: finalCounts.status, counters: emptyCounters };
  }

  await appendServerAuditLog(db, {
    actorId: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'announcement_sent',
    targetType: 'announcements',
    targetId: params.announcementId,
    details: `scanned=${totalScannedCount}, eligible=${eligibleIds.size}, excluded=${totalExcluded}, processed=${finalCounts.processedCount}, accepted=${finalCounts.acceptedCount}, failed=${finalCounts.failedCount}, inApp=${inAppCreatedCount}`,
  });

  return {
    status: finalCounts.status,
    counters: {
      eligibleCount: eligibleIds.size,
      excludedCount: totalExcluded,
      totalScannedCount,
      ...finalCounts,
      inAppCreatedCount,
    },
  };
}

export async function dispatchAnnouncementSend(
  adminApp: App,
  params: Omit<DispatchSendParams, 'sendEmailFn' | 'nowFn' | 'skipSpacing'>,
) {
  const db = requireAdminDb(adminApp);
  return dispatchAnnouncementSendWithDb(db, params);
}

/**
 * Concurrency-safe recovery for announcements stuck in `sending` after an expired lease/crash.
 * CRITICAL: Never auto-resends uncertain `in_flight` deliveries; marks them `unknown_outcome`
 * (retryable=false) so duplicate emails are strictly prevented. Only pre-dispatch `pending`
 * rows are marked `failed` with `retryable=true`.
 */
export async function recoverAbandonedAnnouncementLockWithDb(
  db: Firestore,
  params: {
    announcementId: string;
    actorUid: string;
    actorEmail: string;
    nowMs?: number;
  },
): Promise<{
  recovered: boolean;
  reason?: 'not_found' | 'not_sending' | 'lease_active' | 'lease_lost';
  markedUnknownOutcome: number;
  markedRetryablePending: number;
  status?: string;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const annRef = db.doc(`announcements/${params.announcementId}`);
  const recoverLeaseOwner = generateLeaseOwner('recover', params.actorUid, nowMs);

  const lockOutcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(annRef);
    if (!snap.exists) return { ok: false as const, reason: 'not_found' as const };
    const data = snap.data() as Record<string, unknown>;
    const status = String(data.status || '');
    // F1: Allow recovery of both 'sending' and crashed 'recovering' announcements ONLY when lease is expired.
    if (status !== 'sending' && status !== 'recovering') {
      return { ok: false as const, reason: 'not_sending' as const };
    }
    const leaseExpiresAtMs = Number(data.leaseExpiresAtMs ?? 0);
    if (leaseExpiresAtMs > nowMs) {
      return { ok: false as const, reason: 'lease_active' as const };
    }
    tx.update(annRef, {
      status: 'recovering',
      leaseOwner: recoverLeaseOwner,
      leaseExpiresAtMs: nowMs + 60_000,
      recoveryCount: Number(data.recoveryCount ?? 0) + 1,
      lastRecoveredAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { ok: true as const };
  });

  if (!lockOutcome.ok) {
    return {
      recovered: false,
      reason: lockOutcome.reason,
      markedUnknownOutcome: 0,
      markedRetryablePending: 0,
    };
  }

  let markedUnknownOutcome = 0;
  let markedRetryablePending = 0;
  let leaseLost = false;
  let leaseLostStatus: string | undefined;

  await forEachAnnouncementDeliveryPage(db, params.announcementId, DELIVERY_PAGE_SIZE, async (docs) => {
    for (const doc of docs) {
      if (leaseLost) return;
      const d = doc.data() as { status?: string };
      if (d.status !== 'in_flight' && d.status !== 'pending') continue;

      // F1: Transactional per-delivery lease fencing prevents stale recovery workers from overwriting newer owners.
      const txResult = await db.runTransaction(async (tx) => {
        const [annSnap, delivSnap] = await Promise.all([tx.get(annRef), tx.get(doc.ref)]);
        if (!annSnap.exists) {
          return { state: 'lease_lost' as const, status: 'not_found' };
        }
        const annData = annSnap.data() as { status?: string; leaseOwner?: string };
        if (annData.status !== 'recovering' || annData.leaseOwner !== recoverLeaseOwner) {
          return { state: 'lease_lost' as const, status: String(annData.status || '') };
        }
        if (!delivSnap.exists) {
          return { state: 'skipped' as const };
        }
        const fresh = delivSnap.data() as { status?: string };
        const leaseExtendMs = (params.nowMs !== undefined ? nowMs : Date.now()) + 60_000;
        if (fresh.status === 'in_flight') {
          tx.update(doc.ref, {
            status: 'unknown_outcome',
            retryable: false,
            errorCode: 'CRASH_UNCERTAIN_OUTCOME',
            errorMessage:
              'Server stopped while this email request was in flight. Delivery outcome is uncertain; not auto-retried to prevent duplicate emails.',
            leaseOwner: FieldValue.delete(),
            leaseExpiresAtMs: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.update(annRef, {
            leaseExpiresAtMs: leaseExtendMs,
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { state: 'unknown_outcome' as const };
        }
        if (fresh.status === 'pending') {
          tx.update(doc.ref, {
            status: 'failed',
            retryable: true,
            errorCode: 'SEND_INTERRUPTED_BEFORE_DISPATCH',
            errorMessage: 'Sending stopped before this recipient was contacted; safe to retry.',
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.update(annRef, {
            leaseExpiresAtMs: leaseExtendMs,
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { state: 'retryable_pending' as const };
        }
        return { state: 'skipped' as const };
      });

      if (txResult.state === 'lease_lost') {
        leaseLost = true;
        leaseLostStatus = txResult.status;
        return;
      }
      if (txResult.state === 'unknown_outcome') {
        markedUnknownOutcome += 1;
      } else if (txResult.state === 'retryable_pending') {
        markedRetryablePending += 1;
      }
    }
  });

  if (leaseLost) {
    return {
      recovered: false,
      reason: 'lease_lost',
      markedUnknownOutcome,
      markedRetryablePending,
      status: leaseLostStatus,
    };
  }

  const finalCounts = await recomputeAnnouncementCounters(db, params.announcementId, {
    clearLease: true,
    expectedLeaseOwner: recoverLeaseOwner,
  });
  if (finalCounts.skippedLeaseMismatch) {
    return {
      recovered: false,
      reason: 'lease_lost',
      markedUnknownOutcome,
      markedRetryablePending,
      status: finalCounts.status,
    };
  }

  await appendServerAuditLog(db, {
    actorId: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'announcement_lock_recovered',
    targetType: 'announcements',
    targetId: params.announcementId,
    details: `markedUnknownOutcome=${markedUnknownOutcome}, markedRetryablePending=${markedRetryablePending}, status=${finalCounts.status}, leaseOwner=${recoverLeaseOwner}`,
  });

  return {
    recovered: true,
    markedUnknownOutcome,
    markedRetryablePending,
    status: finalCounts.status,
  };
}

export async function recoverAbandonedAnnouncementLock(
  adminApp: App,
  params: { announcementId: string; actorUid: string; actorEmail: string; nowMs?: number },
) {
  const db = requireAdminDb(adminApp);
  return recoverAbandonedAnnouncementLockWithDb(db, params);
}

export interface RetryDeliveriesParams {
  announcementId: string;
  actorUid: string;
  actorEmail: string;
  unsubscribeSecret: string;
  suppressionSalt: string;
  leaseMs?: number;
  env?: NodeJS.ProcessEnv;
  disallowedSalts?: string[];
  sendEmailFn?: typeof sendEmailWithResend;
  nowFn?: () => number;
  skipSpacing?: boolean;
}

export async function retryFailedAnnouncementDeliveriesWithDb(
  db: Firestore,
  params: RetryDeliveriesParams,
): Promise<{ retried: number; accepted: number; failed: number; skipped: number; leaseLost?: boolean }> {
  const cfg = getEmailConfigStatus(params.env ?? process.env, params.disallowedSalts);
  if (!cfg.configured) {
    throw new Error('EMAIL_NOT_CONFIGURED');
  }
  const validatedSecrets = assertValidStoreSecrets({
    unsubscribeSecret: params.unsubscribeSecret,
    suppressionSalt: params.suppressionSalt,
    disallowedSalts: params.disallowedSalts,
    env: params.env,
  });
  const normalizedUnsubSecret = validatedSecrets.unsubscribeSecret!;
  const normalizedSuppSalt = validatedSecrets.suppressionSalt!;

  const sendFn = params.sendEmailFn ?? sendEmailWithResend;
  const nowFn = params.nowFn ?? Date.now;
  const leaseMs = Math.max(30_000, params.leaseMs ?? DEFAULT_SEND_LEASE_MS);
  const startNowMs = nowFn();
  const leaseOwner = generateLeaseOwner('retry', params.actorUid, startNowMs);
  const annRef = db.doc(`announcements/${params.announcementId}`);

  // Acquire an atomic sending lease so concurrent retries cannot race and crashed retries can be recovered
  const lockOutcome = await db.runTransaction(async (tx) => {
    const annSnap = await tx.get(annRef);
    if (!annSnap.exists) return { state: 'not_found' as const };
    const data = annSnap.data() as Record<string, unknown>;
    const st = String(data.status || '');
    if (st === 'cancelled') return { state: 'cancelled' as const };
    if (st === 'sending' || st === 'recovering') return { state: 'active' as const };
    tx.update(annRef, {
      status: 'sending',
      leaseOwner,
      leaseExpiresAtMs: startNowMs + leaseMs,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { state: 'locked' as const, data };
  });

  if (lockOutcome.state === 'not_found') throw new Error('NOT_FOUND');
  if (lockOutcome.state === 'cancelled') throw new Error('CANCELLED');
  if (lockOutcome.state === 'active') throw new Error('ACTIVE_SEND_IN_PROGRESS');

  const ann = lockOutcome.data;
  let retried = 0;
  let accepted = 0;
  let failed = 0;
  let skipped = 0;
  let leaseLost = false;
  const minSpacingMs = params.skipSpacing ? 0 : Math.ceil(1000 / Math.max(1, cfg.rateLimitPerSec));

  try {
    await forEachAnnouncementDeliveryPage(db, params.announcementId, DELIVERY_PAGE_SIZE, async (docs) => {
      for (const doc of docs) {
        if (leaseLost) return;
        const d = doc.data() as Record<string, unknown>;
        // Strictly retry ONLY confirmed retryable failures — never unknown_outcome, accepted, delivered, bounced, or complained.
        if (d.status !== 'failed' || d.retryable !== true) {
          if (d.status === 'failed' || d.status === 'unknown_outcome') {
            skipped += 1;
          }
          continue;
        }

        const enquiryId = String(d.enquiryId || '');
        if (!enquiryId) {
          skipped += 1;
          continue;
        }

        const enqRef = db.doc(`enquiries/${enquiryId}`);
        const claimOutcome = await db.runTransaction(async (tx) => {
          const [annSnap, freshDeliv, enqSnap] = await Promise.all([
            tx.get(annRef),
            tx.get(doc.ref),
            tx.get(enqRef),
          ]);
          if (!annSnap.exists) return { state: 'lease_lost' as const };
          const aData = annSnap.data() as { status?: string; leaseOwner?: string };
          if (aData.status !== 'sending' || aData.leaseOwner !== leaseOwner) {
            return { state: 'lease_lost' as const };
          }
          if (!freshDeliv.exists) return { state: 'skip' as const };
          const fd = freshDeliv.data() as { status?: string; retryable?: boolean; attempts?: number };
          if (fd.status !== 'failed' || fd.retryable !== true) return { state: 'skip' as const };

          if (!enqSnap.exists) {
            tx.update(doc.ref, {
              retryable: false,
              errorCode: 'RECIPIENT_INELIGIBLE_AT_SEND',
              errorMessage: 'Enquiry record no longer exists.',
              updatedAt: FieldValue.serverTimestamp(),
            });
            return { state: 'skip' as const };
          }

          const liveCandidate = docToCandidate(enquiryId, enqSnap.data() as Record<string, unknown>);
          const emailHash = liveCandidate.email
            ? hashEmailForSuppression(liveCandidate.email, normalizedSuppSalt)
            : '';
          const suppSnap = emailHash ? await tx.get(db.doc(`emailSuppressionList/${emailHash}`)) : null;
          const liveSuppSet = suppSnap?.exists ? new Set([emailHash]) : new Set<string>();
          const check = evaluateEnquiryEligibility(
            liveCandidate,
            { targetMode: 'all' },
            liveSuppSet,
            normalizedSuppSalt,
          );
          if (!check.eligible || !liveCandidate.email) {
            tx.update(doc.ref, {
              retryable: false,
              errorCode: 'RECIPIENT_INELIGIBLE_AT_SEND',
              errorMessage: `Skipped before retry: ${(check.reason || 'ineligible').replace(/_/g, ' ')}.`,
              updatedAt: FieldValue.serverTimestamp(),
            });
            return { state: 'skip' as const };
          }

          const nextAttempt = Math.max(0, Number(fd.attempts || 0)) + 1;
          const nextLeaseExpiresAtMs = nowFn() + leaseMs;
          tx.update(doc.ref, {
            status: 'in_flight',
            leaseOwner,
            leaseExpiresAtMs: nextLeaseExpiresAtMs,
            attempts: nextAttempt,
            lastAttemptAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.update(annRef, {
            leaseExpiresAtMs: nextLeaseExpiresAtMs,
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { state: 'claimed' as const, nextAttempt, email: liveCandidate.email };
        });

        if (claimOutcome.state === 'lease_lost') {
          leaseLost = true;
          return;
        }
        if (claimOutcome.state !== 'claimed') {
          skipped += 1;
          continue;
        }

        const { nextAttempt, email: freshEmail } = claimOutcome;
        const unsubToken = createUnsubscribeToken(enquiryId, freshEmail, normalizedUnsubSecret);
        const unsubscribeUrl = `${cfg.publicAppUrl}/unsubscribe?token=${encodeURIComponent(unsubToken)}`;
        const content = buildAnnouncementEmailContent({
          announcementType: String(ann.type || 'admissions_reopening') as AnnouncementType,
          title: String(ann.title || ''),
          body: String(ann.body || ''),
          applicationUrl: String(ann.applicationUrl || `${cfg.publicAppUrl}/apply`),
          unsubscribeUrl,
          publicAppUrl: cfg.publicAppUrl,
        });
        const idempotencyKey = buildAnnouncementIdempotencyKey(params.announcementId, enquiryId, nextAttempt);

        retried += 1;
        const res = await sendFn({
          to: freshEmail,
          subject: content.subject,
          html: content.html,
          text: content.text,
          unsubscribeUrl,
          idempotencyKey,
          tags: [
            { name: 'announcement_id', value: params.announcementId.slice(0, 64) },
            { name: 'retry', value: String(nextAttempt) },
          ],
          env: params.env,
          disallowedSalts: params.disallowedSalts,
        });

        if (res.ok && res.providerMessageId) {
          const finalized = await finalizeDeliveryIfOwnedTx(
            db,
            doc.ref,
            leaseOwner,
            {
              status: 'accepted',
              providerMessageId: res.providerMessageId,
              retryable: false,
              errorCode: FieldValue.delete(),
              errorMessage: FieldValue.delete(),
            },
            enqRef,
          );
          if (!finalized) {
            leaseLost = true;
            return;
          }
          accepted += 1;
        } else if (res.errorCode === 'PROVIDER_TIMEOUT') {
          const finalized = await finalizeDeliveryIfOwnedTx(db, doc.ref, leaseOwner, {
            status: 'unknown_outcome',
            retryable: false,
            errorCode: 'PROVIDER_TIMEOUT',
            errorMessage: (res.errorMessage || 'Provider request timed out; outcome uncertain.').slice(0, 240),
          });
          if (!finalized) {
            leaseLost = true;
            return;
          }
          failed += 1;
        } else {
          const finalized = await finalizeDeliveryIfOwnedTx(db, doc.ref, leaseOwner, {
            status: 'failed',
            retryable: res.retryable,
            errorCode: res.errorCode || 'RETRY_FAILED',
            errorMessage: (res.errorMessage || 'Retry failed').slice(0, 240),
          });
          if (!finalized) {
            leaseLost = true;
            return;
          }
          failed += 1;
        }

        if (minSpacingMs > 0) await sleepMs(minSpacingMs);
      }
    });
  } finally {
    if (!leaseLost) {
      await recomputeAnnouncementCounters(db, params.announcementId, {
        clearLease: true,
        expectedLeaseOwner: leaseOwner,
      });
    }
  }

  if (!leaseLost) {
    await appendServerAuditLog(db, {
      actorId: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'email_delivery_retried',
      targetType: 'announcements',
      targetId: params.announcementId,
      details: `retried=${retried}, accepted=${accepted}, failed=${failed}, skipped=${skipped}`,
    });
  }

  return { retried, accepted, failed, skipped, ...(leaseLost ? { leaseLost: true } : {}) };
}

export async function retryFailedAnnouncementDeliveries(
  adminApp: App,
  params: Omit<RetryDeliveriesParams, 'sendEmailFn' | 'nowFn' | 'skipSpacing'>,
): Promise<{ retried: number; accepted: number; failed: number; skipped: number; leaseLost?: boolean }> {
  const db = requireAdminDb(adminApp);
  return retryFailedAnnouncementDeliveriesWithDb(db, params);
}

export async function cancelAnnouncementDraft(
  adminApp: App,
  params: { announcementId: string; actorUid: string; actorEmail: string },
): Promise<{ ok: boolean; reason?: string }> {
  const db = requireAdminDb(adminApp);
  const annRef = db.doc(`announcements/${params.announcementId}`);
  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(annRef);
    if (!snap.exists) return { ok: false, reason: 'not_found' };
    const st = String((snap.data() as { status?: string }).status || 'draft');
    if (st === 'sending' || st === 'recovering' || st === 'completed' || st === 'completed_with_errors') {
      return { ok: false, reason: 'already_sent' };
    }
    tx.update(annRef, {
      status: 'cancelled',
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { ok: true };
  });

  if (outcome.ok) {
    await appendServerAuditLog(db, {
      actorId: params.actorUid,
      actorEmail: params.actorEmail,
      action: 'announcement_cancelled',
      targetType: 'announcements',
      targetId: params.announcementId,
      details: 'Announcement cancelled before sending.',
    });
  }
  return outcome;
}

export async function applyUnsubscribeRecordWithDb(
  db: Firestore,
  params: {
    enquiryId: string;
    email: string;
    suppressionSalt: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ found: boolean; alreadyUnsubscribed: boolean }> {
  const { suppressionSalt: normalizedSalt } = assertValidStoreSecrets({
    suppressionSalt: params.suppressionSalt,
    disallowedSalts: params.disallowedSalts,
    env: params.env,
  });
  const emailHash = hashEmailForSuppression(params.email, normalizedSalt!);
  const enqRef = db.doc(`enquiries/${params.enquiryId}`);
  const suppRef = db.doc(`emailSuppressionList/${emailHash}`);

  const result = await db.runTransaction(async (tx) => {
    const [snap, suppSnap] = await Promise.all([tx.get(enqRef), tx.get(suppRef)]);
    if (!snap.exists) return { found: false, alreadyUnsubscribed: false };
    const d = snap.data() as { email?: string; emailUnsubscribed?: boolean };
    if (normalizeEmail(d.email) !== normalizeEmail(params.email)) {
      return { found: false, alreadyUnsubscribed: false };
    }

    const alreadyFlagged = d.emailUnsubscribed === true;
    const alreadySuppressed = suppSnap.exists;

    if (!alreadyFlagged) {
      tx.update(enqRef, {
        emailUnsubscribed: true,
        unsubscribedAt: FieldValue.serverTimestamp(),
      });
    }
    // Enforce email-level unsubscribe across duplicate enquiries sharing the same email address,
    // without downgrading stronger bounce/complaint suppression entries.
    if (!alreadySuppressed) {
      tx.set(suppRef, {
        reason: 'unsubscribed',
        eventType: 'unsubscribe_link',
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    return { found: true, alreadyUnsubscribed: alreadyFlagged && alreadySuppressed };
  });

  if (result.found && !result.alreadyUnsubscribed) {
    await appendServerAuditLog(db, {
      actorId: 'unsubscribe_link',
      actorEmail: maskEmail(params.email),
      action: 'recipient_unsubscribed',
      targetType: 'enquiries',
      targetId: params.enquiryId,
      details: `Recipient unsubscribed via signed link (hash=${emailHash.slice(0, 12)})`,
    });
  }

  return result;
}

export async function applyUnsubscribeRecord(
  adminApp: App,
  params: {
    enquiryId: string;
    email: string;
    suppressionSalt: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ found: boolean; alreadyUnsubscribed: boolean }> {
  assertValidStoreSecrets({
    suppressionSalt: params.suppressionSalt,
    disallowedSalts: params.disallowedSalts,
    env: params.env,
  });
  const db = requireAdminDb(adminApp);
  return applyUnsubscribeRecordWithDb(db, params);
}

export async function readUnsubscribeStatusWithDb(
  db: Firestore,
  params: {
    enquiryId: string;
    email: string;
    suppressionSalt?: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ found: boolean; alreadyUnsubscribed: boolean }> {
  const hasSalt = params.suppressionSalt !== undefined;
  const normalizedSalt = hasSalt
    ? assertValidStoreSecrets({
        suppressionSalt: params.suppressionSalt,
        disallowedSalts: params.disallowedSalts,
        env: params.env,
      }).suppressionSalt!
    : undefined;
  const enqRef = db.doc(`enquiries/${params.enquiryId}`);
  const suppRef = normalizedSalt
    ? db.doc(`emailSuppressionList/${hashEmailForSuppression(params.email, normalizedSalt)}`)
    : null;
  const [snap, suppSnap] = await Promise.all([
    enqRef.get(),
    suppRef ? suppRef.get() : Promise.resolve(null),
  ]);
  if (!snap.exists) return { found: false, alreadyUnsubscribed: false };
  const d = snap.data() as { email?: string; emailUnsubscribed?: boolean };
  if (normalizeEmail(d.email) !== normalizeEmail(params.email)) {
    return { found: false, alreadyUnsubscribed: false };
  }
  return {
    found: true,
    alreadyUnsubscribed: d.emailUnsubscribed === true || Boolean(suppSnap?.exists),
  };
}

export async function readUnsubscribeStatus(
  adminApp: App,
  params: {
    enquiryId: string;
    email: string;
    suppressionSalt?: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ found: boolean; alreadyUnsubscribed: boolean }> {
  const db = requireAdminDb(adminApp);
  return readUnsubscribeStatusWithDb(db, params);
}

/**
 * Atomic, transaction-backed webhook deduplication & monotonic status transition.
 * Concurrent duplicate deliveries with the same eventId will execute strictly once.
 */
export async function recordEmailWebhookEventWithDb(
  db: Firestore,
  params: {
    eventId: string;
    eventType: string;
    providerMessageId: string;
    recipientEmail?: string;
    suppressionSalt: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ duplicate: boolean; updated: boolean }> {
  const { suppressionSalt: normalizedSalt } = assertValidStoreSecrets({
    suppressionSalt: params.suppressionSalt,
    disallowedSalts: params.disallowedSalts,
    env: params.env,
  });
  const safeEventDocId = `email_${params.eventId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)}`;
  const eventRef = db.doc(`webhookEvents/${safeEventDocId}`);

  let nextStatus: 'delivered' | 'bounced' | 'complained' | 'failed' | null = null;
  if (params.eventType === 'email.delivered') nextStatus = 'delivered';
  else if (params.eventType === 'email.bounced') nextStatus = 'bounced';
  else if (params.eventType === 'email.complained') nextStatus = 'complained';
  else if (params.eventType === 'email.failed') nextStatus = 'failed';

  const txOutcome = await db.runTransaction(async (tx) => {
    const existingEvent = await tx.get(eventRef);
    if (existingEvent.exists) {
      return {
        duplicate: true,
        updated: false,
        announcementId: null as string | null,
        auditDeliveryId: null as string | null,
        auditReason: null as string | null,
      };
    }

    let updated = false;
    let announcementId: string | null = null;
    let auditDeliveryId: string | null = null;
    let auditReason: string | null = null;

    if (nextStatus && params.providerMessageId) {
      const delivQuery = db
        .collection('announcementDeliveries')
        .where('providerMessageId', '==', params.providerMessageId)
        .limit(1);
      const snap = await tx.get(delivQuery);

      if (!snap.empty) {
        const delivDoc = snap.docs[0];
        const delivData = delivDoc.data() as {
          announcementId?: string;
          enquiryId?: string;
          recipientEmailHash?: string;
          status?: string;
        };
        announcementId = delivData.announcementId || null;

        const isSuppressionEvent =
          (nextStatus === 'bounced' || nextStatus === 'complained') && Boolean(delivData.enquiryId);
        const enqRef = isSuppressionEvent ? db.doc(`enquiries/${delivData.enquiryId}`) : null;
        // F8: Prefer the authoritative recipientEmailHash stored on the delivery record over webhook payload email.
        const storedEmailHash =
          typeof delivData.recipientEmailHash === 'string' ? delivData.recipientEmailHash.trim() : '';
        const payloadEmailHash = params.recipientEmail
          ? hashEmailForSuppression(params.recipientEmail, normalizedSalt!)
          : '';
        if (isSuppressionEvent && storedEmailHash && payloadEmailHash && storedEmailHash !== payloadEmailHash) {
          logStructured('warn', 'webhook_recipient_hash_mismatch', {
            deliveryId: delivDoc.id,
            storedHashPrefix: storedEmailHash.slice(0, 10),
            payloadHashPrefix: payloadEmailHash.slice(0, 10),
          });
        }
        const emailHash = isSuppressionEvent ? storedEmailHash || payloadEmailHash : '';
        const suppRef = emailHash ? db.doc(`emailSuppressionList/${emailHash}`) : null;

        const [enqSnap, suppSnap] = await Promise.all([
          enqRef ? tx.get(enqRef) : Promise.resolve(null),
          suppRef ? tx.get(suppRef) : Promise.resolve(null),
        ]);

        if (isDeliveryWebhookTransitionAllowed(delivData.status, nextStatus)) {
          tx.update(delivDoc.ref, {
            status: nextStatus,
            webhookEventType: params.eventType,
            leaseOwner: FieldValue.delete(),
            leaseExpiresAtMs: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          updated = true;
        }

        if (isSuppressionEvent && enqRef) {
          const reason = nextStatus === 'bounced' ? 'hard_bounce' : 'spam_complaint';
          const existingReason = suppSnap?.exists ? String((suppSnap.data() as { reason?: string }).reason || '') : '';
          const shouldWriteSupp =
            !suppSnap?.exists || (existingReason !== 'spam_complaint' && (reason === 'spam_complaint' || existingReason === 'unsubscribed'));

          if (enqSnap?.exists) {
            tx.update(enqRef, {
              emailSuppressed: true,
              suppressionReason: existingReason === 'spam_complaint' ? 'spam_complaint' : reason,
            });
          }
          if (suppRef && shouldWriteSupp) {
            tx.set(suppRef, {
              reason,
              eventType: params.eventType,
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
          auditDeliveryId = delivDoc.id;
          auditReason = reason;
        }
      }
    }

    tx.set(eventRef, {
      eventType: params.eventType,
      providerMessageId: params.providerMessageId.slice(0, 140),
      updated,
      processedAt: FieldValue.serverTimestamp(),
    });

    return { duplicate: false, updated, announcementId, auditDeliveryId, auditReason };
  });

  if (txOutcome.duplicate) {
    return { duplicate: true, updated: false };
  }

  if (txOutcome.auditDeliveryId && txOutcome.auditReason) {
    await appendServerAuditLog(db, {
      actorId: 'email_webhook',
      actorEmail: 'resend-webhook',
      action: nextStatus === 'bounced' ? 'email_webhook_bounce' : 'email_webhook_complaint',
      targetType: 'announcementDeliveries',
      targetId: txOutcome.auditDeliveryId,
      details: `event=${params.eventType}, reason=${txOutcome.auditReason}`,
    });
  }

  if (txOutcome.announcementId && txOutcome.updated) {
    await recomputeAnnouncementCounters(db, txOutcome.announcementId, { preserveActiveStatus: true });
  }

  return { duplicate: false, updated: txOutcome.updated };
}

export async function recordEmailWebhookEvent(
  adminApp: App,
  params: {
    eventId: string;
    eventType: string;
    providerMessageId: string;
    recipientEmail?: string;
    suppressionSalt: string;
    disallowedSalts?: string[];
    env?: NodeJS.ProcessEnv;
  },
): Promise<{ duplicate: boolean; updated: boolean }> {
  const db = requireAdminDb(adminApp);
  return recordEmailWebhookEventWithDb(db, params);
}
