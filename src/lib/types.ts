import type { Timestamp } from 'firebase/firestore';

export type EducationLevel =
  | 'kindergarten'
  | 'primary'
  | 'school'
  | 'intermediate'
  | 'undergraduate'
  | 'postgraduate';
export type UserRole = 'pending' | 'student' | 'teacher' | 'parent' | 'admin' | 'head';
export type RequestedRole = 'student' | 'teacher' | 'parent' | 'head';
export type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type AdmissionStatus = 'closed' | 'open' | 'full';
export type PreferredLanguage = 'english' | 'telugu' | 'both';
export type LearningMode = 'individual' | 'group' | 'undecided';
export type LearningMethod = 'offline' | 'online' | 'undecided';

export interface LevelNumberMap {
  kindergarten: number;
  primary: number;
  school: number;
  intermediate: number;
  undergraduate: number;
  postgraduate: number;
}

export interface CentreSettings {
  admissionsOpen: boolean;
  classesRunning: boolean;
  admissionStatus?: AdmissionStatus;
  interestRegistrationEnabled?: boolean;
  waitingListEnabled?: boolean;
  offlinePaymentsEnabled?: boolean;
  onlinePaymentsEnabled?: boolean;
  intakeCapacityTotal?: number;
  enrolledCount?: number;
  waitingListCount?: number;
  levelCapacities?: LevelNumberMap;
  levelEnrolledCounts?: LevelNumberMap;
  courseEnrolledCounts?: Record<string, number>;
  statusLabel: string;
  statusMessage: string;
  academicYear: string;
  phone: string;
  email: string;
  address: string;
  hours: string;
  updatedBy?: string;
  updatedByEmail?: string;
  updatedAt?: Timestamp;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  educationLevel?: string;
  requestedRole: RequestedRole;
  role: UserRole;
  status: AccountStatus;
  bio?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  title: string;
  permissions: string[];
  createdAt?: Timestamp;
}

export interface EnquiryRecord {
  id: string;
  enquiryCode?: string;
  fullName: string;
  parentName?: string;
  email?: string;
  phone: string;
  educationLevel: EducationLevel;
  currentClass?: string;
  subject: string;
  preferredLanguage?: PreferredLanguage;
  learningMode?: LearningMode;
  learningMethod?: LearningMethod;
  consentToContact?: boolean;
  consentRecordedAt?: Timestamp;
  emailConsent?: boolean;
  emailUnsubscribed?: boolean;
  unsubscribedAt?: Timestamp;
  emailSuppressed?: boolean;
  suppressionReason?: string;
  lastNotificationSentAt?: Timestamp;
  message: string;
  status: 'new' | 'contacted' | 'follow_up' | 'converted' | 'closed';
  createdAt?: Timestamp;
}

export interface AdmissionApplicationRecord {
  id: string;
  applicationCode: string;
  studentName: string;
  parentName: string;
  contactPhone: string;
  email?: string;
  educationLevel: EducationLevel;
  currentClass: string;
  subjectsInterested: string;
  preferredLanguage: PreferredLanguage;
  learningMode: LearningMode;
  learningMethod: LearningMethod;
  consentToContact: boolean;
  message?: string;
  status: 'pending' | 'approved' | 'rejected' | 'more_info_requested' | 'enrolled';
  reviewNotes?: string;
  assignedBatchId?: string;
  assignedTeacherId?: string;
  linkedStudentRecordId?: string;
  submittedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WaitingListRecord {
  id: string;
  waitlistCode: string;
  studentName: string;
  parentName: string;
  contactPhone: string;
  email?: string;
  educationLevel: EducationLevel;
  currentClass?: string;
  subjectsInterested?: string;
  preferredLanguage: PreferredLanguage;
  learningMode: LearningMode;
  learningMethod: LearningMethod;
  consentToContact: boolean;
  message?: string;
  status: 'waiting' | 'contacted' | 'converted' | 'removed';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StudentRecord {
  id: string;
  studentId: string;
  fullName: string;
  educationLevel: EducationLevel;
  currentClass?: string;
  subjects: string[];
  preferredLanguage: PreferredLanguage;
  learningMode: LearningMode;
  learningMethod: LearningMethod;
  guardianName?: string;
  guardianPhone?: string;
  email?: string;
  phone?: string;
  hasAuthAccount: boolean;
  authUid?: string;
  accountUid?: string;
  status: 'active' | 'inactive' | 'graduated' | 'withdrawn';
  enrollmentSource: 'manual' | 'application' | 'portal';
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StudentAccountLinkRecord {
  accountUid: string;
  studentId: string;
  linkedBy: string;
  linkedAt?: Timestamp;
}

export interface ClassAccessRecord {
  classId: string;
  uid: string;
  studentId: string;
  accessType: 'student' | 'parent';
  updatedAt?: Timestamp;
}

export interface PublicTeacherProfile {
  id: string;
  teacherId: string;
  displayName: string;
  photoUrl?: string;
  qualifications: string;
  experience: string;
  subjects: string[];
  educationLevels: EducationLevel[];
  methodology: string;
  isPublic: boolean;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  publicationConsent?: boolean;
  verifiedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CourseRecord {
  id: string;
  title: string;
  code: string;
  level: EducationLevel;
  teachingMode: 'individual' | 'group' | 'both';
  summary: string;
  subjects: string[];
  monthlyFee: number;
  duration: string;
  isActive: boolean;
  createdAt?: Timestamp;
}

export interface ClassBatch {
  id: string;
  name: string;
  sectionName?: string;
  courseId: string;
  courseTitle: string;
  subject: string;
  level: EducationLevel;
  teacherId: string;
  teacherName: string;
  mode: 'individual' | 'group';
  scheduleText: string;
  room: string;
  academicYear: string;
  maxStudents: number;
  enrolledCount?: number;
  isActive: boolean;
  isArchived?: boolean;
  createdAt?: Timestamp;
}

export interface EnrollmentRecord {
  id: string;
  classId: string;
  className: string;
  courseId: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  status: 'active' | 'completed' | 'withdrawn';
  createdAt?: Timestamp;
}

export interface ParentStudentLink {
  id: string;
  parentId: string;
  parentName: string;
  studentId: string;
  studentName: string;
  relationship: string;
  createdAt?: Timestamp;
}

export interface AttendanceRecord {
  id: string;
  classId: string;
  className: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  date: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  notes?: string;
  createdAt?: Timestamp;
}

export interface AssignmentRecord {
  id: string;
  classId: string;
  className: string;
  subject: string;
  teacherId: string;
  title: string;
  description: string;
  dueDate: string;
  maxMarks: number;
  createdAt?: Timestamp;
}

export interface SubmissionRecord {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  classId: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  content: string;
  attachmentUrl?: string;
  status: 'submitted' | 'graded' | 'returned';
  marks?: number;
  feedback?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MarkRecord {
  id: string;
  classId: string;
  className: string;
  examTitle: string;
  subject: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  marksObtained: number;
  maxMarks: number;
  grade: string;
  examDate: string;
  remarks?: string;
  createdAt?: Timestamp;
}

export interface StudyMaterialRecord {
  id: string;
  classId: string;
  className: string;
  subject: string;
  teacherId: string;
  title: string;
  description: string;
  resourceUrl: string;
  fileType: string;
  createdAt?: Timestamp;
}

export interface FeeAccountRecord {
  id: string;
  studentId: string;
  studentName: string;
  courseTitle: string;
  academicYear: string;
  totalFee: number;
  paidAmount: number;
  waivedAmount?: number;
  dueAmount: number;
  isFreeCourse?: boolean;
  waiverReason?: string;
  waivedBy?: string;
  waivedAt?: Timestamp;
  nextDueDate?: string;
  status: 'pending' | 'partial' | 'paid' | 'overdue' | 'waived' | 'free';
  updatedAt?: Timestamp;
}

export interface FeePaymentRecord {
  id: string;
  feeAccountId: string;
  studentId: string;
  studentName: string;
  recordedBy: string;
  amount: number;
  method: 'razorpay' | 'upi' | 'cash' | 'bank_transfer' | 'cheque';
  referenceId: string;
  orderId?: string;
  status: 'pending_verification' | 'verified' | 'failed' | 'rejected' | 'refunded' | 'waived';
  receiptNumber: string;
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TeacherRateRecord {
  id: string;
  teacherId: string;
  teacherName: string;
  rateType: 'per_class' | 'per_hour';
  rateAmount: number;
  effectiveFrom: string;
  updatedAt?: Timestamp;
}

export interface TeachingSessionRecord {
  id: string;
  teacherId: string;
  teacherName: string;
  classId: string;
  className: string;
  date: string;
  durationHours: number;
  rateApplied: number;
  computedAmount: number;
  status: 'pending' | 'approved' | 'paid';
  notes?: string;
  createdAt?: Timestamp;
}

export interface AiConversationRecord {
  id: string;
  userId: string;
  title: string;
  subject: string;
  portalRole: 'student' | 'teacher' | 'head' | 'admin';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AiMessageRecord {
  id: string;
  conversationId: string;
  userId: string;
  sender: 'user' | 'assistant';
  text: string;
  createdAt?: Timestamp;
}

export interface NotificationRecord {
  id: string;
  recipientId: string;
  title: string;
  message: string;
  category: 'approval' | 'fee' | 'academic' | 'announcement' | 'system';
  isRead: boolean;
  createdAt?: Timestamp;
}

export interface AuditLogRecord {
  id: string;
  actorId: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt?: Timestamp;
}

export type AnnouncementType =
  | 'admissions_reopening'
  | 'admissions_open'
  | 'important_update'
  | 'admission_deadline'
  | 'general_announcement';

export type AnnouncementTargetMode = 'all' | 'education_level' | 'selected';

export interface EmailConfigStatus {
  configured: boolean;
  provider: string;
  apiKeyConfigured?: boolean;
  fromConfigured: boolean;
  fromName: string;
  webhookConfigured: boolean;
  unsubscribeConfigured?: boolean;
  suppressionSaltConfigured?: boolean;
  durableStoreAvailable: boolean;
  batchSize: number;
  rateLimitPerSec: number;
  publicAppUrl: string;
  warnings: string[];
}

export interface AnnouncementRecord {
  id: string;
  type: AnnouncementType;
  title: string;
  body: string;
  applicationUrl?: string;
  targetMode: AnnouncementTargetMode;
  targetLevels?: EducationLevel[];
  selectedEnquiryIds?: string[];
  notifyInApp?: boolean;
  status: 'draft' | 'sending' | 'recovering' | 'completed' | 'completed_with_errors' | 'cancelled';
  createdByUid?: string;
  createdByEmail?: string;
  approvedByUid?: string;
  approvedByEmail?: string;
  totalScannedCount?: number;
  eligibleCount: number;
  excludedCount?: number;
  processedCount?: number;
  acceptedCount: number;
  deliveredCount: number;
  failedCount: number;
  bouncedCount: number;
  complainedCount: number;
  unknownOutcomeCount?: number;
  inFlightCount?: number;
  pendingCount: number;
  recoveryCount?: number;
  inAppCreatedCount?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
  approvedAt?: string | null;
  sentAt?: string | null;
  lastRecoveredAt?: string | null;
}

export interface AnnouncementDeliveryRecord {
  id: string;
  announcementId: string;
  enquiryId: string;
  studentName?: string;
  educationLevel?: string;
  recipientMasked: string;
  status:
    | 'pending'
    | 'in_flight'
    | 'accepted'
    | 'delivered'
    | 'failed'
    | 'bounced'
    | 'complained'
    | 'unknown_outcome';
  providerMessageId?: string;
  attempts: number;
  retryable?: boolean;
  errorCode?: string;
  errorMessage?: string;
  webhookEventType?: string;
  lastAttemptAt?: string | null;
  updatedAt?: string | null;
}

export interface EligibleRecipientPreview {
  totalScanned: number;
  eligibleCount: number;
  totalExcluded: number;
  excludedCounts: Record<string, number>;
  recipients: Array<{
    id: string;
    studentName: string;
    educationLevel: string;
    maskedEmail: string;
  }>;
  nextCursor: string | null;
}
