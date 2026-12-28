import { type App } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { computeFeeAccountBalances } from '../src/lib/admissions.ts';
import { logStructured } from './logger.ts';
import {
  computeRateLimitBucketKey,
  isPaymentTransitionAllowed,
  validatePaymentOwnership,
} from './security.ts';
import { isAdmissionStatusOpen, isWaitingListOpen } from './intakeValidation.ts';

export interface StoredPaymentOrder {
  orderId: string;
  feeAccountId: string;
  studentId: string;
  studentName: string;
  payerUid: string;
  amountPaise: number;
  amountInr: number;
  currency: 'INR';
  receiptNumber: string;
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  paymentId?: string;
}

export class DurableStoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DurableStoreUnavailableError';
  }
}

export class PaymentLedgerError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.name = 'PaymentLedgerError';
    this.statusCode = statusCode;
  }
}

let cachedDb: Firestore | null = null;
let lastProbeStatus: { ok: boolean; checkedAt: number; reason?: string } | null = null;

function hasAdminCredentialHints(): boolean {
  return Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.FIREBASE_ADMIN_CREDENTIAL ||
      process.env.K_SERVICE ||
      process.env.FIRESTORE_EMULATOR_HOST,
  );
}

export function getAdminFirestoreIfConfigured(adminApp: App): Firestore | null {
  if (!hasAdminCredentialHints()) {
    return null;
  }
  if (!cachedDb) {
    cachedDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
  }
  return cachedDb;
}

export async function probeDurableStore(adminApp: App): Promise<{
  configured: boolean;
  available: boolean;
  reason?: string;
}> {
  if (!hasAdminCredentialHints()) {
    return {
      configured: false,
      available: false,
      reason:
        'Server-side Firestore Admin credentials are not configured (set GOOGLE_APPLICATION_CREDENTIALS or run on Cloud Run with Firestore IAM role).',
    };
  }
  if (lastProbeStatus && Date.now() - lastProbeStatus.checkedAt < 30_000) {
    return { configured: true, available: lastProbeStatus.ok, reason: lastProbeStatus.reason };
  }
  const db = getAdminFirestoreIfConfigured(adminApp);
  if (!db) {
    return { configured: false, available: false, reason: 'Firestore Admin client unavailable.' };
  }
  try {
    await db.doc('settings/public').get();
    lastProbeStatus = { ok: true, checkedAt: Date.now() };
    return { configured: true, available: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 160) : 'Permission denied';
    lastProbeStatus = { ok: false, checkedAt: Date.now(), reason };
    return { configured: true, available: false, reason };
  }
}

function requireDb(adminApp: App): Firestore {
  const db = getAdminFirestoreIfConfigured(adminApp);
  if (!db) {
    throw new DurableStoreUnavailableError(
      'Durable server-side payment storage is unavailable because Firestore Admin credentials are not configured in this environment.',
    );
  }
  return db;
}

export async function createPaymentOrderRecord(
  adminApp: App,
  order: Omit<StoredPaymentOrder, 'status'>,
): Promise<void> {
  const db = requireDb(adminApp);
  await db.doc(`paymentOrders/${order.orderId}`).set({
    orderId: order.orderId,
    feeAccountId: order.feeAccountId,
    studentId: order.studentId,
    studentName: order.studentName,
    payerUid: order.payerUid,
    amountPaise: order.amountPaise,
    amountInr: order.amountInr,
    currency: 'INR',
    receiptNumber: order.receiptNumber,
    status: 'created',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

export async function getPaymentOrderRecord(
  adminApp: App,
  orderId: string,
): Promise<StoredPaymentOrder | null> {
  const db = requireDb(adminApp);
  const snap = await db.doc(`paymentOrders/${orderId}`).get();
  if (!snap.exists) return null;
  return snap.data() as StoredPaymentOrder;
}

export async function recordPendingAuthorizedPaymentTx(
  adminApp: App,
  params: {
    orderId: string;
    paymentId: string;
    payerUid: string;
    amountPaise: number;
  },
): Promise<{ duplicate: boolean; feeAccountId: string; receiptNumber: string }> {
  const db = requireDb(adminApp);
  const orderRef = db.doc(`paymentOrders/${params.orderId}`);
  const payRef = db.doc(`payments/rzp_${params.paymentId}`);

  return db.runTransaction(async (tx) => {
    const [orderSnap, paySnap] = await Promise.all([tx.get(orderRef), tx.get(payRef)]);
    if (!orderSnap.exists) {
      throw new PaymentLedgerError('Payment order record not found.', 404);
    }
    const order = orderSnap.data() as StoredPaymentOrder;
    if (order.payerUid !== params.payerUid) {
      throw new PaymentLedgerError('Payment order does not belong to the signed-in account.', 403);
    }
    if (order.amountPaise !== params.amountPaise) {
      throw new PaymentLedgerError('Payment amount does not match authoritative order amount.', 400);
    }
    if (paySnap.exists) {
      return { duplicate: true, feeAccountId: order.feeAccountId, receiptNumber: order.receiptNumber };
    }

    tx.set(payRef, {
      feeAccountId: order.feeAccountId,
      studentId: order.studentId,
      studentName: order.studentName,
      recordedBy: order.payerUid,
      amount: order.amountInr,
      method: 'razorpay',
      referenceId: params.paymentId,
      orderId: params.orderId,
      status: 'pending_verification',
      receiptNumber: order.receiptNumber,
      notes: 'Razorpay payment authorized — awaiting capture confirmation before crediting fee ledger.',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(orderRef, {
      status: 'authorized',
      paymentId: params.paymentId,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { duplicate: false, feeAccountId: order.feeAccountId, receiptNumber: order.receiptNumber };
  });
}

export async function recordCapturedPaymentTx(
  adminApp: App,
  params: {
    orderId: string;
    paymentId: string;
    amountPaise: number;
    currency: string;
    payerUid?: string;
    webhookEventId?: string;
  },
): Promise<{
  duplicate: boolean;
  feeAccountId: string;
  amountInr: number;
  receiptNumber: string;
}> {
  const db = requireDb(adminApp);
  const orderRef = db.doc(`paymentOrders/${params.orderId}`);
  const payRef = db.doc(`payments/rzp_${params.paymentId}`);
  const evtRef = params.webhookEventId ? db.doc(`webhookEvents/${params.webhookEventId}`) : null;

  return db.runTransaction(async (tx) => {
    const [orderSnap, paySnap, evtSnap] = await Promise.all([
      tx.get(orderRef),
      tx.get(payRef),
      evtRef ? tx.get(evtRef) : Promise.resolve(null),
    ]);

    if (evtSnap?.exists) {
      const existingOrder = orderSnap.exists ? (orderSnap.data() as StoredPaymentOrder) : null;
      return {
        duplicate: true,
        feeAccountId: existingOrder?.feeAccountId || '',
        amountInr: existingOrder?.amountInr || params.amountPaise / 100,
        receiptNumber: existingOrder?.receiptNumber || '',
      };
    }

    if (!orderSnap.exists) {
      throw new PaymentLedgerError('Payment order record not found in durable store.', 404);
    }
    const order = orderSnap.data() as StoredPaymentOrder;

    if (params.payerUid && order.payerUid !== params.payerUid) {
      throw new PaymentLedgerError('Payment order does not belong to the signed-in account.', 403);
    }
    if (params.currency !== 'INR' || params.amountPaise !== order.amountPaise) {
      throw new PaymentLedgerError('Payment currency or amount mismatch against stored order.', 400);
    }

    const feeRef = db.doc(`feeAccounts/${order.feeAccountId}`);
    const feeSnap = await tx.get(feeRef);
    if (!feeSnap.exists) {
      throw new PaymentLedgerError('Associated fee account not found.', 404);
    }
    const feeData = feeSnap.data() as {
      studentId: string;
      totalFee: number;
      paidAmount: number;
      waivedAmount?: number;
      isFreeCourse?: boolean;
    };

    const ownerCheck = validatePaymentOwnership(order.studentId, feeData.studentId);
    if (!ownerCheck.valid) {
      throw new PaymentLedgerError(ownerCheck.reason || 'Fee account ownership mismatch.', 403);
    }

    if (paySnap.exists) {
      const existingPay = paySnap.data() as { status: string };
      if (existingPay.status === 'verified' || existingPay.status === 'refunded') {
        if (evtRef) {
          tx.set(evtRef, {
            eventId: params.webhookEventId,
            eventType: 'payment.captured',
            orderId: params.orderId,
            paymentId: params.paymentId,
            outcome: 'duplicate_already_settled',
            processedAt: FieldValue.serverTimestamp(),
          });
        }
        return {
          duplicate: true,
          feeAccountId: order.feeAccountId,
          amountInr: order.amountInr,
          receiptNumber: order.receiptNumber,
        };
      }
      if (!isPaymentTransitionAllowed(existingPay.status, 'verified')) {
        throw new PaymentLedgerError(`Cannot capture payment from status "${existingPay.status}".`, 409);
      }
    }

    const amountInr = Math.round(params.amountPaise) / 100;
    const nextBalances = computeFeeAccountBalances({
      totalFee: feeData.totalFee,
      paidAmount: Number(feeData.paidAmount ?? 0) + amountInr,
      waivedAmount: feeData.waivedAmount,
      isFreeCourse: feeData.isFreeCourse,
    });

    if (paySnap.exists) {
      tx.update(payRef, {
        status: 'verified',
        amount: amountInr,
        notes: 'Verified and captured via Razorpay.',
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      tx.set(payRef, {
        feeAccountId: order.feeAccountId,
        studentId: order.studentId,
        studentName: order.studentName,
        recordedBy: order.payerUid,
        amount: amountInr,
        method: 'razorpay',
        referenceId: params.paymentId,
        orderId: params.orderId,
        status: 'verified',
        receiptNumber: order.receiptNumber,
        notes: 'Verified and captured via Razorpay.',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.update(feeRef, {
      paidAmount: nextBalances.paidAmount,
      dueAmount: nextBalances.dueAmount,
      status: nextBalances.status,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(orderRef, {
      status: 'captured',
      paymentId: params.paymentId,
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (evtRef) {
      tx.set(evtRef, {
        eventId: params.webhookEventId,
        eventType: 'payment.captured',
        orderId: params.orderId,
        paymentId: params.paymentId,
        outcome: 'credited',
        processedAt: FieldValue.serverTimestamp(),
      });
    }

    return {
      duplicate: false,
      feeAccountId: order.feeAccountId,
      amountInr,
      receiptNumber: order.receiptNumber,
    };
  });
}

export async function recordWebhookFailureTx(
  adminApp: App,
  params: {
    webhookEventId: string;
    orderId?: string;
    paymentId?: string;
  },
): Promise<{ duplicate: boolean }> {
  const db = requireDb(adminApp);
  const evtRef = db.doc(`webhookEvents/${params.webhookEventId}`);
  const orderRef = params.orderId ? db.doc(`paymentOrders/${params.orderId}`) : null;
  const payRef = params.paymentId ? db.doc(`payments/rzp_${params.paymentId}`) : null;

  return db.runTransaction(async (tx) => {
    const [evtSnap, orderSnap, paySnap] = await Promise.all([
      tx.get(evtRef),
      orderRef ? tx.get(orderRef) : Promise.resolve(null),
      payRef ? tx.get(payRef) : Promise.resolve(null),
    ]);
    if (evtSnap.exists) return { duplicate: true };

    if (paySnap?.exists) {
      const pStatus = String((paySnap.data() as { status?: string }).status || '');
      if (isPaymentTransitionAllowed(pStatus, 'failed')) {
        tx.update(payRef!, {
          status: 'failed',
          notes: 'Razorpay reported payment failure.',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
    if (orderSnap?.exists) {
      const oStatus = String((orderSnap.data() as { status?: string }).status || '');
      if (oStatus === 'created' || oStatus === 'authorized') {
        tx.update(orderRef!, {
          status: 'failed',
          ...(params.paymentId ? { paymentId: params.paymentId } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }
    tx.set(evtRef, {
      eventId: params.webhookEventId,
      eventType: 'payment.failed',
      ...(params.orderId ? { orderId: params.orderId } : {}),
      ...(params.paymentId ? { paymentId: params.paymentId } : {}),
      outcome: 'recorded_failed',
      processedAt: FieldValue.serverTimestamp(),
    });
    return { duplicate: false };
  });
}

export async function recordWebhookRefundTx(
  adminApp: App,
  params: {
    webhookEventId: string;
    orderId?: string;
    paymentId: string;
    refundAmountPaise?: number;
  },
): Promise<{ duplicate: boolean }> {
  const db = requireDb(adminApp);
  const evtRef = db.doc(`webhookEvents/${params.webhookEventId}`);
  const payRef = db.doc(`payments/rzp_${params.paymentId}`);

  return db.runTransaction(async (tx) => {
    const [evtSnap, paySnap] = await Promise.all([tx.get(evtRef), tx.get(payRef)]);
    if (evtSnap.exists) return { duplicate: true };

    if (paySnap.exists) {
      const pay = paySnap.data() as {
        status: string;
        amount: number;
        feeAccountId: string;
        orderId?: string;
      };
      const feeRef = pay.feeAccountId ? db.doc(`feeAccounts/${pay.feeAccountId}`) : null;
      const orderRef = pay.orderId ? db.doc(`paymentOrders/${pay.orderId}`) : null;
      const [feeSnap, orderSnap] = await Promise.all([
        feeRef ? tx.get(feeRef) : Promise.resolve(null),
        orderRef ? tx.get(orderRef) : Promise.resolve(null),
      ]);

      if (pay.status === 'verified') {
        const refundInr = params.refundAmountPaise
          ? Math.min(Number(pay.amount || 0), Math.round(params.refundAmountPaise) / 100)
          : Number(pay.amount || 0);
        tx.update(payRef, {
          status: 'refunded',
          notes: 'Refund processed via Razorpay webhook.',
          updatedAt: FieldValue.serverTimestamp(),
        });
        if (feeRef && feeSnap?.exists) {
          const fee = feeSnap.data() as {
            totalFee: number;
            paidAmount: number;
            waivedAmount?: number;
            isFreeCourse?: boolean;
          };
          const next = computeFeeAccountBalances({
            totalFee: fee.totalFee,
            paidAmount: Math.max(0, Number(fee.paidAmount ?? 0) - refundInr),
            waivedAmount: fee.waivedAmount,
            isFreeCourse: fee.isFreeCourse,
          });
          tx.update(feeRef, {
            paidAmount: next.paidAmount,
            dueAmount: next.dueAmount,
            status: next.status,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        if (orderRef && orderSnap?.exists) {
          tx.update(orderRef, {
            status: 'refunded',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }

    tx.set(evtRef, {
      eventId: params.webhookEventId,
      eventType: 'payment.refunded',
      ...(params.orderId ? { orderId: params.orderId } : {}),
      paymentId: params.paymentId,
      outcome: 'processed_refund',
      processedAt: FieldValue.serverTimestamp(),
    });
    return { duplicate: false };
  });
}

export interface DurableRateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
}

/**
 * Shared, durable, multi-instance distributed rate limiter backed by Firestore Admin transactions.
 * Keys are salted SHA-256 hashes — zero raw IP addresses or PII are persisted.
 * Fails closed by throwing DurableStoreUnavailableError when Admin Firestore is unavailable.
 */
export async function consumeDurableRateLimit(
  adminApp: App,
  params: {
    scope: string;
    identifier: string;
    salt: string;
    windowMs: number;
    maxRequests: number;
    now?: number;
  },
): Promise<DurableRateLimitResult> {
  const db = requireDb(adminApp);
  const now = params.now ?? Date.now();
  const { bucketId, windowStartMs, expiresAtMs } = computeRateLimitBucketKey(
    params.scope,
    params.identifier,
    params.salt,
    params.windowMs,
    now,
  );
  const bucketRef = db.doc(`rateLimits/${bucketId}`);

  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(bucketRef);
      const existing = snap.exists
        ? (snap.data() as { count?: number; windowStartMs?: number })
        : null;
      const currentCount =
        existing && existing.windowStartMs === windowStartMs ? Number(existing.count ?? 0) : 0;

      if (currentCount >= params.maxRequests) {
        const msRemaining = Math.max(1_000, windowStartMs + params.windowMs - now);
        return {
          allowed: false,
          count: currentCount,
          retryAfterSeconds: Math.ceil(msRemaining / 1000),
        };
      }

      const nextCount = currentCount + 1;
      tx.set(
        bucketRef,
        {
          scope: params.scope.slice(0, 64),
          count: nextCount,
          windowStartMs,
          expiresAt: Timestamp.fromMillis(expiresAtMs),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: false },
      );

      return {
        allowed: true,
        count: nextCount,
        retryAfterSeconds: 0,
      };
    });
  } catch (err) {
    if (err instanceof DurableStoreUnavailableError) throw err;
    throw new DurableStoreUnavailableError(
      'Distributed rate-limiting store is temporarily unavailable.',
    );
  }
}

export async function recordEnquiryWithDedup(
  adminApp: App,
  params: {
    dedupKey: string;
    cooldownMs: number;
    enquiryDoc: Record<string, unknown>;
  },
): Promise<{ duplicate: boolean; interestDisabled?: boolean; id?: string }> {
  const db = requireDb(adminApp);
  const settingsRef = db.doc('settings/public');
  const dedupRef = db.doc(`enquiryDedup/${params.dedupKey}`);
  const enquiryRef = db.collection('enquiries').doc();

  return db.runTransaction(async (tx) => {
    const [settingsSnap, dedupSnap] = await Promise.all([
      tx.get(settingsRef),
      tx.get(dedupRef),
    ]);
    if (settingsSnap.exists) {
      const enabled = (settingsSnap.data() as { interestRegistrationEnabled?: boolean })
        .interestRegistrationEnabled;
      if (enabled === false) {
        return { duplicate: false, interestDisabled: true };
      }
    }
    if (dedupSnap.exists) {
      const lastTs = (dedupSnap.data() as { createdAt?: Timestamp }).createdAt?.toMillis?.() ?? 0;
      if (lastTs > 0 && Date.now() - lastTs < params.cooldownMs) {
        return { duplicate: true };
      }
    }
    const now = FieldValue.serverTimestamp();
    tx.set(dedupRef, {
      createdAt: now,
      expiresAt: Timestamp.fromMillis(Date.now() + params.cooldownMs * 2),
    });
    tx.set(enquiryRef, {
      ...params.enquiryDoc,
      consentToContact: true,
      consentRecordedAt: now,
      status: 'new',
      createdAt: now,
    });
    logStructured('info', 'enquiry_recorded_server', { enquiryId: enquiryRef.id });
    return { duplicate: false, id: enquiryRef.id };
  });
}

export async function recordAdmissionApplicationWithDedup(
  adminApp: App,
  params: {
    dedupKey: string;
    cooldownMs: number;
    applicationDoc: Record<string, unknown>;
    submittedByUid?: string;
  },
): Promise<{ duplicate: boolean; admissionsClosed?: boolean; id?: string }> {
  const db = requireDb(adminApp);
  const settingsRef = db.doc('settings/public');
  const dedupRef = db.doc(`enquiryDedup/${params.dedupKey}`);
  const appRef = db.collection('admissionApplications').doc();

  return db.runTransaction(async (tx) => {
    const [settingsSnap, dedupSnap] = await Promise.all([
      tx.get(settingsRef),
      tx.get(dedupRef),
    ]);
    const settingsData = settingsSnap.exists
      ? (settingsSnap.data() as Record<string, unknown>)
      : null;
    if (!isAdmissionStatusOpen(settingsData)) {
      return { duplicate: false, admissionsClosed: true };
    }
    if (dedupSnap.exists) {
      const lastTs = (dedupSnap.data() as { createdAt?: Timestamp }).createdAt?.toMillis?.() ?? 0;
      if (lastTs > 0 && Date.now() - lastTs < params.cooldownMs) {
        return { duplicate: true };
      }
    }
    const now = FieldValue.serverTimestamp();
    tx.set(dedupRef, {
      createdAt: now,
      expiresAt: Timestamp.fromMillis(Date.now() + params.cooldownMs * 2),
    });
    tx.set(appRef, {
      ...params.applicationDoc,
      consentToContact: true,
      status: 'pending',
      ...(params.submittedByUid ? { submittedByUid: params.submittedByUid } : {}),
      createdAt: now,
      updatedAt: now,
    });
    logStructured('info', 'admission_application_recorded_server', { applicationId: appRef.id });
    return { duplicate: false, id: appRef.id };
  });
}

export async function recordWaitingListWithDedup(
  adminApp: App,
  params: {
    dedupKey: string;
    cooldownMs: number;
    entryDoc: Record<string, unknown>;
  },
): Promise<{ duplicate: boolean; waitlistDisabled?: boolean; id?: string }> {
  const db = requireDb(adminApp);
  const settingsRef = db.doc('settings/public');
  const dedupRef = db.doc(`enquiryDedup/${params.dedupKey}`);
  const wlRef = db.collection('waitingList').doc();

  return db.runTransaction(async (tx) => {
    const [settingsSnap, dedupSnap] = await Promise.all([
      tx.get(settingsRef),
      tx.get(dedupRef),
    ]);
    const settingsData = settingsSnap.exists
      ? (settingsSnap.data() as Record<string, unknown>)
      : null;
    if (!isWaitingListOpen(settingsData)) {
      return { duplicate: false, waitlistDisabled: true };
    }
    if (dedupSnap.exists) {
      const lastTs = (dedupSnap.data() as { createdAt?: Timestamp }).createdAt?.toMillis?.() ?? 0;
      if (lastTs > 0 && Date.now() - lastTs < params.cooldownMs) {
        return { duplicate: true };
      }
    }
    const now = FieldValue.serverTimestamp();
    tx.set(dedupRef, {
      createdAt: now,
      expiresAt: Timestamp.fromMillis(Date.now() + params.cooldownMs * 2),
    });
    tx.set(wlRef, {
      ...params.entryDoc,
      consentToContact: true,
      status: 'waiting',
      createdAt: now,
      updatedAt: now,
    });
    logStructured('info', 'waiting_list_recorded_server', { entryId: wlRef.id });
    return { duplicate: false, id: wlRef.id };
  });
}
