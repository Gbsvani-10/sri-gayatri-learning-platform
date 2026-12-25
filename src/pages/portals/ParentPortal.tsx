import { useCallback, useEffect, useState } from 'react';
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
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { PortalShell, type PortalNavItem } from '../../components/PortalShell';
import { ReceiptModal } from '../../components/ReceiptModal';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatINR, formatTimestampDate, generateReceiptNumber } from '../../lib/constants';
import type {
  AttendanceRecord,
  FeeAccountRecord,
  FeePaymentRecord,
  MarkRecord,
  NotificationRecord,
  ParentStudentLink,
} from '../../lib/types';

export function ParentPortal() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [links, setLinks] = useState<ParentStudentLink[]>([]);
  const [selectedChildId, setSelectedChildId] = useState('');
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [marks, setMarks] = useState<MarkRecord[]>([]);
  const [feeAccounts, setFeeAccounts] = useState<FeeAccountRecord[]>([]);
  const [payments, setPayments] = useState<FeePaymentRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [receipt, setReceipt] = useState<FeePaymentRecord | null>(null);
  const [toast, setToast] = useState('');
  const [payForm, setPayForm] = useState({ feeAccountId: '', amount: '', method: 'upi' as 'upi' | 'bank_transfer' | 'cash', referenceId: '' });

  const loadLinks = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [lnkSnap, ntfSnap] = await Promise.all([
        getDocs(query(collection(db, 'parentStudentLinks'), where('parentId', '==', user.uid), limit(12))),
        getDocs(query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(30))),
      ]);
      const data = lnkSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ParentStudentLink, 'id'>) }));
      setLinks(data);
      setNotifications(ntfSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationRecord, 'id'>) })));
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
      const [att, mrk, fee, pay] = await Promise.all([
        getDocs(query(collection(db, 'attendance'), where('studentId', '==', studentId), limit(60))),
        getDocs(query(collection(db, 'marks'), where('studentId', '==', studentId), limit(40))),
        getDocs(query(collection(db, 'feeAccounts'), where('studentId', '==', studentId), limit(20))),
        getDocs(query(collection(db, 'payments'), where('studentId', '==', studentId), limit(30))),
      ]);
      setAttendance(att.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) })));
      setMarks(mrk.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MarkRecord, 'id'>) })));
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

  const navItems: PortalNavItem[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'marks', label: 'Academic Progress', icon: BarChart3 },
    { id: 'fees', label: 'Fees & Receipts', icon: Wallet },
    { id: 'notifications', label: 'Notifications', icon: Bell, count: notifications.filter((n) => !n.isRead).length },
  ];

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !activeChild || !payForm.feeAccountId) return;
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
    setToast('Payment submitted for Head verification.');
    setTimeout(() => setToast(''), 4000);
    await loadChildRecords(activeChild.studentId);
  };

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
      ) : links.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto">
          <h2 className="font-display text-xl font-semibold text-[#0B1F3A]">
            No children linked yet
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            For student privacy, parents can only view children explicitly linked by the Tuition Center Head. Please contact the office to authorize the link.
          </p>
        </div>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Selected Student</p>
                <p className="mt-2 font-display text-xl font-semibold text-[#0B1F3A]">{activeChild?.studentName}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Attendance Rate</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{attPct}%</p>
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
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {attendance.map((a) => (
                    <tr key={a.id}>
                      <td className="py-3 px-5 font-mono text-xs">{a.date}</td>
                      <td className="py-3 px-5">{a.className}</td>
                      <td className="py-3 px-5 capitalize">{a.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeTab === 'marks' && (
            <div className="space-y-6">
              {marks.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <div className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={marks.map((m) => ({ name: m.examTitle, pct: Math.round((m.marksObtained / m.maxMarks) * 100) }))}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                        <Tooltip formatter={(val) => `${val}%`} />
                        <Bar dataKey="pct" fill="#0B1F3A" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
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
                    {marks.map((m) => (
                      <tr key={m.id}>
                        <td className="py-3 px-5">{m.examTitle}</td>
                        <td className="py-3 px-5 text-slate-600">{m.subject}</td>
                        <td className="py-3 px-5 text-right font-mono tabular-nums">{m.marksObtained} / {m.maxMarks}</td>
                        <td className="py-3 px-5 font-semibold">{m.grade}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'fees' && (
            <div className="space-y-6">
              {feeAccounts.length > 0 && (
                <form onSubmit={(e) => void handleSubmitPayment(e)} className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
                  <select required value={payForm.feeAccountId} onChange={(e) => setPayForm({ ...payForm, feeAccountId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Ledger</option>
                    {feeAccounts.map((f) => <option key={f.id} value={f.id}>{f.courseTitle}</option>)}
                  </select>
                  <input required type="number" min={1} placeholder="Amount" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value as 'upi' | 'bank_transfer' | 'cash' })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="cash">Cash</option>
                  </select>
                  <input required placeholder="UTR / Reference ID" value={payForm.referenceId} onChange={(e) => setPayForm({ ...payForm, referenceId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Submit</button>
                </form>
              )}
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
                    {payments.map((p) => (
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
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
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
