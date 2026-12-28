import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../context/AuthContext';
import { getAdmissionBadgeMeta, resolveAdmissionStatus } from '../lib/admissions';
import { db } from '../lib/firebase';
import {
  CATALOG_FALLBACK_COURSES,
  EDUCATION_LEVEL_ORDER,
  LEVEL_LABELS,
  formatCourseFee,
} from '../lib/constants';
import { usePageMeta } from '../lib/usePageMeta';
import type { CourseRecord, EducationLevel } from '../lib/types';

type FilterKey = 'all' | EducationLevel;

const TAB_LABELS: Record<EducationLevel, string> = {
  kindergarten: 'Kindergarten',
  primary: 'Primary',
  school: 'School',
  intermediate: 'Intermediate',
  undergraduate: 'Undergraduate',
  postgraduate: 'Postgraduate',
};

export function CoursesPage() {
  usePageMeta({
    title: 'Course Catalog | Sri Gayatri Tuition Center',
    description:
      'Historically, Sri Gayatri Tuition Center provided tuition from school level through M.Tech. in Visweswarayapuram, Andhra Pradesh, with teaching support in English and Telugu. Proposed future categories (including Kindergarten) are subject to reopening.',
    canonicalPath: '/courses',
  });

  const { settings } = useAuth();
  const admissionStatus = resolveAdmissionStatus(settings);
  const badgeMeta = getAdmissionBadgeMeta(admissionStatus, Boolean(settings.waitingListEnabled));
  const [filter, setFilter] = useState<FilterKey>('all');
  const [liveCourses, setLiveCourses] = useState<CourseRecord[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'courses'), limit(50)));
        const docs = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CourseRecord, 'id'>) }));
        setLiveCourses(docs.filter((c) => c.isActive));
      } catch {
        setLiveCourses([]);
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  const displayList = (
    liveCourses.length > 0
      ? liveCourses
      : CATALOG_FALLBACK_COURSES.map((c) => ({ ...c, isActive: true }))
  ).slice().sort((a, b) => {
    const orderA = EDUCATION_LEVEL_ORDER.indexOf(a.level);
    const orderB = EDUCATION_LEVEL_ORDER.indexOf(b.level);
    if (orderA !== orderB) return orderA - orderB;
    return a.code.localeCompare(b.code);
  });

  const filtered = filter === 'all' ? displayList : displayList.filter((c) => c.level === filter);

  const tabs: Array<{ key: FilterKey; label: string }> = [
    { key: 'all', label: 'All Levels' },
    ...EDUCATION_LEVEL_ORDER.map((level) => ({ key: level, label: TAB_LABELS[level] })),
  ];

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-14">
        <div className="max-w-2xl mb-10">
          <div className="flex flex-wrap items-center gap-2.5 mb-3">
            <span className={`text-xs font-medium px-2.5 py-1 rounded-md border ${badgeMeta.toneClass}`}>
              {badgeMeta.label}
            </span>
            <span className="text-xs font-medium text-[#8A6A1E]">Course Catalog</span>
          </div>
          <h1 className="font-display text-4xl font-semibold text-[#0B1F3A] [text-wrap:balance]">
            Academic programs built for depth and clarity.
          </h1>
          <p className="mt-4 text-sm sm:text-base text-slate-600 leading-relaxed">
            Browse historical tracks (school level through M.Tech.) alongside proposed future categories such as Kindergarten.
          </p>
          <p className="mt-3 text-xs font-medium text-[#8A6A1E] bg-[#F8F0DC]/60 border border-[#C8A24A]/40 rounded-lg px-3.5 py-2 w-fit">
            Currently not operating · Reopening undecided · All tracks subject to confirmation.
          </p>
        </div>

        {/* Interactive segmented filter bar */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit mb-10">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab.key
                  ? 'bg-white text-[#0B1F3A] shadow-sm'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {!loaded ? (
          <p className="text-sm text-slate-500">Loading course directory...</p>
        ) : filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
            <p className="text-sm text-slate-600">No courses are currently listed under this level.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filtered.map((course) => (
              <div
                key={course.id}
                className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs text-slate-500 mb-2.5">
                    <span className="font-mono text-[#8A6A1E]">{course.code}</span>
                    {' · '}
                    <span>{LEVEL_LABELS[course.level]}</span>
                  </p>
                  <h2 className="font-display text-xl font-semibold text-[#0B1F3A] leading-snug">
                    {course.title}
                  </h2>
                  <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                    {course.summary}
                  </p>
                  <p className="mt-4 text-xs text-slate-500">
                    Subjects: {course.subjects.join(' · ')}
                  </p>
                </div>

                <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-base font-semibold text-[#0B1F3A] tabular-nums">
                      {formatCourseFee(course.monthlyFee)}
                    </p>
                    <p className="text-xs text-slate-500">
                      Subject to reopening · {course.teachingMode === 'both' ? '1:1 & Group' : course.teachingMode}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      to={`/programs/${course.level}`}
                      aria-label={`View ${course.title} details`}
                      className="px-3 py-2 text-xs font-medium text-[#1D4ED8] hover:text-[#0B1F3A] whitespace-nowrap"
                    >
                      View program
                    </Link>
                    <Link
                      to={badgeMeta.ctaHref}
                      className="px-3.5 py-2 text-xs font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      {admissionStatus === 'open' ? 'Apply' : 'Enquire'}
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PublicLayout>
  );
}
