import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import {
  LayoutDashboard,
  CalendarCheck,
  BarChart3,
  Wallet,
  Bell,
  Receipt,
  ClipboardList,
  FileText,
  ExternalLink,
  Mail,
  FileCheck2,
} from 'lucide-react';
const LazyBarChart = lazy(() => import('../../components/LazyBarChart'));
import { PortalShell, type PortalNavItem } from '../../components/PortalShell';
import { ReceiptModal } from '../../components/ReceiptModal';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { openRazorpayCheckout } from '../../lib/razorpay';
import { generateReferenceCode } from '../../lib/admissions';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS, formatINR, formatTimestampDate, generateReceiptNumber } from '../../lib/constants';
import type {
  AdmissionApplicationRecord,
  AssignmentRecord,
  AttendanceRecord,
  EducationLevel,
  EnrollmentRecord,
  FeeAccountRecord,
  FeePaymentRecord,
  MarkRecord,
  NotificationRecord,
  ParentStudentLink,
  StudyMaterialRecord,
} from '../../lib/types';

export function ParentPortal() {
  const { user, settings, getIdToken } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [links, setLinks] = useState<ParentStudentLink[]>([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [marks, setMarks] = useState<MarkRecord[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [materials, setMaterials] = useState<StudyMaterialRecord[]>([]);
  const [applications, setApplications] = useState<AdmissionApplicationRecord[]>([]);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>([]);
  const [payments, setPayments] = useState<FeePaymentRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [receipt, setReceipt] = useState<FeePaymentRecord | null>(null);
  const [toast, setToast] = useState('');
  const [rzNotice, setRzNotice] = useState('');

  const [payForm, setPayForm] = useState({ feeAccountId: '', amount: '', method: 'upi' as 'upi' | 'bank_transfer' | 'cash', referenceId: '' });
  const [contactForm, setContactForm] = useState({
    educationLevel: 'school' as EducationLevel,
    subject: '',
    phone: '',
    message: '',
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadLinks = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [lnkSnap, ntfSnap, appSnap] = await Promise.all([
        getDocs(query(collection(db, 'parentStudentLinks'), where('parentId', '==', user.uid), limit(12))),
        getDocs(query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(30))),
        getDocs(query(collection(db, 'admissionApplications'), where('submittedByUid', '==', user.uid), limit(20))),
      ]);
      const data = lnkSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ParentStudentLink, 'id'>) }));
      setLinks(data);
      setNotifications(ntfSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) })));
      setApplications(appSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdmissionApplicationRecord, 'id'>) })));
      if (data.length > 0 && !selectedChildId) {
        setSelectedChildId(data[0].studentId);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'parent-links');
    } finally {
      setLoading(false);
    }
  }, [user, selectedChildId]);

  const loadChildRecords = useCallback(async (studentId: string) => {
    if (!studentId) return;
    try {
      const [enr, att, mrk, fee, pay] = await Promise.all([
        getDocs(query(collection(db, 'enrollments'), where('studentId', '==', studentId), limit(20))),
        getDocs(query(collection(db, 'attendance'), where('studentId', '==', studentId), limit(60))),
        getDocs(query(collection(db, 'marks'), where('studentId', '==', studentId), limit(40))),
        getDocs(query(collection(db, 'feeAccounts'), where('studentId', '==', studentId), limit(20))),
        getDocs(query(collection(db, 'payments'), where('studentId', '==', studentId), limit(30))),
      ]);
      const enrList = enr.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) }))
        .filter((e) => e.status === 'active');
      const activeClassIds = Array.from(new Set(enrList.map((e) => e.classId)));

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

      setAttendance(att.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })));
      setMarks(mrk.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MarkRecord, 'id'>) })));
      setAssignments(asgData);
      setMaterials(matData);
      setFeeAccounts(fee.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeeAccountRecord, 'id'>) })));
      setPayments(pay.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FeePaymentRecord, 'id'>) })));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'parent-child-records');
    }
  }, []);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  useEffect(() => {
    if (selectedChildId) {
      void loadChildRecords(selectedChildId);
    }
  }, [selectedChildId, loadChildRecords]);

  const activeChild = links.find((l) => l.studentId === selectedChildId);
  const presentCount = attendance.filter((a) => a.status === 'present' || a.status === 'late').length;
  const attPct = attendance.length > 0 ? Math.round((presentCount / attendance.length) * 100) : 0;
  const totalDue = feeAccounts.reduce((s, f) => s + f.dueAmount, 0);
  const offlinePayEnabled = Boolean(settings.offlinePaymentsEnabled);
  const onlinePayEnabled = Boolean(settings.onlinePaymentsEnabled);

  const navItems: PortalNavItem[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'assignments', label: 'Assignments', icon: ClipboardList },
    { id: 'marks', label: 'Academic Progress', icon: BarChart3 },
    { id: 'materials', label: 'Study Materials', icon: FileText },
    { id: 'fees', label: 'Fees & Receipts', icon: Wallet },
    { id: 'applications', label: 'Applications', icon: FileCheck2, count: applications.length },
    { id: 'contact', label: 'Contact Centre', icon: Mail },
    { id: 'notifications', label: 'Notifications', icon: Bell, count: notifications.filter((n) => !n.isRead).length },
  ];

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeChild || !payForm.feeAccountId || !offlinePayEnabled) return;
    const selectedAccount = feeAccounts.find((fa) => fa.id === payForm.feeAccountId);
    if (!selectedAccount || selectedAccount.studentId !== activeChild.studentId) {
      showToast('Selected fee ledger does not match this student.');
      return;
    }
    if (selectedAccount.isFreeCourse || selectedAccount.dueAmount <= 0) {
      showToast('No outstanding balance remains on this fee ledger.');
      return;
    }
    try {
      await addDoc(collection(db, 'payments'), {
        feeAccountId: payForm.feeAccountId,
        studentId: activeChild.studentId,
        studentName: activeChild.studentName,
        recordedBy: user.uid,
        amount: Number(payForm.amount),
        method: payForm.method,
        referenceId: payForm.referenceId.trim(),
        status: 'pending_verification',
        receiptNumber: generateReceiptNumber(),
        notes: 'Submitted by parent — awaiting Head verification',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setPayForm({ feeAccountId: '', amount: '', method: 'upi', referenceId: '' });
      showToast('Payment submitted for Head verification.');
      await loadChildRecords(activeChild.studentId);
    } catch {
      showToast('Unable to submit offline payment right now.');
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
        body: JSON.stringify({ feeAccountId: payForm.feeAccountId }),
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
        setRzNotice(data.error || 'Online payments are not available right now.');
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
            name: user?.displayName || undefined,
            email: user?.email || undefined,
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
                    `Payment authorized (Receipt ${verifyData.receiptNumber || response.razorpay_payment_id}) and awaiting final bank capture. The fee balance will update once captured.`,
                  );
                } else if (verifyData.verified) {
                  setRzNotice(`Payment verified and credited (Receipt ${verifyData.receiptNumber || response.razorpay_payment_id}).`);
                  showToast('Online payment verified and receipt issued.');
                }
                if (activeChild) {
                  await loadChildRecords(activeChild.studentId);
                }
              } catch {
                setRzNotice('Network error while verifying payment. Refresh receipts before retrying.');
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
      setRzNotice('Unable to reach the payment service right now.');
    }
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !contactForm.subject.trim() || !contactForm.phone.trim()) return;
    const refCode = generateReferenceCode('ENQ');
    try {
      const resp = await fetch('/api/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enquiryCode: refCode,
          fullName: activeChild?.studentName || user.displayName || 'Parent Enquiry',
          parentName: user.displayName || 'Parent',
          email: user.email || '',
          phone: contactForm.phone.trim(),
          educationLevel: contactForm.educationLevel,
          subject: contactForm.subject.trim(),
          preferredLanguage: 'both',
          learningMode: 'undecided',
          learningMethod: 'undecided',
          consentToContact: true,
          message: contactForm.message.trim() || 'Message submitted from Parent Portal.',
          website: '',
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string; enquiryCode?: string };
      if (!resp.ok) {
        showToast(data.error || 'Could not send message right now. Please try again shortly.');
        return;
      }
      setContactForm({ educationLevel: 'school', subject: '', phone: '', message: '' });
      showToast(`Message sent to centre (${data.enquiryCode || refCode}).`);
    } catch {
      showToast('Enquiry service is temporarily unavailable. Please try again shortly.');
    }
  };

  const requiresLinkedChild = !['applications', 'contact', 'notifications'].includes(activeTab);

  return (
    <PortalShell
      portalTitle="Parent Portal"
      roleLabel="Parent / Guardian"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      headerAction={
        links.length > 0 ? (
          <select
            value={selectedChildId}
            onChange={(e) => setSelectedChildId(e.target.value)}
            aria-label="Select linked child"
            className="text-xs border border-slate-300 rounded-lg px-3 py-2 bg-white text-[#0B1F3A]"
          >
            {links.map((l) => (
              <option key={l.studentId} value={l.studentId}>
                {l.studentName}
              </option>
            ))}
          </select>
        ) : undefined
      }
    >
      {toast && (
        <div className="mb-5 px-4 py-2.5 text-sm text-[#0B1F3A] bg-[#F8F0DC] border border-[#C8A24A]/50 rounded-lg">
          {toast}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-500">Loading linked child records...</p>
      ) : requiresLinkedChild && links.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto space-y-3">
          <h2 className="font-display text-xl font-semibold text-[#0B1F3A]">No children linked yet</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Younger and offline students do not need an account or email. Once the Tuition Center Head creates your child’s record and links it to your Parent account, attendance, marks, assignments, study materials, and fee receipts will appear here.
          </p>
        </div>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Selected Student</p>
                <p className="mt-2 font-display text-xl font-semibold text-[#0B1F3A]">{activeChild?.studentName}</p>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">{activeChild?.studentId}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Attendance Rate</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{attPct}%</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Assignments Shared</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{assignments.length}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Fee Balance Due</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{formatINR(totalDue)}</p>
              </div>
            </div>
          )}

          {activeTab === 'attendance' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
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
                    <tr><td colSpan={4} className="py-6 px-5 text-slate-500">No attendance entries recorded yet.</td></tr>
                  ) : (
                    attendance.map((a) => (
                      <tr key={a.id}>
                        <td className="py-3 px-5 font-mono text-xs">{a.date}</td>
                        <td className="py-3 px-5">{a.className}</td>
                        <td className="py-3 px-5 capitalize">{a.status}</td>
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
                assignments.map((a) => (
                  <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">{a.title}</h3>
                      <span className="text-xs font-mono text-slate-500">Due {a.dueDate} · {a.maxMarks} marks</span>
                    </div>
                    <p className="text-xs text-slate-500">{a.className} · {a.subject}</p>
                    <p className="text-sm text-slate-600">{a.description}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'marks' && (
            <div className="space-y-6">
              {marks.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <div className="h-60">
                    <Suspense fallback={<div className="h-full flex items-center justify-center text-xs text-slate-500">Loading chart...</div>}>
                      <LazyBarChart
                        data={marks.map((m) => ({
                          name: m.examTitle,
                          value: Math.round((m.marksObtained / m.maxMarks) * 100),
                        }))}
                        fill="#0B1F3A"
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
                      <th className="py-3 px-5">Exam</th>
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
                          <td className="py-3 px-5 font-semibold">{m.grade}</td>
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
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">No study materials shared yet.</div>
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
                    No fee ledger assigned yet.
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

              {feeAccounts.length > 0 && (offlinePayEnabled || onlinePayEnabled) ? (
                <form onSubmit={(e) => void handleSubmitPayment(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h3 className="font-display text-base font-semibold text-[#0B1F3A]">Submit Payment</h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <select required value={payForm.feeAccountId} onChange={(e) => setPayForm({ ...payForm, feeAccountId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                      <option value="">Select Ledger</option>
                      {feeAccounts.map((f) => <option key={f.id} value={f.id}>{f.courseTitle}</option>)}
                    </select>
                    {offlinePayEnabled && (
                      <>
                        <input required type="number" min={1} placeholder="Amount" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                        <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value as 'upi' | 'bank_transfer' | 'cash' })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                          <option value="upi">UPI</option>
                          <option value="bank_transfer">Bank Transfer</option>
                          <option value="cash">Cash</option>
                        </select>
                        <input required placeholder="UTR / Reference ID" value={payForm.referenceId} onChange={(e) => setPayForm({ ...payForm, referenceId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {offlinePayEnabled && (
                      <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                        Submit Offline Reference
                      </button>
                    )}
                    {onlinePayEnabled && (
                      <button type="button" onClick={() => void handleTryRazorpay()} className="px-4 py-2 text-sm font-medium border border-[#1D4ED8] text-[#1D4ED8] rounded-lg hover:bg-blue-50 cursor-pointer">
                        Pay Online (Razorpay)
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
                      <tr><td colSpan={5} className="py-6 px-5 text-slate-500">No payments recorded yet.</td></tr>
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

          {activeTab === 'applications' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {applications.length === 0 ? (
                <p className="p-8 text-sm text-slate-500">No admission applications submitted from this account yet.</p>
              ) : (
                applications.map((a) => (
                  <div key={a.id} className="p-5 flex flex-wrap items-start justify-between gap-3 text-sm">
                    <div>
                      <p className="font-medium text-[#0B1F3A]">
                        {a.studentName} <span className="font-mono text-xs text-[#8A6A1E] ml-1.5">{a.applicationCode}</span>
                      </p>
                      <p className="text-xs text-slate-500">{LEVEL_LABELS[a.educationLevel]} ({a.currentClass}) · {a.subjectsInterested}</p>
                      {a.reviewNotes && <p className="text-xs text-slate-700 mt-1">Note: {a.reviewNotes}</p>}
                    </div>
                    <span className="text-xs font-medium capitalize px-2.5 py-1 rounded-md bg-slate-100 text-[#0B1F3A]">
                      {a.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'contact' && (
            <form onSubmit={(e) => void handleContactSubmit(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Contact the Tuition Center</h2>
              <select value={contactForm.educationLevel} onChange={(e) => setContactForm({ ...contactForm, educationLevel: e.target.value as EducationLevel })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                {EDUCATION_LEVEL_ORDER.map((lvl) => (
                  <option key={lvl} value={lvl}>{LEVEL_LABELS[lvl]}</option>
                ))}
              </select>
              <input required placeholder="Phone Number" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <input required placeholder="Topic / Subject" value={contactForm.subject} onChange={(e) => setContactForm({ ...contactForm, subject: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <textarea required rows={4} placeholder="Write your message for the Head or teacher..." value={contactForm.message} onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
                Send Message
              </button>
            </form>
          )}

          {activeTab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {notifications.length === 0 ? (
                <p className="p-8 text-sm text-slate-500">No announcements yet.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="p-5">
                    <p className="font-medium text-sm text-[#0B1F3A]">{n.title}</p>
                    <p className="text-sm text-slate-600 mt-1">{n.message}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}

      {receipt && <ReceiptModal payment={receipt} onClose={() => setReceipt(null)} />}
    </PortalShell>
  );
}
