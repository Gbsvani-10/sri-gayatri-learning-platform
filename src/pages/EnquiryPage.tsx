import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Info } from 'lucide-react';
import { z } from 'zod';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../context/AuthContext';
import {
  computeAvailableSeats,
  computeSubmissionFingerprint,
  generateReferenceCode,
  getAdmissionBadgeMeta,
  resolveAdmissionStatus,
} from '../lib/admissions';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';
import type { EducationLevel, LearningMethod, LearningMode, PreferredLanguage } from '../lib/types';

export type IntakeFormMode = 'interest' | 'application' | 'waitlist';

const COOLDOWN_MS = 10 * 60 * 1000;
const COOLDOWN_STORAGE_KEY = 'sg_intake_fingerprints';

function isRecentlySubmitted(fingerprint: string): boolean {
  try {
    const raw = window.localStorage.getItem(COOLDOWN_STORAGE_KEY);
    if (!raw) return false;
    const map = JSON.parse(raw) as Record<string, number>;
    const last = map[fingerprint];
    return typeof last === 'number' && Date.now() - last < COOLDOWN_MS;
  } catch {
    return false;
  }
}

function recordSubmission(fingerprint: string) {
  try {
    const raw = window.localStorage.getItem(COOLDOWN_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    const now = Date.now();
    // Prune expired entries
    for (const key of Object.keys(map)) {
      if (now - map[key] > COOLDOWN_MS) delete map[key];
    }
    map[fingerprint] = now;
    window.localStorage.setItem(COOLDOWN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors in restricted browser contexts
  }
}

const formSchema = z
  .object({
    studentName: z.string().trim().min(2, 'Please enter the student name.').max(120),
    parentName: z.string().trim().max(120),
    contactPhone: z
      .string()
      .trim()
      .min(8, 'Please enter a valid contact phone number.')
      .max(30)
      .refine((v) => v.replace(/\D/g, '').length >= 8, 'Phone number must include at least 8 digits.'),
    email: z
      .string()
      .trim()
      .max(180)
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Please enter a valid email address or leave it blank.'),
    educationLevel: z.enum([
      'kindergarten',
      'primary',
      'school',
      'intermediate',
      'undergraduate',
      'postgraduate',
    ]),
    currentClass: z.string().trim().max(80),
    subjectsInterested: z.string().trim().min(2, 'Please specify the subjects or area of interest.').max(140),
    preferredLanguage: z.enum(['english', 'telugu', 'both']),
    learningMode: z.enum(['individual', 'group', 'undecided']),
    learningMethod: z.enum(['offline', 'online', 'undecided']),
    message: z.string().trim().max(1200),
    consentToContact: z.boolean().refine((v) => v === true, 'Please confirm consent to be contacted.'),
    emailConsent: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    if (val.emailConsent && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.email.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Please enter a valid email address if you want to receive reopening email notifications.',
      });
    }
  });

export function EnquiryPage({ mode = 'interest' }: { mode?: IntakeFormMode }) {
  const { settings, user, getIdToken } = useAuth();
  const admissionStatus = resolveAdmissionStatus(settings);
  const badgeMeta = getAdmissionBadgeMeta(admissionStatus, Boolean(settings.waitingListEnabled));
  const availableSeats =
    admissionStatus === 'open'
      ? computeAvailableSeats(settings.intakeCapacityTotal, settings.enrolledCount)
      : null;

  const isInterestAllowed = settings.interestRegistrationEnabled !== false;
  const isApplicationAllowed = admissionStatus === 'open';
  const isWaitlistAllowed = Boolean(settings.waitingListEnabled);

  const pageMeta =
    mode === 'application'
      ? {
          title: 'Apply for Admission | Sri Gayatri Tuition Center',
          description: 'Submit an admission application to Sri Gayatri Tuition Center when admissions are officially open.',
          canonicalPath: '/apply',
          kicker: 'Admission Application',
          heading: 'Apply for admission.',
          submitLabel: 'Submit Admission Application',
          confirmedTitle: 'Admission application submitted',
        }
      : mode === 'waitlist'
        ? {
            title: 'Join Waiting List | Sri Gayatri Tuition Center',
            description: 'Join the Sri Gayatri Tuition Center waiting list to be contacted if a seat becomes available.',
            canonicalPath: '/waiting-list',
            kicker: 'Waiting List',
            heading: 'Join the waiting list.',
            submitLabel: 'Join Waiting List',
            confirmedTitle: 'Added to waiting list',
          }
        : {
            title: 'Register Your Interest | Sri Gayatri Tuition Center',
            description:
              'Register your academic interest with Sri Gayatri Tuition Center (historically in Visweswarayapuram, Andhra Pradesh) to receive updates if classes resume.',
            canonicalPath: '/enquiry',
            kicker: 'Interest Registration & Enquiry',
            heading: 'Register your interest or send an enquiry.',
            submitLabel: 'Register Your Interest',
            confirmedTitle: 'Interest registered',
          };

  usePageMeta({
    title: pageMeta.title,
    description: pageMeta.description,
    canonicalPath: pageMeta.canonicalPath,
  });

  const [form, setForm] = useState({
    studentName: '',
    parentName: '',
    contactPhone: '',
    email: '',
    educationLevel: 'school' as EducationLevel,
    currentClass: '',
    subjectsInterested: '',
    preferredLanguage: 'both' as PreferredLanguage,
    learningMode: 'undecided' as LearningMode,
    learningMethod: 'undecided' as LearningMethod,
    message: '',
    consentToContact: false,
    emailConsent: false,
    website: '', // honeypot field for basic bot filtering
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [referenceCode, setReferenceCode] = useState<string | null>(null);
  const [emailAckQueued, setEmailAckQueued] = useState(false);
  const [optedInEmailOnSubmit, setOptedInEmailOnSubmit] = useState(false);

  const isModeBlocked =
    (mode === 'application' && !isApplicationAllowed) ||
    (mode === 'waitlist' && !isWaitlistAllowed) ||
    (mode === 'interest' && !isInterestAllowed);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    // Honeypot triggered: pretend success without writing anything to Firestore
    if (form.website.trim().length > 0) {
      setReferenceCode(generateReferenceCode(mode === 'application' ? 'APP' : mode === 'waitlist' ? 'WL' : 'ENQ'));
      return;
    }

    const parsed = formSchema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please check your details and try again.');
      return;
    }

    if ((mode === 'application' || mode === 'waitlist') && parsed.data.parentName.length < 2) {
      setError('Please enter the parent or guardian name.');
      return;
    }
    if (mode === 'application' && parsed.data.currentClass.length < 1) {
      setError('Please specify the student’s current class or course.');
      return;
    }

    // Client-side cooldown is a UX convenience only; authoritative rate limiting and dedup run server-side.
    const fingerprint = computeSubmissionFingerprint(
      mode,
      parsed.data.studentName,
      parsed.data.contactPhone,
      parsed.data.educationLevel,
    );
    if (isRecentlySubmitted(fingerprint)) {
      setError('A similar submission was already received from this browser recently. Please wait a few minutes before submitting again.');
      return;
    }

    setSubmitting(true);
    try {
      const data = parsed.data;
      if (mode === 'application') {
        const code = generateReferenceCode('APP');
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (user) {
          const token = await getIdToken().catch(() => null);
          if (token) headers.Authorization = `Bearer ${token}`;
        }
        const apiResp = await fetch('/api/admissions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            applicationCode: code,
            studentName: data.studentName,
            parentName: data.parentName,
            contactPhone: data.contactPhone,
            email: data.email || '',
            educationLevel: data.educationLevel,
            currentClass: data.currentClass,
            subjectsInterested: data.subjectsInterested,
            preferredLanguage: data.preferredLanguage,
            learningMode: data.learningMode,
            learningMethod: data.learningMethod,
            message: data.message || '',
            consentToContact: true,
            website: form.website,
          }),
        });
        if (apiResp.ok) {
          const apiData = (await apiResp.json()) as { applicationCode?: string };
          recordSubmission(fingerprint);
          setReferenceCode(apiData.applicationCode || code);
        } else if (apiResp.status === 429 || apiResp.status === 400 || apiResp.status === 401 || apiResp.status === 403 || apiResp.status === 413) {
          const apiErr = (await apiResp.json().catch(() => ({}))) as { error?: string };
          setError(apiErr.error || 'Unable to accept this admission application right now. Please check your details or try again later.');
          return;
        } else if (apiResp.status === 503) {
          const apiErr = (await apiResp.json().catch(() => ({}))) as { error?: string };
          setError(
            apiErr.error ||
              'Our admission protection service is temporarily unavailable. Your application was not saved — please try again shortly.',
          );
          return;
        } else {
          setError('Unable to submit your admission application right now. Please wait a moment and retry.');
          return;
        }
      } else if (mode === 'waitlist') {
        const code = generateReferenceCode('WL');
        const apiResp = await fetch('/api/waiting-list', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            waitlistCode: code,
            studentName: data.studentName,
            parentName: data.parentName,
            contactPhone: data.contactPhone,
            email: data.email || '',
            educationLevel: data.educationLevel,
            currentClass: data.currentClass || '',
            subjectsInterested: data.subjectsInterested,
            preferredLanguage: data.preferredLanguage,
            learningMode: data.learningMode,
            learningMethod: data.learningMethod,
            message: data.message || '',
            consentToContact: true,
            website: form.website,
          }),
        });
        if (apiResp.ok) {
          const apiData = (await apiResp.json()) as { waitlistCode?: string };
          recordSubmission(fingerprint);
          setReferenceCode(apiData.waitlistCode || code);
        } else if (apiResp.status === 429 || apiResp.status === 400 || apiResp.status === 403 || apiResp.status === 413) {
          const apiErr = (await apiResp.json().catch(() => ({}))) as { error?: string };
          setError(apiErr.error || 'Unable to accept this waiting-list request right now. Please check your details or try again later.');
          return;
        } else if (apiResp.status === 503) {
          const apiErr = (await apiResp.json().catch(() => ({}))) as { error?: string };
          setError(
            apiErr.error ||
              'Our waiting-list protection service is temporarily unavailable. Your request was not saved — please try again shortly.',
          );
          return;
        } else {
          setError('Unable to submit your waiting-list request right now. Please wait a moment and retry.');
          return;
        }
      } else {
        const code = generateReferenceCode('ENQ');
        const apiResp = await fetch('/api/enquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enquiryCode: code,
            fullName: data.studentName,
            parentName: data.parentName || '',
            email: data.email || '',
            phone: data.contactPhone,
            educationLevel: data.educationLevel,
            currentClass: data.currentClass || '',
            subject: data.subjectsInterested,
            preferredLanguage: data.preferredLanguage,
            learningMode: data.learningMode,
            learningMethod: data.learningMethod,
            message: data.message || 'Interest registration submitted via website.',
            consentToContact: true,
            emailConsent: Boolean(data.emailConsent),
            website: form.website,
          }),
        });

        if (apiResp.ok) {
          const apiData = (await apiResp.json()) as { enquiryCode?: string; emailAckQueued?: boolean };
          recordSubmission(fingerprint);
          setEmailAckQueued(Boolean(apiData.emailAckQueued));
          setOptedInEmailOnSubmit(Boolean(data.emailConsent));
          setReferenceCode(apiData.enquiryCode || code);
        } else if (apiResp.status === 429 || apiResp.status === 400 || apiResp.status === 403) {
          const apiErr = (await apiResp.json().catch(() => ({}))) as { error?: string };
          setError(apiErr.error || 'Unable to accept this enquiry right now. Please check your details or try again later.');
          return;
        } else if (apiResp.status === 503) {
          const apiErr = (await apiResp.json().catch(() => ({}))) as { error?: string };
          setError(
            apiErr.error ||
              'Our enquiry protection service is temporarily unavailable. Your submission was not saved — please try again shortly.',
          );
          return;
        } else {
          setError('Unable to submit your enquiry right now. Please wait a moment and retry.');
          return;
        }
      }

      setForm({
        studentName: '',
        parentName: '',
        contactPhone: '',
        email: '',
        educationLevel: 'school',
        currentClass: '',
        subjectsInterested: '',
        preferredLanguage: 'both',
        learningMode: 'undecided',
        learningMethod: 'undecided',
        message: '',
        consentToContact: false,
        emailConsent: false,
        website: '',
      });
    } catch (err) {
      console.error('Submission error:', err);
      setError('Unable to submit right now. This intake option may have been updated by the Head — please refresh and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-14">
        <div className="mb-8">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <span className={`text-xs font-medium px-2.5 py-1 rounded-md border ${badgeMeta.toneClass}`}>
              {badgeMeta.label}
            </span>
            <span className="text-xs text-slate-500">{pageMeta.kicker}</span>
            {availableSeats !== null && (
              <span className="text-xs font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                {availableSeats} seat{availableSeats === 1 ? '' : 's'} remaining
              </span>
            )}
          </div>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A]">{pageMeta.heading}</h1>
          <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
            {settings.statusMessage}
          </p>

          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            <Link
              to="/enquiry"
              className={`px-3 py-1.5 rounded-lg border transition-colors ${
                mode === 'interest'
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Interest Registration
            </Link>
            {isApplicationAllowed && (
              <Link
                to="/apply"
                className={`px-3 py-1.5 rounded-lg border transition-colors ${
                  mode === 'application'
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Apply for Admission
              </Link>
            )}
            {isWaitlistAllowed && (
              <Link
                to="/waiting-list"
                className={`px-3 py-1.5 rounded-lg border transition-colors ${
                  mode === 'waitlist'
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Waiting List
              </Link>
            )}
          </div>
        </div>

        <div className="mb-6 flex items-start gap-2.5 text-xs text-[#0B1F3A] bg-[#F8F0DC]/60 border border-[#C8A24A]/40 rounded-xl p-4">
          <Info className="w-4 h-4 text-[#8A6A1E] shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            {mode === 'application'
              ? 'Submitting an admission application does not create an account, collect any payment, or guarantee a seat. Each application is reviewed by the Tuition Center Head subject to available capacity.'
              : mode === 'waitlist'
                ? 'Joining the waiting list does not create an account, collect any payment, or guarantee admission. The Head will contact you only if a seat becomes available.'
                : 'Registering your interest does not create a login account, collect any payment, or confirm admission. It simply records your details so you can receive an official update if classes resume.'}
          </p>
        </div>

        {isModeBlocked ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 text-center space-y-4">
            <h2 className="font-display text-2xl font-semibold text-[#0B1F3A]">
              {mode === 'application'
                ? 'Formal admissions are not open right now'
                : mode === 'waitlist'
                  ? 'Waiting list is currently closed'
                  : 'Interest registration is currently paused'}
            </h2>
            <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
              {mode === 'application' && admissionStatus === 'full' && isWaitlistAllowed
                ? 'The current intake is full, so formal applications are closed. You may join the waiting list to be contacted if a seat opens.'
                : 'Please check the current operational status on the homepage or use an available option below.'}
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              {isWaitlistAllowed && mode !== 'waitlist' && (
                <Link
                  to="/waiting-list"
                  className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68]"
                >
                  Join Waiting List
                </Link>
              )}
              {isInterestAllowed && mode !== 'interest' && (
                <Link
                  to="/enquiry"
                  className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68]"
                >
                  Register Your Interest
                </Link>
              )}
              <Link
                to="/"
                className="px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Back to Homepage
              </Link>
            </div>
          </div>
        ) : referenceCode ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto mb-4" strokeWidth={1.75} />
            <h2 className="font-display text-2xl font-semibold text-[#0B1F3A]">{pageMeta.confirmedTitle}</h2>
            <p className="mt-3 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              {mode === 'interest' && admissionStatus === 'closed'
                ? 'Your interest has been registered successfully. This is not a confirmed admission or seat reservation. The centre is currently closed. We will contact you if reopening is announced.'
                : 'Your submission has been recorded securely. Please save your reference ID below for future correspondence:'}
            </p>
            <p className="mt-4 inline-block font-mono text-base font-semibold text-[#0B1F3A] bg-slate-100 border border-slate-300 rounded-lg px-4 py-2">
              {referenceCode}
            </p>
            <p className="mt-3 text-xs text-slate-500">
              No payment was collected and no login account was created.
            </p>
            {mode === 'interest' && optedInEmailOnSubmit && (
              <p className="mt-2 text-xs text-slate-600 max-w-md mx-auto">
                {emailAckQueued
                  ? 'You opted in to official reopening emails. A confirmation email has been queued for your address, and you can unsubscribe anytime.'
                  : 'You opted in to official reopening emails. Your email preference is recorded, and you will be notified if reopening is officially announced.'}
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setReferenceCode(null);
                  setEmailAckQueued(false);
                  setOptedInEmailOnSubmit(false);
                }}
                className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] cursor-pointer"
              >
                Submit Another
              </button>
              <Link
                to="/"
                className="px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Return Home
              </Link>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5"
          >
            {/* Hidden honeypot input for automated bot filtering */}
            <div className="sr-only" aria-hidden="true">
              <label htmlFor="intake-website">Website</label>
              <input
                id="intake-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-student">
                  Student Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="intake-student"
                  type="text"
                  required
                  value={form.studentName}
                  onChange={(e) => setForm({ ...form, studentName: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="Enter student full name"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-parent">
                  Parent / Guardian Name {(mode === 'application' || mode === 'waitlist') && <span className="text-red-600">*</span>}
                </label>
                <input
                  id="intake-parent"
                  type="text"
                  required={mode === 'application' || mode === 'waitlist'}
                  value={form.parentName}
                  onChange={(e) => setForm({ ...form, parentName: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="Enter parent or guardian name"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-phone">
                  Contact Phone <span className="text-red-600">*</span>
                </label>
                <input
                  id="intake-phone"
                  type="tel"
                  required
                  value={form.contactPhone}
                  onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="+91 XXXXX XXXXX"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-email">
                  Email Address{' '}
                  {mode === 'interest' && form.emailConsent ? (
                    <span className="text-red-600">*</span>
                  ) : (
                    <span className="text-slate-400 font-normal">(optional)</span>
                  )}
                </label>
                <input
                  id="intake-email"
                  type="email"
                  required={mode === 'interest' && form.emailConsent}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="you@example.com"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-level">
                  Education Level <span className="text-red-600">*</span>
                </label>
                <select
                  id="intake-level"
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
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-class">
                  Current Class / Course {mode === 'application' ? <span className="text-red-600">*</span> : <span className="text-slate-400 font-normal">(optional)</span>}
                </label>
                <input
                  id="intake-class"
                  type="text"
                  required={mode === 'application'}
                  value={form.currentClass}
                  onChange={(e) => setForm({ ...form, currentClass: e.target.value })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  placeholder="e.g., UKG, Class 5, Class 10, B.Tech Year 2"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-subjects">
                Subjects Interested <span className="text-red-600">*</span>
              </label>
              <input
                id="intake-subjects"
                type="text"
                required
                value={form.subjectsInterested}
                onChange={(e) => setForm({ ...form, subjectsInterested: e.target.value })}
                className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                placeholder="e.g., All subjects, Mathematics & Science, Telugu & English"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-lang">
                  Preferred Language
                </label>
                <select
                  id="intake-lang"
                  value={form.preferredLanguage}
                  onChange={(e) => setForm({ ...form, preferredLanguage: e.target.value as PreferredLanguage })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 bg-white focus:border-[#1D4ED8] focus:outline-none"
                >
                  <option value="english">English</option>
                  <option value="telugu">Telugu</option>
                  <option value="both">Both (English &amp; Telugu)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-mode">
                  Learning Mode
                </label>
                <select
                  id="intake-mode"
                  value={form.learningMode}
                  onChange={(e) => setForm({ ...form, learningMode: e.target.value as LearningMode })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 bg-white focus:border-[#1D4ED8] focus:outline-none"
                >
                  <option value="individual">Individual (1:1)</option>
                  <option value="group">Small Group</option>
                  <option value="undecided">Not decided</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-method">
                  Preferred Format
                </label>
                <select
                  id="intake-method"
                  value={form.learningMethod}
                  onChange={(e) => setForm({ ...form, learningMethod: e.target.value as LearningMethod })}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 bg-white focus:border-[#1D4ED8] focus:outline-none"
                >
                  <option value="offline">Offline (In-person)</option>
                  <option value="online">Online</option>
                  <option value="undecided">Not decided</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5" htmlFor="intake-msg">
                Message or Questions <span className="text-slate-400 font-normal">(optional)</span>
              </label>
              <textarea
                id="intake-msg"
                rows={4}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                placeholder="Share any academic goals, preferred timing, or questions."
              />
            </div>

            <div className="space-y-3 pt-1">
              <p className="text-xs text-slate-500 leading-relaxed">
                Why we collect this information: contact details are used solely to review your{' '}
                {mode === 'application' ? 'admission application' : mode === 'waitlist' ? 'waiting list entry' : 'interest registration'}
                {' '}and share official updates from Sri Gayatri Tuition Center. Details are never sold or shared for marketing.
              </p>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={form.consentToContact}
                  onChange={(e) => setForm({ ...form, consentToContact: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0B1F3A] focus:ring-[#1D4ED8]"
                />
                <span>
                  I consent to Sri Gayatri Tuition Center storing these details solely to respond to this{' '}
                  {mode === 'application' ? 'admission application' : mode === 'waitlist' ? 'waiting list request' : 'enquiry / interest registration'}{' '}
                  if operations are active or resume.
                </span>
              </label>

              {mode === 'interest' && (
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <input
                    type="checkbox"
                    checked={form.emailConsent}
                    onChange={(e) => setForm({ ...form, emailConsent: e.target.checked })}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0B1F3A] focus:ring-[#1D4ED8]"
                  />
                  <span>
                    <strong className="font-medium text-[#0B1F3A]">Optional email notification:</strong>{' '}
                    Notify me by email if Sri Gayatri Tuition Center officially announces reopening or admissions.
                    Requires a valid email address above. You can unsubscribe at any time without losing your enquiry record.
                  </span>
                </label>
              )}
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
              {submitting ? 'Submitting...' : pageMeta.submitLabel}
            </button>
          </form>
        )}
      </div>
    </PublicLayout>
  );
}
