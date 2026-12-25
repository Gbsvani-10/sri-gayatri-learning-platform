import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, Phone, Mail, Clock } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { SmartImage } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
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
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">About Sri Gayatri Tuition Center</p>
            <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              Built on patient teaching and genuine academic care.
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed">
              Sri Gayatri Tuition Center historically operated in Visweswarayapuram, Andhra Pradesh to replace hurried exam coaching with calm, attentive mentorship. Across school, intermediate, undergraduate, and postgraduate studies, our focus centered on clear concepts, regular practice, and honest feedback.
            </p>
            <p className="mt-4 text-base text-slate-600 leading-relaxed">
              The centre is not currently operating, and reopening has not yet been decided. This platform preserves our structured portal workflow for students, faculty, parents, and centre leadership should operations resume, and welcomes enquiries online.
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200">
              <SmartImage
                asset={RESPONSIVE_MEDIA.academicLibrary}
                alt="Reference library and reading lounge representing Sri Gayatri Tuition Center"
                fallbackTitle="Academic Reading Lounge"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-10 border-t border-slate-200">
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-2">01</p>
            <h2 className="font-display text-xl font-semibold text-[#0B1F3A]">Clarity Before Speed</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              We verify foundational comprehension before moving on to complex problem sets or timed papers.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-2">02</p>
            <h2 className="font-display text-xl font-semibold text-[#0B1F3A]">Transparent Operations</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Attendance, marks, assignments, fee ledgers, and operational announcements stay accurately updated in real time.
            </p>
          </div>
          <div>
            <p className="font-mono text-xs text-[#8A6A1E] mb-2">03</p>
            <h2 className="font-display text-xl font-semibold text-[#0B1F3A]">Balanced Mentorship</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Faculty pair human empathy with structured study materials and optional AI-assisted revision tools.
            </p>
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
  highlights: Array<{ num: string; heading: string; body: string }>;
}

export function TopicShowcasePage({
  kicker,
  title,
  description,
  asset,
  imageAlt,
  highlights,
}: TopicPageProps) {
  usePageMeta({
    title: `${title} | Sri Gayatri Tuition Center`,
    description,
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14 space-y-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#8A6A1E] mb-2">{kicker}</p>
            <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
              {title}
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed">{description}</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                to="/enquiry"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors"
              >
                <span>Submit Enquiry</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/courses"
                className="inline-flex items-center px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                View Courses
              </Link>
            </div>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-200">
              <SmartImage asset={asset} alt={imageAlt} fallbackTitle={title} />
            </div>
          </div>
        </div>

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
          <p className="text-xs font-medium text-[#8A6A1E] mb-2">Contact & Status</p>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A]">
            Reach Sri Gayatri Tuition Center.
          </h1>
          <p className="mt-4 text-base text-slate-600 leading-relaxed">
            {settings.statusMessage}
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
            <h2 className="font-display text-2xl font-semibold">Have a question about courses or batches?</h2>
            <p className="text-sm text-slate-300 mt-1.5">
              Leave your enquiry online and the Tuition Center Head will respond directly.
            </p>
          </div>
          <Link
            to="/enquiry"
            className="px-5 py-2.5 text-sm font-medium bg-[#C8A24A] text-[#0B1F3A] rounded-lg hover:bg-[#D4B15C] transition-colors whitespace-nowrap"
          >
            Open Enquiry Form
          </Link>
        </div>
      </div>
    </PublicLayout>
  );
}
