import { useState } from 'react';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { UserPlus } from 'lucide-react';
import { db } from '../../lib/firebase';
import { generateOfflineStudentId, normalizeLevelMap } from '../../lib/admissions';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../../lib/constants';
import type {
  CentreSettings,
  EducationLevel,
  LearningMethod,
  LearningMode,
  PreferredLanguage,
  StudentRecord,
} from '../../lib/types';

interface Props {
  studentRecords: StudentRecord[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  logAction: (action: string, targetType: string, targetId: string, details: string) => Promise<void>;
}

export function HeadStudentRecordsTab({ studentRecords, onRefresh, onToast, logAction }: Props) {
  const [form, setForm] = useState({
    fullName: '',
    educationLevel: 'school' as EducationLevel,
    currentClass: '',
    subjects: '',
    preferredLanguage: 'both' as PreferredLanguage,
    learningMode: 'individual' as LearningMode,
    learningMethod: 'offline' as LearningMethod,
    guardianName: '',
    guardianPhone: '',
    email: '',
    phone: '',
    accountUid: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.fullName.trim().length < 2) return;
    setSaving(true);
    try {
      const studentId = generateOfflineStudentId();
      const subjects = form.subjects
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);
      const linkedUid = form.accountUid.trim();
      const studentRef = doc(db, 'studentRecords', studentId);
      const settingsRef = doc(db, 'settings', 'public');

      await runTransaction(db, async (tx) => {
        const settingsSnap = await tx.get(settingsRef);
        tx.set(studentRef, {
          studentId,
          fullName: form.fullName.trim(),
          educationLevel: form.educationLevel,
          ...(form.currentClass.trim() ? { currentClass: form.currentClass.trim() } : {}),
          subjects: subjects.length > 0 ? subjects : ['All subjects'],
          preferredLanguage: form.preferredLanguage,
          learningMode: form.learningMode,
          learningMethod: form.learningMethod,
          ...(form.guardianName.trim() ? { guardianName: form.guardianName.trim() } : {}),
          ...(form.guardianPhone.trim() ? { guardianPhone: form.guardianPhone.trim() } : {}),
          ...(form.email.trim() ? { email: form.email.trim() } : {}),
          ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
          hasAuthAccount: Boolean(linkedUid),
          ...(linkedUid ? { accountUid: linkedUid, authUid: linkedUid } : {}),
          status: 'active',
          enrollmentSource: 'manual',
          ...(form.notes.trim() ? { notes: form.notes.trim().slice(0, 600) } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (settingsSnap.exists()) {
          const sData = settingsSnap.data() as CentreSettings;
          const nextTotal = Math.max(0, Number(sData.enrolledCount ?? 0)) + 1;
          const levelMap = normalizeLevelMap(sData.levelEnrolledCounts);
          levelMap[form.educationLevel] = Math.max(0, levelMap[form.educationLevel]) + 1;
          const cap = Math.max(0, Number(sData.intakeCapacityTotal ?? 0));
          tx.update(settingsRef, {
            enrolledCount: nextTotal,
            levelEnrolledCounts: levelMap,
            ...(cap > 0 && nextTotal >= cap ? { admissionStatus: 'full', admissionsOpen: false, statusLabel: 'Intake Full' } : {}),
            updatedAt: serverTimestamp(),
          });
        }
      });

      await logAction('student_record_created', 'studentRecords', studentId, `Offline student ${form.fullName.trim()}`);
      setForm({
        fullName: '',
        educationLevel: 'school',
        currentClass: '',
        subjects: '',
        preferredLanguage: 'both',
        learningMode: 'individual',
        learningMethod: 'offline',
        guardianName: '',
        guardianPhone: '',
        email: '',
        phone: '',
        accountUid: '',
        notes: '',
      });
      onToast(`Created student record ${studentId}.`);
      await onRefresh();
    } catch (err) {
      console.error(err);
      onToast('Could not create student record.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (record: StudentRecord, status: StudentRecord['status']) => {
    const recRef = doc(db, 'studentRecords', record.id);
    const settingsRef = doc(db, 'settings', 'public');
    try {
      await runTransaction(db, async (tx) => {
        const [recSnap, settingsSnap] = await Promise.all([tx.get(recRef), tx.get(settingsRef)]);
        if (!recSnap.exists()) throw new Error('Student record not found.');
        const prev = recSnap.data() as StudentRecord;
        tx.update(recRef, {
          status,
          updatedAt: serverTimestamp(),
        });

        const delta =
          prev.status === 'active' && status !== 'active'
            ? -1
            : prev.status !== 'active' && status === 'active'
              ? 1
              : 0;
        if (delta !== 0 && settingsSnap.exists()) {
          const sData = settingsSnap.data() as CentreSettings;
          const nextTotal = Math.max(0, Number(sData.enrolledCount ?? 0) + delta);
          const levelMap = normalizeLevelMap(sData.levelEnrolledCounts);
          levelMap[prev.educationLevel] = Math.max(0, levelMap[prev.educationLevel] + delta);
          tx.update(settingsRef, {
            enrolledCount: nextTotal,
            levelEnrolledCounts: levelMap,
            updatedAt: serverTimestamp(),
          });
        }
      });
      await logAction('student_record_status', 'studentRecords', record.id, `${record.fullName} -> ${status}`);
      onToast(`Updated ${record.fullName} to ${status}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update student status.');
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={(e) => void handleCreate(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Add Offline / Manual Student Record</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            No email, phone, or Firebase Auth account is required. You can enroll this student in batches, track attendance/marks/fees, and link a Parent account at any time.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <input required placeholder="Student Full Name *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <select value={form.educationLevel} onChange={(e) => setForm({ ...form, educationLevel: e.target.value as EducationLevel })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
            {EDUCATION_LEVEL_ORDER.map((lvl) => (
              <option key={lvl} value={lvl}>{LEVEL_LABELS[lvl]}</option>
            ))}
          </select>
          <input placeholder="Class / Course (optional)" value={form.currentClass} onChange={(e) => setForm({ ...form, currentClass: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input placeholder="Subjects (comma separated)" value={form.subjects} onChange={(e) => setForm({ ...form, subjects: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <select value={form.preferredLanguage} onChange={(e) => setForm({ ...form, preferredLanguage: e.target.value as PreferredLanguage })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
            <option value="english">English</option>
            <option value="telugu">Telugu</option>
            <option value="both">Both (English &amp; Telugu)</option>
          </select>
          <select value={form.learningMode} onChange={(e) => setForm({ ...form, learningMode: e.target.value as LearningMode })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
            <option value="individual">Individual (1:1)</option>
            <option value="group">Group</option>
            <option value="undecided">Undecided</option>
          </select>
          <input placeholder="Guardian Name (optional)" value={form.guardianName} onChange={(e) => setForm({ ...form, guardianName: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input placeholder="Guardian Phone (optional)" value={form.guardianPhone} onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input placeholder="Student Email (optional)" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input placeholder="Linked Auth UID (optional)" value={form.accountUid} onChange={(e) => setForm({ ...form, accountUid: e.target.value })} className="text-sm font-mono border border-slate-300 rounded-lg px-3 py-2" />
          <input placeholder="Notes (optional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer disabled:opacity-50">
            <UserPlus className="w-4 h-4" /> {saving ? 'Creating...' : 'Create Student Record'}
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Offline &amp; Manual Student Records</h2>
          <span className="text-xs font-mono text-slate-500">{studentRecords.length} total</span>
        </div>
        {studentRecords.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No offline student records created yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Student ID / Name</th>
                  <th className="py-3 px-5">Level / Class</th>
                  <th className="py-3 px-5">Guardian</th>
                  <th className="py-3 px-5">Source</th>
                  <th className="py-3 px-5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {studentRecords.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-5">
                      <p className="font-medium text-[#0B1F3A]">{r.fullName}</p>
                      <p className="font-mono text-[11px] text-slate-500">{r.studentId}</p>
                    </td>
                    <td className="py-3 px-5 text-xs text-slate-600">
                      {LEVEL_LABELS[r.educationLevel]} {r.currentClass ? `· ${r.currentClass}` : ''}
                    </td>
                    <td className="py-3 px-5 text-xs text-slate-600">
                      {r.guardianName || '—'} {r.guardianPhone ? `(${r.guardianPhone})` : ''}
                    </td>
                    <td className="py-3 px-5 text-xs capitalize text-slate-600">{r.enrollmentSource}</td>
                    <td className="py-3 px-5 text-right">
                      <select
                        value={r.status}
                        onChange={(e) => void handleStatusChange(r, e.target.value as StudentRecord['status'])}
                        className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        <option value="graduated">Graduated</option>
                        <option value="withdrawn">Withdrawn</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
