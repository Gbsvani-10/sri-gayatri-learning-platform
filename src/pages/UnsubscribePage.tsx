import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, MailX } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { usePageMeta } from '../lib/usePageMeta';

export function UnsubscribePage() {
  usePageMeta({
    title: 'Unsubscribe from Announcements — Sri Gayatri Tuition Center',
    description: 'Manage your email notification preference for official reopening announcements.',
    canonicalPath: '/unsubscribe',
    noindex: true,
  });

  const [params] = useSearchParams();
  const token = params.get('token') || '';

  const [loading, setLoading] = useState(Boolean(token));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [alreadyUnsubscribed, setAlreadyUnsubscribed] = useState(false);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError('This unsubscribe link is missing a valid security token.');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(`/api/announcements/unsubscribe?token=${encodeURIComponent(token)}`)
      .then(async (resp) => {
        const data = (await resp.json().catch(() => ({}))) as {
          valid?: boolean;
          maskedEmail?: string;
          alreadyUnsubscribed?: boolean;
          error?: string;
        };
        if (cancelled) return;
        if (!resp.ok || !data.valid) {
          setError(data.error || 'This unsubscribe link is invalid or expired.');
          return;
        }
        setMaskedEmail(data.maskedEmail || '');
        setAlreadyUnsubscribed(Boolean(data.alreadyUnsubscribed));
        if (data.alreadyUnsubscribed) setCompleted(true);
      })
      .catch(() => {
        if (!cancelled) {
          setError('Unable to verify your unsubscribe link right now. Please try again later.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleConfirm = async () => {
    if (!token) return;
    setSubmitting(true);
    setError('');
    try {
      const resp = await fetch('/api/announcements/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        unsubscribed?: boolean;
        alreadyUnsubscribed?: boolean;
        maskedEmail?: string;
        error?: string;
      };
      if (!resp.ok || !data.unsubscribed) {
        setError(data.error || 'Unable to process your unsubscribe request. Please try again later.');
        return;
      }
      if (data.maskedEmail) setMaskedEmail(data.maskedEmail);
      setAlreadyUnsubscribed(Boolean(data.alreadyUnsubscribed));
      setCompleted(true);
    } catch {
      setError('Unable to reach the server right now. Please try again shortly.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-xl mx-auto px-5 sm:px-8 py-16">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 text-center space-y-5">
          {loading ? (
            <p className="text-sm text-slate-600">Checking your notification preference...</p>
          ) : completed ? (
            <>
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" strokeWidth={1.75} />
              <h1 className="font-display text-2xl font-semibold text-[#0B1F3A]">
                {alreadyUnsubscribed ? 'Already unsubscribed' : 'You have been unsubscribed'}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                {maskedEmail ? (
                  <>
                    Future official reopening and admission announcement emails will no longer be sent to{' '}
                    <span className="font-mono font-medium text-[#0B1F3A]">{maskedEmail}</span>.
                  </>
                ) : (
                  'Future official reopening and admission announcement emails will no longer be sent to your email address.'
                )}
              </p>
              <p className="text-xs text-slate-500 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                Your original enquiry or admission history has been preserved and was not deleted.
              </p>
              <div className="pt-2">
                <Link
                  to="/"
                  className="inline-block px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68]"
                >
                  Return to Homepage
                </Link>
              </div>
            </>
          ) : error ? (
            <>
              <AlertCircle className="w-10 h-10 text-amber-600 mx-auto" strokeWidth={1.75} />
              <h1 className="font-display text-2xl font-semibold text-[#0B1F3A]">Unable to unsubscribe</h1>
              <p className="text-sm text-slate-600 leading-relaxed">{error}</p>
              <div className="pt-2">
                <Link
                  to="/"
                  className="inline-block px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Return to Homepage
                </Link>
              </div>
            </>
          ) : (
            <>
              <MailX className="w-10 h-10 text-[#0B1F3A] mx-auto" strokeWidth={1.75} />
              <h1 className="font-display text-2xl font-semibold text-[#0B1F3A]">
                Unsubscribe from announcements
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Confirm below to stop receiving official reopening and admission announcement emails at{' '}
                <span className="font-mono font-medium text-[#0B1F3A]">{maskedEmail || 'this address'}</span>.
              </p>
              <p className="text-xs text-slate-500 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
                Unsubscribing only stops announcement emails. Your original enquiry or admission record will not be deleted.
              </p>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirm()}
                  className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Updating...' : 'Confirm Unsubscribe'}
                </button>
                <Link
                  to="/"
                  className="px-5 py-2.5 text-sm font-medium text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Keep Notifications
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}
