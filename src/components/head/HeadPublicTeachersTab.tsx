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
      isPublic: form.isPublic,
      updatedAt: serverTimestamp(),
    });
    await logAction('public_teacher_created', 'teacherProfilesPublic', id, `${form.displayName} (public=${form.isPublic})`);
    setForm({
      displayName: '',
      photoUrl: '',
      qualifications: '',
      experience: '',
      subjects: '',
      educationLevels: ['school'],
      methodology: '',
      isPublic: false,
    });
    onToast('Teacher public profile saved.');
    await onRefresh();
  };

  const handleTogglePublic = async (t: PublicTeacherProfile) => {
    await updateDoc(doc(db, 'teacherProfilesPublic', t.id), {
      isPublic: !t.isPublic,
      updatedAt: serverTimestamp(),
    });
    await logAction('public_teacher_visibility', 'teacherProfilesPublic', t.id, `${t.displayName} -> isPublic=${!t.isPublic}`);
    onToast(`${t.displayName} is now ${!t.isPublic ? 'visible' : 'hidden'} publicly.`);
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
            Only profiles toggled as public appear in the homepage “Meet Our Teachers” section. Never enter private email addresses or phone numbers here.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input required placeholder="Full Name *" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input type="url" placeholder="Photo URL (https://..., optional)" value={form.photoUrl} onChange={(e) => setForm({ ...form, photoUrl: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input required placeholder="Qualifications (verified only) *" value={form.qualifications} onChange={(e) => setForm({ ...form, qualifications: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
          <input required placeholder="Experience (verified only) *" value={form.experience} onChange={(e) => setForm({ ...form, experience: e.target.value })} className="text-sm border border-slate-300 rounded-lg px-3 py-2" />
        </div>
        <input required placeholder="Subjects (comma separated) *" value={form.subjects} onChange={(e) => setForm({ ...form, subjects: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />
        <textarea required rows={3} placeholder="Teaching methodology *" value={form.methodology} onChange={(e) => setForm({ ...form, methodology: e.target.value })} className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2" />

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

        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input type="checkbox" checked={form.isPublic} onChange={(e) => setForm({ ...form, isPublic: e.target.checked })} />
          <span>Publish immediately to public homepage</span>
        </label>

        <button type="submit" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg cursor-pointer">
          <Plus className="w-4 h-4" /> Save Teacher Profile
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {teacherProfiles.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No public teacher profiles created yet.</p>
        ) : (
          teacherProfiles.map((t) => (
            <div key={t.id} className="p-5 flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="font-medium text-[#0B1F3A]">
                  {t.displayName}
                  <span className="ml-2 text-xs text-slate-500">{t.isPublic ? 'Public' : 'Hidden'}</span>
                </p>
                <p className="text-xs text-slate-600">{t.qualifications} · {t.experience}</p>
                <p className="text-xs text-slate-500">{t.subjects.join(', ')}</p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => void handleTogglePublic(t)} className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                  {t.isPublic ? 'Hide' : 'Publish'}
                </button>
                <button type="button" onClick={() => void handleDelete(t)} className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer" aria-label={`Delete ${t.displayName}`}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
