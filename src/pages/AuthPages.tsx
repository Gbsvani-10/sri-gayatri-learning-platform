import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ArrowLeft,
  ShieldAlert,
  Clock,
  CheckCircle2,
  Eye,
  EyeOff,
  MailCheck,
  Check,
  X,
} from 'lucide-react';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../context/AuthContext';
import { EDUCATION_LEVEL_ORDER, LEVEL_LABELS } from '../lib/constants';
import {
  evaluatePasswordPolicy,
  formatFriendlyAuthError,
  isValidEmailFormat,
} from '../lib/authHelpers';
import type { RequestedRole } from '../lib/types';

type SelfRegisterRole = Exclude<RequestedRole, 'head'>;

const ROLE_META: Record<RequestedRole, { title: string; subtitle: string; allowSignup: boolean }> = {
  head: {
    title: 'Tuition Center Head Sign In',
    subtitle: 'Access restricted to verified, provisioned administrators.',
    allowSignup: false,
  },
  student: {
    title: 'Student Portal',
    subtitle: 'Sign in or request a new student account for Head approval.',
    allowSignup: true,
  },
  teacher: {
    title: 'Teacher Portal',
    subtitle: 'Sign in or apply as a faculty mentor for Head review.',
    allowSignup: true,
  },
  parent: {
    title: 'Parent Portal',
    subtitle: 'Sign in or register to link and monitor your children.',
    allowSignup: true,
  },
};

const RESET_CONFIRMATION_MESSAGE =
  'If an account is registered with that email address, a password reset link has been sent. Please check your inbox and spam folder.';

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.8 3.5 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
      />
    </svg>
  );
}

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
    emailVerified,
    profile,
    isAdmin,
    authReady,
    profileLoading,
    ensureAuthInitialized,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resetPassword,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [requestedRole, setRequestedRole] = useState<SelfRegisterRole>(
    role === 'head' ? 'student' : role,
  );
  const [educationLevel, setEducationLevel] = useState('school');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const signupInFlightRef = useRef(false);
  const passwordPolicy = evaluatePasswordPolicy(password);

  useEffect(() => {
    void ensureAuthInitialized();
  }, [ensureAuthInitialized]);

  // Keep mode/requestedRole aligned if route param changes (e.g. navigating to /login/head)
  useEffect(() => {
    if (role === 'head' && mode === 'signup') {
      setMode('login');
    } else if (role !== 'head') {
      setRequestedRole(role);
    }
    setError('');
    setNotice('');
  }, [role, mode]);

  useEffect(() => {
    if (!authReady || !user || profileLoading || signupInFlightRef.current) return;

    if (!emailVerified) {
      navigate('/pending', { replace: true });
      return;
    }
    if (isAdmin) {
      navigate('/portal/head', { replace: true });
      return;
    }
    if (!profile) return;
    if (profile.status === 'approved') {
      const targetRole = profile.role === 'admin' ? 'head' : profile.role;
      if (
        targetRole === 'head' ||
        targetRole === 'student' ||
        targetRole === 'teacher' ||
        targetRole === 'parent'
      ) {
        navigate(`/portal/${targetRole}`, { replace: true });
        return;
      }
    }
    navigate('/pending', { replace: true });
  }, [authReady, user, emailVerified, profile, isAdmin, profileLoading, navigate]);

  const switchMode = (next: 'login' | 'signup' | 'reset') => {
    if (next === 'signup' && !meta.allowSignup) return;
    setMode(next);
    setError('');
    setNotice('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  const handleGoogle = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await signInWithGoogle(role, displayName.trim() || undefined);
    } catch (err) {
      setError(formatFriendlyAuthError(err, 'google'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    const trimmedEmail = email.trim();
    if (!isValidEmailFormat(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'login') {
      if (!password) {
        setError('Please enter your password.');
        return;
      }
      setBusy(true);
      try {
        await signInWithEmail(trimmedEmail, password, rememberMe);
      } catch (err) {
        setError(formatFriendlyAuthError(err, 'login'));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === 'signup' && role !== 'head') {
      const trimmedName = displayName.trim();
      if (trimmedName.length < 2) {
        setError('Please enter your full name.');
        return;
      }
      if (!passwordPolicy.valid) {
        setError(passwordPolicy.message);
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please re-enter them.');
        return;
      }

      setBusy(true);
      signupInFlightRef.current = true;
      try {
        const result = await registerWithEmail({
          email: trimmedEmail,
          password,
          displayName: trimmedName,
          phone: phone.trim(),
          educationLevel: requestedRole === 'student' ? educationLevel : '',
          requestedRole,
        });
        setPassword('');
        setConfirmPassword('');
        if (result.verificationEmailSent) {
          setNotice(
            'Account created. A verification email has been sent—please verify your email and wait for Tuition Center Head approval.',
          );
        } else {
          setNotice(
            'Account created and pending approval, but we could not send the verification email just now. Use "Resend Verification Email" on the next screen.',
          );
        }
        signupInFlightRef.current = false;
        navigate('/pending', { replace: true });
      } catch (err) {
        signupInFlightRef.current = false;
        setError(formatFriendlyAuthError(err, 'signup'));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === 'reset') {
      setBusy(true);
      try {
        await resetPassword(trimmedEmail);
        setNotice(RESET_CONFIRMATION_MESSAGE);
      } catch (err) {
        setError(formatFriendlyAuthError(err, 'reset'));
      } finally {
        setBusy(false);
      }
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

          {/* Option A: Continue with Google */}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGoogle()}
            className="mt-6 w-full flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-medium bg-white text-[#0B1F3A] border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <GoogleMark />
            <span>Continue with Google</span>
          </button>

          {/* Clear Visual Divider */}
          <div className="my-6 flex items-center gap-3 text-xs font-semibold tracking-wider text-slate-400">
            <span className="h-px flex-1 bg-slate-200" />
            <span>OR</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>

          {meta.allowSignup && mode !== 'reset' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-5" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => switchMode('login')}
                className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  mode === 'login' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => switchMode('signup')}
                className={`flex-1 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  mode === 'signup' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {/* Option B: Email & Password Form */}
          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
            {mode === 'signup' && role !== 'head' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-name">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-role">
                      Requested Role
                    </label>
                    <select
                      id="auth-role"
                      value={requestedRole}
                      onChange={(e) => setRequestedRole(e.target.value as SelfRegisterRole)}
                      className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 bg-white focus:border-[#1D4ED8] focus:outline-none"
                    >
                      <option value="student">Student</option>
                      <option value="teacher">Teacher</option>
                      <option value="parent">Parent</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-phone">
                      Phone Number <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <input
                      id="auth-phone"
                      type="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 XXXXX XXXXX"
                      className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                    />
                  </div>
                </div>

                {requestedRole === 'student' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-lvl">
                      Education Level
                    </label>
                    <select
                      id="auth-lvl"
                      value={educationLevel}
                      onChange={(e) => setEducationLevel(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 bg-white focus:border-[#1D4ED8] focus:outline-none"
                    >
                      {EDUCATION_LEVEL_ORDER.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {LEVEL_LABELS[lvl]}
                        </option>
                      ))}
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
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-pw">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-pw"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'Create a strong password' : 'Enter your password'}
                    className="w-full text-sm border border-slate-300 rounded-lg pl-3.5 pr-10 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {mode === 'signup' && password.length > 0 && (
                  <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]" aria-live="polite">
                    {[
                      { ok: passwordPolicy.minLength, label: '8+ characters' },
                      { ok: passwordPolicy.hasUpper, label: 'Uppercase letter' },
                      { ok: passwordPolicy.hasLower, label: 'Lowercase letter' },
                      { ok: passwordPolicy.hasNumber, label: 'One number' },
                    ].map((rule) => (
                      <li
                        key={rule.label}
                        className={`flex items-center gap-1 ${rule.ok ? 'text-emerald-700' : 'text-slate-500'}`}
                      >
                        {rule.ok ? <Check className="w-3 h-3 shrink-0" /> : <X className="w-3 h-3 shrink-0" />}
                        <span>{rule.label}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {mode === 'signup' && role !== 'head' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="auth-pw-confirm">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="auth-pw-confirm"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className="w-full text-sm border border-slate-300 rounded-lg pl-3.5 pr-10 py-2.5 focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'login' && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-slate-300 text-[#0B1F3A] focus:ring-[#1D4ED8]"
                  />
                  <span>Remember me</span>
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="text-xs font-medium text-[#1D4ED8] hover:text-[#0B1F3A] cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 leading-relaxed"
              >
                {error}
              </p>
            )}
            {notice && (
              <p
                role="status"
                className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5 leading-relaxed flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'signup'
                    ? 'Create Account'
                    : 'Send Reset Link'}
            </button>

            <div className="text-center pt-1 text-xs text-slate-600">
              {mode === 'login' && meta.allowSignup && (
                <span>
                  New here?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-medium text-[#1D4ED8] hover:text-[#0B1F3A] cursor-pointer"
                  >
                    Create an account
                  </button>
                </span>
              )}
              {mode === 'signup' && (
                <span>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-medium text-[#1D4ED8] hover:text-[#0B1F3A] cursor-pointer"
                  >
                    Sign in
                  </button>
                </span>
              )}
              {mode === 'reset' && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-[#1D4ED8] hover:text-[#0B1F3A] cursor-pointer"
                >
                  Back to sign in
                </button>
              )}
            </div>
          </form>

          {role === 'head' ? (
            <p className="mt-5 text-xs text-slate-500 leading-relaxed flex items-start gap-2 pt-4 border-t border-slate-200">
              <ShieldAlert className="w-4 h-4 shrink-0 text-[#8A6A1E] mt-0.5" />
              <span>
                Public administrator registration is disabled. Only verified, provisioned Head or Admin accounts may access administration.
              </span>
            </p>
          ) : (
            <p className="mt-5 text-[11px] text-slate-500 leading-relaxed pt-4 border-t border-slate-200">
              All new Student, Teacher, and Parent registrations remain pending until email verification is complete and the Tuition Center Head approves the account.
            </p>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}

export function PendingApprovalPage() {
  const {
    user,
    emailVerified,
    profile,
    isAdmin,
    authReady,
    profileLoading,
    ensureAuthInitialized,
    refreshProfile,
    resendVerificationEmail,
    signOut,
  } = useAuth();
  const navigate = useNavigate();

  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    void ensureAuthInitialized();
  }, [ensureAuthInitialized]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (!authReady || profileLoading) return;
    if (!user) {
      navigate('/get-started', { replace: true });
      return;
    }
    if (!emailVerified) return;
    if (isAdmin) {
      navigate('/portal/head', { replace: true });
      return;
    }
    if (profile?.status === 'approved') {
      const targetRole = profile.role === 'admin' ? 'head' : profile.role;
      if (
        targetRole === 'head' ||
        targetRole === 'student' ||
        targetRole === 'teacher' ||
        targetRole === 'parent'
      ) {
        navigate(`/portal/${targetRole}`, { replace: true });
      }
    }
  }, [authReady, profileLoading, user, emailVerified, isAdmin, profile, navigate]);

  const handleCheckStatus = async () => {
    setErrorMessage('');
    setStatusMessage('');
    setChecking(true);
    try {
      await refreshProfile();
      setStatusMessage('Status refreshed.');
    } catch {
      setErrorMessage('Could not refresh your account status. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0) return;
    setErrorMessage('');
    setStatusMessage('');
    setResending(true);
    try {
      await resendVerificationEmail();
      setStatusMessage(
        'Verification email sent. Please open the link in your inbox (or spam folder), then click "Check Status".',
      );
      setCooldown(60);
    } catch (err) {
      setErrorMessage(formatFriendlyAuthError(err, 'verify'));
    } finally {
      setResending(false);
    }
  };

  if (!authReady || profileLoading) {
    return (
      <PublicLayout>
        <div className="max-w-lg mx-auto px-5 py-20 text-center">
          <p className="text-sm text-slate-600">Checking your account status...</p>
        </div>
      </PublicLayout>
    );
  }

  const needsVerification = Boolean(user && !emailVerified);
  const status = profile?.status || 'pending';

  return (
    <PublicLayout>
      <div className="max-w-lg mx-auto px-5 py-20">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-[#0B1F3A] flex items-center justify-center mx-auto mb-5">
            {needsVerification ? (
              <MailCheck className="w-6 h-6 text-[#1D4ED8]" />
            ) : status === 'rejected' || status === 'suspended' ? (
              <ShieldAlert className="w-6 h-6 text-red-600" />
            ) : (
              <Clock className="w-6 h-6 text-[#8A6A1E]" />
            )}
          </div>

          <h1 className="font-display text-2xl font-semibold text-[#0B1F3A]">
            {needsVerification
              ? 'Verify Your Email Address'
              : status === 'rejected'
                ? 'Registration Not Approved'
                : status === 'suspended'
                  ? 'Account Temporarily Suspended'
                  : 'Awaiting Head Approval'}
          </h1>

          <p className="mt-3 text-sm text-slate-600 leading-relaxed">
            {needsVerification
              ? `We need to verify ${user?.email || 'your email address'} before granting access to any portal. Click the verification link sent to your inbox, then refresh below.`
              : status === 'rejected'
                ? 'Your registration request was declined by the Tuition Center Head. Please submit an enquiry if you believe this was an error.'
                : status === 'suspended'
                  ? 'Your account access has been paused by the administration. Please contact the Tuition Center office via the enquiry form.'
                  : `Your ${profile?.requestedRole || 'member'} account (${user?.email || ''}) is verified and awaiting review by the Tuition Center Head. Protected portal features unlock once approved.`}
          </p>

          {needsVerification && status !== 'approved' && status !== 'rejected' && status !== 'suspended' && (
            <p className="mt-3 text-xs text-slate-500">
              After verifying your email, your {profile?.requestedRole || 'member'} account will remain pending until approved by the Tuition Center Head.
            </p>
          )}

          {statusMessage && (
            <p role="status" className="mt-4 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
              {statusMessage}
            </p>
          )}
          {errorMessage && (
            <p role="alert" className="mt-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              {errorMessage}
            </p>
          )}

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {needsVerification && (
              <button
                type="button"
                disabled={resending || cooldown > 0}
                onClick={() => void handleResend()}
                className="px-5 py-2.5 text-sm font-medium bg-[#1D4ED8] text-white rounded-lg hover:bg-[#1E40AF] disabled:opacity-50 cursor-pointer"
              >
                {resending
                  ? 'Sending...'
                  : cooldown > 0
                    ? `Resend in ${cooldown}s`
                    : 'Resend Verification Email'}
              </button>
            )}
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheckStatus()}
              className="px-5 py-2.5 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] disabled:opacity-50 cursor-pointer"
            >
              {checking ? 'Checking...' : needsVerification ? "I've Verified — Check Status" : 'Check Approval Status'}
            </button>
            {(status === 'rejected' || status === 'suspended') && (
              <Link
                to="/enquiry"
                className="px-5 py-2.5 text-sm font-medium text-[#1D4ED8] border border-[#1D4ED8]/40 rounded-lg hover:bg-[#DBEAFE]/30"
              >
                Submit Enquiry
              </Link>
            )}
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
