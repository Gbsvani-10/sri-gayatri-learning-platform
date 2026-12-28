import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getAdmissionBadgeMeta, resolveAdmissionStatus } from '../lib/admissions';
import { BrandCrest } from './BrandMark';

const NAV_LINKS = [
  { to: '/', label: 'Home' },
  { to: '/about', label: 'About' },
  { to: '/courses', label: 'Courses' },
  { to: '/methodology', label: 'Methodology' },
  { to: '/enquiry', label: 'Enquiry' },
  { to: '/contact', label: 'Contact' },
];

export function PublicLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { settings, user, emailVerified, profile, isAdmin } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const portalPath = user
    ? !emailVerified
      ? '/pending'
      : isAdmin
        ? '/portal/head'
        : profile?.status === 'approved'
          ? `/portal/${profile.role}`
          : '/pending'
    : '/get-started';

  const ctaLabel = user ? 'Open Portal' : 'Portal Sign In';
  const admissionStatus = resolveAdmissionStatus(settings);
  const admissionMeta = getAdmissionBadgeMeta(admissionStatus, Boolean(settings.waitingListEnabled));

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-lg font-display font-semibold tracking-tight text-[#0B1F3A] whitespace-nowrap shrink-0"
          >
            <BrandCrest className="w-7 h-7 shrink-0" />
            <span>Sri Gayatri Tuition Center</span>
          </Link>

          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Main navigation">
            {NAV_LINKS.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    active
                      ? 'text-[#0B1F3A] border-[#C8A24A]'
                      : 'border-transparent hover:text-[#0B1F3A] hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <span className={`hidden xl:inline-flex items-center text-[11px] font-medium px-2.5 py-1 rounded-md border whitespace-nowrap ${admissionMeta.toneClass}`}>
              {admissionMeta.label}
            </span>
            <Link
              to={portalPath}
              className="hidden sm:inline-flex items-center justify-center px-5 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] transition-colors whitespace-nowrap shrink-0"
            >
              {ctaLabel}
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#0B1F3A] hover:bg-slate-100 transition-colors"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <nav className="lg:hidden border-t border-slate-200 bg-white px-5 py-4 space-y-1">
            {NAV_LINKS.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className="block py-2.5 text-sm font-medium text-slate-700 hover:text-[#0B1F3A]"
              >
                {item.label}
              </Link>
            ))}
            <div className="pt-2">
              <Link
                to={portalPath}
                onClick={() => setMobileOpen(false)}
                className="block w-full text-center px-4 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg"
              >
                {ctaLabel}
              </Link>
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1" tabIndex={-1}>{children}</main>

      <footer className="bg-[#0B1F3A] text-slate-100 mt-20">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10 pb-12 border-b border-white/10">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <BrandCrest className="w-7 h-7" />
                <span className="font-display text-lg font-semibold text-white">
                  Sri Gayatri Tuition Center
                </span>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                Historically provided tuition from school level through M.Tech., with teaching support in English and Telugu. Currently not operating; reopening undecided.
              </p>
              <p className="text-xs text-[#C8A24A]">
                {admissionMeta.label}
                {' · '}
                {settings.academicYear}
              </p>
            </div>

            <div>
              <h3 className="font-display text-sm font-semibold text-white mb-4">Education Levels</h3>
              <ul className="space-y-2.5 text-sm text-slate-300">
                <li><Link to="/programs/kindergarten" className="hover:text-white transition-colors">Kindergarten (Proposed)</Link></li>
                <li><Link to="/programs/primary" className="hover:text-white transition-colors">Primary Education (Classes 1–5)</Link></li>
                <li><Link to="/programs/school" className="hover:text-white transition-colors">School Education (Classes 6–10)</Link></li>
                <li><Link to="/programs/intermediate" className="hover:text-white transition-colors">Intermediate Education</Link></li>
                <li><Link to="/programs/undergraduate" className="hover:text-white transition-colors">Undergraduate Education</Link></li>
                <li><Link to="/programs/postgraduate" className="hover:text-white transition-colors">Postgraduate Education</Link></li>
              </ul>
            </div>

            <div>
              <h3 className="font-display text-sm font-semibold text-white mb-4">Teaching & Portals</h3>
              <ul className="space-y-2.5 text-sm text-slate-300">
                <li><Link to="/individual-learning" className="hover:text-white transition-colors">Individual Learning</Link></li>
                <li><Link to="/group-learning" className="hover:text-white transition-colors">Group Learning</Link></li>
                <li><Link to="/doubt-clearing" className="hover:text-white transition-colors">Doubt Clearing</Link></li>
                <li><Link to="/get-started" className="hover:text-white transition-colors">Portal Sign In</Link></li>
              </ul>
            </div>

            <div>
              <h3 className="font-display text-sm font-semibold text-white mb-4">Centre Info</h3>
              <ul className="space-y-2.5 text-sm text-slate-300">
                <li>{settings.address}</li>
                <li className="font-mono text-xs">{settings.phone}</li>
                <li>{settings.email}</li>
                <li className="text-xs text-slate-300">{settings.hours}</li>
              </ul>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-300">
            <p>© {new Date().getFullYear()} Sri Gayatri Tuition Center. All rights reserved.</p>
            <div className="flex items-center gap-6">
              <Link to={admissionMeta.ctaHref} className="hover:text-white transition-colors">
                {admissionMeta.ctaLabel}
              </Link>
              <Link to="/enquiry" className="hover:text-white transition-colors">Interest / Enquiry</Link>
              <Link to="/login/head" className="hover:text-white transition-colors">Head Administration</Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
