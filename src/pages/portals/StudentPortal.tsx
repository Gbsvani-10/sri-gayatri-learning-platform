import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  LayoutDashboard,
  BookOpen,
  CalendarCheck,
  ClipboardList,
  BarChart3,
  FileText,
  Wallet,
  MessageSquare,
  Bell,
  User,
  Receipt,
  ExternalLink,
} from 'lucide-react';
const LazyBarChart = lazy(() => import('../../components/LazyBarChart'));
import { PortalShell, type PortalNavItem } from '../../components/PortalShell';
import { AiAssistantPanel } from '../../components/AiAssistantPanel';
import { ReceiptModal } from '../../components/ReceiptModal';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { openRazorpayCheckout } from '../../lib/razorpay';
import {
  EDUCATION_LEVEL_ORDER,
  LEVEL_LABELS,
  formatINR,
  formatTimestampDate,
  generateReceiptNumber,
} from '../../lib/constants';
import type {
  AssignmentRecord,
  AttendanceRecord,
  EducationLevel,
  EnrollmentRecord,
  FeeAccountRecord,
  FeePaymentRecord,
  MarkRecord,
  NotificationRecord,
  StudyMaterialRecord,
  SubmissionRecord,
} from '../../lib/types';

export function StudentPortal() {
  const { user, profile, settings, refreshProfile, getIdToken } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const [receipt, setReceipt] = useState<FeePaymentRecord | null>(null);

  const [canonicalStudentId, setCanonicalStudentId] = useState<string>('');
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [marks, setMarks] = useState<MarkRecord[]>([]);
  const [materials, setMaterials] = useState<StudyMaterialRecord[]>([]);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>([]);
  const [payments, setPayments] = useState<FeePaymentRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);

  const [submitDraft, setSubmitDraft] = useState<Record<string, string>>({});
  const [payForm, setPayForm] = useState({ feeAccountId: '', amount: '', method: 'upi' as 'upi' | 'cash' | 'bank_transfer', referenceId: '' });
  const [profileForm, setProfileForm] = useState({
    displayName: profile?.displayName || '',
    phone: profile?.phone || '',
    educationLevel: (profile?.educationLevel as EducationLevel | undefined) || 'school',
    bio: profile?.bio || '',
  });
  const [rzNotice, setRzNotice] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      // Resolve canonical student record ID when an offline record is linked 1:1 to this Auth UID
      let resolvedStudentId = user.uid;
      try {
        const linkSnap = await getDoc(doc(db, 'studentAccountLinks', user.uid));
        if (linkSnap.exists()) {
          const linked = String(linkSnap.data()?.studentId || '').trim();
          if (linked) resolvedStudentId = linked;
        }
      } catch {
        // Fallback to auth UID when no link document exists
      }
      setCanonicalStudentId(resolvedStudentId);

      const [enr, att, sub, mrk, fee, pay, ntf] = await Promise.all([
        getDocs(query(collection(db, 'enrollments'), where('studentId', '==', resolvedStudentId), limit(30))),
        getDocs(query(collection(db, 'attendance'), where('studentId', '==', resolvedStudentId), limit(60))),
        getDocs(query(collection(db, 'submissions'), where('studentId', '==', resolvedStudentId), limit(40))),
        getDocs(query(collection(db, 'marks'), where('studentId', '==', resolvedStudentId), limit(40))),
        getDocs(query(collection(db, 'feeAccounts'), where('studentId', '==', resolvedStudentId), limit(20))),
        getDocs(query(collection(db, 'payments'), where('studentId', '==', resolvedStudentId), limit(30))),
        getDocs(query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(30))),
      ]);

      const enrData = enr.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) }))
        .filter((e) => e.status === 'active');
      const activeClassIds = Array.from(new Set(enrData.map((e) => e.classId)));

      let asgData: AssignmentRecord[] = [];
      let matData: StudyMaterialRecord[] = [];
      if (activeClassIds.length > 0) {
        const [asgSnaps, matSnaps] = await Promise.all([
          Promise.all(
            activeClassIds.map((cid) =>
              getDocs(query(collection(db, 'assignments'), where('classId', '==', cid), limit(25))),
            ),
          ),
          Promise.all(
            activeClassIds.map((cid) =>
              getDocs(query(collection(db, 'studyMaterials'), where('classId', '==', cid), limit(25))),
            ),
          ),
        ]);
        const asgMap = new Map<string, AssignmentRecord>();
        asgSnaps.forEach((snap) =>
          snap.docs.forEach((d) => asgMap.set(d.id, { id: d.id, ...(d.data() as Omit<AssignmentRecord, 'id'>) })),
        );
        const matMap = new Map<string, StudyMaterialRecord>();
        matSnaps.forEach((snap) =>
          snap.docs.forEach((d) => matMap.set(d.id, { id: d.id, ...(d.data() as Omit<StudyMaterialRecord, 'id'>) })),
        );
        asgData = Array.from(asgMap.values());
        matData = Array.from(matMap.values());
      }

      setEnrollments(enrData);
      setAttendance(att.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })));
      setAssignments(asgData);
      setSubmissions(sub.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubmissionRecord, 'id'>) })));
      setMarks(mrk.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MarkRecord, 'id'>) })));
      setMaterials(matData);
      setFeeAccounts(fee.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeeAccountRecord, 'id'>) })));
      setPayments(pay.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeePaymentRecord, 'id'>) })));
      setNotifications(ntf.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) })));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'student-portal');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const presentCount = attendance.filter((a) => a.status === 'present' || a.status === 'late').length;
  const attendancePct = attendance.length > 0 ? Math.round((presentCount / attendance.length) * 100) : 0;
  const totalDue = feeAccounts.reduce((s, f) => s + f.dueAmount, 0);
  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  const navItems: PortalNavItem[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'courses', label: 'Classes & Schedule', icon: BookOpen },
    { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'assignments', label: 'Assignments', icon: ClipboardList },
    { id: 'marks', label: 'Marks & Progress', icon: BarChart3 },
    { id: 'materials', label: 'Study Materials', icon: FileText },
    { id: 'fees', label: 'Fees & Receipts', icon: Wallet },
    { id: 'ai', label: 'AI Assistant', icon: MessageSquare },
    { id: 'notifications', label: 'Notifications', icon: Bell, count: unreadNotifs },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const handleSubmitAssignment = async (asg: AssignmentRecord) => {
    const content = (submitDraft[asg.id] || '').trim();
    if (!content || !user) return;
    const ownerStudentId = canonicalStudentId || user.uid;
    try {
      await addDoc(collection(db, 'submissions'), {
        assignmentId: asg.id,
        assignmentTitle: asg.title,
        classId: asg.classId,
        studentId: ownerStudentId,
        studentName: profile?.displayName || 'Student',
        teacherId: asg.teacherId,
        content: content.slice(0, 2000),
        status: 'submitted',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSubmitDraft((prev) => ({ ...prev, [asg.id]: '' }));
      showToast('Assignment submitted for faculty review.');
      await loadData();
    } catch {
      showToast('Could not submit assignment. Confirm your enrollment is active.');
    }
  };

  const handleRecordOfflinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !payForm.feeAccountId) return;
    const ownerStudentId = canonicalStudentId || user.uid;
    const feeAccount = feeAccounts.find((fa) => fa.id === payForm.feeAccountId);
    if (!feeAccount || feeAccount.studentId !== ownerStudentId) {
      showToast('Selected fee ledger does not match your student record.');
      return;
    }
    if (feeAccount.isFreeCourse || feeAccount.dueAmount <= 0) {
      showToast('No outstanding balance remains on this fee ledger.');
      return;
    }
    const amt = Number(payForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    try {
      await addDoc(collection(db, 'payments'), {
        feeAccountId: payForm.feeAccountId,
        studentId: ownerStudentId,
        studentName: profile?.displayName || 'Student',
        recordedBy: user.uid,
        amount: amt,
        method: payForm.method,
        referenceId: payForm.referenceId.trim() || `OFFLINE-${Date.now()}`,
        status: 'pending_verification',
        receiptNumber: generateReceiptNumber(),
        notes: 'Submitted by student — awaiting Head verification',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setPayForm({ feeAccountId: '', amount: '', method: 'upi', referenceId: '' });
      showToast('Payment reference submitted for verification.');
      await loadData();
    } catch {
      showToast('Unable to submit offline payment reference right now.');
    }
  };

  const handleTryRazorpay = async () => {
    setRzNotice('');
    if (!payForm.feeAccountId) {
      setRzNotice('Select a fee ledger first.');
      return;
    }
    const selectedAccount = feeAccounts.find((fa) => fa.id === payForm.feeAccountId);
    if (selectedAccount?.isFreeCourse || (selectedAccount && selectedAccount.dueAmount <= 0)) {
      setRzNotice('No outstanding fee balance remains on this ledger.');
      return;
    }
    try {
      const token = await getIdToken();
      const resp = await fetch('/api/payments/razorpay/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token || ''}`,
        },
        // Authoritative fee balance is derived strictly server-side from Firestore
        body: JSON.stringify({
          feeAccountId: payForm.feeAccountId,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        orderId?: string;
        amount?: number;
        amountInr?: number;
        currency?: string;
        keyId?: string;
      };
      if (!resp.ok || !data.orderId || !data.keyId || !data.amount) {
        setRzNotice(data.error || 'Razorpay checkout is not configured yet.');
        return;
      }

      const opened = await openRazorpayCheckout(
        {
          key: data.keyId,
          amount: data.amount,
          currency: data.currency || 'INR',
          name: 'Sri Gayatri Tuition Center',
          description: selectedAccount?.courseTitle || 'Tuition Fee Payment',
          order_id: data.orderId,
          prefill: {
            name: profile?.displayName || undefined,
            email: user?.email || undefined,
            contact: profile?.phone || undefined,
          },
          theme: { color: '#0B1F3A' },
          modal: {
            ondismiss: () => {
              setRzNotice('Checkout closed before payment completion. No amount was credited.');
            },
          },
          handler: (response) => {
            void (async () => {
              try {
                const verifyResp = await fetch('/api/payments/razorpay/verify', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token || ''}`,
                  },
                  body: JSON.stringify({
                    razorpay_order_id: response.razorpay_order_id,
                    razorpay_payment_id: response.razorpay_payment_id,
                    razorpay_signature: response.razorpay_signature,
                  }),
                });
                const verifyData = (await verifyResp.json()) as {
                  verified?: boolean;
                  pendingCapture?: boolean;
                  error?: string;
                  receiptNumber?: string;
                };
                if (!verifyResp.ok) {
                  setRzNotice(verifyData.error || 'Payment verification failed. Contact the centre office with your payment ID.');
                  return;
                }
                if (verifyData.pendingCapture) {
                  setRzNotice(
                    `Payment authorized (Receipt ${verifyData.receiptNumber || response.razorpay_payment_id}) and awaiting final bank capture. Your fee balance will update once captured.`,
                  );
                } else if (verifyData.verified) {
                  setRzNotice(`Payment verified and credited (Receipt ${verifyData.receiptNumber || response.razorpay_payment_id}).`);
                  showToast('Online payment verified and receipt issued.');
                }
                await loadData();
              } catch {
                setRzNotice('Network error while verifying payment. Please refresh your receipts before retrying.');
              }
            })();
          },
        },
        (reason) => {
          setRzNotice(reason);
        },
      );
      if (opened) {
        setRzNotice(`Razorpay checkout opened for ${formatINR(data.amountInr ?? 0)}.`);
      }
    } catch {
      setRzNotice('Unable to reach the payment service right now. Please try again shortly.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    await updateDoc(doc(db, 'profiles', user.uid), {
      displayName: profileForm.displayName.trim(),
      phone: profileForm.phone.trim(),
      educationLevel: profileForm.educationLevel,
      bio: profileForm.bio.trim(),
      updatedAt: serverTimestamp(),
    });
    await refreshProfile();
    showToast('Profile details updated.');
  };

  return (
    <PortalShell
      portalTitle="Student Portal"
      roleLabel="Approved Student"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      {toast && (
        <div className="mb-5 px-4 py-2.5 text-sm text-[#0B1F3A] bg-[#F8F0DC] border border-[#C8A24A]/50 rounded-lg">
          {toast}
        </div>
      )}

      {loading && activeTab !== 'ai' ? (
        <p className="text-sm text-slate-500">Loading your learning workspace...</p>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-8">
              <div className="bg-[#0B1F3A] text-white rounded-2xl p-7">
                <p className="text-xs text-[#C8A24A] mb-1">Welcome back</p>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold">
                  {profile?.displayName || 'Student'}
                </h2>
                {profile?.educationLevel && profile.educationLevel in LEVEL_LABELS && (
                  <p className="text-xs font-medium text-[#C8A24A] mt-1">
                    {LEVEL_LABELS[profile.educationLevel as EducationLevel]}
                  </p>
                )}
                <p className="text-sm text-slate-300 mt-1.5">
                  Review your enrolled classes, assignments, examination marks, fee receipts, and guided AI study assistant.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Enrolled Classes</p>
                  <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{enrollments.length}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Attendance Rate</p>
                  <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{attendancePct}%</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Exams Recorded</p>
                  <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{marks.length}</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Fee Balance Due</p>
                  <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{formatINR(totalDue)}</p>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'courses' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-4">Enrolled Classes</h2>
              {enrollments.length === 0 ? (
                <p className="text-sm text-slate-500">You have not been enrolled in any active class batches yet.</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-sm">
                  {enrollments.map((e) => (
                    <li key={e.id} className="py-3.5 flex items-center justify-between">
                      <span className="font-medium text-[#0B1F3A]">{e.className}</span>
                      <span className="text-xs text-slate-500 capitalize">{e.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'attendance' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-5 border-b border-slate-200">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Attendance Log</h2>
              </div>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-5">Class</th>
                    <th className="py-3 px-5">Status</th>
                    <th className="py-3 px-5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {attendance.length === 0 ? (
                    <tr><td colSpan={4} className="py-6 px-5 text-slate-500">No attendance entries yet.</td></tr>
                  ) : (
                    attendance.map((a) => (
                      <tr key={a.id}>
                        <td className="py-3 px-5 font-mono text-xs">{a.date}</td>
                        <td className="py-3 px-5">{a.className}</td>
                        <td className="py-3 px-5 capitalize font-medium">{a.status}</td>
                        <td className="py-3 px-5 text-xs text-slate-500">{a.notes || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'assignments' && (
            <div className="space-y-4">
              {assignments.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">No assignments posted yet.</div>
              ) : (
                assignments.map((asg) => {
                  const sub = submissions.find((s) => s.assignmentId === asg.id);
                  return (
                    <div key={asg.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">{asg.title}</h3>
                        <span className="text-xs text-slate-500 font-mono">Due {asg.dueDate} · {asg.maxMarks} marks</span>
                      </div>
                      <p className="text-sm text-slate-600">{asg.description}</p>
                      {sub ? (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-sm">
                          <p className="text-xs font-medium text-[#0B1F3A] capitalize">
                            Status: {sub.status} {typeof sub.marks === 'number' ? `· ${sub.marks}/${asg.maxMarks}` : ''}
                          </p>
                          <p className="text-slate-700 mt-1">{sub.content}</p>
                          {sub.feedback && <p className="text-xs text-slate-500 mt-2">Faculty feedback: {sub.feedback}</p>}
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row gap-3 pt-2">
                          <input
                            placeholder="Write your solution or paste a link to your work..."
                            value={submitDraft[asg.id] || ''}
                            onChange={(e) => setSubmitDraft({ ...submitDraft, [asg.id]: e.target.value })}
                            className="flex-1 text-sm border border-slate-300 rounded-lg px-3.5 py-2"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSubmitAssignment(asg)}
                            className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer"
                          >
                            Submit Work
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {activeTab === 'marks' && (
            <div className="space-y-6">
              {marks.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-4">Score Trend</h2>
                  <div className="h-60">
                    <Suspense fallback={<div className="h-full flex items-center justify-center text-xs text-slate-500">Loading chart...</div>}>
                      <LazyBarChart
                        data={marks.map((m) => ({
                          name: m.examTitle,
                          value: Math.round((m.marksObtained / m.maxMarks) * 100),
                        }))}
                        fill="#1D4ED8"
                        domain={[0, 100]}
                        valueLabel={(val) => `${val}%`}
                      />
                    </Suspense>
                  </div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Examination</th>
                      <th className="py-3 px-5">Subject</th>
                      <th className="py-3 px-5 text-right">Score</th>
                      <th className="py-3 px-5">Grade</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {marks.length === 0 ? (
                      <tr><td colSpan={4} className="py-6 px-5 text-slate-500">No marks recorded yet.</td></tr>
                    ) : (
                      marks.map((m) => (
                        <tr key={m.id}>
                          <td className="py-3 px-5">{m.examTitle}</td>
                          <td className="py-3 px-5 text-slate-600">{m.subject}</td>
                          <td className="py-3 px-5 text-right font-mono tabular-nums">{m.marksObtained} / {m.maxMarks}</td>
                          <td className="py-3 px-5 font-semibold text-[#0B1F3A]">{m.grade}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'materials' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {materials.length === 0 ? (
                <p className="text-sm text-slate-500">No study materials shared yet.</p>
              ) : (
                materials.map((m) => (
                  <div key={m.id} className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
                    <div>
                      <p className="text-xs text-slate-500 mb-1">{m.subject} · {m.fileType}</p>
                      <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">{m.title}</h3>
                      <p className="text-sm text-slate-600 mt-2">{m.description}</p>
                    </div>
                    <a
                      href={m.resourceUrl.startsWith('http') ? m.resourceUrl : '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:underline"
                    >
                      <span>Open resource</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'fees' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {feeAccounts.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
                    No fee ledger has been assigned yet.
                  </div>
                ) : (
                  feeAccounts.map((fa) => (
                    <div key={fa.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-2 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">{fa.courseTitle}</h3>
                        <span className="text-xs font-medium capitalize px-2 py-0.5 rounded bg-slate-100 text-[#0B1F3A]">
                          {fa.isFreeCourse ? 'Free' : fa.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        {fa.academicYear}
                        {fa.nextDueDate ? ` · Due by ${fa.nextDueDate}` : ''}
                      </p>
                      <div className="pt-2 grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs tabular-nums">
                        <div><span className="text-slate-500 block">Total</span>{fa.isFreeCourse ? 'Free' : formatINR(fa.totalFee)}</div>
                        <div><span className="text-slate-500 block">Paid</span>{formatINR(fa.paidAmount)}</div>
                        <div><span className="text-slate-500 block">Waived</span>{formatINR(fa.waivedAmount ?? 0)}</div>
                        <div><span className="text-slate-500 block">Due</span>{formatINR(fa.dueAmount)}</div>
                      </div>
                      {fa.waiverReason && (
                        <p className="text-[11px] text-slate-500 pt-1">Waiver note: {fa.waiverReason}</p>
                      )}
                    </div>
                  ))
                )}
              </div>

              {feeAccounts.length > 0 && (settings.offlinePaymentsEnabled || settings.onlinePaymentsEnabled) ? (
                <form onSubmit={(e) => void handleRecordOfflinePayment(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">Submit Payment Reference or Online Checkout</h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <select required value={payForm.feeAccountId} onChange={(e) => setPayForm({ ...payForm, feeAccountId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="">Select Fee Ledger</option>
                      {feeAccounts.map((fa) => <option key={fa.id} value={fa.id}>{fa.courseTitle}</option>)}
                    </select>
                    {settings.offlinePaymentsEnabled && (
                      <>
                        <input type="number" min={1} required placeholder="Amount (INR)" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                        <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value as 'upi' | 'cash' | 'bank_transfer' })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                          <option value="upi">UPI Transfer</option>
                          <option value="bank_transfer">Bank Transfer</option>
                          <option value="cash">Cash at Office</option>
                        </select>
                        <input required placeholder="UTR / Reference ID" value={payForm.referenceId} onChange={(e) => setPayForm({ ...payForm, referenceId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {settings.offlinePaymentsEnabled && (
                      <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                        Submit for Verification
                      </button>
                    )}
                    {settings.onlinePaymentsEnabled && (
                      <button type="button" onClick={() => void handleTryRazorpay()} className="px-4 py-2 text-sm font-medium border border-[#1D4ED8] text-[#1D4ED8] rounded-lg hover:bg-[#DBEAFE]/30 cursor-pointer">
                        Pay via Razorpay
                      </button>
                    )}
                  </div>
                  {rzNotice && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{rzNotice}</p>}
                </form>
              ) : feeAccounts.length > 0 ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 text-xs text-slate-600">
                  Online and offline payment submissions are currently disabled by the Tuition Center Head. Historical receipts remain visible below.
                </div>
              ) : null}

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Receipt</th>
                      <th className="py-3 px-5">Date</th>
                      <th className="py-3 px-5 text-right">Amount</th>
                      <th className="py-3 px-5">Status</th>
                      <th className="py-3 px-5 text-right">Print</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {payments.length === 0 ? (
                      <tr><td colSpan={5} className="py-6 px-5 text-slate-500">No payments submitted yet.</td></tr>
                    ) : (
                      payments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-3 px-5 font-mono text-xs">{p.receiptNumber}</td>
                          <td className="py-3 px-5 font-mono text-xs">{formatTimestampDate(p.createdAt)}</td>
                          <td className="py-3 px-5 text-right font-mono tabular-nums">{formatINR(p.amount)}</td>
                          <td className="py-3 px-5 text-xs capitalize">{p.status.replace('_', ' ')}</td>
                          <td className="py-3 px-5 text-right">
                            <button type="button" onClick={() => setReceipt(p)} className="inline-flex items-center gap-1 text-xs text-[#1D4ED8] hover:underline cursor-pointer">
                              <Receipt className="w-3.5 h-3.5" /> View
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'ai' && <AiAssistantPanel portalRole="student" />}

          {activeTab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {notifications.length === 0 ? (
                <p className="p-8 text-sm text-slate-500">No notifications yet.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="p-5 flex items-start justify-between gap-4">
                    <div>
                      <p className="font-medium text-sm text-[#0B1F3A]">{n.title}</p>
                      <p className="text-sm text-slate-600 mt-1">{n.message}</p>
                    </div>
                    {!n.isRead && (
                      <button
                        type="button"
                        onClick={() => void updateDoc(doc(db, 'notifications', n.id), { isRead: true }).then(loadData)}
                        className="text-xs text-[#1D4ED8] whitespace-nowrap cursor-pointer"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'profile' && (
            <form onSubmit={(e) => void handleSaveProfile(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-lg space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Update Permitted Profile Details</h2>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Full Name</label>
                <input required value={profileForm.displayName} onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Phone</label>
                <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1" htmlFor="stu-lvl">Education Level</label>
                <select
                  id="stu-lvl"
                  value={profileForm.educationLevel}
                  onChange={(e) => setProfileForm({ ...profileForm, educationLevel: e.target.value as EducationLevel })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  {EDUCATION_LEVEL_ORDER.map((lvl) => (
                    <option key={lvl} value={lvl}>{LEVEL_LABELS[lvl]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Learning Goals / Notes</label>
                <textarea rows={3} value={profileForm.bio} onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              </div>
              <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Save Profile</button>
            </form>
          )}
        </>
      )}

      {receipt && <ReceiptModal payment={receipt} onClose={() => setReceipt(null)} />}
    </PortalShell>
  );
}
