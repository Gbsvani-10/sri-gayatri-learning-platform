import { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  ClipboardList,
  BarChart3,
  FileText,
  Wallet,
  MessageSquare,
  User,
} from 'lucide-react';
import { PortalShell, type PortalNavItem } from '../../components/PortalShell';
import { AiAssistantPanel } from '../../components/AiAssistantPanel';
import { useAuth } from '../../context/AuthContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { LEVEL_LABELS, computeGrade, formatINR } from '../../lib/constants';
import type {
  AssignmentRecord,
  ClassBatch,
  EnrollmentRecord,
  SubmissionRecord,
  TeacherRateRecord,
  TeachingSessionRecord,
} from '../../lib/types';

export function TeacherPortal() {
  const { user, profile, refreshProfile } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');

  const [classes, setClasses] = useState<ClassBatch[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRecord[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [rateCard, setRateCard] = useState<TeacherRateRecord | null>(null);
  const [sessions, setSessions] = useState<TeachingSessionRecord[]>([]);

  const [attForm, setAttForm] = useState({ classId: '', studentId: '', date: new Date().toISOString().slice(0, 10), status: 'present' as 'present' | 'absent' | 'late' | 'excused', notes: '' });
  const [asgForm, setAsgForm] = useState({ classId: '', title: '', description: '', dueDate: '', maxMarks: 100 });
  const [markForm, setMarkForm] = useState({ classId: '', studentId: '', examTitle: '', marksObtained: '', maxMarks: 100, examDate: new Date().toISOString().slice(0, 10), remarks: '' });
  const [matForm, setMatForm] = useState({ classId: '', title: '', description: '', resourceUrl: '', fileType: 'PDF / Notes' });
  const [sessForm, setSessForm] = useState({ classId: '', date: new Date().toISOString().slice(0, 10), durationHours: 1, notes: '' });
  const [gradeDraft, setGradeDraft] = useState<Record<string, { marks: string; feedback: string }>>({});
  const [profileForm, setProfileForm] = useState({ displayName: profile?.displayName || '', phone: profile?.phone || '', bio: profile?.bio || '' });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 4000);
  };

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [clsSnap, enrSnap, asgSnap, subSnap, rateSnap, sessSnap] = await Promise.all([
        getDocs(query(collection(db, 'classes'), where('teacherId', '==', user.uid), limit(40))),
        getDocs(query(collection(db, 'enrollments'), where('teacherId', '==', user.uid), limit(100))),
        getDocs(query(collection(db, 'assignments'), where('teacherId', '==', user.uid), limit(40))),
        getDocs(query(collection(db, 'submissions'), where('teacherId', '==', user.uid), limit(60))),
        getDocs(query(collection(db, 'teacherRates'), where('teacherId', '==', user.uid), limit(5))),
        getDocs(query(collection(db, 'teachingSessions'), where('teacherId', '==', user.uid), limit(60))),
      ]);

      setClasses(clsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClassBatch, 'id'>) })));
      setEnrollments(enrSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EnrollmentRecord, 'id'>) })));
      setAssignments(asgSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AssignmentRecord, 'id'>) })));
      setSubmissions(subSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubmissionRecord, 'id'>) })));
      setRateCard(
        rateSnap.docs[0]
          ? { id: rateSnap.docs[0].id, ...(rateSnap.docs[0].data() as Omit<TeacherRateRecord, 'id'>) }
          : null,
      );
      setSessions(sessSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TeachingSessionRecord, 'id'>) })));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'teacher-portal');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const reportError = (err: unknown, fallback: string) => {
    const code = (err as { code?: string })?.code;
    if (code === 'permission-denied') {
      showToast('Permission denied. Confirm the class is active and you are the assigned teacher.');
      return;
    }
    showToast(fallback);
  };

  const activeClasses = classes.filter((c) => c.isActive && !c.isArchived);
  const activeClassIds = new Set(activeClasses.map((c) => c.id));
  const activeEnrollments = enrollments.filter(
    (e) => e.status === 'active' && activeClassIds.has(e.classId),
  );

  const totalEarned = sessions.filter((s) => s.status === 'paid').reduce((sum, s) => sum + s.computedAmount, 0);
  const pendingComp = sessions.filter((s) => s.status !== 'paid').reduce((sum, s) => sum + s.computedAmount, 0);
  const ungradedCount = submissions.filter((s) => s.status === 'submitted').length;

  const navItems: PortalNavItem[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'classes', label: 'Classes & Roster', icon: Users },
    { id: 'attendance', label: 'Mark Attendance', icon: CalendarCheck },
    { id: 'assignments', label: 'Assignments', icon: ClipboardList, count: ungradedCount },
    { id: 'marks', label: 'Enter Marks', icon: BarChart3 },
    { id: 'materials', label: 'Study Materials', icon: FileText },
    { id: 'compensation', label: 'Sessions & Pay', icon: Wallet },
    { id: 'ai', label: 'AI Teaching Assistant', icon: MessageSquare },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const handleMarkAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cls = activeClasses.find((c) => c.id === attForm.classId);
    const enr = activeEnrollments.find((x) => x.studentId === attForm.studentId && x.classId === attForm.classId);
    if (!cls || !enr) {
      showToast('Select an active class and an actively enrolled student.');
      return;
    }
    try {
      await addDoc(collection(db, 'attendance'), {
        classId: cls.id,
        className: cls.name,
        studentId: enr.studentId,
        studentName: enr.studentName,
        teacherId: user.uid,
        date: attForm.date,
        status: attForm.status,
        ...(attForm.notes.trim() ? { notes: attForm.notes.trim() } : {}),
        createdAt: serverTimestamp(),
      });
      setAttForm({ ...attForm, notes: '' });
      showToast(`Recorded ${attForm.status} for ${enr.studentName}.`);
    } catch (err) {
      reportError(err, 'Could not record attendance. Please try again.');
    }
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cls = activeClasses.find((c) => c.id === asgForm.classId);
    if (!cls) {
      showToast('Select an active assigned class.');
      return;
    }
    try {
      await addDoc(collection(db, 'assignments'), {
        classId: cls.id,
        className: cls.name,
        subject: cls.subject,
        teacherId: user.uid,
        title: asgForm.title.trim(),
        description: asgForm.description.trim(),
        dueDate: asgForm.dueDate,
        maxMarks: Number(asgForm.maxMarks),
        createdAt: serverTimestamp(),
      });
      setAsgForm({ classId: '', title: '', description: '', dueDate: '', maxMarks: 100 });
      showToast('Assignment published to class.');
      await loadData();
    } catch (err) {
      reportError(err, 'Could not publish assignment.');
    }
  };

  const handleGradeSubmission = async (sub: SubmissionRecord) => {
    const draft = gradeDraft[sub.id];
    if (!draft) return;
    const marksNum = Number(draft.marks);
    if (!Number.isFinite(marksNum) || marksNum < 0) return;
    try {
      await updateDoc(doc(db, 'submissions', sub.id), {
        marks: marksNum,
        feedback: draft.feedback.trim().slice(0, 600),
        status: 'graded',
        updatedAt: serverTimestamp(),
      });
      showToast(`Graded ${sub.studentName}'s submission.`);
      await loadData();
    } catch (err) {
      reportError(err, 'Could not grade submission.');
    }
  };

  const handleAddMarks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cls = activeClasses.find((c) => c.id === markForm.classId);
    const enr = activeEnrollments.find((x) => x.studentId === markForm.studentId && x.classId === markForm.classId);
    if (!cls || !enr) {
      showToast('Select an active class and an actively enrolled student.');
      return;
    }
    const obtained = Number(markForm.marksObtained);
    const max = Number(markForm.maxMarks);
    try {
      await addDoc(collection(db, 'marks'), {
        classId: cls.id,
        className: cls.name,
        examTitle: markForm.examTitle.trim(),
        subject: cls.subject,
        studentId: enr.studentId,
        studentName: enr.studentName,
        teacherId: user.uid,
        marksObtained: obtained,
        maxMarks: max,
        grade: computeGrade(obtained, max),
        examDate: markForm.examDate,
        ...(markForm.remarks.trim() ? { remarks: markForm.remarks.trim() } : {}),
        createdAt: serverTimestamp(),
      });
      setMarkForm({ ...markForm, examTitle: '', marksObtained: '', remarks: '' });
      showToast(`Saved marks for ${enr.studentName}.`);
    } catch (err) {
      reportError(err, 'Could not save examination marks.');
    }
  };

  const handleShareMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cls = activeClasses.find((c) => c.id === matForm.classId);
    if (!cls) {
      showToast('Select an active assigned class.');
      return;
    }
    try {
      await addDoc(collection(db, 'studyMaterials'), {
        classId: cls.id,
        className: cls.name,
        subject: cls.subject,
        teacherId: user.uid,
        title: matForm.title.trim(),
        description: matForm.description.trim(),
        resourceUrl: matForm.resourceUrl.trim(),
        fileType: matForm.fileType.trim(),
        createdAt: serverTimestamp(),
      });
      setMatForm({ classId: '', title: '', description: '', resourceUrl: '', fileType: 'PDF / Notes' });
      showToast('Study material shared.');
    } catch (err) {
      reportError(err, 'Could not share study material.');
    }
  };

  const handleLogSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cls = activeClasses.find((c) => c.id === sessForm.classId);
    if (!cls) {
      showToast('Select an active assigned class.');
      return;
    }
    const duration = Number(sessForm.durationHours);
    const rate = rateCard?.rateAmount ?? 0;
    const computed = rateCard?.rateType === 'per_hour' ? rate * duration : rate;
    try {
      await addDoc(collection(db, 'teachingSessions'), {
        teacherId: user.uid,
        teacherName: profile?.displayName || 'Teacher',
        classId: cls.id,
        className: cls.name,
        date: sessForm.date,
        durationHours: duration,
        rateApplied: rate,
        computedAmount: Math.round(computed),
        status: 'pending',
        ...(sessForm.notes.trim() ? { notes: sessForm.notes.trim() } : {}),
        createdAt: serverTimestamp(),
      });
      setSessForm({ ...sessForm, notes: '' });
      showToast('Teaching session submitted for compensation review.');
      await loadData();
    } catch (err) {
      reportError(err, 'Could not log teaching session.');
    }
  };

  return (
    <PortalShell
      portalTitle="Teacher Portal"
      roleLabel="Faculty Mentor"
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
        <p className="text-sm text-slate-500">Loading faculty workspace...</p>
      ) : (
        <>
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Assigned Active Classes</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{activeClasses.length}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Active Enrollments</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{activeEnrollments.length}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Pending Reviews</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-[#0B1F3A] tabular-nums">{ungradedCount}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs text-slate-500">Paid / Pending Comp.</p>
                <p className="mt-2 font-mono text-lg font-semibold text-[#0B1F3A] tabular-nums">
                  {formatINR(totalEarned)} / {formatINR(pendingComp)}
                </p>
              </div>
            </div>
          )}

          {activeTab === 'classes' && (
            <div className="space-y-4">
              {activeClasses.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
                  No active classes have been assigned to your account by the Head yet.
                </div>
              ) : (
                activeClasses.map((cls) => {
                  const roster = activeEnrollments.filter((e) => e.classId === cls.id);
                  return (
                    <div key={cls.id} className="bg-white border border-slate-200 rounded-xl p-6">
                      <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">{cls.name}</h2>
                      <p className="text-xs text-slate-500 mt-1">
                        {LEVEL_LABELS[cls.level]} · {cls.subject} · {cls.mode} · {cls.scheduleText}
                      </p>
                      <p className="text-xs font-medium text-slate-700 mt-4 mb-2">
                        Active Students ({roster.length})
                      </p>
                      <p className="text-sm text-slate-600">
                        {roster.map((r) => r.studentName).join(', ') || 'No students actively enrolled yet.'}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {activeTab === 'attendance' && (
            <form onSubmit={(e) => void handleMarkAttendance(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Mark Daily Attendance</h2>
              <select required value={attForm.classId} onChange={(e) => setAttForm({ ...attForm, classId: e.target.value, studentId: '' })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                <option value="">Select Active Class</option>
                {activeClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select required value={attForm.studentId} onChange={(e) => setAttForm({ ...attForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                <option value="">Select Student</option>
                {activeEnrollments.filter((e) => e.classId === attForm.classId).map((s) => (
                  <option key={s.studentId} value={s.studentId}>{s.studentName}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <input type="date" required value={attForm.date} onChange={(e) => setAttForm({ ...attForm, date: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                <select value={attForm.status} onChange={(e) => setAttForm({ ...attForm, status: e.target.value as 'present' | 'absent' | 'late' | 'excused' })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="late">Late</option>
                  <option value="excused">Excused</option>
                </select>
              </div>
              <input placeholder="Optional note" value={attForm.notes} onChange={(e) => setAttForm({ ...attForm, notes: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Save Attendance</button>
            </form>
          )}

          {activeTab === 'assignments' && (
            <div className="space-y-6">
              <form onSubmit={(e) => void handleCreateAssignment(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Create Assignment ({assignments.length} active)</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <select required value={asgForm.classId} onChange={(e) => setAsgForm({ ...asgForm, classId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                    <option value="">Select Active Class</option>
                    {activeClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <input required placeholder="Assignment Title" value={asgForm.title} onChange={(e) => setAsgForm({ ...asgForm, title: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                  <input type="date" required value={asgForm.dueDate} onChange={(e) => setAsgForm({ ...asgForm, dueDate: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                </div>
                <textarea required rows={3} placeholder="Instructions and questions..." value={asgForm.description} onChange={(e) => setAsgForm({ ...asgForm, description: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
                <button type="submit" className="px-5 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Publish Assignment</button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h3 className="font-display text-lg font-semibold text-[#0B1F3A]">Student Submissions</h3>
                {submissions.length === 0 ? (
                  <p className="text-sm text-slate-500">No submissions yet.</p>
                ) : (
                  submissions.map((s) => (
                    <div key={s.id} className="border border-slate-200 rounded-lg p-4 space-y-2 text-sm">
                      <p className="font-medium text-[#0B1F3A]">{s.studentName} · {s.assignmentTitle} <span className="text-xs text-slate-500 capitalize">({s.status})</span></p>
                      <p className="text-slate-600">{s.content}</p>
                      {s.status !== 'graded' ? (
                        <div className="flex flex-wrap gap-2 pt-2">
                          <input type="number" placeholder="Marks" value={gradeDraft[s.id]?.marks || ''} onChange={(e) => setGradeDraft({ ...gradeDraft, [s.id]: { marks: e.target.value, feedback: gradeDraft[s.id]?.feedback || '' } })} className="w-24 text-xs border border-slate-300 rounded px-2.5 py-1.5" />
                          <input placeholder="Feedback..." value={gradeDraft[s.id]?.feedback || ''} onChange={(e) => setGradeDraft({ ...gradeDraft, [s.id]: { marks: gradeDraft[s.id]?.marks || '', feedback: e.target.value } })} className="flex-1 text-xs border border-slate-300 rounded px-2.5 py-1.5" />
                          <button type="button" onClick={() => void handleGradeSubmission(s)} className="px-3 py-1.5 text-xs bg-[#1D4ED8] text-white rounded cursor-pointer">Grade</button>
                        </div>
                      ) : (
                        <p className="text-xs text-emerald-700">Graded: {s.marks} · {s.feedback}</p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'marks' && (
            <form onSubmit={(e) => void handleAddMarks(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Enter Examination Marks</h2>
              <select required value={markForm.classId} onChange={(e) => setMarkForm({ ...markForm, classId: e.target.value, studentId: '' })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                <option value="">Select Active Class</option>
                {activeClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select required value={markForm.studentId} onChange={(e) => setMarkForm({ ...markForm, studentId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                <option value="">Select Student</option>
                {activeEnrollments.filter((e) => e.classId === markForm.classId).map((s) => (
                  <option key={s.studentId} value={s.studentId}>{s.studentName}</option>
                ))}
              </select>
              <input required placeholder="Exam Title (e.g. Unit Test 1)" value={markForm.examTitle} onChange={(e) => setMarkForm({ ...markForm, examTitle: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <div className="grid grid-cols-3 gap-3">
                <input required type="number" min={0} placeholder="Obtained" value={markForm.marksObtained} onChange={(e) => setMarkForm({ ...markForm, marksObtained: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                <input required type="number" min={1} placeholder="Max Marks" value={markForm.maxMarks} onChange={(e) => setMarkForm({ ...markForm, maxMarks: Number(e.target.value) })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                <input required type="date" value={markForm.examDate} onChange={(e) => setMarkForm({ ...markForm, examDate: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
              </div>
              <input placeholder="Remarks" value={markForm.remarks} onChange={(e) => setMarkForm({ ...markForm, remarks: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Save Marks</button>
            </form>
          )}

          {activeTab === 'materials' && (
            <form onSubmit={(e) => void handleShareMaterial(e)} className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Share Study Material</h2>
              <select required value={matForm.classId} onChange={(e) => setMatForm({ ...matForm, classId: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white">
                <option value="">Select Active Class</option>
                {activeClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <input required placeholder="Material Title" value={matForm.title} onChange={(e) => setMatForm({ ...matForm, title: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <input required type="url" placeholder="https:// link to PDF or study notes" value={matForm.resourceUrl} onChange={(e) => setMatForm({ ...matForm, resourceUrl: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <textarea required rows={3} placeholder="Brief description" value={matForm.description} onChange={(e) => setMatForm({ ...matForm, description: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
              <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Share Resource</button>
            </form>
          )}

          {activeTab === 'compensation' && (
            <div className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <p className="text-xs text-slate-500">Configured Compensation Rate</p>
                <p className="font-mono text-2xl font-semibold text-[#0B1F3A] mt-1 tabular-nums">
                  {rateCard
                    ? `${formatINR(rateCard.rateAmount)} / ${rateCard.rateType === 'per_hour' ? 'hour' : 'class'}`
                    : 'Not yet configured by Head'}
                </p>
              </div>

              <form onSubmit={(e) => void handleLogSession(e)} className="bg-white border border-slate-200 rounded-xl p-6 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <select required value={sessForm.classId} onChange={(e) => setSessForm({ ...sessForm, classId: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white">
                  <option value="">Select Active Class</option>
                  {activeClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <input type="date" required value={sessForm.date} onChange={(e) => setSessForm({ ...sessForm, date: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                <input type="number" step="0.5" min="0.5" max="12" value={sessForm.durationHours} onChange={(e) => setSessForm({ ...sessForm, durationHours: Number(e.target.value) })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
                <button type="submit" className="px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Log Session</button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-5">Date</th>
                      <th className="py-3 px-5">Class</th>
                      <th className="py-3 px-5 text-right">Duration</th>
                      <th className="py-3 px-5 text-right">Computed</th>
                      <th className="py-3 px-5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-3 px-5 font-mono text-xs">{s.date}</td>
                        <td className="py-3 px-5">{s.className}</td>
                        <td className="py-3 px-5 text-right font-mono">{s.durationHours}h</td>
                        <td className="py-3 px-5 text-right font-mono tabular-nums">{formatINR(s.computedAmount)}</td>
                        <td className="py-3 px-5 text-xs capitalize">{s.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'ai' && <AiAssistantPanel portalRole="teacher" />}

          {activeTab === 'profile' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!user) return;
                void updateDoc(doc(db, 'profiles', user.uid), {
                  displayName: profileForm.displayName.trim(),
                  phone: profileForm.phone.trim(),
                  bio: profileForm.bio.trim(),
                  updatedAt: serverTimestamp(),
                })
                  .then(() => {
                    void refreshProfile();
                    showToast('Profile saved.');
                  })
                  .catch((err) => reportError(err, 'Could not update profile.'));
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 max-w-lg space-y-4"
            >
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Faculty Profile</h2>
              <input required value={profileForm.displayName} onChange={(e) => setProfileForm({ ...profileForm, displayName: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" placeholder="Display name" />
              <input value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" placeholder="Phone" />
              <textarea rows={3} value={profileForm.bio} onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" placeholder="Subjects & teaching background" />
              <button type="submit" className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">Save Profile</button>
            </form>
          )}
        </>
      )}
    </PortalShell>
  );
}
