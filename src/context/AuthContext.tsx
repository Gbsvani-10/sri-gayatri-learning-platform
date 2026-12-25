import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  collection,
  addDoc,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { BOOTSTRAPPED_HEAD_EMAIL, DEFAULT_CENTRE_SETTINGS } from '../lib/constants';
import type { CentreSettings, RequestedRole, UserProfile } from '../lib/types';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  isHead: boolean;
  authReady: boolean;
  profileLoading: boolean;
  settings: CentreSettings;
  refreshSettings: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  signInWithGoogle: (intendedRole?: RequestedRole, displayNameOverride?: string) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    educationLevel: string;
    requestedRole: Exclude<RequestedRole, 'head'>;
  }) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdminFlag, setIsAdminFlag] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [settings, setSettings] = useState<CentreSettings>(DEFAULT_CENTRE_SETTINGS);

  const isBootstrappedHead =
    Boolean(user?.email && user.emailVerified && user.email.toLowerCase() === BOOTSTRAPPED_HEAD_EMAIL.toLowerCase());

  const refreshSettings = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'settings', 'public'));
      if (snap.exists()) {
        setSettings(snap.data() as CentreSettings);
      } else {
        setSettings(DEFAULT_CENTRE_SETTINGS);
      }
    } catch {
      setSettings(DEFAULT_CENTRE_SETTINGS);
    }
  }, []);

  const loadUserProfile = useCallback(async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      setProfile(null);
      setIsAdminFlag(false);
      return;
    }
    setProfileLoading(true);
    try {
      const profileRef = doc(db, 'profiles', firebaseUser.uid);
      const snap = await getDoc(profileRef);
      if (snap.exists()) {
        setProfile(snap.data() as UserProfile);
      } else {
        setProfile(null);
      }
      const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
      setIsAdminFlag(adminSnap.exists());
    } catch (error) {
      console.error('Failed to load profile:', error);
    } finally {
      setProfileLoading(false);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    await loadUserProfile(user);
  }, [loadUserProfile, user]);

  useEffect(() => {
    void refreshSettings();
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      void loadUserProfile(firebaseUser).finally(() => {
        setAuthReady(true);
      });
    });
    return () => unsub();
  }, [loadUserProfile, refreshSettings]);

  const ensureProfileRecord = async (
    firebaseUser: User,
    requestedRole: RequestedRole,
    extras?: { displayName?: string; phone?: string; educationLevel?: string },
  ) => {
    const profileRef = doc(db, 'profiles', firebaseUser.uid);
    const existing = await getDoc(profileRef);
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(profileRef, payload);
      if (isHeadAccount) {
        const settingsRef = doc(db, 'settings', 'public');
        const settingsSnap = await getDoc(settingsRef);
        if (!settingsSnap.exists()) {
          await setDoc(settingsRef, {
            ...DEFAULT_CENTRE_SETTINGS,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await loadUserProfile(firebaseUser);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `profiles/${firebaseUser.uid}`);
    }
  };

  const signInWithGoogle = async (intendedRole: RequestedRole = 'student', displayNameOverride?: string) => {
    const result = await signInWithPopup(auth, googleProvider);
    await ensureProfileRecord(result.user, intendedRole, { displayName: displayNameOverride });
  };

  const signInWithEmail = async (email: string, password: string) => {
    const result = await signInWithEmailAndPassword(auth, email.trim(), password);
    await loadUserProfile(result.user);
  };

  const registerWithEmail = async (params: {
    email: string;
    password: string;
    displayName: string;
    phone: string;
    educationLevel: string;
    requestedRole: Exclude<RequestedRole, 'head'>;
  }) => {
    const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
    await updateProfile(cred.user, { displayName: params.displayName.trim() });
    await sendEmailVerification(cred.user).catch(() => undefined);
    await ensureProfileRecord(cred.user, params.requestedRole, {
      displayName: params.displayName.trim(),
      phone: params.phone.trim(),
      educationLevel: params.educationLevel,
    });
    try {
      await addDoc(collection(db, 'notifications'), {
        recipientId: cred.user.uid,
        title: 'Registration submitted for approval',
        message: 'Your account request has been received. Please verify your email and wait for approval from the Tuition Center Head.',
        category: 'approval',
        isRead: false,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if teacher/admin rule restricts self-notification prior to approval
    }
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
    setProfile(null);
    setIsAdminFlag(false);
  };

  const getIdToken = async () => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  };

  const isHead = isBootstrappedHead || profile?.role === 'head';
  const isAdmin = isBootstrappedHead || isAdminFlag || profile?.role === 'admin' || profile?.role === 'head';

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        isAdmin,
        isHead,
        authReady,
        profileLoading,
        settings,
        refreshSettings,
        refreshProfile,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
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
