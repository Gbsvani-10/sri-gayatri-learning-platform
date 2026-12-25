/**
 * Pure, reusable validation and Firebase Auth error-mapping helpers.
 * Kept free of React/Firebase SDK imports so they can be verified directly in Node tests.
 */

export interface PasswordPolicyResult {
  valid: boolean;
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  maxLengthOk: boolean;
  message: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmailFormat(email: string): boolean {
  const trimmed = email.trim();
  return trimmed.length > 0 && trimmed.length <= 180 && EMAIL_PATTERN.test(trimmed);
}

export function evaluatePasswordPolicy(password: string): PasswordPolicyResult {
  const minLength = password.length >= 8;
  const maxLengthOk = password.length <= 128;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const valid = minLength && maxLengthOk && hasUpper && hasLower && hasNumber;

  let message = '';
  if (!maxLengthOk) {
    message = 'Password must be 128 characters or fewer.';
  } else if (!minLength) {
    message = 'Password must be at least 8 characters long.';
  } else if (!hasUpper || !hasLower) {
    message = 'Password must include both uppercase and lowercase letters.';
  } else if (!hasNumber) {
    message = 'Password must include at least one number.';
  }

  return {
    valid,
    minLength,
    hasUpper,
    hasLower,
    hasNumber,
    maxLengthOk,
    message,
  };
}

export function extractFirebaseAuthCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const match = msg.match(/auth\/[a-z0-9-]+/i);
  return match ? match[0].toLowerCase() : '';
}

export type AuthActionKind = 'login' | 'signup' | 'reset' | 'google' | 'verify';

export function formatFriendlyAuthError(err: unknown, action: AuthActionKind): string {
  const code = extractFirebaseAuthCode(err);

  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-email':
      return 'Please enter your email address.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      if (action === 'reset') {
        // Handled neutrally by caller to avoid revealing registered emails
        return '';
      }
      return 'Incorrect email or password. Please verify your details and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Please sign in instead or use Continue with Google.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with uppercase, lowercase, and a number.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact the Tuition Center office via the enquiry form.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password). Please enable it in the console or use Continue with Google.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in window was closed before completing.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in was interrupted. Please try again.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase sign-in. Add it under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Try signing in with Google or email/password.';
    case 'auth/requires-recent-login':
      return 'For security reasons, please sign out and sign back in before retrying this action.';
    default:
      if (action === 'reset') {
        return 'Unable to send a reset link right now. Please check your connection and try again.';
      }
      if (action === 'verify') {
        return 'Unable to send the verification email right now. Please wait a moment and try again.';
      }
      if (action === 'google') {
        return 'Unable to complete Google sign-in right now. Please try again.';
      }
      return 'Unable to complete authentication right now. Please check your details and try again.';
  }
}

export function isResetNonEnumeratingCode(err: unknown): boolean {
  const code = extractFirebaseAuthCode(err);
  return code === 'auth/user-not-found' || code === 'auth/invalid-credential';
}
