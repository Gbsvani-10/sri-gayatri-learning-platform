import { Link } from 'react-router-dom';
import { Shield, GraduationCap, BookOpenCheck, Users, ArrowRight } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { usePageMeta } from '../lib/usePageMeta';

const PORTALS = [
  {
    key: 'head',
    title: 'Tuition Center Head',
    description:
      'Manage admissions status, approve user accounts, configure courses and batches, verify offline fee payments, review teacher compensation, and read audit logs.',
    icon: Shield,
    href: '/login/head',
    action: 'Head Sign In',
    note: 'Restricted to authorized administrators only',
  },
  {
    key: 'student',
    title: 'Student Portal',
    description:
      'Access enrolled courses, attendance logs, assignments, exam marks, study materials, fee receipts, and the private Gemini AI learning assistant.',
    icon: GraduationCap,
    href: '/login/student',
    action: 'Student Sign In / Register',
    note: 'Requires Head approval after signup',
  },
  {
    key: 'teacher',
    title: 'Teacher Portal',
    description:
      'Manage assigned classes, mark daily attendance, publish assignments, grade work, upload materials, log teaching sessions, and use the AI teaching assistant.',
    icon: BookOpenCheck,
    href: '/login/teacher',
    action: 'Teacher Sign In / Register',
    note: 'Requires Head approval after signup',
  },
  {
    key: 'parent',
    title: 'Parent Portal',
    description:
      'Monitor linked children’s attendance, assignments, examination marks, fee balances, payment history, official receipts, and centre announcements.',
    icon: Users,
    href: '/login/parent',
    action: 'Parent Sign In / Register',
    note: 'Access restricted to explicitly linked children',
  },
];

export function GetStartedPage() {
  usePageMeta({
    title: 'Portal Sign In | Sri Gayatri Tuition Center',
    description:
      'Choose your role-based portal for Sri Gayatri Tuition Center: Head Administration, Student, Teacher, or Parent.',
    canonicalPath: '/get-started',
  });

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="max-w-2xl mb-12">
          <p className="text-xs font-medium text-[#8A6A1E] mb-2">Role-Based Portals</p>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A]">
            Choose your portal to continue.
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
            Each role accesses a dedicated, isolated workspace. New student, teacher, and parent accounts remain pending until verified and approved by the Tuition Center Head.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {PORTALS.map((portal) => {
            const Icon = portal.icon;
            return (
              <Link
                key={portal.key}
                to={portal.href}
                className="group bg-white border border-slate-200 rounded-2xl p-8 hover:border-[#1D4ED8] transition-colors flex flex-col justify-between"
              >
                <div>
                  <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C8A24A] flex items-center justify-center mb-5">
                    <Icon className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <h2 className="font-display text-2xl font-semibold text-[#0B1F3A] group-hover:text-[#1D4ED8] transition-colors">
                    {portal.title}
                  </h2>
                  <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                    {portal.description}
                  </p>
                  <p className="mt-4 text-xs text-slate-500">{portal.note}</p>
                </div>

                <div className="mt-7 pt-4 border-t border-slate-200 flex items-center justify-between text-sm font-medium text-[#0B1F3A]">
                  <span>{portal.action}</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </PublicLayout>
  );
}
