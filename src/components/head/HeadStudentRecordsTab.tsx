import { useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { Link2, Unlink, UserPlus } from 'lucide-react';
import { db } from '../../lib/firebase';
import { generateOfflineStudentId, normalizeLevelMap } from '../../lib/admissions';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../../lib/constants';
import type {
  CentreSettings,
  ClassBatch,
  EducationLevel,
  EnrollmentRecord,
  LearningMethod,
  LearningMode,
  ParentStudentLink,
  PreferredLanguage,
  StudentRecord,
} from '../../lib/types';

interface Props {
  studentRecords: StudentRecord[];
  actorUid?: string;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  logAction: (action: string, targetType: string, targetId: string, details: string) => Promise<void>;
}

export function HeadStudentRecordsTab({ studentRecords, actorUid, onRefresh, onToast, logAction }: Props) {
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
  const [linkDrafts, setLinkDrafts] = useState<Record<string, string>>({});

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
      const linkRef = linkedUid ? doc(db, 'studentAccountLinks', linkedUid) : null;

      await runTransaction(db, async (tx) => {
        // Strict all-reads-before-writes transaction
        const [settingsSnap, linkSnap] = await Promise.all([
          tx.get(settingsRef),
          linkRef ? tx.get(linkRef) : Promise.resolve(null),
        ]);

        if (linkRef && linkSnap?.exists()) {
          throw new Error(`Auth UID "${linkedUid}" is already linked to another student record.`);
        }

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

        if (linkRef && linkedUid) {
          tx.set(linkRef, {
            accountUid: linkedUid,
            studentId,
            linkedBy: actorUid || 'head',
            linkedAt: serverTimestamp(),
          });
        }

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
      onToast(err instanceof Error ? err.message : 'Could not create student record.');
    } finally {
      setSaving(false);
    }
  };

  const handleLinkAuthUid = async (record: StudentRecord) => {
    const newUid = (linkDrafts[record.id] || '').trim();
    if (!newUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(newUid)) {
      onToast('Enter a valid Firebase Auth UID.');
      return;
    }
    const recRef = doc(db, 'studentRecords', record.id);
    const linkRef = doc(db, 'studentAccountLinks', newUid);
    try {
      const enrSnap = await getDocs(
        query(collection(db, 'enrollments'), where('studentId', '==', record.studentId)),
      );
      const activeClassIds = enrSnap.docs
        .map((d) => d.data() as EnrollmentRecord)
        .filter((e) => e.status === 'active')
        .map((e) => e.classId);

      await runTransaction(db, async (tx) => {
        const [recSnap, linkSnap] = await Promise.all([tx.get(recRef), tx.get(linkRef)]);
        if (!recSnap.exists()) throw new Error('Student record not found.');
        const current = recSnap.data() as StudentRecord;
        if (current.accountUid && current.accountUid !== newUid) {
          throw new Error(`This student is already linked to UID ${current.accountUid}. Unlink it first.`);
        }
        if (linkSnap.exists()) {
          const existing = linkSnap.data() as { studentId: string };
          if (existing.studentId !== record.studentId) {
            throw new Error(`Auth UID "${newUid}" is already linked to student ${existing.studentId}.`);
          }
        }
        tx.update(recRef, {
          accountUid: newUid,
          authUid: newUid,
          hasAuthAccount: true,
          updatedAt: serverTimestamp(),
        });
        tx.set(linkRef, {
          accountUid: newUid,
          studentId: record.studentId,
          linkedBy: actorUid || 'head',
          linkedAt: serverTimestamp(),
        });
        for (const classId of activeClassIds) {
          tx.set(doc(db, 'classAccess', `${classId}_${newUid}`), {
            classId,
            uid: newUid,
            studentId: record.studentId,
            accessType: 'student',
            updatedAt: serverTimestamp(),
          });
        }
      });
      await logAction('student_account_linked', 'studentRecords', record.id, `${record.studentId} <-> ${newUid}`);
      setLinkDrafts((prev) => ({ ...prev, [record.id]: '' }));
      onToast(`Linked Auth UID ${newUid} to ${record.fullName}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not link Auth UID.');
    }
  };

  const handleUnlinkAuthUid = async (record: StudentRecord) => {
    const existingUid = record.accountUid || record.authUid;
    if (!existingUid) return;
    const recRef = doc(db, 'studentRecords', record.id);
    const linkRef = doc(db, 'studentAccountLinks', existingUid);
    try {
      const enrSnap = await getDocs(
        query(collection(db, 'enrollments'), where('studentId', '==', record.studentId)),
      );
      const classIds = enrSnap.docs.map((d) => (d.data() as EnrollmentRecord).classId);
      await runTransaction(db, async (tx) => {
        const recSnap = await tx.get(recRef);
        if (!recSnap.exists()) throw new Error('Student record not found.');
        tx.update(recRef, {
          accountUid: '',
          authUid: '',
          hasAuthAccount: false,
          updatedAt: serverTimestamp(),
        });
        tx.delete(linkRef);
        for (const classId of classIds) {
          tx.delete(doc(db, 'classAccess', `${classId}_${existingUid}`));
        }
      });
      await logAction('student_account_unlinked', 'studentRecords', record.id, `Unlinked ${existingUid}`);
      onToast(`Unlinked Auth UID from ${record.fullName}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not unlink Auth UID.');
    }
  };

  const handleStatusChange = async (record: StudentRecord, status: StudentRecord['status']) => {
    const recRef = doc(db, 'studentRecords', record.id);
    const settingsRef = doc(db, 'settings', 'public');
    try {
      const deactivating = record.status === 'active' && status !== 'active';
      const activeEnrDocs = deactivating
        ? (await getDocs(query(collection(db, 'enrollments'), where('studentId', '==', record.studentId)))).docs.filter(
            (d) => (d.data() as EnrollmentRecord).status === 'active',
          )
        : [];
      const parentLinksSnap = deactivating
        ? await getDocs(query(collection(db, 'parentStudentLinks'), where('studentId', '==', record.studentId)))
        : null;
      const parentIds = parentLinksSnap
        ? parentLinksSnap.docs.map((d) => (d.data() as ParentStudentLink).parentId)
        : [];

      await runTransaction(db, async (tx) => {
        // Read all affected documents BEFORE any writes
        const classRefs = activeEnrDocs.map((d) => doc(db, 'classes', (d.data() as EnrollmentRecord).classId));
        const enrRefs = activeEnrDocs.map((d) => doc(db, 'enrollments', d.id));
        const [recSnap, settingsSnap, classSnaps, enrSnaps] = await Promise.all([
          tx.get(recRef),
          tx.get(settingsRef),
          Promise.all(classRefs.map((ref) => tx.get(ref))),
          Promise.all(enrRefs.map((ref) => tx.get(ref))),
        ]);

        if (!recSnap.exists()) throw new Error('Student record not found.');
        const prev = recSnap.data() as StudentRecord;
        const delta =
          prev.status === 'active' && status !== 'active'
            ? -1
            : prev.status !== 'active' && status === 'active'
              ? 1
              : 0;

        tx.update(recRef, {
          status,
          updatedAt: serverTimestamp(),
        });

        const courseDecrements: Record<string, number> = {};
        if (prev.status === 'active' && status !== 'active') {
          for (let i = 0; i < enrSnaps.length; i += 1) {
            const eSnap = enrSnaps[i];
            if (!eSnap.exists()) continue;
            const eData = eSnap.data() as EnrollmentRecord;
            if (eData.status !== 'active') continue;
            tx.update(enrRefs[i], { status: 'withdrawn' });

            const cSnap = classSnaps[i];
            if (cSnap.exists()) {
              const cData = cSnap.data() as ClassBatch;
              tx.update(classRefs[i], {
                enrolledCount: Math.max(0, Number(cData.enrolledCount ?? 1) - 1),
              });
            }
            if (eData.courseId) {
              courseDecrements[eData.courseId] = (courseDecrements[eData.courseId] ?? 0) + 1;
            }
            if (prev.accountUid) {
              tx.delete(doc(db, 'classAccess', `${eData.classId}_${prev.accountUid}`));
            }
            for (const pid of parentIds) {
              tx.delete(doc(db, 'classAccess', `${eData.classId}_${pid}`));
            }
          }
        }

        if ((delta !== 0 || Object.keys(courseDecrements).length > 0) && settingsSnap.exists()) {
          const sData = settingsSnap.data() as CentreSettings;
          const nextTotal = Math.max(0, Number(sData.enrolledCount ?? 0) + delta);
          const levelMap = normalizeLevelMap(sData.levelEnrolledCounts);
          levelMap[prev.educationLevel] = Math.max(0, levelMap[prev.educationLevel] + delta);
          const courseMap: Record<string, number> = { ...(sData.courseEnrolledCounts ?? {}) };
          for (const [cid, dec] of Object.entries(courseDecrements)) {
            courseMap[cid] = Math.max(0, Number(courseMap[cid] ?? 0) - dec);
          }
          tx.update(settingsRef, {
            enrolledCount: nextTotal,
            levelEnrolledCounts: levelMap,
            courseEnrolledCounts: courseMap,
            updatedAt: serverTimestamp(),
          });
        }
      });

      await logAction(
        'student_record_status',
        'studentRecords',
        record.id,
        `${record.fullName} -> ${status}${deactivating && activeEnrDocs.length > 0 ? ` (withdrew ${activeEnrDocs.length} active enrollment(s))` : ''}`,
      );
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
            No email, phone, or Firebase Auth account is required. Each Firebase Auth UID can be linked to strictly one student record.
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
                  <th className="py-3 px-5">Linked Auth UID (1:1)</th>
                  <th className="py-3 px-5">Source</th>
                  <th className="py-3 px-5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {studentRecords.map((r) => {
                  const linkedUid = r.accountUid || r.authUid || '';
                  return (
                    <tr key={r.id}>
                      <td className="py-3 px-5">
                        <p className="font-medium text-[#0B1F3A]">{r.fullName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{r.studentId}</p>
                      </td>
                      <td className="py-3 px-5 text-xs text-slate-600">
                        {LEVEL_LABELS[r.educationLevel]} {r.currentClass ? `· ${r.currentClass}` : ''}
                      </td>
                      <td className="py-3 px-5">
                        {linkedUid ? (
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                              {linkedUid.slice(0, 12)}…
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleUnlinkAuthUid(r)}
                              className="inline-flex items-center gap-1 text-red-700 hover:underline cursor-pointer"
                            >
                              <Unlink className="w-3 h-3" /> Unlink
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <input
                              placeholder="Firebase Auth UID"
                              value={linkDrafts[r.id] || ''}
                              onChange={(e) => setLinkDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))}
                              className="w-36 text-[11px] font-mono border border-slate-300 rounded px-2 py-1"
                            />
                            <button
                              type="button"
                              onClick={() => void handleLinkAuthUid(r)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#0B1F3A] text-white rounded cursor-pointer"
                            >
                              <Link2 className="w-3 h-3" /> Link
                            </button>
                          </div>
                        )}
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
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
