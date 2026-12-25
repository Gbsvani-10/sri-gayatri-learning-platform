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
} from 'lucide-react';
const LazyBarChart = lazy(() => import('../../components/LazyBarChart'));
import { PortalShell, type PortalNavItem } from '../../components/PortalShell';
import { AiAssistantPanel } from '../../components/AiAssistantPanel';
import { ReceiptModal } from '../../components/ReceiptModal';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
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
  AuditLogRecord,
  CentreSettings,
  ClassBatch,
  CourseRecord,
  EducationLevel,
  EnquiryRecord,
  FeeAccountRecord,
  FeePaymentRecord,
  TeacherRateRecord,
  TeachingSessionRecord,
  UserProfile,
} from '../../lib/types';

export function HeadPortal() {
  const { user, settings, refreshSettings } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [selectedReceipt, setSelectedReceipt] = useState<FeePaymentRecord | null>(null);

  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryRecord[]>([]);
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [classes, setClasses] = useState<ClassBatch[]>([]);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>([]);
  const [payments, setPayments] = useState<FeePaymentRecord[]>([]);
  const [teacherRates, setTeacherRates] = useState<TeacherRateRecord[]>([]);
  const [sessions, setSessions] = useState<TeachingSessionRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  // Forms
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
    courseId: '',
    subject: '',
    teacherId: '',
    mode: 'group' as 'individual' | 'group',
    scheduleText: 'Mon/Wed/Fri · 5:30 PM – 7:00 PM',
    room: 'Room A',
    maxStudents: 12,
  });
  const [enrollForm, setEnrollForm] = useState({ classId: '', studentId: '' });
  const [linkForm, setLinkForm] = useState({ parentId: '', studentId: '', relationship: 'Parent' });
  const [feeForm, setFeeForm] = useState({ studentId: '', courseTitle: '', totalFee: 25000, nextDueDate: '' });
  const [rateForm, setRateForm] = useState({ teacherId: '', rateType: 'per_class' as 'per_class' | 'per_hour', rateAmount: 600 });
  const [adminForm, setAdminForm] = useState({ uid: '', email: '', displayName: '', title: 'Academic Coordinator' });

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
        courseSnap,
        classSnap,
        feeSnap,
        paySnap,
        rateSnap,
        sessSnap,
        logSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, 'profiles'), limit(100))),
        getDocs(query(collection(db, 'admins'), limit(50))),
        getDocs(query(collection(db, 'enquiries'), limit(100))),
        getDocs(query(collection(db, 'courses'), limit(100))),
        getDocs(query(collection(db, 'classes'), limit(100))),
        getDocs(query(collection(db, 'feeAccounts'), limit(100))),
        getDocs(query(collection(db, 'payments'), limit(100))),
        getDocs(query(collection(db, 'teacherRates'), limit(100))),
        getDocs(query(collection(db, 'teachingSessions'), limit(100))),
        getDocs(query(collection(db, 'auditLogs'), limit(60))),
      ]);

      setProfiles(profSnap.docs.map((d) => d.data() as UserProfile));
      setAdmins(adminSnap.docs.map((d) => d.data() as AdminUser));
      setEnquiries(enqSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EnquiryRecord, 'id'>) })));
      setCourses(courseSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CourseRecord, 'id'>) })));
      setClasses(classSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClassBatch, 'id'>) })));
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
  const teachers = profiles.filter((p) => p.role === 'teacher' || p.requestedRole === 'teacher');
  const parents = profiles.filter((p) => p.role === 'parent' || p.requestedRole === 'parent');
  const pendingUsers = profiles.filter((p) => p.status === 'pending');
  const newEnquiries = enquiries.filter((e) => e.status === 'new');
  const pendingPayments = payments.filter((p) => p.status === 'pending_verification');

  const totalCollected = payments.filter((p) => p.status === 'verified').reduce((s, p) => s + p.amount, 0);
  const totalOutstanding = feeAccounts.reduce((s, a) => s + a.dueAmount, 0);
  const totalTeacherPay = sessions.filter((s) => s.status !== 'pending').reduce((sum, s) => sum + s.computedAmount, 0);

  const navItems: PortalNavItem[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'users', label: 'Users & Approvals', icon: Users, count: pendingUsers.length },
    { id: 'enquiries', label: 'Enquiries', icon: Mail, count: newEnquiries.length },
    { id: 'academics', label: 'Courses & Classes', icon: BookOpen },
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

  const handleEnquiryStatus = async (enq: EnquiryRecord, status: 'new' | 'contacted' | 'closed') => {
    await updateDoc(doc(db, 'enquiries', enq.id), { status });
    await logAction('enquiry_updated', 'enquiries', enq.id, `Marked enquiry from ${enq.fullName} as ${status}`);
    showToast(`Marked enquiry as ${status}.`);
    await loadAll();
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
      courseId: course.id,
      courseTitle: course.title,
      subject: classForm.subject.trim(),
      level: course.level,
      teacherId: teacher?.uid || user?.uid || 'unassigned',
      teacherName: teacher?.displayName || 'Assigned Faculty',
      mode: classForm.mode,
      scheduleText: classForm.scheduleText.trim(),
      room: classForm.room.trim(),
      academicYear: settings.academicYear,
      maxStudents: Number(classForm.maxStudents),
      isActive: true,
      createdAt: serverTimestamp(),
    });
    await logAction('class_created', 'classes', ref.id, classForm.name);
    setClassForm({ ...classForm, name: '', subject: '' });
    showToast('Class batch created.');
    await loadAll();
  };

  const handleEnrollStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cls = classes.find((c) => c.id === enrollForm.classId);
    const stu = students.find((s) => s.uid === enrollForm.studentId);
    if (!cls || !stu) return;
    const id = `${cls.id}_${stu.uid}`;
    await setDoc(doc(db, 'enrollments', id), {
      classId: cls.id,
      className: cls.name,
      courseId: cls.courseId,
      studentId: stu.uid,
      studentName: stu.displayName,
      teacherId: cls.teacherId,
      status: 'active',
      createdAt: serverTimestamp(),
    });
    await logAction('student_enrolled', 'enrollments', id, `${stu.displayName} enrolled in ${cls.name}`);
    setEnrollForm({ classId: '', studentId: '' });
    showToast(`Enrolled ${stu.displayName} in ${cls.name}.`);
  };

  const handleLinkParent = async (e: React.FormEvent) => {
    e.preventDefault();
    const parent = parents.find((p) => p.uid === linkForm.parentId);
    const stu = students.find((s) => s.uid === linkForm.studentId);
    if (!parent || !stu) return;
    const id = `${parent.uid}_${stu.uid}`;
    await setDoc(doc(db, 'parentStudentLinks', id), {
      parentId: parent.uid,
      parentName: parent.displayName,
      studentId: stu.uid,
      studentName: stu.displayName,
      relationship: linkForm.relationship.trim() || 'Parent',
      createdAt: serverTimestamp(),
    });
    await logAction('parent_linked', 'parentStudentLinks', id, `${parent.displayName} linked to ${stu.displayName}`);
    setLinkForm({ parentId: '', studentId: '', relationship: 'Parent' });
    showToast(`Linked ${parent.displayName} with ${stu.displayName}.`);
  };

  const handleCreateFeeAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = students.find((s) => s.uid === feeForm.studentId);
    if (!stu) return;
    const total = Math.max(0, Number(feeForm.totalFee));
    const ref = await addDoc(collection(db, 'feeAccounts'), {
      studentId: stu.uid,
      studentName: stu.displayName,
      courseTitle: feeForm.courseTitle.trim(),
      academicYear: settings.academicYear,
      totalFee: total,
      paidAmount: 0,
      dueAmount: total,
      ...(feeForm.nextDueDate ? { nextDueDate: feeForm.nextDueDate } : {}),
      status: total === 0 ? 'paid' : 'pending',
      updatedAt: serverTimestamp(),
    });
    await logAction('fee_account_created', 'feeAccounts', ref.id, `${stu.displayName} · ${formatINR(total)}`);
    setFeeForm({ studentId: '', courseTitle: '', totalFee: 25000, nextDueDate: '' });
    showToast('Student fee account created.');
    await loadAll();
  };

  const handleVerifyPayment = async (payment: FeePaymentRecord, action: 'verified' | 'rejected') => {
    await updateDoc(doc(db, 'payments', payment.id), {
      status: action,
      updatedAt: serverTimestamp(),
    });

    if (action === 'verified') {
      const account = feeAccounts.find((a) => a.id === payment.feeAccountId);
      if (account) {
        const newPaid = account.paidAmount + payment.amount;
        const newDue = Math.max(0, account.totalFee - newPaid);
        await updateDoc(doc(db, 'feeAccounts', account.id), {
          paidAmount: newPaid,
          dueAmount: newDue,
          status: newDue === 0 ? 'paid' : 'partial',
          updatedAt: serverTimestamp(),
        });
      }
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
    showToast(`Payment ${action}.`);
    await loadAll();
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
    await setDoc(doc(db, 'settings', 'public'), {
      ...DEFAULT_CENTRE_SETTINGS,
      ...settingsForm,
      updatedAt: serverTimestamp(),
    });
    await refreshSettings();
    await logAction('settings_updated', 'settings', 'public', `admissionsOpen=${settingsForm.admissionsOpen}`);
    showToast('Centre operational status saved.');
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
          {settings.admissionsOpen ? 'Admissions Open' : 'Admissions Closed'} · {settings.academicYear}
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

          {activeTab === 'enquiries' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Public Website Enquiries</h2>
              </div>
              {enquiries.length === 0 ? (
                <p className="p-8 text-sm text-slate-500">No enquiries have been submitted yet.</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {enquiries.map((e) => (
                    <div key={e.id} className="p-5 flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-1">
                        <p className="font-medium text-[#0B1F3A]">
                          {e.fullName}
                          <span className="text-xs font-normal text-slate-500 ml-2">
                            {LEVEL_LABELS[e.educationLevel]} · {e.subject}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">{e.email} · {e.phone}</p>
                        <p className="text-sm text-slate-700 pt-1 max-w-2xl">{e.message}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          value={e.status}
                          onChange={(ev) =>
                            void handleEnquiryStatus(e, ev.target.value as 'new' | 'contacted' | 'closed')
                          }
                          className="text-xs border border-slate-300 rounded-lg px-3 py-1.5 bg-white"
                        >
                          <option value="new">New</option>
                          <option value="contacted">Contacted</option>
                          <option value="closed">Closed</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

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
                  <input required placeholder="Batch Name (e.g. Inter MPC Batch A)" value={classForm.name} onChange={(e) => setClassForm({ ...classForm, name: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <select required value={classForm.courseId} onChange={(e) => setClassForm({ ...classForm, courseId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Course</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                  <input required placeholder="Primary Subject" value={classForm.subject} onChange={(e) => setClassForm({ ...classForm, subject: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <select value={classForm.teacherId} onChange={(e) => setClassForm({ ...classForm, teacherId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Assign Teacher</option>
                    {teachers.map((t) => <option key={t.uid} value={t.uid}>{t.displayName}</option>)}
                  </select>
                  <div className="grid grid-cols-2 gap-3">
                    <select value={classForm.mode} onChange={(e) => setClassForm({ ...classForm, mode: e.target.value as 'individual' | 'group' })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="group">Group Batch</option>
                      <option value="individual">Individual (1:1)</option>
                    </select>
                    <input type="number" min={1} value={classForm.maxStudents} onChange={(e) => setClassForm({ ...classForm, maxStudents: Number(e.target.value) })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  </div>
                  <input placeholder="Schedule (e.g. Mon/Wed/Fri 6:00 PM)" value={classForm.scheduleText} onChange={(e) => setClassForm({ ...classForm, scheduleText: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <button type="submit" className="w-full py-2.5 text-sm font-medium bg-[#1D4ED8] text-white rounded-lg cursor-pointer">
                    Create Batch
                  </button>
                </form>

                <form onSubmit={(e) => void handleEnrollStudent(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Enroll Student in Class</h2>
                  <select required value={enrollForm.classId} onChange={(e) => setEnrollForm({ ...enrollForm, classId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Class Batch</option>
                    {classes.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.teacherName})</option>)}
                  </select>
                  <select required value={enrollForm.studentId} onChange={(e) => setEnrollForm({ ...enrollForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Student</option>
                    {students.map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.email})</option>)}
                  </select>
                  <button type="submit" className="w-full py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                    Enroll Student
                  </button>
                  <div className="pt-4 border-t border-slate-200">
                    <p className="text-xs font-semibold text-slate-500 mb-2">Active Classes ({classes.length})</p>
                    <ul className="space-y-1.5 text-xs text-slate-700 max-h-40 overflow-y-auto">
                      {classes.map((c) => (
                        <li key={c.id}>{c.name} · {LEVEL_LABELS[c.level]} · {c.subject} · {c.teacherName}</li>
                      ))}
                    </ul>
                  </div>
                </form>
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
                  <option value="">Select Student Account</option>
                  {students.map((s) => <option key={s.uid} value={s.uid}>{s.displayName} ({s.email})</option>)}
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
              <form onSubmit={(e) => void handleCreateFeeAccount(e)} className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-5 gap-4 items-end">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Student</label>
                  <select required value={feeForm.studentId} onChange={(e) => setFeeForm({ ...feeForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Choose student</option>
                    {students.map((s) => <option key={s.uid} value={s.uid}>{s.displayName}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Course / Term</label>
                  <input required value={feeForm.courseTitle} onChange={(e) => setFeeForm({ ...feeForm, courseTitle: e.target.value })} placeholder="Intermediate MPC Term 1" className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Total Fee (INR)</label>
                  <input type="number" min={0} required value={feeForm.totalFee} onChange={(e) => setFeeForm({ ...feeForm, totalFee: Number(e.target.value) })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Next Due Date</label>
                  <input type="date" value={feeForm.nextDueDate} onChange={(e) => setFeeForm({ ...feeForm, nextDueDate: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                  Create Ledger
                </button>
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
                            <td className="py-3 px-5 text-right space-x-2">
                              {pay.status === 'pending_verification' && (
                                <>
                                  <button type="button" onClick={() => void handleVerifyPayment(pay, 'verified')} className="px-2.5 py-1 text-xs bg-emerald-700 text-white rounded cursor-pointer">Verify</button>
                                  <button type="button" onClick={() => void handleVerifyPayment(pay, 'rejected')} className="px-2.5 py-1 text-xs bg-red-600 text-white rounded cursor-pointer">Reject</button>
                                </>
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
            <form onSubmit={(e) => void handleSaveSettings(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Centre Operational Status & Contact Details</h2>
              <div className="flex flex-wrap gap-6">
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input type="checkbox" checked={settingsForm.admissionsOpen} onChange={(e) => setSettingsForm({ ...settingsForm, admissionsOpen: e.target.checked })} />
                  <span>Admissions Open</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input type="checkbox" checked={settingsForm.classesRunning} onChange={(e) => setSettingsForm({ ...settingsForm, classesRunning: e.target.checked })} />
                  <span>Classes Running</span>
                </label>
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
          )}
        </>
      )}

      {selectedReceipt && (
        <ReceiptModal payment={selectedReceipt} onClose={() => setSelectedReceipt(null)} />
      )}
    </PortalShell>
  );
}
