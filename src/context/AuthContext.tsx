import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import type { User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { BOOTSTRAPPED_HEAD_EMAIL, DEFAULT_CENTRE_SETTINGS, EMPTY_LEVEL_COUNTS } from '../lib/constants';
import { resolveAdmissionStatus } from '../lib/admissions';
import { isResetNonEnumeratingCode } from '../lib/authHelpers';
import type { AdmissionStatus, CentreSettings, LevelNumberMap, RequestedRole, UserProfile } from '../lib/types';

interface AuthContextValue {
  user: User | null;
  emailVerified: boolean;
  profile: UserProfile | null;
  isAdmin: boolean;
  isHead: boolean;
  authReady: boolean;
  profileLoading: boolean;
  settings: CentreSettings;
  ensureAuthInitialized: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  signInWithGoogle: (intendedRole?: RequestedRole, displayNameOverride?: string) => Promise<void>;
  signInWithEmail: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  registerWithEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    educationLevel: string;
    requestedRole: Exclude<RequestedRole, 'head'>;
  }) => Promise<{ verificationEmailSent: boolean }>;
  resendVerificationEmail: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const SESSION_HINT_KEY = 'sg_has_session';
const AuthContext = createContext<AuthContextValue | undefined>(undefined);

type FirebaseModules = {
  fb: typeof import('../lib/firebase');
  authMod: typeof import('firebase/auth');
  fsMod: typeof import('firebase/firestore');
};

let firebaseModulesPromise: Promise<FirebaseModules> | null = null;

function loadFirebaseModules(): Promise<FirebaseModules> {
  if (!firebaseModulesPromise) {
    firebaseModulesPromise = Promise.all([
      import('../lib/firebase'),
      import('firebase/auth'),
      import('firebase/firestore'),
    ]).then(([fb, authMod, fsMod]) => ({ fb, authMod, fsMod }));
  }
  return firebaseModulesPromise;
}

type FirestoreRestField = {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  mapValue?: { fields?: Record<string, FirestoreRestField> };
};

function readRestString(fields: Record<string, FirestoreRestField>, key: string, fallback: string): string {
  const val = fields[key]?.stringValue;
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function readRestBool(fields: Record<string, FirestoreRestField>, key: string, fallback: boolean): boolean {
  const val = fields[key]?.booleanValue;
  return typeof val === 'boolean' ? val : fallback;
}

function readRestNumber(fields: Record<string, FirestoreRestField>, key: string, fallback: number): number {
  const entry = fields[key];
  if (!entry) return fallback;
  if (typeof entry.doubleValue === 'number' && Number.isFinite(entry.doubleValue)) {
    return Math.max(0, entry.doubleValue);
  }
  if (typeof entry.integerValue === 'string') {
    const parsed = Number(entry.integerValue);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  return fallback;
}

function readRestLevelMap(fields: Record<string, FirestoreRestField>, key: string): LevelNumberMap {
  const nested = fields[key]?.mapValue?.fields;
  if (!nested) return { ...EMPTY_LEVEL_COUNTS };
  return {
    kindergarten: readRestNumber(nested, 'kindergarten', 0),
    primary: readRestNumber(nested, 'primary', 0),
    school: readRestNumber(nested, 'school', 0),
    intermediate: readRestNumber(nested, 'intermediate', 0),
    undergraduate: readRestNumber(nested, 'undergraduate', 0),
    postgraduate: readRestNumber(nested, 'postgraduate', 0),
  };
}

async function fetchPublicSettingsRest(): Promise<CentreSettings> {
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/settings/public`;
  const resp = await fetch(url, { method: 'GET' });
  if (!resp.ok) {
    return DEFAULT_CENTRE_SETTINGS;
  }
  const data = (await resp.json()) as { fields?: Record<string, FirestoreRestField> };
  const fields = data.fields;
  if (!fields) {
    return DEFAULT_CENTRE_SETTINGS;
  }
  const admissionsOpen = readRestBool(fields, 'admissionsOpen', DEFAULT_CENTRE_SETTINGS.admissionsOpen);
  const rawStatus = readRestString(fields, 'admissionStatus', '') as AdmissionStatus | '';
  const admissionStatus = resolveAdmissionStatus({
    admissionStatus: rawStatus === 'open' || rawStatus === 'full' || rawStatus === 'closed' ? rawStatus : undefined,
    admissionsOpen,
  });
  return {
    admissionsOpen: admissionStatus === 'open',
    classesRunning: readRestBool(fields, 'classesRunning', DEFAULT_CENTRE_SETTINGS.classesRunning),
    admissionStatus,
    interestRegistrationEnabled: readRestBool(
      fields,
      'interestRegistrationEnabled',
      DEFAULT_CENTRE_SETTINGS.interestRegistrationEnabled ?? true,
    ),
    waitingListEnabled: readRestBool(
      fields,
      'waitingListEnabled',
      DEFAULT_CENTRE_SETTINGS.waitingListEnabled ?? false,
    ),
    offlinePaymentsEnabled: readRestBool(
      fields,
      'offlinePaymentsEnabled',
      DEFAULT_CENTRE_SETTINGS.offlinePaymentsEnabled ?? false,
    ),
    onlinePaymentsEnabled: readRestBool(
      fields,
      'onlinePaymentsEnabled',
      DEFAULT_CENTRE_SETTINGS.onlinePaymentsEnabled ?? false,
    ),
    intakeCapacityTotal: readRestNumber(fields, 'intakeCapacityTotal', 0),
    enrolledCount: readRestNumber(fields, 'enrolledCount', 0),
    levelCapacities: readRestLevelMap(fields, 'levelCapacities'),
    levelEnrolledCounts: readRestLevelMap(fields, 'levelEnrolledCounts'),
    statusLabel: readRestString(fields, 'statusLabel', DEFAULT_CENTRE_SETTINGS.statusLabel),
    statusMessage: readRestString(fields, 'statusMessage', DEFAULT_CENTRE_SETTINGS.statusMessage),
    academicYear: readRestString(fields, 'academicYear', DEFAULT_CENTRE_SETTINGS.academicYear),
    phone: readRestString(fields, 'phone', DEFAULT_CENTRE_SETTINGS.phone),
    email: readRestString(fields, 'email', DEFAULT_CENTRE_SETTINGS.email),
    address: readRestString(fields, 'address', DEFAULT_CENTRE_SETTINGS.address),
    hours: readRestString(fields, 'hours', DEFAULT_CENTRE_SETTINGS.hours),
  };
}

function safeSetSessionHint(active: boolean) {
  try {
    if (active) {
      window.localStorage.setItem(SESSION_HINT_KEY, '1');
    } else {
      window.localStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function safeHasSessionHint(): boolean {
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function pathRequiresAuth(pathname: string): boolean {
  return (
    pathname.startsWith('/portal/') ||
    pathname.startsWith('/login/') ||
    pathname === '/pending'
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdminFlag, setIsAdminFlag] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [settings, setSettings] = useState<CentreSettings>(DEFAULT_CENTRE_SETTINGS);

  const initStartedRef = useRef(false);
  const unsubRef = useRef<(() => void) | null>(null);
  const lastLoadedUidRef = useRef<string | null>(null);
  const profileRequestIdRef = useRef(0);

  const isBootstrappedHead =
    Boolean(user?.email && emailVerified && user.email.toLowerCase() === BOOTSTRAPPED_HEAD_EMAIL.toLowerCase());

  const refreshSettings = useCallback(async () => {
    try {
      const next = await fetchPublicSettingsRest();
      setSettings((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    } catch {
      setSettings((prev) =>
        JSON.stringify(prev) === JSON.stringify(DEFAULT_CENTRE_SETTINGS) ? prev : DEFAULT_CENTRE_SETTINGS,
      );
    }
  }, []);

  const loadUserProfile = useCallback(async (firebaseUser: User | null) => {
    const requestId = ++profileRequestIdRef.current;
    if (!firebaseUser) {
      lastLoadedUidRef.current = null;
      setProfile(null);
      setIsAdminFlag(false);
      setProfileLoading(false);
      return;
    }
    if (lastLoadedUidRef.current !== firebaseUser.uid) {
      // PL-2: Immediately clear previous user's role/admin flags when switching accounts.
      setProfile(null);
      setIsAdminFlag(false);
      lastLoadedUidRef.current = firebaseUser.uid;
    }
    setProfileLoading(true);
    try {
      const { fb, fsMod } = await loadFirebaseModules();
      const profileRef = fsMod.doc(fb.db, 'profiles', firebaseUser.uid);
      const snap = await fsMod.getDoc(profileRef);
      if (profileRequestIdRef.current !== requestId) return;
      if (snap.exists()) {
        setProfile(snap.data() as UserProfile);
      } else {
        setProfile(null);
      }
      const adminSnap = await fsMod.getDoc(fsMod.doc(fb.db, 'admins', firebaseUser.uid));
      if (profileRequestIdRef.current !== requestId) return;
      setIsAdminFlag(adminSnap.exists());
    } catch (error) {
      if (profileRequestIdRef.current !== requestId) return;
      console.error('Failed to load profile:', error);
      setIsAdminFlag(false);
    } finally {
      if (profileRequestIdRef.current === requestId) {
        setProfileLoading(false);
      }
    }
  }, []);

  const ensureAuthInitialized = useCallback(async () => {
    if (initStartedRef.current) return;
    initStartedRef.current = true;
    try {
      const { fb, authMod } = await loadFirebaseModules();
      unsubRef.current = authMod.onAuthStateChanged(fb.auth, (firebaseUser) => {
        setUser(firebaseUser);
        setEmailVerified(Boolean(firebaseUser?.emailVerified));
        safeSetSessionHint(Boolean(firebaseUser));
        void loadUserProfile(firebaseUser).finally(() => {
          setAuthReady(true);
        });
      });
    } catch (error) {
      console.error('Failed to initialize auth:', error);
      initStartedRef.current = false;
      setAuthReady(true);
    }
  }, [loadUserProfile]);

  const refreshProfile = useCallback(async () => {
    await ensureAuthInitialized();
    const { fb, authMod } = await loadFirebaseModules();
    const current = fb.auth.currentUser;
    if (!current) {
      setUser(null);
      setEmailVerified(false);
      setProfile(null);
      setIsAdminFlag(false);
      return;
    }
    const wasVerified = current.emailVerified;
    try {
      await authMod.reload(current);
      if (!wasVerified && current.emailVerified) {
        // Refresh the ID token so Firestore security rules immediately see email_verified: true
        await current.getIdToken(true);
      }
    } catch {
      // Fall back to existing auth state if offline
    }
    const refreshed = fb.auth.currentUser;
    setUser(refreshed);
    setEmailVerified(Boolean(refreshed?.emailVerified));
    await loadUserProfile(refreshed);
  }, [ensureAuthInitialized, loadUserProfile]);

  useEffect(() => {
    const pathname = window.location.pathname;

    // Immediately initialize Firebase Auth only on auth/portal routes
    if (pathRequiresAuth(pathname)) {
      void ensureAuthInitialized();
    }

    // Defer public settings check and returning-user session restore until after first paint/idle
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const runDeferred = () => {
      void refreshSettings();
      if (!pathRequiresAuth(pathname) && safeHasSessionHint()) {
        void ensureAuthInitialized();
      }
    };

    let idleId: number | undefined;
    let timerId: number | undefined;
    if (typeof win.requestIdleCallback === 'function') {
      idleId = win.requestIdleCallback(runDeferred, { timeout: 2000 });
    } else {
      timerId = window.setTimeout(runDeferred, 1200);
    }

    return () => {
      if (idleId !== undefined && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, [ensureAuthInitialized, refreshSettings]);

  useEffect(() => {
    return () => {
      if (unsubRef.current) {
        unsubRef.current();
        unsubRef.current = null;
      }
    };
  }, []);

  const ensureProfileRecord = async (
    firebaseUser: User,
    requestedRole: RequestedRole,
    extras?: { displayName?: string; phone?: string; educationLevel?: string },
  ) => {
    const { fb, fsMod } = await loadFirebaseModules();
    const profileRef = fsMod.doc(fb.db, 'profiles', firebaseUser.uid);
    const existing = await fsMod.getDoc(profileRef);
    if (existing.exists()) {
      setProfile(existing.data() as UserProfile);
      return;
    }

    const email = firebaseUser.email || '';
    const isHeadAccount =
      firebaseUser.emailVerified && email.toLowerCase() === BOOTSTRAPPED_HEAD_EMAIL.toLowerCase();

    const safeRequestedRole: RequestedRole = isHeadAccount
      ? 'head'
      : requestedRole === 'head'
        ? 'student'
        : requestedRole;

    const payload = {
      uid: firebaseUser.uid,
      email,
      displayName: (extras?.displayName || firebaseUser.displayName || email.split('@')[0] || 'Member').slice(0, 120),
      ...(extras?.phone ? { phone: extras.phone.slice(0, 30) } : {}),
      ...(extras?.educationLevel ? { educationLevel: extras.educationLevel.slice(0, 40) } : {}),
      requestedRole: safeRequestedRole,
      role: isHeadAccount ? 'head' : 'pending',
      status: isHeadAccount ? 'approved' : 'pending',
      createdAt: fsMod.serverTimestamp(),
      updatedAt: fsMod.serverTimestamp(),
    };

    try {
      await fsMod.setDoc(profileRef, payload);
      if (isHeadAccount) {
        const settingsRef = fsMod.doc(fb.db, 'settings', 'public');
        const settingsSnap = await fsMod.getDoc(settingsRef);
        if (!settingsSnap.exists()) {
          await fsMod.setDoc(settingsRef, {
            ...DEFAULT_CENTRE_SETTINGS,
            updatedAt: fsMod.serverTimestamp(),
          });
        }
      }
      await loadUserProfile(firebaseUser);
    } catch (err) {
      fb.handleFirestoreError(err, fb.OperationType.WRITE, `profiles/${firebaseUser.uid}`);
    }
  };

  const signInWithGoogle = async (intendedRole: RequestedRole = 'student', displayNameOverride?: string) => {
    await ensureAuthInitialized();
    const { fb, authMod } = await loadFirebaseModules();
    await authMod.setPersistence(fb.auth, authMod.browserLocalPersistence).catch(() => undefined);
    const result = await authMod.signInWithPopup(fb.auth, fb.googleProvider);
    setEmailVerified(Boolean(result.user.emailVerified));
    safeSetSessionHint(true);
    await ensureProfileRecord(result.user, intendedRole, { displayName: displayNameOverride });
  };

  const signInWithEmail = async (email: string, password: string, rememberMe: boolean = true) => {
    await ensureAuthInitialized();
    const { fb, authMod } = await loadFirebaseModules();
    await authMod.setPersistence(
      fb.auth,
      rememberMe ? authMod.browserLocalPersistence : authMod.browserSessionPersistence,
    );
    const result = await authMod.signInWithEmailAndPassword(fb.auth, email.trim(), password);
    setEmailVerified(Boolean(result.user.emailVerified));
    safeSetSessionHint(true);
    await loadUserProfile(result.user);
  };

  const registerWithEmail = async (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    educationLevel: string;
    requestedRole: Exclude<RequestedRole, 'head'>;
  }): Promise<{ verificationEmailSent: boolean }> => {
    await ensureAuthInitialized();
    const { fb, authMod, fsMod } = await loadFirebaseModules();
    await authMod.setPersistence(fb.auth, authMod.browserLocalPersistence).catch(() => undefined);
    const cred = await authMod.createUserWithEmailAndPassword(fb.auth, params.email.trim(), params.password);
    setEmailVerified(Boolean(cred.user.emailVerified));
    safeSetSessionHint(true);
    await authMod.updateProfile(cred.user, { displayName: params.displayName.trim() });

    let verificationEmailSent = false;
    try {
      await authMod.sendEmailVerification(cred.user);
      verificationEmailSent = true;
    } catch {
      verificationEmailSent = false;
    }

    await ensureProfileRecord(cred.user, params.requestedRole, {
      displayName: params.displayName.trim(),
      phone: params.phone.trim(),
      educationLevel: params.educationLevel,
    });
    try {
      await fsMod.addDoc(fsMod.collection(fb.db, 'notifications'), {
        recipientId: cred.user.uid,
        title: 'Registration submitted for approval',
        message: 'Your account request has been received. Please verify your email and wait for approval from the Tuition Center Head.',
        category: 'approval',
        isRead: false,
        createdAt: fsMod.serverTimestamp(),
      });
    } catch {
      // Non-fatal: Firestore rules restrict notification creation to admins/approved teachers
    }
    return { verificationEmailSent };
  };

  const resendVerificationEmail = async () => {
    await ensureAuthInitialized();
    const { fb, authMod } = await loadFirebaseModules();
    const current = fb.auth.currentUser;
    if (!current) {
      throw new Error('Please sign in first to resend the verification email.');
    }
    await authMod.sendEmailVerification(current);
  };

  const resetPassword = async (email: string) => {
    await ensureAuthInitialized();
    const { fb, authMod } = await loadFirebaseModules();
    try {
      await authMod.sendPasswordResetEmail(fb.auth, email.trim());
    } catch (err) {
      // Never leak whether an email address is registered
      if (isResetNonEnumeratingCode(err)) {
        return;
      }
      throw err;
    }
  };

  const signOut = async () => {
    const { fb, authMod } = await loadFirebaseModules();
    await authMod.signOut(fb.auth);
    safeSetSessionHint(false);
    lastLoadedUidRef.current = null;
    profileRequestIdRef.current += 1;
    setEmailVerified(false);
    setProfile(null);
    setIsAdminFlag(false);
  };

  const getIdToken = async () => {
    const { fb } = await loadFirebaseModules();
    if (!fb.auth.currentUser) return null;
    return fb.auth.currentUser.getIdToken();
  };

  // Strictly matches backend/Firestore rules: only bootstrapped Head or verified /admins/{uid} doc grants admin access.
  const isHead = isBootstrappedHead || (emailVerified && isAdminFlag && profile?.role === 'head');
  const isAdmin = isBootstrappedHead || (emailVerified && isAdminFlag);

  return (
    <AuthContext.Provider
      value={{
        user,
        emailVerified,
        profile,
        isAdmin,
        isHead,
        authReady,
        profileLoading,
        settings,
        ensureAuthInitialized,
        refreshSettings,
        refreshProfile,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resendVerificationEmail,
        resetPassword,
        signOut,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
