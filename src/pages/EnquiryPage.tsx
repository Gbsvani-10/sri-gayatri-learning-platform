import { useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { CheckCircle2 } from 'lucide-react';
import { z } from 'zod';
import { PublicLayout } from '../components/PublicLayout';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';
import type { EducationLevel } from '../lib/types';

const enquirySchema = z.object({
  fullName: z.string().trim().min(2, 'Please enter your full name.').max(120),
  email: z.string().trim().email('Please enter a valid email address.').max(180),
  phone: z.string().trim().min(8, 'Please enter a valid phone number.').max(30),
  educationLevel: z.enum([
    'kindergarten',
    'primary',
    'school',
    'intermediate',
    'undergraduate',
    'postgraduate',
  ]),
  subject: z.string().trim().min(2, 'Please specify the course or subject.').max(140),
  message: z.string().trim().min(8, 'Please include a brief message.').max(1200),
});

export function EnquiryPage() {
  const { settings } = useAuth();
  usePageMeta({
    title: 'Submit Enquiry | Sri Gayatri Tuition Center',
    description:
      'Submit an academic enquiry to Sri Gayatri Tuition Center (historically in Visweswarayapuram, Andhra Pradesh) to receive updates if classes resume.',
    canonicalPath: '/enquiry',
  });
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    educationLevel: 'school' as EducationLevel,
    subject: '',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const parsed = enquirySchema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please check your details and try again.');
      return;
    }

    setSubmitting(true);
    try {
      await addDoc(collection(db, 'enquiries'), {
        ...parsed.data,
        status: 'new',
        createdAt: serverTimestamp(),
      });
      setSubmitted(true);
      setForm({
        fullName: '',
        email: '',
        phone: '',
        educationLevel: 'school',
        subject: '',
        message: '',
      });
    } catch (err) {
      console.error('Enquiry submit error:', err);
      setError('Unable to submit your enquiry right now. Please try again shortly.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-14">
        <div className="mb-10">
          <p className="text-xs font-medium text-[#8A6A1E] mb-2">
            Academic Enquiry · {settings.admissionsOpen ? 'Admissions Open' : 'Not Currently Operating'}
          </p>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A]">
            Send an enquiry to the centre.
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
            {settings.statusMessage}
          </p>
          <p className="mt-3 text-xs font-medium text-[#8A6A1E] bg-[#F8F0DC]/60 border border-[#C8A24A]/40 rounded-lg px-3.5 py-2 w-fit">
            Historically offered programs – Subject to reopening. Enquiries only — admissions are currently closed.
          </p>
        </div>

        {submitted ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto mb-4" strokeWidth={1.75} />
            <h2 className="font-display text-2xl font-semibold text-[#0B1F3A]">
              Enquiry received
            </h2>
            <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              Thank you for writing to Sri Gayatri Tuition Center. Your enquiry has been saved securely and will be reviewed by the Tuition Center Head.
            </p>
            <button
              type="button"
              onClick={() => setSubmitted(false)}
              className="mt-6 px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] cursor-pointer"
            >
              Submit Another Enquiry
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="enq-name">
                  Full Name
                </label>
                <input
                  id="enq-name"
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="Enter your full name"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="enq-email">
                  Email Address
                </label>
                <input
                  id="enq-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="enq-phone">
                  Phone Number
                </label>
                <input
                  id="enq-phone"
                  type="tel"
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="+91 XXXXX XXXXX"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="enq-level">
                  Education Level
                </label>
                <select
                  id="enq-level"
                  value={form.educationLevel}
                  onChange={(e) => setForm({ ...form, educationLevel: e.target.value as EducationLevel })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 bg-white focus:border-[#1D4ED8] focus:outline-none"
                >
                  {EDUCATION_LEVEL_ORDER.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {LEVEL_LABELS[lvl]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="enq-subject">
                Course or Subject of Interest
              </label>
              <input
                id="enq-subject"
                type="text"
                required
                value={form.subject}
                onChange={(e) => setForm({ ...form, subject: e.target.value })}
                className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                placeholder="e.g., LKG Early Learning, Class 4 Telugu & Math, Intermediate MPC"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="enq-msg">
                Message
              </label>
              <textarea
                id="enq-msg"
                rows={4}
                required
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                placeholder="Share preferred mode (individual or group), academic goals, or any questions."
              />
            </div>

            {error && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-3 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting Enquiry...' : 'Submit Enquiry'}
            </button>
          </form>
        )}
      </div>
    </PublicLayout>
  );
}
