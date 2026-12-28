import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  addDoc,
  query,
  limit,
  where,
  runTransaction,
  serverTimestamp,
  deleteDoc,
} from 'firebase/firestore';
import {
  LayoutDashboard,
  Users,
  Mail,
  BookOpen,
  Wallet,
  GraduationCap,
  Settings,
  ShieldCheck,
  MessageSquare,
  Link2,
  Check,
  X,
  Plus,
  Receipt,
  ClipboardCheck,
  UserCheck,
  ArrowRightLeft,
  Archive,
  Megaphone,
} from 'lucide-react';
const LazyBarChart = lazy(() => import('../../components/LazyBarChart'));
import { PortalShell, type PortalNavItem } from '../../components/PortalShell';
import { AiAssistantPanel } from '../../components/AiAssistantPanel';
import { ReceiptModal } from '../../components/ReceiptModal';
import { HeadAdmissionsTab } from '../../components/head/HeadAdmissionsTab';
import { HeadAnnouncementsTab } from '../../components/head/HeadAnnouncementsTab';
import { HeadStudentRecordsTab } from '../../components/head/HeadStudentRecordsTab';
import { HeadPublicTeachersTab } from '../../components/head/HeadPublicTeachersTab';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  buildCsvDocument,
  checkCapacityAllowsEnrollment,
  computeFeeAccountBalances,
  getAdmissionBadgeMeta,
  reconcileCounters,
  resolveAdmissionStatus,
  type ReconciliationResult,
} from '../../lib/admissions';
import {
  CATALOG_FALLBACK_COURSES,
  DEFAULT_CENTRE_SETTINGS,
  EDUCATION_LEVEL_ORDER,
  formatINR,
  formatTimestampDate,
  generateReceiptNumber,
  LEVEL_LABELS,
} from '../../lib/constants';
import type {
  AdminUser,
  AdmissionApplicationRecord,
  AdmissionStatus,
  AuditLogRecord,
  CentreSettings,
  ClassBatch,
  CourseRecord,
  EducationLevel,
  EnquiryRecord,
  EnrollmentRecord,
  FeeAccountRecord,
  FeePaymentRecord,
  ParentStudentLink,
  PublicTeacherProfile,
  StudentRecord,
  TeacherRateRecord,
  TeachingSessionRecord,
  UserProfile,
  WaitingListRecord,
} from '../../lib/types';

export function HeadPortal() {
  const { user, settings, refreshSettings } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [selectedReceipt, setSelectedReceipt] = useState<FeePaymentRecord | null>(null);
  const [announcementPrefillTrigger, setAnnouncementPrefillTrigger] = useState(0);

  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryRecord[]>([]);
  const [applications, setApplications] = useState<AdmissionApplicationRecord[]>([]);
  const [waitingList, setWaitingList] = useState<WaitingListRecord[]>([]);
  const [studentRecords, setStudentRecords] = useState<StudentRecord[]>([]);
  const [publicTeachers, setPublicTeachers] = useState<PublicTeacherProfile[]>([]);
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [classes, setClasses] = useState<ClassBatch[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>([]);
  const [payments, setPayments] = useState<FeePaymentRecord[]>([]);
  const [teacherRates, setTeacherRates] = useState<TeacherRateRecord[]>([]);
  const [sessions, setSessions] = useState<TeachingSessionRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  // Forms (no hardcoded fictional schedules, rooms, sizes, fees, or rates)
  const [settingsForm, setSettingsForm] = useState<CentreSettings>(settings);
  const [courseForm, setCourseForm] = useState({
    code: '',
    title: '',
    level: 'school' as EducationLevel,
    teachingMode: 'both' as 'individual' | 'group' | 'both',
    summary: '',
    subjects: '',
    monthlyFee: 0,
    duration: 'Subject to reopening',
  });
  const [classForm, setClassForm] = useState({
    name: '',
    sectionName: '',
    courseId: '',
    subject: '',
    teacherId: '',
    mode: 'group' as 'individual' | 'group',
    scheduleText: '',
    room: '',
    maxStudents: 0,
  });
  const [enrollForm, setEnrollForm] = useState({ classId: '', studentId: '' });
  const [transferForm, setTransferForm] = useState({ studentId: '', fromClassId: '', toClassId: '' });
  const [linkForm, setLinkForm] = useState({ parentId: '', studentId: '', relationship: 'Parent' });
  const [feeForm, setFeeForm] = useState({ studentId: '', courseTitle: '', totalFee: '', isFreeCourse: false, nextDueDate: '' });
  const [waiverForm, setWaiverForm] = useState({ feeAccountId: '', amount: '', reason: '' });
  const [reconciliation, setReconciliation] = useState<ReconciliationResult | null>(null);
  const [confirmRepair, setConfirmRepair] = useState(false);
  const [rateForm, setRateForm] = useState({ teacherId: '', rateType: 'per_class' as 'per_class' | 'per_hour', rateAmount: 0 });
  const [adminForm, setAdminForm] = useState({ uid: '', email: '', displayName: '', title: 'Academic Coordinator' });
  const [enquirySearch, setEnquirySearch] = useState('');
  const [enquiryFilter, setEnquiryFilter] = useState<'all' | EnquiryRecord['status']>('all');
  const [confirmWithdrawId, setConfirmWithdrawId] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const logAction = useCallback(
    async (action: string, targetType: string, targetId: string, details: string) => {
      if (!user) return;
      try {
        await addDoc(collection(db, 'auditLogs'), {
          actorId: user.uid,
          actorEmail: user.email || 'head',
          action,
          targetType,
          targetId: targetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120) || 'ref',
          details: details.slice(0, 480),
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking audit log write
      }
    },
    [user],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        profSnap,
        adminSnap,
        enqSnap,
        appSnap,
        wlSnap,
        stuRecSnap,
        pubTeacherSnap,
        courseSnap,
        classSnap,
        enrSnap,
        feeSnap,
        paySnap,
        rateSnap,
        sessSnap,
        logSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'profiles'), limit(100))),
        getDocs(query(collection(db, 'admins'), limit(50))),
        getDocs(query(collection(db, 'enquiries'), limit(100))),
        getDocs(query(collection(db, 'admissionApplications'), limit(100))),
        getDocs(query(collection(db, 'waitingList'), limit(100))),
        getDocs(query(collection(db, 'studentRecords'), limit(100))),
        getDocs(query(collection(db, 'teacherProfilesPublic'), limit(50))),
        getDocs(query(collection(db, 'courses'), limit(100))),
        getDocs(query(collection(db, 'classes'), limit(100))),
        getDocs(query(collection(db, 'enrollments'), limit(200))),
        getDocs(query(collection(db, 'feeAccounts'), limit(100))),
        getDocs(query(collection(db, 'payments'), limit(100))),
        getDocs(query(collection(db, 'teacherRates'), limit(100))),
        getDocs(query(collection(db, 'teachingSessions'), limit(100))),
        getDocs(query(collection(db, 'auditLogs'), limit(60))),
      ]);

      setProfiles(profSnap.docs.map((d) => d.data() as UserProfile));
      setAdmins(adminSnap.docs.map((d) => d.data() as AdminUser));
      setEnquiries(enqSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EnquiryRecord, 'id'>) })));
      setApplications(appSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdmissionApplicationRecord, 'id'>) })));
      setWaitingList(wlSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WaitingListRecord, 'id'>) })));
      setStudentRecords(stuRecSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudentRecord, 'id'>) })));
      setPublicTeachers(pubTeacherSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PublicTeacherProfile, 'id'>) })));
      setCourses(courseSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CourseRecord, 'id'>) })));
      setClasses(classSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClassBatch, 'id'>) })));
      setEnrollments(enrSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) })));
      setFeeAccounts(feeSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeeAccountRecord, 'id'>) })));
      setPayments(paySnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeePaymentRecord, 'id'>) })));
      setTeacherRates(rateSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeacherRateRecord, 'id'>) })));
      setSessions(sessSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeachingSessionRecord, 'id'>) })));
      setAuditLogs(
        logSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogRecord, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'head-dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  const students = profiles.filter((p) => p.role === 'student' || p.requestedRole === 'student');
  const allSelectableStudents = [
    ...students.map((s) => ({ id: s.uid, name: s.displayName, label: `${s.displayName} (Portal · ${s.email})` })),
    ...studentRecords
      .filter((r) => !students.some((s) => s.uid === r.studentId))
      .map((r) => ({ id: r.studentId, name: r.fullName, label: `${r.fullName} (Offline · ${r.studentId})` })),
  ];
  const teachers = profiles.filter((p) => p.role === 'teacher' || p.requestedRole === 'teacher');
  const parents = profiles.filter((p) => p.role === 'parent' || p.requestedRole === 'parent');
  const pendingUsers = profiles.filter((p) => p.status === 'pending');
  const newEnquiries = enquiries.filter((e) => e.status === 'new');
  const pendingApps = applications.filter((a) => a.status === 'pending');
  const pendingPayments = payments.filter((p) => p.status === 'pending_verification');

  const totalCollected = payments.filter((p) => p.status === 'verified').reduce((s, p) => s + p.amount, 0);
  const totalOutstanding = feeAccounts.reduce((s, a) => s + a.dueAmount, 0);
  const totalTeacherPay = sessions.filter((s) => s.status !== 'pending').reduce((sum, s) => sum + s.computedAmount, 0);

  const navItems: PortalNavItem[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'admissions', label: 'Admissions', icon: ClipboardCheck, count: pendingApps.length },
    { id: 'announcements', label: 'Official Announcements', icon: Megaphone },
    { id: 'studentRecords', label: 'Student Records', icon: UserCheck, count: studentRecords.length },
    { id: 'users', label: 'Users & Approvals', icon: Users, count: pendingUsers.length },
    { id: 'enquiries', label: 'Enquiries', icon: Mail, count: newEnquiries.length },
    { id: 'academics', label: 'Courses & Classes', icon: BookOpen },
    { id: 'publicTeachers', label: 'Public Teachers', icon: GraduationCap },
    { id: 'linking', label: 'Parent Linking', icon: Link2 },
    { id: 'fees', label: 'Fee Management', icon: Wallet, count: pendingPayments.length },
    { id: 'compensation', label: 'Teacher Compensation', icon: GraduationCap },
    { id: 'ai', label: 'AI Assistant', icon: MessageSquare },
    { id: 'admins', label: 'Administrators', icon: ShieldCheck },
    { id: 'settings', label: 'Centre Settings', icon: Settings },
  ];

  const handleUpdateUserStatus = async (
    target: UserProfile,
    status: 'approved' | 'rejected' | 'suspended',
    assignedRole?: 'student' | 'teacher' | 'parent',
  ) => {
    const finalRole =
      status === 'approved'
        ? assignedRole || (target.requestedRole === 'head' ? 'student' : target.requestedRole)
        : target.role;
    try {
      await updateDoc(doc(db, 'profiles', target.uid), {
        status,
        role: finalRole,
        updatedAt: serverTimestamp(),
      });
      await addDoc(collection(db, 'notifications'), {
        recipientId: target.uid,
        title: `Account ${status}`,
        message:
          status === 'approved'
            ? `Your ${finalRole} portal access has been approved by the Tuition Center Head.`
            : `Your account status has been updated to ${status}.`,
        category: 'approval',
        isRead: false,
        createdAt: serverTimestamp(),
      });
      await logAction(`user_${status}`, 'profiles', target.uid, `${target.email} -> ${status} (${finalRole})`);
      showToast(`Updated ${target.displayName} to ${status}.`);
      await loadAll();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `profiles/${target.uid}`);
    }
  };

  const handleEnquiryStatus = async (enq: EnquiryRecord, status: EnquiryRecord['status']) => {
    await updateDoc(doc(db, 'enquiries', enq.id), { status });
    await logAction('enquiry_updated', 'enquiries', enq.id, `Marked enquiry from ${enq.fullName} as ${status}`);
    showToast(`Marked enquiry as ${status.replace('_', ' ')}.`);
    await loadAll();
  };

  const handleExportEnquiriesCsv = (rowsToExport: EnquiryRecord[]) => {
    const csv = buildCsvDocument(
      ['Enquiry Code', 'Name', 'Parent', 'Phone', 'Email', 'Level', 'Subject', 'Status', 'Message'],
      rowsToExport.map((e) => [
        e.enquiryCode || e.id,
        e.fullName,
        e.parentName || '',
        e.phone,
        e.email || '',
        LEVEL_LABELS[e.educationLevel] || e.educationLevel,
        e.subject,
        e.status,
        e.message,
      ]),
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sri-gayatri-enquiries-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSeedCatalogCourses = async () => {
    const existingIds = new Set(courses.map((c) => c.id));
    const existingCodes = new Set(courses.map((c) => c.code.trim().toUpperCase()));
    let added = 0;

    for (const c of CATALOG_FALLBACK_COURSES) {
      if (existingIds.has(c.id) || existingCodes.has(c.code.trim().toUpperCase())) {
        continue;
      }
      await setDoc(doc(db, 'courses', c.id), {
        code: c.code,
        title: c.title,
        level: c.level,
        teachingMode: c.teachingMode,
        summary: c.summary,
        subjects: c.subjects,
        monthlyFee: c.monthlyFee,
        duration: c.duration,
        isActive: true,
        createdAt: serverTimestamp(),
      });
      added += 1;
    }

    if (added > 0) {
      await logAction('seed_courses', 'courses', 'catalog', `Added ${added} missing standard catalog course(s) (7-course catalog)`);
      showToast(`Added ${added} missing course(s). Existing records were preserved.`);
    } else {
      showToast('All 7 standard curriculum courses are already present.');
    }
    await loadAll();
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    const subjects = courseForm.subjects
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);
    const ref = await addDoc(collection(db, 'courses'), {
      code: courseForm.code.trim(),
      title: courseForm.title.trim(),
      level: courseForm.level,
      teachingMode: courseForm.teachingMode,
      summary: courseForm.summary.trim(),
      subjects: subjects.length > 0 ? subjects : ['Core Subject'],
      monthlyFee: Number(courseForm.monthlyFee),
      duration: courseForm.duration.trim(),
      isActive: true,
      createdAt: serverTimestamp(),
    });
    await logAction('course_created', 'courses', ref.id, courseForm.title);
    setCourseForm({
      code: '',
      title: '',
      level: 'school',
      teachingMode: 'both',
      summary: '',
      subjects: '',
      monthlyFee: 0,
      duration: 'Subject to reopening',
    });
    showToast('Course created successfully.');
    await loadAll();
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    const course = courses.find((c) => c.id === classForm.courseId);
    const teacher = teachers.find((t) => t.uid === classForm.teacherId);
    if (!course) return;
    const ref = await addDoc(collection(db, 'classes'), {
      name: classForm.name.trim(),
      ...(classForm.sectionName.trim() ? { sectionName: classForm.sectionName.trim() } : {}),
      courseId: course.id,
      courseTitle: course.title,
      subject: classForm.subject.trim(),
      level: course.level,
      teacherId: teacher?.uid || user?.uid || 'unassigned',
      teacherName: teacher?.displayName || 'Unassigned',
      mode: classForm.mode,
      scheduleText: classForm.scheduleText.trim(),
      room: classForm.room.trim(),
      academicYear: settings.academicYear,
      maxStudents: Math.max(0, Number(classForm.maxStudents) || 0),
      enrolledCount: 0,
      isActive: true,
      isArchived: false,
      createdAt: serverTimestamp(),
    });
    await logAction('class_created', 'classes', ref.id, classForm.name);
    setClassForm({ ...classForm, name: '', sectionName: '', subject: '', scheduleText: '', room: '', maxStudents: 0 });
    showToast('Class batch created.');
    await loadAll();
  };

  const handleToggleArchiveBatch = async (cls: ClassBatch) => {
    const nextArchived = !cls.isArchived;
    await updateDoc(doc(db, 'classes', cls.id), {
      isArchived: nextArchived,
      isActive: !nextArchived,
    });
    await logAction(nextArchived ? 'batch_archived' : 'batch_reopened', 'classes', cls.id, cls.name);
    showToast(`${cls.name} ${nextArchived ? 'archived' : 'reopened'}.`);
    await loadAll();
  };

  const handleEnrollStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = classes.find((c) => c.id === enrollForm.classId);
    const stu = allSelectableStudents.find((s) => s.id === enrollForm.studentId);
    if (!cls || !stu) return;
    const id = `${cls.id}_${stu.id}`;
    const classRef = doc(db, 'classes', cls.id);
    const enrRef = doc(db, 'enrollments', id);
    const settingsRef = doc(db, 'settings', 'public');
    try {
      const parentLinksSnap = await getDocs(
        query(collection(db, 'parentStudentLinks'), where('studentId', '==', stu.id)),
      );
      const parentIds = parentLinksSnap.docs.map((d) => (d.data() as ParentStudentLink).parentId);
      const linkedStuRec = studentRecords.find((r) => r.studentId === stu.id);
      const studentAuthUid = linkedStuRec?.accountUid || (profiles.some((p) => p.uid === stu.id) ? stu.id : '');

      await runTransaction(db, async (tx) => {
        // Strict all-reads-before-writes
        const [classSnap, existingEnr, settingsSnap] = await Promise.all([
          tx.get(classRef),
          tx.get(enrRef),
          tx.get(settingsRef),
        ]);
        if (!classSnap.exists()) throw new Error('Class batch not found.');
        const cData = classSnap.data() as ClassBatch;
        if (!cData.isActive || cData.isArchived) throw new Error('Cannot enroll into an inactive or archived batch.');
        if (existingEnr.exists() && (existingEnr.data() as EnrollmentRecord).status === 'active') {
          throw new Error('Student is already actively enrolled in this batch.');
        }

        const capCheck = checkCapacityAllowsEnrollment({
          batchCapacity: Math.max(0, Number(cData.maxStudents ?? 0)),
          batchEnrolled: Math.max(0, Number(cData.enrolledCount ?? 0)),
        });
        if (!capCheck.allowed) throw new Error(capCheck.reason || 'Batch capacity limit reached.');

        if (existingEnr.exists()) {
          tx.update(enrRef, { status: 'active', teacherId: cData.teacherId, courseId: cData.courseId });
        } else {
          tx.set(enrRef, {
            classId: cls.id,
            className: cData.name,
            courseId: cData.courseId,
            studentId: stu.id,
            studentName: stu.name,
            teacherId: cData.teacherId,
            status: 'active',
            createdAt: serverTimestamp(),
          });
        }
        tx.update(classRef, { enrolledCount: Math.max(0, Number(cData.enrolledCount ?? 0)) + 1 });

        if (studentAuthUid) {
          tx.set(doc(db, 'classAccess', `${cls.id}_${studentAuthUid}`), {
            classId: cls.id,
            uid: studentAuthUid,
            studentId: stu.id,
            accessType: 'student',
            updatedAt: serverTimestamp(),
          });
        }
        for (const pid of parentIds) {
          tx.set(doc(db, 'classAccess', `${cls.id}_${pid}`), {
            classId: cls.id,
            uid: pid,
            studentId: stu.id,
            accessType: 'parent',
            updatedAt: serverTimestamp(),
          });
        }

        // Batch enrollment updates ONLY per-course enrollment counters, NOT unique active student counters!
        if (settingsSnap.exists() && cData.courseId) {
          const sData = settingsSnap.data() as CentreSettings;
          const courseCounts: Record<string, number> = { ...(sData.courseEnrolledCounts ?? {}) };
          courseCounts[cData.courseId] = Math.max(0, Number(courseCounts[cData.courseId] ?? 0)) + 1;
          tx.update(settingsRef, {
            courseEnrolledCounts: courseCounts,
            updatedAt: serverTimestamp(),
          });
        }
      });
      await logAction('student_enrolled', 'enrollments', id, `${stu.name} enrolled in ${cls.name}`);
      setEnrollForm({ classId: '', studentId: '' });
      showToast(`Enrolled ${stu.name} in ${cls.name}.`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Enrollment failed.');
    }
  };

  const handleWithdrawEnrollment = async (enr: EnrollmentRecord, cls: ClassBatch) => {
    const classRef = doc(db, 'classes', cls.id);
    const enrRef = doc(db, 'enrollments', enr.id);
    const settingsRef = doc(db, 'settings', 'public');
    try {
      const parentLinksSnap = await getDocs(
        query(collection(db, 'parentStudentLinks'), where('studentId', '==', enr.studentId)),
      );
      const parentIds = parentLinksSnap.docs.map((d) => (d.data() as ParentStudentLink).parentId);
      const linkedStuRec = studentRecords.find((r) => r.studentId === enr.studentId);
      const studentAuthUid = linkedStuRec?.accountUid || (profiles.some((p) => p.uid === enr.studentId) ? enr.studentId : '');

      await runTransaction(db, async (tx) => {
        const [classSnap, enrSnap, settingsSnap] = await Promise.all([
          tx.get(classRef),
          tx.get(enrRef),
          tx.get(settingsRef),
        ]);
        if (!enrSnap.exists()) throw new Error('Enrollment record not found.');
        const current = enrSnap.data() as EnrollmentRecord;
        if (current.status !== 'active') {
          throw new Error('Enrollment is already withdrawn or completed.');
        }

        // Preserve enrollment history instead of deleting the record
        tx.update(enrRef, { status: 'withdrawn' });

        if (classSnap.exists()) {
          const cData = classSnap.data() as ClassBatch;
          tx.update(classRef, { enrolledCount: Math.max(0, Number(cData.enrolledCount ?? 1) - 1) });
        }

        if (studentAuthUid) {
          tx.delete(doc(db, 'classAccess', `${cls.id}_${studentAuthUid}`));
        }
        for (const pid of parentIds) {
          tx.delete(doc(db, 'classAccess', `${cls.id}_${pid}`));
        }

        // Decrement ONLY course enrollment counter; do NOT auto-deactivate student or decrement unique active students
        if (settingsSnap.exists() && cls.courseId) {
          const sData = settingsSnap.data() as CentreSettings;
          const courseCounts: Record<string, number> = { ...(sData.courseEnrolledCounts ?? {}) };
          courseCounts[cls.courseId] = Math.max(0, Number(courseCounts[cls.courseId] ?? 1) - 1);
          tx.update(settingsRef, {
            courseEnrolledCounts: courseCounts,
            updatedAt: serverTimestamp(),
          });
        }
      });
      setConfirmWithdrawId(null);
      await logAction('student_withdrawn', 'enrollments', enr.id, `${enr.studentName} withdrawn from ${cls.name}`);
      showToast(`Withdrew ${enr.studentName} from ${cls.name} (history preserved).`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Withdrawal failed.');
    }
  };

  const handleTransferStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const { studentId, fromClassId, toClassId } = transferForm;
    if (!studentId || !fromClassId || !toClassId || fromClassId === toClassId) return;
    const stu = allSelectableStudents.find((s) => s.id === studentId);
    const fromRef = doc(db, 'classes', fromClassId);
    const toRef = doc(db, 'classes', toClassId);
    const oldEnrRef = doc(db, 'enrollments', `${fromClassId}_${studentId}`);
    const newEnrRef = doc(db, 'enrollments', `${toClassId}_${studentId}`);
    const settingsRef = doc(db, 'settings', 'public');
    try {
      const parentLinksSnap = await getDocs(
        query(collection(db, 'parentStudentLinks'), where('studentId', '==', studentId)),
      );
      const parentIds = parentLinksSnap.docs.map((d) => (d.data() as ParentStudentLink).parentId);
      const linkedStuRec = studentRecords.find((r) => r.studentId === studentId);
      const studentAuthUid = linkedStuRec?.accountUid || (profiles.some((p) => p.uid === studentId) ? studentId : '');

      await runTransaction(db, async (tx) => {
        const [fromSnap, toSnap, oldEnrSnap, newEnrSnap, settingsSnap] = await Promise.all([
          tx.get(fromRef),
          tx.get(toRef),
          tx.get(oldEnrRef),
          tx.get(newEnrRef),
          tx.get(settingsRef),
        ]);
        if (!fromSnap.exists() || !toSnap.exists()) throw new Error('Source or target batch not found.');
        if (!oldEnrSnap.exists() || (oldEnrSnap.data() as EnrollmentRecord).status !== 'active') {
          throw new Error('Student is not actively enrolled in the source batch.');
        }
        if (newEnrSnap.exists() && (newEnrSnap.data() as EnrollmentRecord).status === 'active') {
          throw new Error('Student is already actively enrolled in the target batch.');
        }
        const fromData = fromSnap.data() as ClassBatch;
        const toData = toSnap.data() as ClassBatch;
        if (!toData.isActive || toData.isArchived) throw new Error('Target batch is inactive or archived.');
        const capCheck = checkCapacityAllowsEnrollment({
          batchCapacity: Math.max(0, Number(toData.maxStudents ?? 0)),
          batchEnrolled: Math.max(0, Number(toData.enrolledCount ?? 0)),
        });
        if (!capCheck.allowed) throw new Error(capCheck.reason || 'Target batch is full.');

        // Preserve old enrollment history as withdrawn
        tx.update(oldEnrRef, { status: 'withdrawn' });

        if (newEnrSnap.exists()) {
          tx.update(newEnrRef, {
            className: toData.name,
            courseId: toData.courseId,
            teacherId: toData.teacherId,
            status: 'active',
          });
        } else {
          tx.set(newEnrRef, {
            classId: toClassId,
            className: toData.name,
            courseId: toData.courseId,
            studentId,
            studentName: stu?.name || (oldEnrSnap.data() as EnrollmentRecord).studentName,
            teacherId: toData.teacherId,
            status: 'active',
            createdAt: serverTimestamp(),
          });
        }

        tx.update(fromRef, { enrolledCount: Math.max(0, Number(fromData.enrolledCount ?? 1) - 1) });
        tx.update(toRef, { enrolledCount: Math.max(0, Number(toData.enrolledCount ?? 0)) + 1 });

        if (studentAuthUid) {
          tx.delete(doc(db, 'classAccess', `${fromClassId}_${studentAuthUid}`));
          tx.set(doc(db, 'classAccess', `${toClassId}_${studentAuthUid}`), {
            classId: toClassId,
            uid: studentAuthUid,
            studentId,
            accessType: 'student',
            updatedAt: serverTimestamp(),
          });
        }
        for (const pid of parentIds) {
          tx.delete(doc(db, 'classAccess', `${fromClassId}_${pid}`));
          tx.set(doc(db, 'classAccess', `${toClassId}_${pid}`), {
            classId: toClassId,
            uid: pid,
            studentId,
            accessType: 'parent',
            updatedAt: serverTimestamp(),
          });
        }

        // Update ONLY courseEnrolledCounts (unique student count & level count remain unchanged on batch transfer)
        if (settingsSnap.exists() && fromData.courseId !== toData.courseId) {
          const sData = settingsSnap.data() as CentreSettings;
          const courseCounts: Record<string, number> = { ...(sData.courseEnrolledCounts ?? {}) };
          if (fromData.courseId) courseCounts[fromData.courseId] = Math.max(0, Number(courseCounts[fromData.courseId] ?? 1) - 1);
          if (toData.courseId) courseCounts[toData.courseId] = Math.max(0, Number(courseCounts[toData.courseId] ?? 0)) + 1;
          tx.update(settingsRef, {
            courseEnrolledCounts: courseCounts,
            updatedAt: serverTimestamp(),
          });
        }
      });
      await logAction('student_transferred', 'enrollments', `${toClassId}_${studentId}`, `${fromClassId} -> ${toClassId}`);
      setTransferForm({ studentId: '', fromClassId: '', toClassId: '' });
      showToast('Student transferred between batches atomically.');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Transfer failed.');
    }
  };

  const handleLinkParent = async (e: React.FormEvent) => {
    e.preventDefault();
    const parent = parents.find((p) => p.uid === linkForm.parentId);
    const stu = allSelectableStudents.find((s) => s.id === linkForm.studentId);
    if (!parent || !stu) return;
    const id = `${parent.uid}_${stu.id}`;
    try {
      const enrSnap = await getDocs(
        query(collection(db, 'enrollments'), where('studentId', '==', stu.id)),
      );
      const activeClassIds = enrSnap.docs
        .map((d) => d.data() as EnrollmentRecord)
        .filter((e) => e.status === 'active')
        .map((e) => e.classId);

      await runTransaction(db, async (tx) => {
        tx.set(doc(db, 'parentStudentLinks', id), {
          parentId: parent.uid,
          parentName: parent.displayName,
          studentId: stu.id,
          studentName: stu.name,
          relationship: linkForm.relationship.trim() || 'Parent',
          createdAt: serverTimestamp(),
        });
        for (const classId of activeClassIds) {
          tx.set(doc(db, 'classAccess', `${classId}_${parent.uid}`), {
            classId,
            uid: parent.uid,
            studentId: stu.id,
            accessType: 'parent',
            updatedAt: serverTimestamp(),
          });
        }
      });
      await logAction('parent_linked', 'parentStudentLinks', id, `${parent.displayName} linked to ${stu.name} (${activeClassIds.length} class access grant(s))`);
      setLinkForm({ parentId: '', studentId: '', relationship: 'Parent' });
      showToast(`Linked ${parent.displayName} with ${stu.name}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not link parent account.');
    }
  };

  const handleCreateFeeAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = allSelectableStudents.find((s) => s.id === feeForm.studentId);
    if (!stu) return;
    const rawFee = feeForm.totalFee.trim();
    const total = rawFee === '' ? 0 : Number(rawFee);
    if (!feeForm.isFreeCourse && (!Number.isFinite(total) || total <= 0)) {
      showToast('Enter a fee amount greater than 0, or explicitly mark this course as Free.');
      return;
    }
    const finalTotal = feeForm.isFreeCourse ? 0 : Math.round(total * 100) / 100;
    const balances = computeFeeAccountBalances({
      totalFee: finalTotal,
      paidAmount: 0,
      waivedAmount: 0,
      isFreeCourse: feeForm.isFreeCourse,
    });
    const ref = await addDoc(collection(db, 'feeAccounts'), {
      studentId: stu.id,
      studentName: stu.name,
      courseTitle: feeForm.courseTitle.trim(),
      academicYear: settings.academicYear,
      totalFee: balances.totalFee,
      paidAmount: balances.paidAmount,
      waivedAmount: 0,
      dueAmount: balances.dueAmount,
      isFreeCourse: Boolean(feeForm.isFreeCourse),
      ...(feeForm.nextDueDate ? { nextDueDate: feeForm.nextDueDate } : {}),
      status: balances.status,
      updatedAt: serverTimestamp(),
    });
    await logAction('fee_account_created', 'feeAccounts', ref.id, `${stu.name} · ${feeForm.isFreeCourse ? 'FREE' : formatINR(finalTotal)}`);
    setFeeForm({ studentId: '', courseTitle: '', totalFee: '', isFreeCourse: false, nextDueDate: '' });
    showToast(feeForm.isFreeCourse ? 'Free course fee ledger created.' : 'Student fee account created.');
    await loadAll();
  };

  const handleApplyFeeWaiver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !waiverForm.feeAccountId) return;
    const waiverDelta = Number(waiverForm.amount);
    const reason = waiverForm.reason.trim();
    if (!Number.isFinite(waiverDelta) || waiverDelta <= 0) {
      showToast('Enter a valid positive waiver amount.');
      return;
    }
    if (reason.length < 3) {
      showToast('A waiver reason is required for audit records.');
      return;
    }
    const feeRef = doc(db, 'feeAccounts', waiverForm.feeAccountId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(feeRef);
        if (!snap.exists()) throw new Error('Fee ledger not found.');
        const account = snap.data() as FeeAccountRecord;
        const maxWaivable = Math.max(0, Number(account.dueAmount ?? 0));
        if (waiverDelta > maxWaivable) {
          throw new Error(`Waiver cannot exceed remaining due balance (${formatINR(maxWaivable)}).`);
        }
        const nextBalances = computeFeeAccountBalances({
          totalFee: account.totalFee,
          paidAmount: account.paidAmount,
          waivedAmount: Number(account.waivedAmount ?? 0) + waiverDelta,
          isFreeCourse: account.isFreeCourse,
        });
        tx.update(feeRef, {
          waivedAmount: nextBalances.waivedAmount,
          dueAmount: nextBalances.dueAmount,
          status: nextBalances.status,
          waiverReason: reason.slice(0, 400),
          waivedBy: user.uid,
          waivedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await logAction('fee_waived', 'feeAccounts', waiverForm.feeAccountId, `${formatINR(waiverDelta)} waived · ${reason}`);
      setWaiverForm({ feeAccountId: '', amount: '', reason: '' });
      showToast('Fee waiver applied and recorded.');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not apply fee waiver.');
    }
  };

  const handleVerifyPayment = async (
    payment: FeePaymentRecord,
    action: 'verified' | 'rejected' | 'failed' | 'refunded' | 'waived',
  ) => {
    const payRef = doc(db, 'payments', payment.id);
    const feeRef = payment.feeAccountId ? doc(db, 'feeAccounts', payment.feeAccountId) : null;
    try {
      await runTransaction(db, async (tx) => {
        const paySnap = await tx.get(payRef);
        if (!paySnap.exists()) throw new Error('Payment record not found.');
        const currentPay = paySnap.data() as FeePaymentRecord;
        if (action === 'verified' && currentPay.status !== 'pending_verification') {
          throw new Error('Only pending payments can be verified (prevents double-crediting).');
        }
        if (action === 'waived' && currentPay.status !== 'pending_verification') {
          throw new Error('Only pending payments can be marked waived.');
        }
        if (action === 'refunded' && currentPay.status !== 'verified') {
          throw new Error('Only verified payments can be refunded.');
        }

        const feeSnap = feeRef ? await tx.get(feeRef) : null;
        if (feeSnap?.exists()) {
          const account = feeSnap.data() as FeeAccountRecord;
          if (currentPay.studentId !== account.studentId) {
            throw new Error('Payment student does not match fee ledger owner.');
          }
        }

        // Payment waiver keeps original submitted amount intact & does NOT alter feeAccount.dueAmount.
        // Use the dedicated "Apply Fee Waiver" panel to waive institutional fee obligations.
        tx.update(payRef, {
          status: action,
          updatedAt: serverTimestamp(),
        });

        if (feeRef && feeSnap?.exists() && (action === 'verified' || action === 'refunded')) {
          const account = feeSnap.data() as FeeAccountRecord;
          const nextPaid =
            action === 'verified'
              ? Math.max(0, Number(account.paidAmount ?? 0)) + Math.max(0, Number(currentPay.amount ?? 0))
              : Math.max(0, Number(account.paidAmount ?? 0) - Math.max(0, Number(currentPay.amount ?? 0)));
          const nextBalances = computeFeeAccountBalances({
            totalFee: account.totalFee,
            paidAmount: nextPaid,
            waivedAmount: account.waivedAmount,
            isFreeCourse: account.isFreeCourse,
          });
          tx.update(feeRef, {
            paidAmount: nextBalances.paidAmount,
            dueAmount: nextBalances.dueAmount,
            status: nextBalances.status,
            updatedAt: serverTimestamp(),
          });
        }
      });

      if (action === 'verified') {
        await addDoc(collection(db, 'notifications'), {
          recipientId: payment.studentId,
          title: 'Fee payment verified',
          message: `Receipt ${payment.receiptNumber} for ${formatINR(payment.amount)} has been verified.`,
          category: 'fee',
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }

      await logAction(`payment_${action}`, 'payments', payment.id, `${payment.receiptNumber} · ${formatINR(payment.amount)}`);
      showToast(action === 'waived' ? 'Payment submission marked waived (fee balance unchanged — use Fee Waiver panel to adjust due amount).' : `Payment marked ${action}.`);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update payment status.');
    }
  };

  const handlePreviewReconciliation = () => {
    const result = reconcileCounters({
      studentRecords,
      classes,
      enrollments,
      waitingList,
      storedSettings: settings,
    });
    setReconciliation(result);
    setConfirmRepair(false);
    showToast(
      result.discrepancies.length === 0
        ? 'All counters match source records.'
        : `Found ${result.discrepancies.length} counter discrepancy(ies). Review before repairing.`,
    );
  };

  const handleApplyCounterRepair = async () => {
    if (!reconciliation) return;
    try {
      await runTransaction(db, async (tx) => {
        const settingsRef = doc(db, 'settings', 'public');
        const classIds = classes.map((c) => c.id);
        const classRefs = classIds.map((id) => doc(db, 'classes', id));
        const [settingsSnap, ...classSnaps] = await Promise.all([
          tx.get(settingsRef),
          ...classRefs.map((r) => tx.get(r)),
        ]);
        if (settingsSnap.exists()) {
          tx.update(settingsRef, {
            enrolledCount: reconciliation.actualTotalActiveStudents,
            levelEnrolledCounts: reconciliation.actualLevelActiveStudents,
            courseEnrolledCounts: reconciliation.actualCourseActiveEnrollments,
            waitingListCount: reconciliation.actualWaitingListCount,
            updatedAt: serverTimestamp(),
          });
        }
        for (let i = 0; i < classSnaps.length; i += 1) {
          if (!classSnaps[i].exists()) continue;
          const actual = reconciliation.actualBatchCounts[classIds[i]] ?? 0;
          tx.update(classRefs[i], { enrolledCount: actual });
        }
      });
      await logAction('counters_reconciled', 'settings', 'public', `Repaired ${reconciliation.discrepancies.length} discrepancy(ies)`);
      setReconciliation(null);
      setConfirmRepair(false);
      showToast('Counters reconciled cleanly from source records.');
      await Promise.all([loadAll(), refreshSettings()]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Counter repair failed.');
    }
  };

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const teacher = teachers.find((t) => t.uid === rateForm.teacherId);
    if (!teacher) return;
    await setDoc(doc(db, 'teacherRates', teacher.uid), {
      teacherId: teacher.uid,
      teacherName: teacher.displayName,
      rateType: rateForm.rateType,
      rateAmount: Number(rateForm.rateAmount),
      effectiveFrom: new Date().toISOString().slice(0, 10),
      updatedAt: serverTimestamp(),
    });
    await logAction('teacher_rate_updated', 'teacherRates', teacher.uid, `${rateForm.rateType} · ${formatINR(rateForm.rateAmount)}`);
    showToast(`Updated compensation rate for ${teacher.displayName}.`);
    await loadAll();
  };

  const handleSessionStatus = async (s: TeachingSessionRecord, status: 'approved' | 'paid') => {
    await updateDoc(doc(db, 'teachingSessions', s.id), { status });
    await logAction(`session_${status}`, 'teachingSessions', s.id, `${s.teacherName} · ${formatINR(s.computedAmount)}`);
    showToast(`Session marked ${status}.`);
    await loadAll();
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminForm.uid.trim() || !adminForm.email.trim()) return;
    await setDoc(doc(db, 'admins', adminForm.uid.trim()), {
      uid: adminForm.uid.trim(),
      email: adminForm.email.trim(),
      displayName: adminForm.displayName.trim() || 'Administrator',
      title: adminForm.title.trim() || 'Administrator',
      permissions: ['manage_users', 'manage_academics', 'manage_fees'],
      createdAt: serverTimestamp(),
    });
    await logAction('admin_added', 'admins', adminForm.uid.trim(), adminForm.email.trim());
    setAdminForm({ uid: '', email: '', displayName: '', title: 'Academic Coordinator' });
    showToast('Sub-administrator granted access.');
    await loadAll();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolved = resolveAdmissionStatus(settingsForm);
    const settingsRef = doc(db, 'settings', 'public');
    const patch = {
      admissionStatus: resolved,
      admissionsOpen: resolved === 'open',
      classesRunning: Boolean(settingsForm.classesRunning),
      statusLabel: settingsForm.statusLabel.trim() || getAdmissionBadgeMeta(resolved, Boolean(settingsForm.waitingListEnabled)).label,
      statusMessage: settingsForm.statusMessage.trim(),
      academicYear: settingsForm.academicYear.trim() || DEFAULT_CENTRE_SETTINGS.academicYear,
      phone: settingsForm.phone.trim(),
      email: settingsForm.email.trim(),
      address: settingsForm.address.trim(),
      hours: settingsForm.hours.trim(),
      ...(user?.uid ? { updatedBy: user.uid } : {}),
      ...(user?.email ? { updatedByEmail: user.email } : {}),
      updatedAt: serverTimestamp(),
    };
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(settingsRef);
        if (snap.exists()) {
          tx.update(settingsRef, patch);
        } else {
          tx.set(settingsRef, { ...DEFAULT_CENTRE_SETTINGS, ...patch });
        }
      });
      await refreshSettings();
      await logAction('settings_updated', 'settings', 'public', `admissionStatus=${resolved}`);
      showToast('Centre operational status saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save centre settings.');
    }
  };

  const financeChartData = [
    { name: 'Collected', value: totalCollected },
    { name: 'Outstanding', value: totalOutstanding },
    { name: 'Faculty Pay', value: totalTeacherPay },
  ];

  return (
    <PortalShell
      portalTitle="Head Administration"
      roleLabel="Tuition Center Head"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerAction={
        <span className="text-xs text-slate-500 hidden sm:inline">
          {getAdmissionBadgeMeta(resolveAdmissionStatus(settings), Boolean(settings.waitingListEnabled)).label} · {settings.academicYear}
        </span>
      }
    >
      {toast && (
        <div className="mb-5 px-4 py-2.5 text-sm text-[#0B1F3A] bg-[#F8F0DC] border border-[#C8A24A]/50 rounded-lg">
          {toast}
        </div>
      )}

      {loading && activeTab !== 'ai' ? (
        <p className="text-sm text-slate-500">Loading centre records...</p>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {[
                  { label: 'Registered Students', value: students.length },
                  { label: 'Faculty Mentors', value: teachers.length },
                  { label: 'Pending Approvals', value: pendingUsers.length },
                  { label: 'New Enquiries', value: newEnquiries.length },
                  { label: 'Active Courses', value: courses.length },
                  { label: 'Fees Collected', value: formatINR(totalCollected) },
                  { label: 'Outstanding Fees', value: formatINR(totalOutstanding) },
                  { label: 'Teacher Compensation', value: formatINR(totalTeacherPay) },
                ].map((stat) => (
                  <div key={stat.label} className="bg-white border border-slate-200 rounded-xl p-5">
                    <p className="text-xs text-slate-500">{stat.label}</p>
                    <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-4">
                    Financial Snapshot (INR)
                  </h2>
                  <div className="h-64">
                    <Suspense fallback={<div className="h-full flex items-center justify-center text-xs text-slate-500">Loading chart...</div>}>
                      <LazyBarChart data={financeChartData} fill="#0B1F3A" valueLabel={formatINR} />
                    </Suspense>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-4">
                    Recent Administrative Activity
                  </h2>
                  {auditLogs.length === 0 ? (
                    <p className="text-sm text-slate-500">Actions taken in this portal will appear here.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-sm">
                      {auditLogs.slice(0, 6).map((log) => (
                        <li key={log.id} className="py-3">
                          <p className="font-medium text-slate-800">{log.action.replace(/_/g, ' ')}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{log.details}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'admissions' && (
            <HeadAdmissionsTab
              settings={settings}
              enquiries={enquiries}
              applications={applications}
              waitingList={waitingList}
              classes={classes}
              actorUid={user?.uid}
              actorEmail={user?.email || undefined}
              onRefresh={loadAll}
              onSettingsSaved={refreshSettings}
              onToast={showToast}
              logAction={logAction}
              onOpenAnnouncements={() => {
                setAnnouncementPrefillTrigger((n) => n + 1);
                setActiveTab('announcements');
              }}
            />
          )}

          {activeTab === 'announcements' && (
            <HeadAnnouncementsTab
              enquiries={enquiries}
              onToast={showToast}
              prefillTrigger={announcementPrefillTrigger}
            />
          )}

          {activeTab === 'studentRecords' && (
            <HeadStudentRecordsTab
              studentRecords={studentRecords}
              actorUid={user?.uid}
              onRefresh={loadAll}
              onToast={showToast}
              logAction={logAction}
            />
          )}

          {activeTab === 'publicTeachers' && (
            <HeadPublicTeachersTab
              teacherProfiles={publicTeachers}
              onRefresh={loadAll}
              onToast={showToast}
              logAction={logAction}
            />
          )}

          {activeTab === 'users' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">
                  Registrations & Member Accounts
                </h2>
                <span className="text-xs text-slate-500 font-mono tabular-nums">{profiles.length} total</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Member</th>
                      <th className="py-3 px-5">Requested / Role</th>
                      <th className="py-3 px-5">Status</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {profiles.map((p) => (
                      <tr key={p.uid}>
                        <td className="py-3.5 px-5">
                          <p className="font-medium text-[#0B1F3A]">{p.displayName}</p>
                          <p className="text-xs text-slate-500">{p.email}</p>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5">{p.uid}</p>
                        </td>
                        <td className="py-3.5 px-5 capitalize text-slate-700">
                          {p.role} {p.role === 'pending' ? `(req: ${p.requestedRole})` : ''}
                        </td>
                        <td className="py-3.5 px-5 capitalize font-medium text-slate-700">{p.status}</td>
                        <td className="py-3.5 px-5 text-right">
                          {p.role !== 'head' && (
                            <div className="inline-flex items-center gap-2">
                              {p.status !== 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateUserStatus(p, 'approved')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" /> Approve
                                </button>
                              )}
                              {p.status === 'pending' && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateUserStatus(p, 'rejected')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-red-600 text-white rounded-md hover:bg-red-700 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" /> Reject
                                </button>
                              )}
                              {p.status === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateUserStatus(p, 'suspended')}
                                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                                >
                                  Suspend
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'enquiries' && (() => {
            const q = enquirySearch.trim().toLowerCase();
            const filteredEnquiries = enquiries.filter((e) => {
              if (enquiryFilter !== 'all' && e.status !== enquiryFilter) return false;
              if (!q) return true;
              return (
                e.fullName.toLowerCase().includes(q) ||
                (e.email || '').toLowerCase().includes(q) ||
                e.phone.toLowerCase().includes(q) ||
                e.subject.toLowerCase().includes(q) ||
                (e.enquiryCode || '').toLowerCase().includes(q)
              );
            });
            return (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Public Website Enquiries</h2>
                    <p className="text-xs text-slate-500 mt-0.5">{filteredEnquiries.length} of {enquiries.length} shown</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="search"
                      placeholder="Search name, phone, subject..."
                      value={enquirySearch}
                      onChange={(ev) => setEnquirySearch(ev.target.value)}
                      className="text-xs border border-slate-300 rounded-lg px-3 py-1.5"
                    />
                    <select
                      value={enquiryFilter}
                      onChange={(ev) => setEnquiryFilter(ev.target.value as 'all' | EnquiryRecord['status'])}
                      className="text-xs border border-slate-300 rounded-lg px-3 py-1.5 bg-white"
                    >
                      <option value="all">All Statuses</option>
                      <option value="new">New</option>
                      <option value="contacted">Contacted</option>
                      <option value="follow_up">Follow Up</option>
                      <option value="converted">Converted</option>
                      <option value="closed">Closed</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleExportEnquiriesCsv(filteredEnquiries)}
                      disabled={filteredEnquiries.length === 0}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      Export CSV
                    </button>
                  </div>
                </div>
                {filteredEnquiries.length === 0 ? (
                  <p className="p-8 text-sm text-slate-500">No enquiries match the current filter.</p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {filteredEnquiries.map((e) => (
                      <div key={e.id} className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4">
                        <div className="space-y-1">
                          <p className="font-medium text-[#0B1F3A]">
                            {e.fullName}
                            {e.enquiryCode && <span className="ml-2 font-mono text-[11px] text-[#8A6A1E]">{e.enquiryCode}</span>}
                            <span className="text-xs font-normal text-slate-500 ml-2">
                              {LEVEL_LABELS[e.educationLevel]} · {e.subject}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">{e.email || 'No email'} · {e.phone}</p>
                          <p className="text-sm text-slate-700 pt-1 max-w-2xl">{e.message}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            value={e.status}
                            onChange={(ev) =>
                              void handleEnquiryStatus(e, ev.target.value as EnquiryRecord['status'])
                            }
                            className="text-xs border border-slate-300 rounded-lg px-3 py-1.5 bg-white"
                          >
                            <option value="new">New</option>
                            <option value="contacted">Contacted</option>
                            <option value="follow_up">Follow Up</option>
                            <option value="converted">Converted</option>
                            <option value="closed">Closed</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {activeTab === 'academics' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Create Course</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Historically offered programs – Subject to reopening. Sync adds only missing standard courses without overwriting existing records.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSeedCatalogCourses()}
                    className="px-4 py-2 text-xs font-medium border border-[#C8A24A] text-[#0B1F3A] rounded-lg hover:bg-[#F8F0DC] cursor-pointer"
                  >
                    Sync Standard 7-Course Catalog
                  </button>
                </div>
                <form onSubmit={(e) => void handleCreateCourse(e)} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <input required placeholder="Course Code (e.g. SG-KG-01)" value={courseForm.code} onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input required placeholder="Course Title" value={courseForm.title} onChange={(e) => setCourseForm({ ...courseForm, title: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <select value={courseForm.level} onChange={(e) => setCourseForm({ ...courseForm, level: e.target.value as EducationLevel })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    {EDUCATION_LEVEL_ORDER.map((lvl) => (
                      <option key={lvl} value={lvl}>{LEVEL_LABELS[lvl]}</option>
                    ))}
                  </select>
                  <input placeholder="Subjects (comma separated)" value={courseForm.subjects} onChange={(e) => setCourseForm({ ...courseForm, subjects: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input type="number" min={0} placeholder="Monthly Fee (0 = Upon enquiry)" value={courseForm.monthlyFee} onChange={(e) => setCourseForm({ ...courseForm, monthlyFee: Number(e.target.value) })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input placeholder="Duration (e.g. Subject to reopening)" value={courseForm.duration} onChange={(e) => setCourseForm({ ...courseForm, duration: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input required placeholder="Brief summary" value={courseForm.summary} onChange={(e) => setCourseForm({ ...courseForm, summary: e.target.value })} className="md:col-span-2 text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <button type="submit" className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                    <Plus className="w-4 h-4" /> Add Course
                  </button>
                </form>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={(e) => void handleCreateClass(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-2">Create Class / Batch</h2>
                  <div className="grid grid-cols-2 gap-3">
                    <input required placeholder="Batch Name *" value={classForm.name} onChange={(e) => setClassForm({ ...classForm, name: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                    <input placeholder="Section (optional)" value={classForm.sectionName} onChange={(e) => setClassForm({ ...classForm, sectionName: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <select required value={classForm.courseId} onChange={(e) => setClassForm({ ...classForm, courseId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Course</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                  <input required placeholder="Primary Subject" value={classForm.subject} onChange={(e) => setClassForm({ ...classForm, subject: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <select value={classForm.teacherId} onChange={(e) => setClassForm({ ...classForm, teacherId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Assign Teacher (optional)</option>
                    {teachers.map((t) => <option key={t.uid} value={t.uid}>{t.displayName}</option>)}
                  </select>
                  <div className="grid grid-cols-2 gap-3">
                    <select value={classForm.mode} onChange={(e) => setClassForm({ ...classForm, mode: e.target.value as 'individual' | 'group' })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="group">Group Batch</option>
                      <option value="individual">Individual (1:1)</option>
                    </select>
                    <input type="number" min={0} placeholder="Capacity (0 = unset)" value={classForm.maxStudents} onChange={(e) => setClassForm({ ...classForm, maxStudents: Number(e.target.value) })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input placeholder="Schedule (optional)" value={classForm.scheduleText} onChange={(e) => setClassForm({ ...classForm, scheduleText: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                    <input placeholder="Room / Mode (optional)" value={classForm.room} onChange={(e) => setClassForm({ ...classForm, room: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <button type="submit" className="w-full py-2.5 text-sm font-medium bg-[#1D4ED8] text-white rounded-lg cursor-pointer">
                    Create Batch
                  </button>
                </form>

                <div className="space-y-6">
                  <form onSubmit={(e) => void handleEnrollStudent(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                    <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Enroll Student in Batch</h2>
                    <select required value={enrollForm.classId} onChange={(e) => setEnrollForm({ ...enrollForm, classId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="">Select Class Batch</option>
                      {classes.filter((c) => !c.isArchived).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.sectionName ? `(${c.sectionName})` : ''} [{c.enrolledCount ?? 0}/{c.maxStudents || '∞'}]
                        </option>
                      ))}
                    </select>
                    <select required value={enrollForm.studentId} onChange={(e) => setEnrollForm({ ...enrollForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="">Select Student (Portal or Offline)</option>
                      {allSelectableStudents.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                    <button type="submit" className="w-full py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                      Enroll Student
                    </button>
                  </form>

                  <form onSubmit={(e) => void handleTransferStudent(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                    <h2 className="font-display text-base font-semibold text-[#0B1F3A] flex items-center gap-2">
                      <ArrowRightLeft className="w-4 h-4 text-[#1D4ED8]" /> Transfer Student Between Batches
                    </h2>
                    <select required value={transferForm.studentId} onChange={(e) => setTransferForm({ ...transferForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="">Select Student</option>
                      {allSelectableStudents.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                    <div className="grid grid-cols-2 gap-3">
                      <select required value={transferForm.fromClassId} onChange={(e) => setTransferForm({ ...transferForm, fromClassId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                        <option value="">From Batch</option>
                        {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <select required value={transferForm.toClassId} onChange={(e) => setTransferForm({ ...transferForm, toClassId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                        <option value="">To Batch</option>
                        {classes.filter((c) => !c.isArchived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <button type="submit" className="w-full py-2 text-xs font-medium border border-[#0B1F3A] text-[#0B1F3A] rounded-lg hover:bg-slate-50 cursor-pointer">
                      Transfer Atomically
                    </button>
                  </form>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-200">
                  <h3 className="font-display text-base font-semibold text-[#0B1F3A]">Batches &amp; Rosters ({classes.length})</h3>
                </div>
                <div className="divide-y divide-slate-200">
                  {classes.length === 0 ? (
                    <p className="p-6 text-sm text-slate-500">No batches created yet.</p>
                  ) : (
                    classes.map((c) => {
                      const roster = enrollments.filter((e) => e.classId === c.id && e.status === 'active');
                      return (
                        <div key={c.id} className="p-5 flex flex-wrap items-start justify-between gap-4 text-sm">
                          <div className="space-y-1">
                            <p className="font-medium text-[#0B1F3A]">
                              {c.name} {c.sectionName ? `· ${c.sectionName}` : ''}
                              {c.isArchived && <span className="ml-2 text-xs text-amber-800">(Archived)</span>}
                            </p>
                            <p className="text-xs text-slate-500">
                              {LEVEL_LABELS[c.level]} · {c.subject} · {c.teacherName} · {roster.length} enrolled / {c.maxStudents || '∞'} cap
                              {c.scheduleText ? ` · ${c.scheduleText}` : ''}
                            </p>
                            {roster.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {roster.map((r) => (
                                  <span key={r.id} className="inline-flex items-center gap-1.5 text-xs bg-slate-100 border border-slate-200 rounded px-2 py-0.5 text-slate-700">
                                    <span>{r.studentName}</span>
                                    {confirmWithdrawId === r.id ? (
                                      <>
                                        <button type="button" onClick={() => void handleWithdrawEnrollment(r, c)} className="text-red-700 font-semibold hover:underline cursor-pointer">Confirm</button>
                                        <button type="button" onClick={() => setConfirmWithdrawId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                                      </>
                                    ) : (
                                      <button type="button" onClick={() => setConfirmWithdrawId(r.id)} className="text-slate-400 hover:text-red-600 cursor-pointer" title={`Withdraw ${r.studentName}`}>
                                        ×
                                      </button>
                                    )}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleToggleArchiveBatch(c)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" /> {c.isArchived ? 'Reopen Batch' : 'Archive Batch'}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'linking' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Link Parent to Child Account</h2>
              <p className="text-sm text-slate-600">
                Parents can strictly view attendance, marks, assignments, and fee ledgers only for children explicitly linked here.
              </p>
              <form onSubmit={(e) => void handleLinkParent(e)} className="space-y-4 pt-2">
                <select required value={linkForm.parentId} onChange={(e) => setLinkForm({ ...linkForm, parentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                  <option value="">Select Parent Account</option>
                  {parents.map((p) => <option key={p.uid} value={p.uid}>{p.displayName} ({p.email})</option>)}
                </select>
                <select required value={linkForm.studentId} onChange={(e) => setLinkForm({ ...linkForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                  <option value="">Select Student (Portal or Offline STU-...)</option>
                  {allSelectableStudents.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
                <input placeholder="Relationship (e.g. Father, Mother, Guardian)" value={linkForm.relationship} onChange={(e) => setLinkForm({ ...linkForm, relationship: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5" />
                <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                  Authorize Parent-Child Link
                </button>
              </form>
            </div>
          )}

          {activeTab === 'fees' && (
            <div className="space-y-6">
              <form onSubmit={(e) => void handleCreateFeeAccount(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Create Fee Account</h2>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Student</label>
                    <select required value={feeForm.studentId} onChange={(e) => setFeeForm({ ...feeForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="">Choose student (Portal or Offline)</option>
                      {allSelectableStudents.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Course / Term</label>
                    <input required value={feeForm.courseTitle} onChange={(e) => setFeeForm({ ...feeForm, courseTitle: e.target.value })} placeholder="Term or Course Title" className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Total Fee (INR)</label>
                    <input type="number" min={1} step="0.01" disabled={feeForm.isFreeCourse} required={!feeForm.isFreeCourse} placeholder="Enter amount" value={feeForm.isFreeCourse ? '' : feeForm.totalFee} onChange={(e) => setFeeForm({ ...feeForm, totalFee: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 disabled:bg-slate-100" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Next Due Date</label>
                    <input type="date" value={feeForm.nextDueDate} onChange={(e) => setFeeForm({ ...feeForm, nextDueDate: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                    Create Ledger
                  </button>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={feeForm.isFreeCourse} onChange={(e) => setFeeForm({ ...feeForm, isFreeCourse: e.target.checked, totalFee: e.target.checked ? '' : feeForm.totalFee })} />
                  <span>Explicitly mark as Free Course (no tuition fee due — status: <strong>free</strong>)</span>
                </label>
              </form>

              <form onSubmit={(e) => void handleApplyFeeWaiver(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#0B1F3A]">Apply Institutional Fee Waiver</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Adjusts fee ledger waived amount and remaining due balance with a required audit reason. Separate from payment status waivers.</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                  <select required value={waiverForm.feeAccountId} onChange={(e) => setWaiverForm({ ...waiverForm, feeAccountId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Fee Ledger</option>
                    {feeAccounts.filter((fa) => fa.dueAmount > 0).map((fa) => (
                      <option key={fa.id} value={fa.id}>{fa.studentName} · {fa.courseTitle} (Due {formatINR(fa.dueAmount)})</option>
                    ))}
                  </select>
                  <input type="number" min={1} step="0.01" required placeholder="Waiver Amount (INR)" value={waiverForm.amount} onChange={(e) => setWaiverForm({ ...waiverForm, amount: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input required minLength={3} placeholder="Reason (required for audit log)" value={waiverForm.reason} onChange={(e) => setWaiverForm({ ...waiverForm, reason: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <button type="submit" className="px-4 py-2 text-sm font-medium border border-[#0B1F3A] text-[#0B1F3A] rounded-lg hover:bg-slate-50 cursor-pointer">
                    Apply Fee Waiver
                  </button>
                </div>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-200">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Submitted Payments & Offline Verification</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-5">Receipt</th>
                        <th className="py-3 px-5">Student</th>
                        <th className="py-3 px-5">Method / Ref</th>
                        <th className="py-3 px-5 text-right">Amount</th>
                        <th className="py-3 px-5">Status</th>
                        <th className="py-3 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {payments.length === 0 ? (
                        <tr><td colSpan={6} className="py-6 px-5 text-slate-500">No payments recorded yet.</td></tr>
                      ) : (
                        payments.map((pay) => (
                          <tr key={pay.id}>
                            <td className="py-3 px-5 font-mono text-xs">{pay.receiptNumber}</td>
                            <td className="py-3 px-5">{pay.studentName}</td>
                            <td className="py-3 px-5 text-xs text-slate-600 capitalize">
                              {pay.method.replace('_', ' ')} · <span className="font-mono">{pay.referenceId}</span>
                            </td>
                            <td className="py-3 px-5 text-right font-mono tabular-nums">{formatINR(pay.amount)}</td>
                            <td className="py-3 px-5 text-xs capitalize">{pay.status.replace('_', ' ')}</td>
                            <td className="py-3 px-5 text-right space-x-2 whitespace-nowrap">
                              {pay.status === 'pending_verification' && (
                                <>
                                  <button type="button" onClick={() => void handleVerifyPayment(pay, 'verified')} className="px-2 py-1 text-xs bg-emerald-700 text-white rounded cursor-pointer">Verify</button>
                                  <button type="button" onClick={() => void handleVerifyPayment(pay, 'waived')} className="px-2 py-1 text-xs bg-slate-600 text-white rounded cursor-pointer">Waive</button>
                                  <button type="button" onClick={() => void handleVerifyPayment(pay, 'failed')} className="px-2 py-1 text-xs bg-amber-600 text-white rounded cursor-pointer">Failed</button>
                                  <button type="button" onClick={() => void handleVerifyPayment(pay, 'rejected')} className="px-2 py-1 text-xs bg-red-600 text-white rounded cursor-pointer">Reject</button>
                                </>
                              )}
                              {pay.status === 'verified' && (
                                <button type="button" onClick={() => void handleVerifyPayment(pay, 'refunded')} className="px-2 py-1 text-xs border border-slate-300 text-slate-700 rounded cursor-pointer">Refund</button>
                              )}
                              <button type="button" onClick={() => setSelectedReceipt(pay)} className="inline-flex items-center gap-1 text-xs text-[#1D4ED8] hover:underline cursor-pointer">
                                <Receipt className="w-3.5 h-3.5" /> Receipt
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'compensation' && (
            <div className="space-y-6">
              <form onSubmit={(e) => void handleSaveRate(e)} className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Teacher</label>
                  <select required value={rateForm.teacherId} onChange={(e) => setRateForm({ ...rateForm, teacherId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Teacher</option>
                    {teachers.map((t) => <option key={t.uid} value={t.uid}>{t.displayName}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Rate Basis</label>
                  <select value={rateForm.rateType} onChange={(e) => setRateForm({ ...rateForm, rateType: e.target.value as 'per_class' | 'per_hour' })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="per_class">Per Class</option>
                    <option value="per_hour">Per Hour</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Amount (INR)</label>
                  <input type="number" min={0} value={rateForm.rateAmount} onChange={(e) => setRateForm({ ...rateForm, rateAmount: Number(e.target.value) })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                  Save Rate Card
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-200">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Teaching Sessions & Payout Approval</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Active rate cards: {teacherRates.map((r) => `${r.teacherName} (${formatINR(r.rateAmount)}/${r.rateType === 'per_hour' ? 'hr' : 'class'})`).join(' · ') || 'None configured yet'}
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-5">Date</th>
                        <th className="py-3 px-5">Teacher</th>
                        <th className="py-3 px-5">Class</th>
                        <th className="py-3 px-5 text-right">Amount</th>
                        <th className="py-3 px-5">Status</th>
                        <th className="py-3 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {sessions.length === 0 ? (
                        <tr><td colSpan={6} className="py-6 px-5 text-slate-500">No teaching sessions logged yet.</td></tr>
                      ) : (
                        sessions.map((s) => (
                          <tr key={s.id}>
                            <td className="py-3 px-5 font-mono text-xs">{s.date}</td>
                            <td className="py-3 px-5">{s.teacherName}</td>
                            <td className="py-3 px-5 text-slate-600">{s.className} ({s.durationHours}h)</td>
                            <td className="py-3 px-5 text-right font-mono tabular-nums">{formatINR(s.computedAmount)}</td>
                            <td className="py-3 px-5 text-xs capitalize">{s.status}</td>
                            <td className="py-3 px-5 text-right space-x-2">
                              {s.status === 'pending' && (
                                <button type="button" onClick={() => void handleSessionStatus(s, 'approved')} className="px-2.5 py-1 text-xs bg-[#1D4ED8] text-white rounded cursor-pointer">Approve</button>
                              )}
                              {s.status === 'approved' && (
                                <button type="button" onClick={() => void handleSessionStatus(s, 'paid')} className="px-2.5 py-1 text-xs bg-emerald-700 text-white rounded cursor-pointer">Mark Paid</button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'ai' && <AiAssistantPanel portalRole="head" />}

          {activeTab === 'admins' && (
            <div className="space-y-6">
              <form onSubmit={(e) => void handleAddAdmin(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Grant Sub-Administrator Access</h2>
                <p className="text-xs text-slate-500">Copy the user’s Firebase UID from the Users & Approvals table.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input required placeholder="User UID" value={adminForm.uid} onChange={(e) => setAdminForm({ ...adminForm, uid: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 font-mono" />
                  <input required type="email" placeholder="Email" value={adminForm.email} onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input required placeholder="Display Name" value={adminForm.displayName} onChange={(e) => setAdminForm({ ...adminForm, displayName: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input required placeholder="Title" value={adminForm.title} onChange={(e) => setAdminForm({ ...adminForm, title: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <button type="submit" className="px-5 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Add Administrator</button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl">
                <h3 className="font-display text-base font-semibold text-[#0B1F3A] mb-3">Provisioned Administrators</h3>
                <ul className="divide-y divide-slate-200 text-sm">
                  {admins.map((a) => (
                    <li key={a.uid} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="font-medium text-[#0B1F3A]">{a.displayName} · {a.title}</p>
                        <p className="text-xs text-slate-500">{a.email}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void deleteDoc(doc(db, 'admins', a.uid)).then(loadAll)}
                        className="text-xs text-red-600 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="space-y-6 max-w-2xl">
              <form onSubmit={(e) => void handleSaveSettings(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Centre Operational Status & Contact Details</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1" htmlFor="settings-adm-status">Admission Status</label>
                    <select
                      id="settings-adm-status"
                      value={resolveAdmissionStatus(settingsForm)}
                      onChange={(e) => {
                        const next = e.target.value as AdmissionStatus;
                        setSettingsForm({ ...settingsForm, admissionStatus: next, admissionsOpen: next === 'open' });
                      }}
                      className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white"
                    >
                      <option value="closed">Closed</option>
                      <option value="open">Open</option>
                      <option value="full">Full</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-end gap-5 pb-2">
                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <input type="checkbox" checked={settingsForm.classesRunning} onChange={(e) => setSettingsForm({ ...settingsForm, classesRunning: e.target.checked })} />
                      <span>Classes Running</span>
                    </label>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Status Label</label>
                    <input value={settingsForm.statusLabel} onChange={(e) => setSettingsForm({ ...settingsForm, statusLabel: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Academic Year</label>
                    <input value={settingsForm.academicYear} onChange={(e) => setSettingsForm({ ...settingsForm, academicYear: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Public Status Message</label>
                  <textarea rows={3} value={settingsForm.statusMessage} onChange={(e) => setSettingsForm({ ...settingsForm, statusMessage: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Phone</label>
                    <input value={settingsForm.phone} onChange={(e) => setSettingsForm({ ...settingsForm, phone: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Office Email</label>
                    <input value={settingsForm.email} onChange={(e) => setSettingsForm({ ...settingsForm, email: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Address</label>
                  <input value={settingsForm.address} onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <button type="submit" className="px-6 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] cursor-pointer">
                  Save Centre Settings
                </button>
                <p className="text-xs text-slate-500">
                  Receipt helper check: next auto reference format <span className="font-mono">{generateReceiptNumber()}</span>
                </p>
                <p className="text-xs text-slate-500">Last updated: {formatTimestampDate(settings.updatedAt)}</p>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-[#0B1F3A]">Counter Reconciliation &amp; Integrity Check</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Previews unique active students versus per-batch and per-course active enrollments. Never modifies data until confirmed.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handlePreviewReconciliation}
                    className="px-3.5 py-2 text-xs font-medium border border-[#0B1F3A] text-[#0B1F3A] rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    Preview Reconciliation
                  </button>
                </div>

                {reconciliation && (
                  <div className="space-y-3 text-xs border-t border-slate-200 pt-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                      <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                        <span className="text-slate-500 block">Unique Active Students</span>
                        {reconciliation.actualTotalActiveStudents}
                      </div>
                      <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                        <span className="text-slate-500 block">Waiting List</span>
                        {reconciliation.actualWaitingListCount}
                      </div>
                      <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                        <span className="text-slate-500 block">Course Enrollments</span>
                        {Object.values(reconciliation.actualCourseActiveEnrollments).reduce((a, b) => a + b, 0)}
                      </div>
                      <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                        <span className="text-slate-500 block">Discrepancies</span>
                        {reconciliation.discrepancies.length}
                      </div>
                    </div>

                    {reconciliation.discrepancies.length > 0 && (
                      <>
                        <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 space-y-1">
                          {reconciliation.discrepancies.map((d, idx) => (
                            <p key={`${d.scope}-${d.key}-${idx}`} className="font-mono text-[11px] text-amber-900">
                              [{d.scope}] {d.key}: stored={d.stored} → actual={d.actual}
                            </p>
                          ))}
                        </div>
                        {confirmRepair ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleApplyCounterRepair()}
                              className="px-4 py-2 font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer"
                            >
                              Confirm &amp; Repair Counters
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRepair(false)}
                              className="px-3 py-2 border border-slate-300 rounded-lg cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRepair(true)}
                            className="px-4 py-2 font-medium bg-amber-700 text-white rounded-lg cursor-pointer"
                          >
                            Review &amp; Repair Discrepancies
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {selectedReceipt && (
        <ReceiptModal payment={selectedReceipt} onClose={() => setSelectedReceipt(null)} />
      )}
    </PortalShell>
  );
}
