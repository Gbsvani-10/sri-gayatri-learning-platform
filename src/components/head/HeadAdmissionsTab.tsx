import { useState } from 'react';
import {
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { Download, Check, X, MessageSquare, UserPlus } from 'lucide-react';
import { db } from '../../lib/firebase';
import {
  buildCsvDocument,
  checkCapacityAllowsEnrollment,
  computeAvailableSeats,
  generateOfflineStudentId,
  normalizeLevelMap,
  resolveAdmissionStatus,
} from '../../lib/admissions';
import { DEFAULT_CENTRE_SETTINGS, EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../../lib/constants';
import type {
  AdmissionApplicationRecord,
  AdmissionStatus,
  CentreSettings,
  ClassBatch,
  EducationLevel,
  EnquiryRecord,
  LevelNumberMap,
  WaitingListRecord,
} from '../../lib/types';

function downloadCsv(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

interface Props {
  settings: CentreSettings;
  enquiries: EnquiryRecord[];
  applications: AdmissionApplicationRecord[];
  waitingList: WaitingListRecord[];
  classes: ClassBatch[];
  onRefresh: () => Promise<void>;
  onSettingsSaved: () => Promise<void>;
  onToast: (msg: string) => void;
  logAction: (action: string, targetType: string, targetId: string, details: string) => Promise<void>;
}

export function HeadAdmissionsTab({
  settings,
  enquiries,
  applications,
  waitingList,
  classes,
  onRefresh,
  onSettingsSaved,
  onToast,
  logAction,
}: Props) {
  const currentStatus = resolveAdmissionStatus(settings);
  const [admissionStatus, setAdmissionStatus] = useState<AdmissionStatus>(currentStatus);
  const [interestEnabled, setInterestEnabled] = useState(settings.interestRegistrationEnabled !== false);
  const [waitlistEnabled, setWaitlistEnabled] = useState(Boolean(settings.waitingListEnabled));
  const [offlinePayEnabled, setOfflinePayEnabled] = useState(Boolean(settings.offlinePaymentsEnabled));
  const [onlinePayEnabled, setOnlinePayEnabled] = useState(Boolean(settings.onlinePaymentsEnabled));
  const [totalCapacity, setTotalCapacity] = useState<number>(settings.intakeCapacityTotal ?? 0);
  const [levelCapacities, setLevelCapacities] = useState<LevelNumberMap>(() =>
    normalizeLevelMap(settings.levelCapacities),
  );
  const [savingControls, setSavingControls] = useState(false);

  const [selectedBatchByApp, setSelectedBatchByApp] = useState<Record<string, string>>({});
  const [reviewNotesByApp, setReviewNotesByApp] = useState<Record<string, string>>({});

  const pendingApps = applications.filter((a) => a.status === 'pending');
  const approvedApps = applications.filter((a) => a.status === 'approved');
  const rejectedApps = applications.filter((a) => a.status === 'rejected');
  const enrolledApps = applications.filter((a) => a.status === 'enrolled');
  const activeWaitlist = waitingList.filter((w) => w.status === 'waiting');

  const enrolledTotal = settings.enrolledCount ?? 0;
  const levelEnrolled = normalizeLevelMap(settings.levelEnrolledCounts);
  const availableSeats = computeAvailableSeats(settings.intakeCapacityTotal, enrolledTotal);

  const activeBatches = classes.filter((c) => c.isActive && !c.isArchived);

  const handleSaveControls = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingControls(true);
    try {
      const nextStatusLabel =
        admissionStatus === 'open'
          ? 'Admissions Open'
          : admissionStatus === 'full'
            ? 'Intake Full · Waiting List'
            : settings.statusLabel || DEFAULT_CENTRE_SETTINGS.statusLabel;

      await setDoc(doc(db, 'settings', 'public'), {
        ...DEFAULT_CENTRE_SETTINGS,
        ...settings,
        admissionStatus,
        admissionsOpen: admissionStatus === 'open',
        interestRegistrationEnabled: interestEnabled,
        waitingListEnabled: waitlistEnabled,
        offlinePaymentsEnabled: offlinePayEnabled,
        onlinePaymentsEnabled: onlinePayEnabled,
        intakeCapacityTotal: Math.max(0, Number(totalCapacity) || 0),
        enrolledCount: Math.max(0, Number(settings.enrolledCount ?? 0) || 0),
        levelCapacities: normalizeLevelMap(levelCapacities),
        levelEnrolledCounts: levelEnrolled,
        statusLabel: nextStatusLabel,
        updatedAt: serverTimestamp(),
      });
      await logAction('admission_controls_updated', 'settings', 'public', `status=${admissionStatus}, cap=${totalCapacity}`);
      await onSettingsSaved();
      onToast('Admission & payment controls saved.');
    } catch (err) {
      console.error('Failed to save controls:', err);
      onToast('Could not save settings. Please try again.');
    } finally {
      setSavingControls(false);
    }
  };

  const handleUpdateAppStatus = async (
    app: AdmissionApplicationRecord,
    status: 'approved' | 'rejected' | 'more_info_requested',
  ) => {
    const notes = (reviewNotesByApp[app.id] || '').trim();
    await updateDoc(doc(db, 'admissionApplications', app.id), {
      status,
      ...(notes ? { reviewNotes: notes.slice(0, 600) } : {}),
      updatedAt: serverTimestamp(),
    });
    await logAction(`application_${status}`, 'admissionApplications', app.id, `${app.applicationCode} -> ${status}`);
    onToast(`Application ${app.applicationCode} marked ${status.replace(/_/g, ' ')}.`);
    await onRefresh();
  };

  const handleAtomicEnroll = async (app: AdmissionApplicationRecord) => {
    const chosenBatchId = selectedBatchByApp[app.id] || app.assignedBatchId || '';
    if (app.status === 'enrolled') {
      onToast('This application is already enrolled.');
      return;
    }

    const newStudentId = generateOfflineStudentId();
    const settingsRef = doc(db, 'settings', 'public');
    const appRef = doc(db, 'admissionApplications', app.id);
    const studentRef = doc(db, 'studentRecords', newStudentId);
    const batchRef = chosenBatchId ? doc(db, 'classes', chosenBatchId) : null;

    try {
      await runTransaction(db, async (tx) => {
        const [settingsSnap, appSnap, batchSnap] = await Promise.all([
          tx.get(settingsRef),
          tx.get(appRef),
          batchRef ? tx.get(batchRef) : Promise.resolve(null),
        ]);

        if (!appSnap.exists()) throw new Error('Application no longer exists.');
        const latestApp = appSnap.data() as AdmissionApplicationRecord;
        if (latestApp.status === 'enrolled') throw new Error('Application is already enrolled.');

        const latestSettings = (settingsSnap.exists() ? settingsSnap.data() : DEFAULT_CENTRE_SETTINGS) as CentreSettings;
        const currTotalEnrolled = Math.max(0, Number(latestSettings.enrolledCount ?? 0) || 0);
        const currTotalCap = Math.max(0, Number(latestSettings.intakeCapacityTotal ?? 0) || 0);
        const currLevelCaps = normalizeLevelMap(latestSettings.levelCapacities);
        const currLevelEnrolled = normalizeLevelMap(latestSettings.levelEnrolledCounts);

        const batchData = batchSnap && batchSnap.exists() ? (batchSnap.data() as ClassBatch) : null;
        if (batchRef && (!batchData || batchData.isArchived)) {
          throw new Error('Selected batch is unavailable or archived.');
        }

        const capCheck = checkCapacityAllowsEnrollment({
          totalCapacity: currTotalCap,
          totalEnrolled: currTotalEnrolled,
          levelCapacity: currLevelCaps[latestApp.educationLevel],
          levelEnrolled: currLevelEnrolled[latestApp.educationLevel],
          batchCapacity: batchData ? Math.max(0, Number(batchData.maxStudents ?? 0)) : 0,
          batchEnrolled: batchData ? Math.max(0, Number(batchData.enrolledCount ?? 0)) : 0,
        });

        if (!capCheck.allowed) {
          throw new Error(capCheck.reason || 'Capacity limit reached.');
        }

        const subjects = latestApp.subjectsInterested
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 20);

        tx.set(studentRef, {
          studentId: newStudentId,
          fullName: latestApp.studentName,
          educationLevel: latestApp.educationLevel,
          currentClass: latestApp.currentClass,
          subjects: subjects.length > 0 ? subjects : ['General'],
          preferredLanguage: latestApp.preferredLanguage,
          learningMode: latestApp.learningMode,
          learningMethod: latestApp.learningMethod,
          guardianName: latestApp.parentName,
          guardianPhone: latestApp.contactPhone,
          ...(latestApp.email ? { email: latestApp.email } : {}),
          hasAuthAccount: false,
          status: 'active',
          enrollmentSource: 'application',
          notes: `Created from application ${latestApp.applicationCode}`,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (batchRef && batchData) {
          const enrollmentRef = doc(db, 'enrollments', `${chosenBatchId}_${newStudentId}`);
          tx.set(enrollmentRef, {
            classId: chosenBatchId,
            className: batchData.name,
            courseId: batchData.courseId,
            studentId: newStudentId,
            studentName: latestApp.studentName,
            teacherId: batchData.teacherId,
            status: 'active',
            createdAt: serverTimestamp(),
          });
          tx.update(batchRef, {
            enrolledCount: Math.max(0, Number(batchData.enrolledCount ?? 0)) + 1,
          });
        }

        const nextTotalEnrolled = currTotalEnrolled + 1;
        const nextLevelEnrolled: LevelNumberMap = {
          ...currLevelEnrolled,
          [latestApp.educationLevel]: currLevelEnrolled[latestApp.educationLevel] + 1,
        };
        const autoFull = currTotalCap > 0 && nextTotalEnrolled >= currTotalCap;

        if (settingsSnap.exists()) {
          tx.update(settingsRef, {
            enrolledCount: nextTotalEnrolled,
            levelEnrolledCounts: nextLevelEnrolled,
            ...(autoFull ? { admissionStatus: 'full', admissionsOpen: false } : {}),
            updatedAt: serverTimestamp(),
          });
        }

        tx.update(appRef, {
          status: 'enrolled',
          linkedStudentRecordId: newStudentId,
          ...(chosenBatchId ? { assignedBatchId: chosenBatchId } : {}),
          ...(batchData?.teacherId ? { assignedTeacherId: batchData.teacherId } : {}),
          updatedAt: serverTimestamp(),
        });
      });

      await logAction('application_enrolled', 'admissionApplications', app.id, `${app.applicationCode} -> ${newStudentId}`);
      onToast(`Enrolled ${app.studentName} (${newStudentId}).`);
      await Promise.all([onRefresh(), onSettingsSaved()]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Enrollment failed.');
    }
  };

  const handleWaitlistStatus = async (entry: WaitingListRecord, status: WaitingListRecord['status']) => {
    await updateDoc(doc(db, 'waitingList', entry.id), { status, updatedAt: serverTimestamp() });
    await logAction('waitlist_updated', 'waitingList', entry.id, `${entry.waitlistCode} -> ${status}`);
    onToast(`Waiting list entry marked ${status}.`);
    await onRefresh();
  };

  const exportEnquiriesCsv = () => {
    const csv = buildCsvDocument(
      ['Ref Code', 'Student Name', 'Parent Name', 'Phone', 'Email', 'Level', 'Class', 'Subjects', 'Language', 'Mode', 'Format', 'Status', 'Message'],
      enquiries.map((e) => [
        e.enquiryCode || e.id,
        e.fullName,
        e.parentName || '',
        e.phone,
        e.email || '',
        LEVEL_LABELS[e.educationLevel],
        e.currentClass || '',
        e.subject,
        e.preferredLanguage || '',
        e.learningMode || '',
        e.learningMethod || '',
        e.status,
        e.message,
      ]),
    );
    downloadCsv('sri-gayatri-enquiries.csv', csv);
  };

  const exportApplicationsCsv = () => {
    const csv = buildCsvDocument(
      ['App Code', 'Student Name', 'Parent Name', 'Phone', 'Email', 'Level', 'Class', 'Subjects', 'Language', 'Mode', 'Format', 'Status', 'Student ID', 'Review Notes'],
      applications.map((a) => [
        a.applicationCode,
        a.studentName,
        a.parentName,
        a.contactPhone,
        a.email || '',
        LEVEL_LABELS[a.educationLevel],
        a.currentClass,
        a.subjectsInterested,
        a.preferredLanguage,
        a.learningMode,
        a.learningMethod,
        a.status,
        a.linkedStudentRecordId || '',
        a.reviewNotes || '',
      ]),
    );
    downloadCsv('sri-gayatri-applications.csv', csv);
  };

  const exportWaitlistCsv = () => {
    const csv = buildCsvDocument(
      ['Waitlist Code', 'Student Name', 'Parent Name', 'Phone', 'Email', 'Level', 'Class', 'Subjects', 'Status'],
      waitingList.map((w) => [
        w.waitlistCode,
        w.studentName,
        w.parentName,
        w.contactPhone,
        w.email || '',
        LEVEL_LABELS[w.educationLevel],
        w.currentClass || '',
        w.subjectsInterested || '',
        w.status,
      ]),
    );
    downloadCsv('sri-gayatri-waitlist.csv', csv);
  };

  return (
    <div className="space-y-6">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Admission Status', value: currentStatus.toUpperCase() },
          { label: 'Total Enquiries', value: enquiries.length },
          { label: 'Pending Apps', value: pendingApps.length },
          { label: 'Approved / Rejected', value: `${approvedApps.length} / ${rejectedApps.length}` },
          { label: 'Enrolled (Counter)', value: enrolledTotal },
          { label: 'Total Capacity', value: settings.intakeCapacityTotal && settings.intakeCapacityTotal > 0 ? settings.intakeCapacityTotal : 'Unset' },
          { label: 'Available Seats', value: availableSeats !== null ? availableSeats : 'Unset' },
          { label: 'Active Waitlist', value: `${activeWaitlist.length} (${enrolledApps.length} enrolled via apps)` },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-[11px] text-slate-500">{k.label}</p>
            <p className="mt-1.5 font-mono text-lg font-semibold text-[#0B1F3A] tabular-nums">{k.value}</p>
          </div>
        ))}
      </div>

      {/* Controls */}
      <form onSubmit={(e) => void handleSaveControls(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Admission, Capacity &amp; Payment Controls</h2>
          <span className="text-xs text-slate-500">Enforced publicly and inside Firestore security rules</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-600 mb-1" htmlFor="adm-status">Admission Status</label>
            <select
              id="adm-status"
              value={admissionStatus}
              onChange={(e) => setAdmissionStatus(e.target.value as AdmissionStatus)}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white"
            >
              <option value="closed">Closed (Interest Registration Only)</option>
              <option value="open">Open (Accepting Applications)</option>
              <option value="full">Full (Intake Reached)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1" htmlFor="adm-cap">Total Intake Capacity (0 = unset)</label>
            <input
              id="adm-cap"
              type="number"
              min={0}
              max={100000}
              value={totalCapacity}
              onChange={(e) => setTotalCapacity(Number(e.target.value))}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 font-mono"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingControls}
              className="w-full px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 cursor-pointer"
            >
              {savingControls ? 'Saving...' : 'Save Controls'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-slate-700">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={interestEnabled} onChange={(e) => setInterestEnabled(e.target.checked)} />
            <span>Interest registration open</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={waitlistEnabled} onChange={(e) => setWaitlistEnabled(e.target.checked)} />
            <span>Waiting list enabled</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={offlinePayEnabled} onChange={(e) => setOfflinePayEnabled(e.target.checked)} />
            <span>Offline payment forms</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={onlinePayEnabled} onChange={(e) => setOnlinePayEnabled(e.target.checked)} />
            <span>Online Razorpay checkout</span>
          </label>
        </div>

        <div>
          <p className="text-xs font-medium text-slate-600 mb-2">Per-Level Capacity Limits (0 = unset)</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {EDUCATION_LEVEL_ORDER.map((lvl: EducationLevel) => (
              <div key={lvl}>
                <label className="block text-[11px] text-slate-500 mb-1 truncate" title={LEVEL_LABELS[lvl]}>
                  {lvl} (used {levelEnrolled[lvl]})
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={levelCapacities[lvl]}
                  onChange={(e) =>
                    setLevelCapacities((prev) => ({ ...prev, [lvl]: Math.max(0, Number(e.target.value) || 0) }))
                  }
                  className="w-full text-xs font-mono border border-slate-300 rounded-lg px-2.5 py-1.5"
                />
              </div>
            ))}
          </div>
        </div>
      </form>

      {/* Applications */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Admission Applications ({applications.length})</h2>
          <button
            type="button"
            onClick={exportApplicationsCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>
        {applications.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No formal admission applications submitted yet.</p>
        ) : (
          <div className="divide-y divide-slate-200">
            {applications.map((app) => (
              <div key={app.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium text-[#0B1F3A]">
                      {app.studentName}
                      <span className="ml-2 font-mono text-xs text-[#8A6A1E]">{app.applicationCode}</span>
                    </p>
                    <p className="text-xs text-slate-600">
                      Parent: {app.parentName} · {app.contactPhone} {app.email ? `· ${app.email}` : ''}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {LEVEL_LABELS[app.educationLevel]} ({app.currentClass}) · {app.subjectsInterested} · {app.preferredLanguage} · {app.learningMode} / {app.learningMethod}
                    </p>
                    {app.message && <p className="text-xs text-slate-700 mt-1">{app.message}</p>}
                  </div>
                  <span className="text-xs font-medium capitalize px-2.5 py-1 rounded-md bg-slate-100 text-[#0B1F3A]">
                    {app.status.replace(/_/g, ' ')}
                    {app.linkedStudentRecordId ? ` · ${app.linkedStudentRecordId}` : ''}
                  </span>
                </div>

                {app.status !== 'enrolled' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      placeholder="Review notes (optional)"
                      value={reviewNotesByApp[app.id] ?? app.reviewNotes ?? ''}
                      onChange={(e) => setReviewNotesByApp((p) => ({ ...p, [app.id]: e.target.value }))}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 min-w-[200px]"
                    />
                    <select
                      value={selectedBatchByApp[app.id] ?? app.assignedBatchId ?? ''}
                      onChange={(e) => setSelectedBatchByApp((p) => ({ ...p, [app.id]: e.target.value }))}
                      className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                    >
                      <option value="">Optional: Assign Batch</option>
                      {activeBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} {b.sectionName ? `(${b.sectionName})` : ''} [{b.enrolledCount ?? 0}/{b.maxStudents || '∞'}]
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={() => void handleUpdateAppStatus(app, 'approved')} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-emerald-700 text-white rounded cursor-pointer">
                      <Check className="w-3 h-3" /> Approve
                    </button>
                    <button type="button" onClick={() => void handleUpdateAppStatus(app, 'more_info_requested')} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 text-slate-700 rounded cursor-pointer">
                      <MessageSquare className="w-3 h-3" /> Request Info
                    </button>
                    <button type="button" onClick={() => void handleUpdateAppStatus(app, 'rejected')} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs bg-red-600 text-white rounded cursor-pointer">
                      <X className="w-3 h-3" /> Reject
                    </button>
                    <button type="button" onClick={() => void handleAtomicEnroll(app)} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs bg-[#0B1F3A] text-white rounded cursor-pointer">
                      <UserPlus className="w-3 h-3" /> Enroll (Atomic)
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Waiting List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Waiting List ({waitingList.length})</h2>
          <button
            type="button"
            onClick={exportWaitlistCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>
        {waitingList.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No students are currently on the waiting list.</p>
        ) : (
          <div className="divide-y divide-slate-200">
            {waitingList.map((w) => (
              <div key={w.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-medium text-[#0B1F3A]">
                    {w.studentName} <span className="font-mono text-xs text-[#8A6A1E] ml-1.5">{w.waitlistCode}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    Parent: {w.parentName} · {w.contactPhone} · {LEVEL_LABELS[w.educationLevel]} {w.subjectsInterested ? `· ${w.subjectsInterested}` : ''}
                  </p>
                </div>
                <select
                  value={w.status}
                  onChange={(e) => void handleWaitlistStatus(w, e.target.value as WaitingListRecord['status'])}
                  className="text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white"
                >
                  <option value="waiting">Waiting</option>
                  <option value="contacted">Contacted</option>
                  <option value="converted">Converted</option>
                  <option value="removed">Removed</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Export Enquiries shortcut */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={exportEnquiriesCsv}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-300 bg-white rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Export Enquiries CSV
        </button>
      </div>
    </div>
  );
}
