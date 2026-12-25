import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, ShieldAlert, Clock, CheckCircle2 } from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../context/AuthContext';
import type { RequestedRole } from '../lib/types';

const ROLE_META: Record<RequestedRole, { title: string; subtitle: string; allowSignup: boolean }> = {
  head: {
    title: 'Tuition Center Head Sign In',
    subtitle: 'Access restricted to securely provisioned administrators.',
    allowSignup: false,
  },
  student: {
    title: 'Student Portal',
    subtitle: 'Sign in or request a new student account for approval.',
    allowSignup: true,
  },
  teacher: {
    title: 'Teacher Portal',
    subtitle: 'Sign in or apply as a faculty mentor for review.',
    allowSignup: true,
  },
  parent: {
    title: 'Parent Portal',
    subtitle: 'Sign in or register to link and monitor your children.',
    allowSignup: true,
  },
};

export function RoleAuthPage() {
  const { role: rawRole } = useParams<{ role: string }>();
  const role: RequestedRole =
    rawRole === 'head' || rawRole === 'student' || rawRole === 'teacher' || rawRole === 'parent'
      ? rawRole
      : 'student';

  const meta = ROLE_META[role];
  const navigate = useNavigate();
  const {
    user,
    profile,
    isAdmin,
    authReady,
    ensureAuthInitialized,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resetPassword,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [educationLevel, setEducationLevel] = useState('school');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    void ensureAuthInitialized();
  }, [ensureAuthInitialized]);

  useEffect(() => {
    if (!authReady || !user) return;
    if (isAdmin) {
      navigate('/portal/head', { replace: true });
      return;
    }
    if (!profile) return;
    if (profile.status === 'approved') {
      navigate(`/portal/${profile.role}`, { replace: true });
    } else {
      navigate('/pending', { replace: true });
    }
  }, [authReady, user, profile, isAdmin, navigate]);

  const formatAuthError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('operation-not-allowed')) {
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). You can sign in instantly with Google above.';
    }
    if (msg.includes('popup-closed-by-user')) {
      return 'Sign-in window was closed before completing.';
    }
    if (msg.includes('invalid-credential') || msg.includes('wrong-password')) {
      return 'Incorrect email or password. Please verify and try again.';
    }
    if (msg.includes('email-already-in-use')) {
      return 'An account with this email already exists. Please sign in instead.';
    }
    return msg;
  };

  const handleGoogle = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await signInWithGoogle(role, displayName.trim() || undefined);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email, password);
      } else if (mode === 'signup' && role !== 'head') {
        await registerWithEmail({
          email,
          password,
          displayName,
          phone,
          educationLevel,
          requestedRole: role,
        });
        setNotice('Registration submitted. Please verify your email and await Head approval.');
      } else if (mode === 'reset') {
        await resetPassword(email);
        setNotice('Password reset instructions have been sent to your email address.');
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout>
      <div className="max-w-md mx-auto px-5 py-14">
        <Link
          to="/get-started"
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-[#0B1F3A] mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>All portals</span>
        </Link>

        <div className="bg-white border border-slate-200 rounded-2xl p-7 sm:p-8">
          <p className="text-xs font-medium text-[#8A6A1E] mb-1.5 capitalize">{role} Access</p>
          <h1 className="font-display text-2xl font-semibold text-[#0B1F3A]">{meta.title}</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">{meta.subtitle}</p>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogle()}
            className="mt-6 w-full flex items-center justify-center gap-3 px-4 py-3 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <span>Continue with Google</span>
          </button>

          <div className="my-6 flex items-center gap-3 text-xs text-slate-500">
            <span className="h-px flex-1 bg-slate-200" />
            <span>or use email</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>

          {meta.allowSignup && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
                  mode === 'login' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer ${
                  mode === 'signup' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                Register
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'signup' && role !== 'head' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-name">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-phone">
                    Phone Number
                  </label>
                  <input
                    id="auth-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  />
                </div>
                {role === 'student' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-lvl">
                      Education Level
                    </label>
                    <select
                      id="auth-lvl"
                      value={educationLevel}
                      onChange={(e) => setEducationLevel(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 bg-white"
                    >
                      <option value="school">School Education</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="undergraduate">Undergraduate</option>
                      <option value="postgraduate">Postgraduate</option>
                    </select>
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-email">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-pw">
                  Password
                </label>
                <input
                  id="auth-pw"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            )}

            {error && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 leading-relaxed">
                {error}
              </p>
            )}
            {notice && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5 leading-relaxed flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 text-sm font-medium bg-[#1D4ED8] text-white rounded-lg hover:bg-[#1E40AF] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'signup'
                    ? 'Submit Registration'
                    : 'Send Reset Email'}
            </button>

            <div className="text-center pt-1">
              {mode === 'login' ? (
                <button
                  type="button"
                  onClick={() => setMode('reset')}
                  className="text-xs text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                >
                  Forgot password?
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className="text-xs text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                >
                  Back to sign in
                </button>
              )}
            </div>
          </form>

          {role === 'head' && (
            <p className="mt-5 text-xs text-slate-500 leading-relaxed flex items-start gap-2 pt-4 border-t border-slate-200">
              <ShieldAlert className="w-4 h-4 shrink-0 text-[#8A6A1E] mt-0.5" />
              <span>Public administrator registration is disabled. Only provisioned Head/Admin emails may access administration.</span>
            </p>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}

export function PendingApprovalPage() {
  const { user, profile, isAdmin, ensureAuthInitialized, refreshProfile, signOut } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    void ensureAuthInitialized();
  }, [ensureAuthInitialized]);

  useEffect(() => {
    if (isAdmin) navigate('/portal/head', { replace: true });
    else if (profile?.status === 'approved') navigate(`/portal/${profile.role}`, { replace: true });
  }, [isAdmin, profile, navigate]);

  const status = profile?.status || 'pending';

  return (
    <PublicLayout>
      <div className="max-w-lg mx-auto px-5 py-20">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-[#0B1F3A] flex items-center justify-center mx-auto mb-5">
            {status === 'rejected' || status === 'suspended' ? (
              <ShieldAlert className="w-6 h-6 text-red-600" />
            ) : (
              <Clock className="w-6 h-6 text-[#8A6A1E]" />
            )}
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#0B1F3A]">
            {status === 'rejected'
              ? 'Registration Not Approved'
              : status === 'suspended'
                ? 'Account Temporarily Suspended'
                : 'Awaiting Head Approval'}
          </h1>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed">
            {status === 'rejected'
              ? 'Your registration request was declined by the Tuition Center Head. Please submit an enquiry if you believe this was an error.'
              : status === 'suspended'
                ? 'Your account access has been paused by the administration. Please contact the Tuition Center office.'
                : `Your ${profile?.requestedRole || 'member'} account (${user?.email || ''}) has been created and is pending review by the Tuition Center Head. Protected portal features will unlock once approved.`}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] cursor-pointer"
            >
              Check Approval Status
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="px-5 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
