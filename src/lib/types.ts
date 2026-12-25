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

export interface CentreSettings {
  admissionsOpen: boolean;
  classesRunning: boolean;
  statusLabel: string;
  statusMessage: string;
  academicYear: string;
  phone: string;
  email: string;
  address: string;
  hours: string;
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
  fullName: string;
  email: string;
  phone: string;
  educationLevel: EducationLevel;
  subject: string;
  message: string;
  status: 'new' | 'contacted' | 'closed';
  createdAt?: Timestamp;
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
  isActive: boolean;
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
  dueAmount: number;
  nextDueDate?: string;
  status: 'pending' | 'partial' | 'paid' | 'overdue';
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
  status: 'pending_verification' | 'verified' | 'rejected' | 'refunded';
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
