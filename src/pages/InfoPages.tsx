import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Phone, Mail, Clock } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { SmartImage } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import { getAdmissionBadgeMeta, resolveAdmissionStatus } from '../lib/admissions';
import { RESPONSIVE_MEDIA, type ResponsiveImageAsset } from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';

export function AboutPage() {
  usePageMeta({
    title: 'About | Sri Gayatri Tuition Center',
    description:
      'Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh. Learn about its teaching philosophy and current operational status.',
    canonicalPath: '/about',
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14 space-y-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">About Sri Gayatri Tuition Center · Approx. 1995–2012</p>
            <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              Built on patient teaching and genuine academic care.
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed">
              Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh (approximately 1995–2012) and was founded by my father and mother. Across Kindergarten/School through M.Tech., all subjects were taught in both English and Telugu, offering individual and group tuition with a special emphasis on individual attention and doubt clearing.
            </p>
            <p className="mt-4 text-base text-slate-600 leading-relaxed">
              The centre is currently closed, admissions and classes are not active, and reopening has not yet been decided. This website honours that family heritage and preserves a structured platform should classes resume in the future.
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200">
              <SmartImage
                asset={RESPONSIVE_MEDIA.academicLibrary}
                alt="Illustrative reference library and reading lounge representing Sri Gayatri Tuition Center"
                fallbackTitle="Academic Reading Lounge"
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-10 border-t border-slate-200">
          <div className="bg-white border border-slate-200 rounded-2xl p-7 space-y-3">
            <p className="text-xs font-semibold text-[#8A6A1E]">Historical Facts (Approx. 1995–2012)</p>
            <h2 className="font-display text-2xl font-semibold text-[#0B1F3A]">What Sri Gayatri Tuition Center practised</h2>
            <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
              <li>Located in Visweswarayapuram, Andhra Pradesh, founded by the owner’s father and mother.</li>
              <li>Taught all subjects from Kindergarten/School level through M.Tech.</li>
              <li>Instruction delivered in both English and Telugu.</li>
              <li>Offered both individual (1:1) and group tuition with emphasis on individual attention and doubt clearing.</li>
            </ul>
          </div>
          <div className="bg-[#0B1F3A] text-white rounded-2xl p-7 space-y-3">
            <p className="text-xs font-semibold text-[#C8A24A]">Proposed Future Platform (If Reopened)</p>
            <h2 className="font-display text-2xl font-semibold">Prepared for structured digital support</h2>
            <ul className="space-y-2 text-sm text-slate-300 list-disc pl-5">
              <li>Formal admission workflows, capacity tracking, and waiting-list management controlled by the Head.</li>
              <li>Separate portals for Head, Teachers, Parents, and optional Student accounts.</li>
              <li>Attendance, marks, assignments, and verified fee receipts recorded transparently if classes resume.</li>
              <li>Optional bilingual AI study assistance for approved portal members.</li>
            </ul>
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}

interface TopicPageProps {
  kicker: string;
  title: string;
  description: string;
  asset: ResponsiveImageAsset;
  imageAlt: string;
  courseCode?: string;
  gradeInfo?: string;
  subjects?: string[];
  objectives?: string[];
  methodology?: string[];
  canonicalPath?: string;
  highlights: Array<{ num: string; heading: string; body: string }>;
}

export function TopicShowcasePage({
  kicker,
  title,
  description,
  asset,
  imageAlt,
  courseCode,
  gradeInfo,
  subjects,
  objectives,
  methodology,
  canonicalPath,
  highlights,
}: TopicPageProps) {
  const { settings } = useAuth();
  const admissionMeta = getAdmissionBadgeMeta(
    resolveAdmissionStatus(settings),
    Boolean(settings.waitingListEnabled),
  );
  usePageMeta({
    title: `${title} | Sri Gayatri Tuition Center`,
    description,
    canonicalPath,
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14 space-y-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">
              {kicker}
              {courseCode ? ` · ${courseCode}` : ''}
            </p>
            <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              {title}
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed">{description}</p>
            <div className="mt-5 p-3.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-600 leading-relaxed">
              <strong className="text-[#0B1F3A]">Historically offered programs – Subject to reopening.</strong>{' '}
              Current status: {admissionMeta.label}. No fees or classes are active unless officially announced.
            </div>
            {gradeInfo && (
              <p className="mt-4 text-sm text-slate-700">
                <span className="font-semibold text-[#0B1F3A]">Level / Grades:</span> {gradeInfo}
              </p>
            )}
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                to={admissionMeta.ctaHref}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors"
              >
                <span>{admissionMeta.ctaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/courses"
                className="inline-flex items-center px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                View All Courses
              </Link>
            </div>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200">
              <SmartImage
                asset={asset}
                alt={imageAlt}
                fallbackTitle={title}
                caption="Illustrative educational image — not an actual photograph of the centre."
              />
            </div>
          </div>
        </div>

        {(subjects?.length || objectives?.length || methodology?.length) ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-8 border-t border-slate-200">
            {subjects && subjects.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-3">
                  Subjects &amp; Areas Covered
                </h2>
                <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
                  {subjects.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
            {objectives && objectives.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-3">
                  Learning Objectives
                </h2>
                <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
                  {objectives.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
            {methodology && methodology.length > 0 && (
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="font-display text-lg font-semibold text-[#0B1F3A] mb-3">
                  Teaching Methodology
                </h2>
                <ul className="space-y-2 text-sm text-slate-600 list-disc pl-5">
                  {methodology.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-8 border-t border-slate-200">
          {highlights.map((h) => (
            <div key={h.num} className="bg-white border border-slate-200 rounded-xl p-6">
              <p className="font-mono text-xs text-[#8A6A1E] mb-2">{h.num}</p>
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">{h.heading}</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">{h.body}</p>
            </div>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}

export function ContactPage() {
  const { settings } = useAuth();
  const admissionStatus = resolveAdmissionStatus(settings);
  const admissionMeta = getAdmissionBadgeMeta(admissionStatus, Boolean(settings.waitingListEnabled));
  usePageMeta({
    title: 'Contact | Sri Gayatri Tuition Center',
    description:
      'Operational status and enquiry contact details for Sri Gayatri Tuition Center (historically in Visweswarayapuram, Andhra Pradesh).',
    canonicalPath: '/contact',
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="max-w-2xl mb-10">
          <div className="flex flex-wrap items-center gap-2.5 mb-3">
            <span className={`text-xs font-medium px-2.5 py-1 rounded-md border ${admissionMeta.toneClass}`}>
              {admissionMeta.label}
            </span>
            <span className="text-xs font-medium text-[#8A6A1E]">Contact &amp; Status</span>
          </div>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A]">
            Reach Sri Gayatri Tuition Center.
          </h1>
          <p className="mt-4 text-base text-slate-600 leading-relaxed">
            {admissionStatus === 'closed'
              ? 'The centre is currently closed and reopening has not yet been decided. Please use the online enquiry / interest registration form below until verified phone, email, and address details are published.'
              : settings.statusMessage}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <MapPin className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Address</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{settings.address}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <Phone className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Phone</h2>
            <p className="text-sm font-mono text-slate-600">{settings.phone}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <Mail className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Email</h2>
            <p className="text-sm text-slate-600 break-all">{settings.email}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <Clock className="w-5 h-5 text-[#8A6A1E] mb-3" strokeWidth={1.75} />
            <h2 className="font-display text-base font-semibold text-[#0B1F3A] mb-1">Operational Status</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{settings.hours}</p>
          </div>
        </div>

        <div className="bg-[#0B1F3A] text-white rounded-2xl p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <h2 className="font-display text-2xl font-semibold">Have a question or want reopening updates?</h2>
            <p className="text-sm text-slate-300 mt-1.5">
              Use the online enquiry form below — no payment is collected and no account is created.
            </p>
          </div>
          <Link
            to={admissionMeta.ctaHref}
            className="px-5 py-2.5 text-sm font-medium bg-[#C8A24A] text-[#0B1F3A] rounded-lg hover:bg-[#D4B15C] transition-colors whitespace-nowrap"
          >
            {admissionMeta.ctaLabel}
          </Link>
        </div>
      </div>
    </PublicLayout>
  );
}
