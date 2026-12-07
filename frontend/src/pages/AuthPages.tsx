import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../hooks/useAppContext';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { api, API_BASE, setAuthSession, USE_MOCKS } from '../lib/api';

const ENV_GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '';

function AuthCard({ mode }: { mode: 'login' | 'signup' }) {
  const navigate = useNavigate();
  const { authConfig, setUser } = useAppContext();
  const [searchParams] = useSearchParams();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const qErr = searchParams.get('error');
    if (qErr && mode === 'login') {
      setError(decodeURIComponent(qErr.replace(/\+/g, ' ')).replace(/_/g, ' '));
    }
  }, [searchParams, mode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login(username.trim(), password)
          : await api.signup(username.trim(), email.trim(), password);
      setUser(res.user);
      toast.success(mode === 'login' ? `Welcome back, ${res.user.username}.` : 'Account created.');
      navigate('/chat');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleCredential = async (credential?: string) => {
    if (!credential) {
      setError('Google did not return a credential. Please try again.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await api.loginWithGoogle(credential);
      setUser(res.user);
      toast.success('Signed in with Google.');
      navigate('/chat');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in with Google.');
    } finally {
      setLoading(false);
    }
  };

  const handleMockSso = async (provider: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.loginWithGoogle(`mock_${provider.toLowerCase()}_token`);
      setUser(res.user);
      toast.success(`Signed in with ${provider}.`);
      navigate('/chat');
    } catch {
      setError(`Could not sign in with ${provider}.`);
    } finally {
      setLoading(false);
    }
  };

  const handleRedirectSso = (provider: 'Microsoft' | 'SAML SSO') => {
    if (USE_MOCKS) {
      void handleMockSso(provider);
      return;
    }
    setLoading(true);
    window.location.href =
      provider === 'Microsoft' ? `${API_BASE}/auth/microsoft/login` : `${API_BASE}/auth/saml/login`;
  };

  const googleClientId = ENV_GOOGLE_CLIENT_ID || authConfig?.google_client_id || '';

  const showPassword = authConfig ? authConfig.password_enabled : true;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-10 bg-white dark:bg-[#212121] text-[#0d0d0d] dark:text-[#ececec]">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-1.5">
          <Link to="/" className="text-xl font-semibold tracking-tight">
            JARVIS
          </Link>
          <h1 className="text-2xl font-semibold">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h1>
          <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
            {mode === 'login'
              ? 'Sign in to your personal AI operating system.'
              : 'Set up your personal JARVIS workspace.'}
          </p>
        </div>

        <div className="p-6 rounded-2xl bg-[#f9f9f9] dark:bg-[#2a2a2a] border border-black/10 dark:border-white/10 space-y-5">
          {error && (
            <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          {showPassword && (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Username
                </label>
                <input
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter username"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
                />
              </div>

              {mode === 'signup' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-[#676767] dark:text-[#9b9b9b]">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm rounded-xl bg-white dark:bg-[#212121] border border-black/10 dark:border-white/10 focus:outline-none focus:border-[#3b82f6]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#676767] dark:text-[#9b9b9b]"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-full text-sm font-medium bg-[#3b82f6] hover:bg-[#2563eb] text-white disabled:opacity-50"
              >
                {loading ? 'Please wait…' : mode === 'login' ? 'Continue' : 'Create account'}
              </button>
            </form>
          )}

          {(authConfig?.google_enabled ||
            authConfig?.microsoft_enabled ||
            authConfig?.saml_enabled) && (
            <>
              <div className="relative flex items-center justify-center">
                <span className="border-t border-black/10 dark:border-white/10 w-full" />
                <span className="px-2.5 text-xs text-[#676767] dark:text-[#9b9b9b] bg-[#f9f9f9] dark:bg-[#2a2a2a] absolute">
                  or
                </span>
              </div>

              <div className="space-y-2">
                {authConfig?.google_enabled &&
                  (USE_MOCKS || !googleClientId ? (
                    <button
                      type="button"
                      disabled={loading || (!USE_MOCKS && !googleClientId)}
                      onClick={() => handleMockSso('Google')}
                      className="w-full py-2.5 px-4 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-[#212121] hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                    >
                      Continue with Google
                    </button>
                  ) : (
                    <div className="flex justify-center">
                      <GoogleOAuthProvider clientId={googleClientId}>
                        <GoogleLogin
                          onSuccess={(r) => void handleGoogleCredential(r.credential)}
                          onError={() => setError('Google sign-in failed. Please try again.')}
                          text={mode === 'login' ? 'continue_with' : 'signup_with'}
                          shape="pill"
                          width="320"
                        />
                      </GoogleOAuthProvider>
                    </div>
                  ))}
                {authConfig?.microsoft_enabled && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleRedirectSso('Microsoft')}
                    className="w-full py-2.5 px-4 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-[#212121] hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    Continue with Microsoft
                  </button>
                )}
                {authConfig?.saml_enabled && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleRedirectSso('SAML SSO')}
                    className="w-full py-2.5 px-4 rounded-full text-sm font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-[#212121] hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    Continue with SAML SSO
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        <p className="text-center text-sm text-[#676767] dark:text-[#9b9b9b]">
          {mode === 'login' ? (
            <>
              Don&rsquo;t have an account?{' '}
              <Link to="/signup" className="text-[#3b82f6] font-medium hover:underline">
                Sign up
              </Link>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <Link to="/login" className="text-[#3b82f6] font-medium hover:underline">
                Log in
              </Link>
            </>
          )}
        </p>

        <p className="text-center text-xs text-[#676767] dark:text-[#9b9b9b]">
          <Link to="/privacy-policy" className="hover:underline">
            Privacy Policy
          </Link>
        </p>
      </div>
    </div>
  );
}

export function LoginPage() {
  return <AuthCard mode="login" />;
}

export function SignupPage() {
  return <AuthCard mode="signup" />;
}

export function AuthCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { setUser } = useAppContext();

  useEffect(() => {
    const err = params.get('error');
    const access = params.get('access_token');
    const refresh = params.get('refresh_token');
    if (err) {
      navigate(`/login?error=${encodeURIComponent(err)}`, { replace: true });
      return;
    }
    if (!access) {
      navigate('/login', { replace: true });
      return;
    }
    setAuthSession({ access_token: access, refresh_token: refresh || undefined });
    api
      .getMe()
      .then((u) => {
        setUser(u);
        // Incomplete onboarding is picked up by the app shell (resumes at the saved step).
        navigate('/chat', { replace: true });
      })
      .catch(() => {
        navigate('/login?error=Could%20not%20complete%20sign-in', { replace: true });
      });
  }, [params, navigate, setUser]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-white dark:bg-[#212121] text-[#0d0d0d] dark:text-[#ececec]">
      <Loader2 className="w-6 h-6 animate-spin text-[#3b82f6]" />
      <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">Completing sign-in…</p>
    </div>
  );
}
