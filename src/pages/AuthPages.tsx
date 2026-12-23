import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, Eye, EyeOff } from 'lucide-react';
import { KnightMark } from '../components/Navbar';
import {
  loginWithEmail,
  loginWithGoogle,
  registerWithEmail,
  resetPassword,
} from '../lib/firebase';

const DEFAULT_REDIRECT = '/dashboard';

/**
 * Strictly allow only single-slash relative internal app paths.
 * Blocks external URLs, protocol-relative URLs (//evil.com), backslashes, and javascript: URIs.
 */
function sanitizeRedirectPath(raw: string | null): string {
  if (!raw || typeof raw !== 'string') return DEFAULT_REDIRECT;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return DEFAULT_REDIRECT;
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return DEFAULT_REDIRECT;
  try {
    const base = 'https://knightmind.local';
    const resolved = new URL(trimmed, base);
    if (resolved.origin !== base) return DEFAULT_REDIRECT;
    const safePath = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    return safePath.startsWith('/') && !safePath.startsWith('//') ? safePath : DEFAULT_REDIRECT;
  } catch {
    return DEFAULT_REDIRECT;
  }
}

function formatAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const errorCode =
    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
      ? err.code
      : raw.match(/(?:auth|firestore)\/[a-z-]+/i)?.[0] || '';

  // Firestore profile errors are wrapped by handleFirestoreError with operation metadata.
  // Keep those separate from Firebase Auth errors so a successful sign-in followed by a
  // denied profile write does not look like a password failure.
  try {
    const detail = JSON.parse(raw) as { error?: unknown; operationType?: unknown };
    if (typeof detail.error === 'string' && typeof detail.operationType === 'string') {
      const firestoreCode = detail.error;
      if (/permission-denied/i.test(firestoreCode)) {
        return 'Firebase signed you in, but Firestore denied the profile write. Ensure the updated firestore.rules (users and usernames collections) are published.';
      }
      if (/unavailable|deadline-exceeded/i.test(firestoreCode)) {
        return 'Firebase signed you in, but Firestore is temporarily unavailable while saving your profile. Please retry.';
      }
      return `Firebase signed you in, but Firestore could not ${detail.operationType.toLowerCase()} your profile (${firestoreCode}).`;
    }
  } catch {
    // The error is not a wrapped Firestore operation; handle it as an Auth error below.
  }

  if (errorCode === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled for this Firebase project. Please sign in with Google above.';
  }
  if (errorCode === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Please log in instead.';
  }
  if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(errorCode)) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (errorCode === 'auth/weak-password') {
    return 'Password should be at least 6 characters long.';
  }
  if (errorCode === 'auth/invalid-email') {
    return 'Enter a valid email address and try again.';
  }
  if (errorCode === 'auth/user-disabled') {
    return 'This account has been disabled. Contact the site administrator.';
  }
  if (errorCode === 'auth/invalid-api-key' || errorCode === 'auth/configuration-not-found') {
    return 'Firebase Authentication is unavailable for the configured project. Check the Firebase web configuration and Authentication setup.';
  }
  if (errorCode === 'auth/unauthorized-domain') {
    return 'This site domain is not authorized in Firebase Authentication. Add it to Firebase Authentication’s authorized domains.';
  }
  if (errorCode === 'auth/popup-closed-by-user') {
    return 'Google sign-in popup was closed before finishing.';
  }
  if (errorCode === 'auth/popup-blocked') {
    return 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.';
  }
  if (errorCode === 'auth/network-request-failed') {
    return 'Network error while reaching authentication service. Check your connection and try again.';
  }
  if (errorCode === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (errorCode.startsWith('auth/')) {
    return `Firebase Authentication failed (${errorCode}). Please retry or contact the site administrator.`;
  }
  if (/username is already in use|usernames must be 3/i.test(raw)) {
    return raw;
  }
  if (raw && raw.length <= 220 && !/\n\s+at\s+/.test(raw)) {
    return `Could not complete the Firebase request: ${raw}`;
  }
  return 'Could not complete the Firebase request. Please try again.';
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = sanitizeRedirectPath(new URLSearchParams(location.search).get('redirect'));

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(true);
  const [forgotMode, setForgotMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim() || !password) {
      setError('Please enter both your email and password.');
      return;
    }
    setLoading(true);
    try {
      await loginWithEmail(email, password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError('Enter your account email to receive a password reset link.');
      return;
    }
    setLoading(true);
    try {
      await resetPassword(email);
      setNotice('Password reset email sent. Check your inbox to set a new password.');
      setForgotMode(false);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await loginWithGoogle();
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-140px)] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-[#FFFFFF] text-[#0B2545] border border-[#CBD5E1] rounded-2xl p-6 sm:p-8 shadow-md">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2.5 text-xs font-bold mb-2">
            <KnightMark className="w-7 h-7" />
            <span>
              <span className="km-brand-title text-sm font-extrabold">KnightMind</span>{' '}
              <span className="km-brand-ai text-sm font-extrabold">AI</span>{' '}
              <span className="text-[#475569]">Account</span>
            </span>
          </div>
          <h1 className="km-page-title text-2xl font-extrabold leading-tight">
            {forgotMode ? 'Reset your password' : 'Sign in to KnightMind AI'}
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            {forgotMode
              ? 'Enter the email address linked to your account to receive a password reset link.'
              : 'Sign in with your email and password or continue with your Google account.'}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-xs text-[#991B1B] leading-relaxed">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#133C73] leading-relaxed">
            {notice}
          </div>
        )}

        {forgotMode ? (
          <form onSubmit={handleForgotPassword} className="space-y-4">
            <div>
              <label htmlFor="reset-email" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                Email
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-[#0B2545] text-[#FFFFFF] text-sm font-bold rounded-lg hover:bg-[#133C73] disabled:opacity-50 transition-colors"
            >
              {loading ? 'Sending...' : 'Send Reset Link'}
            </button>

            <button
              type="button"
              onClick={() => setForgotMode(false)}
              className="w-full text-xs font-semibold text-[#475569] hover:text-[#1E40AF]"
            >
              Back to Sign In
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void handleGoogle()}
              disabled={loading}
              className="w-full py-3 px-4 bg-[#0B2545] text-[#FFFFFF] border border-[#D4AF37] text-sm font-bold rounded-lg hover:bg-[#133C73] disabled:opacity-50 transition-colors shadow-sm"
            >
              {loading ? 'Signing in...' : 'Continue with Google'}
            </button>

            <div className="mt-5 pt-4 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => setShowEmailForm((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-semibold text-[#475569] hover:text-[#0B2545]"
              >
                <span>Email &amp; Password</span>
                {showEmailForm ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showEmailForm && (
                <form onSubmit={handleLogin} className="space-y-4 mt-4">
                  <div>
                    <label htmlFor="login-email" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                      Email
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="login-password" className="block text-xs font-semibold text-[#0B2545]">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => setForgotMode(true)}
                        className="text-xs font-semibold text-[#1E40AF] hover:underline"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full px-3.5 py-2.5 pr-10 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0B2545]"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 border border-[#CBD5E1] bg-[#F8FAFC] text-[#0B2545] text-sm font-bold rounded-lg hover:border-[#1E40AF] disabled:opacity-50 transition-colors"
                  >
                    {loading ? 'Signing in...' : 'Sign in'}
                  </button>
                </form>
              )}
            </div>

            <p className="mt-6 text-center text-xs text-[#475569]">
              New to KnightMind AI?{' '}
              <Link
                to={`/register${location.search}`}
                className="font-bold text-[#1E40AF] underline"
              >
                Create an account
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = sanitizeRedirectPath(new URLSearchParams(location.search).get('redirect'));

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fullName.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username.trim())) {
      setError('Username must be 3–24 characters and use letters, numbers, or underscores.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Confirm password do not match.');
      return;
    }

    setLoading(true);
    try {
      await registerWithEmail(fullName, username, email, password);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setLoading(true);
    try {
      await loginWithGoogle();
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-140px)] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-[#FFFFFF] text-[#0B2545] border border-[#CBD5E1] rounded-2xl p-6 sm:p-8 shadow-md">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2.5 text-xs font-bold mb-2">
            <KnightMark className="w-7 h-7" />
            <span>
              <span className="km-brand-title text-sm font-extrabold">KnightMind</span>{' '}
              <span className="km-brand-ai text-sm font-extrabold">AI</span>{' '}
              <span className="text-[#475569]">Account</span>
            </span>
          </div>
          <h1 className="km-page-title text-2xl font-extrabold leading-tight">
            Create your KnightMind AI account
          </h1>
          <p className="text-sm text-[#475569] mt-1">
            Create an account with your username, email, and password, or use Google Sign-In.
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-xs text-[#991B1B] leading-relaxed">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleGoogle()}
          disabled={loading}
          className="w-full py-3 px-4 bg-[#0B2545] text-[#FFFFFF] border border-[#D4AF37] text-sm font-bold rounded-lg hover:bg-[#133C73] disabled:opacity-50 transition-colors shadow-sm"
        >
          {loading ? 'Signing up...' : 'Sign up with Google'}
        </button>

        <div className="mt-5 pt-4 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => setShowEmailForm((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-[#475569] hover:text-[#0B2545]"
          >
            <span>Username, Email &amp; Password</span>
            {showEmailForm ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showEmailForm && (
            <form onSubmit={handleRegister} className="space-y-4 mt-4">
              <div>
                <label htmlFor="reg-name" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                  Full name
                </label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g., Arjun Ramesh"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                />
              </div>

              <div>
                <label htmlFor="reg-username" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                  Username
                </label>
                <input
                  id="reg-username"
                  type="text"
                  required
                  minLength={3}
                  maxLength={24}
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Letters, numbers, or underscores"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                />
              </div>

              <div>
                <label htmlFor="reg-email" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                  Email
                </label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                />
              </div>

              <div>
                <label htmlFor="reg-pass" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="reg-pass"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3.5 py-2.5 pr-10 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0B2545]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="reg-confirm" className="block text-xs font-semibold text-[#0B2545] mb-1.5">
                  Confirm password
                </label>
                <input
                  id="reg-confirm"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0B2545] placeholder:text-[#64748B] focus:outline-none focus:border-[#1E40AF] focus:bg-[#FFFFFF]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 border border-[#CBD5E1] bg-[#F8FAFC] text-[#0B2545] text-sm font-bold rounded-lg hover:border-[#1E40AF] disabled:opacity-50 transition-colors"
              >
                {loading ? 'Creating account...' : 'Create Account with Email'}
              </button>
            </form>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-[#475569]">
          Already have an account?{' '}
          <Link
            to={`/login${location.search}`}
            className="font-bold text-[#1E40AF] underline"
          >
            Login here
          </Link>
        </p>
      </div>
    </div>
  );
}
