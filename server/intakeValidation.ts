import { z } from 'zod';
import { isValidEmailAddress } from './emailService.ts';

export const PUBLIC_INTAKE_MAX_BYTES = 32 * 1024; // 32 KB strict limit for public forms

const educationLevelSchema = z.enum([
  'kindergarten',
  'primary',
  'school',
  'intermediate',
  'undergraduate',
  'postgraduate',
]);

const phoneSchema = z
  .string()
  .trim()
  .min(8, 'Phone number must be at least 8 characters.')
  .max(30, 'Phone number must be at most 30 characters.')
  .refine((v) => v.replace(/\D/g, '').length >= 8, 'Phone number must include at least 8 digits.');

const optionalEmailSchema = z
  .string()
  .trim()
  .max(180)
  .refine((v) => v === '' || isValidEmailAddress(v), 'Invalid email format.')
  .optional()
  .default('');

/**
 * Strict schema for public admission applications.
 * Rejects unknown/privileged fields (status, reviewNotes, assignedBatchId, assignedTeacherId,
 * linkedStudentRecordId, submittedByUid, paymentStatus, verified, createdAt, updatedAt, etc.).
 */
export const publicAdmissionSchema = z
  .object({
    applicationCode: z.string().trim().max(40).regex(/^[a-zA-Z0-9_-]*$/).optional(),
    studentName: z.string().trim().min(2, 'Please enter the student name.').max(120),
    parentName: z.string().trim().min(2, 'Please enter the parent or guardian name.').max(120),
    contactPhone: phoneSchema,
    email: optionalEmailSchema,
    educationLevel: educationLevelSchema,
    currentClass: z.string().trim().min(1, 'Please specify the current class or course.').max(80),
    subjectsInterested: z.string().trim().min(2, 'Please specify the subjects interested.').max(200),
    preferredLanguage: z.enum(['english', 'telugu', 'both']).default('both'),
    learningMode: z.enum(['individual', 'group', 'undecided']).default('undecided'),
    learningMethod: z.enum(['offline', 'online', 'undecided']).default('undecided'),
    message: z.string().trim().max(1200).optional().default(''),
    consentToContact: z.boolean().refine((v) => v === true, 'Consent to be contacted is required.'),
    website: z.string().max(200).optional().default(''),
  })
  .strict();

/**
 * Strict schema for public waiting-list entries.
 * Rejects unknown/privileged fields (status, createdAt, updatedAt, paymentStatus, etc.).
 */
export const publicWaitingListSchema = z
  .object({
    waitlistCode: z.string().trim().max(40).regex(/^[a-zA-Z0-9_-]*$/).optional(),
    studentName: z.string().trim().min(2, 'Please enter the student name.').max(120),
    parentName: z.string().trim().min(2, 'Please enter the parent or guardian name.').max(120),
    contactPhone: phoneSchema,
    email: optionalEmailSchema,
    educationLevel: educationLevelSchema,
    currentClass: z.string().trim().max(80).optional().default(''),
    subjectsInterested: z.string().trim().max(200).optional().default(''),
    preferredLanguage: z.enum(['english', 'telugu', 'both']).default('both'),
    learningMode: z.enum(['individual', 'group', 'undecided']).default('undecided'),
    learningMethod: z.enum(['offline', 'online', 'undecided']).default('undecided'),
    message: z.string().trim().max(1200).optional().default(''),
    consentToContact: z.boolean().refine((v) => v === true, 'Consent to be contacted is required.'),
    website: z.string().max(200).optional().default(''),
  })
  .strict();

/**
 * Strict schema for public interest enquiries.
 * Rejects unknown/privileged fields while preserving all fields sent by EnquiryPage.
 */
export const publicEnquirySchema = z
  .object({
    enquiryCode: z.string().trim().max(40).regex(/^[a-zA-Z0-9_-]*$/).optional(),
    fullName: z.string().trim().min(2, 'Please enter the student name.').max(120),
    parentName: z.string().trim().max(120).optional().default(''),
    email: optionalEmailSchema,
    phone: phoneSchema,
    educationLevel: educationLevelSchema,
    currentClass: z.string().trim().max(80).optional().default(''),
    subject: z.string().trim().min(2, 'Please specify the subjects or area of interest.').max(140),
    preferredLanguage: z.enum(['english', 'telugu', 'both']).default('both'),
    learningMode: z.enum(['individual', 'group', 'undecided']).default('undecided'),
    learningMethod: z.enum(['offline', 'online', 'undecided']).default('undecided'),
    message: z.string().trim().max(1200).optional().default(''),
    consentToContact: z.boolean().refine((v) => v === true, 'Consent is required.'),
    emailConsent: z.boolean().optional().default(false),
    website: z.string().max(200).optional().default(''),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.emailConsent && !isValidEmailAddress(val.email)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'A valid email address is required to receive official reopening email announcements.',
      });
    }
  });

export function isPayloadWithinLimit(body: unknown, contentLengthHeader: string | undefined, maxBytes = PUBLIC_INTAKE_MAX_BYTES): boolean {
  if (contentLengthHeader) {
    const parsedLen = Number(contentLengthHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return false;
    }
  }
  try {
    const serialized = JSON.stringify(body ?? {});
    return Buffer.byteLength(serialized, 'utf8') <= maxBytes;
  } catch {
    return false;
  }
}

export function isAdmissionStatusOpen(settingsData: Record<string, unknown> | undefined | null): boolean {
  if (!settingsData) return false;
  if (typeof settingsData.admissionStatus === 'string') {
    return settingsData.admissionStatus === 'open';
  }
  return settingsData.admissionsOpen === true;
}

export function isWaitingListOpen(settingsData: Record<string, unknown> | undefined | null): boolean {
  if (!settingsData) return false;
  return settingsData.waitingListEnabled === true;
}

export interface HealthDiagnosticsResponse {
  status: 'ok';
  geminiConfigured: boolean;
  razorpayConfigured: boolean;
  razorpayKeysConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  emailConfigured: boolean;
  emailWebhookConfigured: boolean;
  unsubscribeSecretConfigured: boolean;
  suppressionSaltConfigured: boolean;
  rateLimitSaltConfigured: boolean;
  durablePaymentStoreConfigured: boolean;
  durablePaymentStoreAvailable: boolean;
  distributedRateLimiterAvailable: boolean;
  onlinePaymentAdminTestMode: boolean;
  checkedAt: string;
}

export function buildPublicHealthResponse(): { status: 'ok' } {
  return { status: 'ok' };
}
