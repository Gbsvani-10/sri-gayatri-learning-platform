import { useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Plus, Trash2 } from 'lucide-react';
import { db } from '../../lib/firebase';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../../lib/constants';
import { safeId } from '../../lib/constants';
import type { EducationLevel, PublicTeacherProfile } from '../../lib/types';

interface Props {
  teacherProfiles: PublicTeacherProfile[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  logAction: (action: string, targetType: string, targetId: string, details: string) => Promise<void>;
}

export function HeadPublicTeachersTab({ teacherProfiles, onRefresh, onToast, logAction }: Props) {
  const [form, setForm] = useState({
    displayName: '',
    photoUrl: '',
    qualifications: '',
    experience: '',
    subjects: '',
    educationLevels: ['school'] as EducationLevel[],
    methodology: '',
    approvalStatus: 'pending' as 'pending' | 'approved' | 'rejected',
    publicationConsent: false,
    isPublic: false,
  });

  const toggleLevel = (lvl: EducationLevel) => {
    setForm((prev) => ({
      ...prev,
      educationLevels: prev.educationLevels.includes(lvl)
        ? prev.educationLevels.filter((x) => x !== lvl)
        : [...prev.educationLevels, lvl],
    }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const canPublish = form.approvalStatus === 'approved' && form.publicationConsent;
    const effectivePublic = Boolean(form.isPublic && canPublish);
    const id = `teacher_${safeId(form.displayName.toLowerCase())}_${Date.now().toString(36).slice(-4)}`;
    const subjects = form.subjects
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
    await setDoc(doc(db, 'teacherProfilesPublic', id), {
      teacherId: id,
      displayName: form.displayName.trim(),
      ...(form.photoUrl.trim() ? { photoUrl: form.photoUrl.trim() } : {}),
      qualifications: form.qualifications.trim(),
      experience: form.experience.trim(),
      subjects: subjects.length > 0 ? subjects : ['All subjects'],
      educationLevels: form.educationLevels,
      methodology: form.methodology.trim(),
      approvalStatus: form.approvalStatus,
      publicationConsent: form.publicationConsent,
      isPublic: effectivePublic,
      ...(form.approvalStatus === 'approved' ? { verifiedAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp(),
    });
    await logAction(
      'public_teacher_created',
      'teacherProfilesPublic',
      id,
      `${form.displayName} (approval=${form.approvalStatus}, consent=${form.publicationConsent}, public=${effectivePublic})`,
    );
    setForm({
      displayName: '',
      photoUrl: '',
      qualifications: '',
      experience: '',
      subjects: '',
      educationLevels: ['school'],
      methodology: '',
      approvalStatus: 'pending',
      publicationConsent: false,
      isPublic: false,
    });
    onToast(
      form.isPublic && !canPublish
        ? 'Saved as hidden — both Head approval and teacher consent are required to publish.'
        : 'Teacher profile saved.',
    );
    await onRefresh();
  };

  const handleTogglePublic = async (t: PublicTeacherProfile) => {
    const nextPublic = !t.isPublic;
    if (nextPublic && (t.approvalStatus !== 'approved' || !t.publicationConsent)) {
      onToast('Cannot publish: both Head approval and teacher publication consent are required.');
      return;
    }
    await updateDoc(doc(db, 'teacherProfilesPublic', t.id), {
      isPublic: nextPublic,
      updatedAt: serverTimestamp(),
    });
    await logAction('public_teacher_visibility', 'teacherProfilesPublic', t.id, `${t.displayName} -> isPublic=${nextPublic}`);
    onToast(`${t.displayName} is now ${nextPublic ? 'visible' : 'hidden'} publicly.`);
    await onRefresh();
  };

  const handleApproveAndConsent = async (
    t: PublicTeacherProfile,
    approvalStatus: 'approved' | 'rejected',
    publicationConsent: boolean,
  ) => {
    const keepPublic = approvalStatus === 'approved' && publicationConsent ? t.isPublic : false;
    await updateDoc(doc(db, 'teacherProfilesPublic', t.id), {
      approvalStatus,
      publicationConsent,
      isPublic: keepPublic,
      ...(approvalStatus === 'approved' ? { verifiedAt: serverTimestamp() } : {}),
      updatedAt: serverTimestamp(),
    });
    await logAction(
      'public_teacher_verification',
      'teacherProfilesPublic',
      t.id,
      `${t.displayName} -> approval=${approvalStatus}, consent=${publicationConsent}`,
    );
    onToast(`Updated verification for ${t.displayName}.`);
    await onRefresh();
  };

  const handleDelete = async (t: PublicTeacherProfile) => {
    await deleteDoc(doc(db, 'teacherProfilesPublic', t.id));
    await logAction('public_teacher_deleted', 'teacherProfilesPublic', t.id, t.displayName);
    onToast('Public teacher profile removed.');
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      <form onSubmit={(e) => void handleCreate(e)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">Manage Public Faculty Profiles</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Public visibility requires BOTH Head approval AND explicit teacher publication consent. Never enter private email addresses, phone numbers, or salary details.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input required placeholder="Full Name *" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input type="url" placeholder="Photo URL (https://..., optional)" value={form.photoUrl} onChange={(e) => setForm({ ...form, photoUrl: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input required placeholder="Qualifications (verified only) *" value={form.qualifications} onChange={(e) => setForm({ ...form, qualifications: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input required placeholder="Experience (verified only) *" value={form.experience} onChange={(e) => setForm({ ...form, experience: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
        </div>
        <input required placeholder="Subjects (comma separated) *" value={form.subjects} onChange={(e) => setForm({ ...form, subjects: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
        <textarea required rows={3} placeholder="Teaching approach *" value={form.methodology} onChange={(e) => setForm({ ...form, methodology: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />

        <div className="flex flex-wrap gap-3 text-xs">
          {EDUCATION_LEVEL_ORDER.map((lvl) => (
            <label key={lvl} className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.educationLevels.includes(lvl)}
                onChange={() => toggleLevel(lvl)}
              />
              <span>{LEVEL_LABELS[lvl]}</span>
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-700 pt-1">
          <select
            value={form.approvalStatus}
            onChange={(e) => setForm({ ...form, approvalStatus: e.target.value as 'pending' | 'approved' | 'rejected' })}
            className="border border-slate-300 rounded-lg px-3 py-2 bg-white"
            aria-label="Head approval status"
          >
            <option value="pending">Approval: Pending</option>
            <option value="approved">Approval: Approved by Head</option>
            <option value="rejected">Approval: Rejected</option>
          </select>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.publicationConsent}
              onChange={(e) => setForm({ ...form, publicationConsent: e.target.checked })}
            />
            <span>Teacher consent confirmed</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={form.approvalStatus !== 'approved' || !form.publicationConsent}
              checked={form.isPublic && form.approvalStatus === 'approved' && form.publicationConsent}
              onChange={(e) => setForm({ ...form, isPublic: e.target.checked })}
            />
            <span>Publish to homepage</span>
          </label>
        </div>

        <button type="submit" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
          <Plus className="w-4 h-4" /> Save Teacher Profile
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {teacherProfiles.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No public teacher profiles created yet.</p>
        ) : (
          teacherProfiles.map((t) => {
            const eligible = t.approvalStatus === 'approved' && Boolean(t.publicationConsent);
            return (
              <div key={t.id} className="p-5 flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="font-medium text-[#0B1F3A]">
                    {t.displayName}
                    <span className="ml-2 text-xs text-slate-500">
                      {t.isPublic && eligible ? 'Published' : 'Hidden'} · Approval: {t.approvalStatus || 'pending'} · Consent: {t.publicationConsent ? 'Yes' : 'No'}
                    </span>
                  </p>
                  <p className="text-xs text-slate-600">{t.qualifications} · {t.experience}</p>
                  <p className="text-xs text-slate-500">{t.subjects.join(', ')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!eligible && (
                    <button
                      type="button"
                      onClick={() => void handleApproveAndConsent(t, 'approved', true)}
                      className="px-2.5 py-1.5 text-xs bg-emerald-700 text-white rounded-lg cursor-pointer"
                    >
                      Approve &amp; Verify Consent
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!t.isPublic && !eligible}
                    onClick={() => void handleTogglePublic(t)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  >
                    {t.isPublic ? 'Hide' : 'Publish'}
                  </button>
                  <button type="button" onClick={() => void handleDelete(t)} className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer" aria-label={`Delete ${t.displayName}`}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
