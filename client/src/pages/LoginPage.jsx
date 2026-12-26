import logoUrl from '../assets/logo.svg';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/auth';
import { useToast } from '../context/toast';
import { Mail, Lock, ArrowLeft, Loader2, User, School, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import PasswordRecovery from '../components/PasswordRecovery';

export default function LoginPage() {
  const [resetToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('reset'));
  const [mode, setMode] = useState(resetToken ? 'reset' : 'login');
  useEffect(() => {
    if (resetToken) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, [resetToken]);
  const [role, setRole] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('role');
    return ['student', 'teacher', 'admin'].includes(requested) ? requested : 'student';
  });
  const [emailOrReg, setEmailOrReg] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const returnToLogin = useCallback(() => setMode('login'), []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const data = new FormData(e.currentTarget);
      const next = mode === 'change' ? data.get('newPassword') : undefined;
      if (mode === 'change' && next !== data.get('confirm')) return toast.error('Passwords do not match.');
      const user = await login(emailOrReg, password, role, next);
      if (user.mustChangePassword) {
        setShowPassword(false);
        setMode('change');
        return;
      }
      setPassword('');
      toast.success('Welcome back!');
      if (user?.role === 'student') {
        navigate('/student/dashboard', { replace: true });
      } else if (user?.role === 'teacher') {
        navigate('/teacher/dashboard', { replace: true });
      } else {
        navigate('/admin/dashboard', { replace: true });
      }
    } catch (err) {
      if (mode === 'change' && err.response?.status === 401) {
        setPassword('');
        setMode('login');
      }
      toast.error(err.response?.data?.message || (err.response
        ? 'Login failed. Please try again.'
        : 'Unable to reach the server. Please check your connection or contact the administrator.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      {/* Ambient decorative elements */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-40 w-96 h-96 bg-amber-100 rounded-full blur-3xl opacity-40" />
        <div className="absolute -bottom-40 -left-40 w-96 h-96 bg-amber-50 rounded-full blur-3xl opacity-60" />
      </div>

      <div className="relative w-full max-w-md">
        <a href="/" className="inline-flex items-center gap-2 text-sm text-slate-600 mb-5"><ArrowLeft size={16} aria-hidden="true" /> Back to homepage</a>
        {/* Centered Vertical Stack Branding */}
        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-32 h-32 sm:w-40 sm:h-40 rounded-full bg-white p-2 shadow-md border border-slate-200/80 mb-3 flex items-center justify-center shrink-0">
            <img
              src={logoUrl}
              width={142}
              height={142}
              alt="MyAcademy Logo"
              className="w-full h-full object-cover rounded-full"
            />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            {mode === 'login' ? (
              <>
                My<span className="text-amber-500">Academy</span> Portal
              </>
            ) : (
              mode === 'change' ? 'Change your password' : 'Password Recovery'
            )}
          </h1>
          <p className="text-sm text-slate-500 mt-1.5 font-medium">
            {mode === 'login'
              ? 'Sign in to access your portal'
              : `${role[0].toUpperCase() + role.slice(1)} account`}
          </p>
        </div>

        {/* Card */}
        <div className="bg-white rounded-2xl shadow-lg border border-slate-200/80 overflow-hidden">
          {mode === 'login' ? (
            /* Login Form */
            <form onSubmit={handleLogin} className="p-6 space-y-5">
              {/* Role Selection Tabs */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => { setRole('student'); setEmailOrReg(''); }}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all ${
                    role === 'student'
                      ? 'bg-white text-amber-600 shadow-sm font-bold'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  Student
                </button>
                <button
                  type="button"
                  onClick={() => { setRole('teacher'); setEmailOrReg(''); }}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all ${
                    role === 'teacher'
                      ? 'bg-white text-amber-600 shadow-sm font-bold'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <School className="w-3.5 h-3.5" />
                  Teacher
                </button>
                <button
                  type="button"
                  onClick={() => { setRole('admin'); setEmailOrReg(''); }}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg transition-all ${
                    role === 'admin'
                      ? 'bg-white text-amber-600 shadow-sm font-bold'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin
                </button>
              </div>

              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  {role === 'student' ? 'Registration Number' : 'Email Address'}
                </label>
                <div className="relative">
                  {role === 'student' ? (
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  ) : (
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  )}
                  <input
                    id="login-email"
                    type={role === 'student' ? 'text' : 'email'}
                    value={emailOrReg}
                    onChange={(e) => setEmailOrReg(e.target.value)}
                    required
                    placeholder={
                      role === 'student'
                        ? 'e.g. MA2609B01-00'
                        : role === 'teacher'
                        ? 'teacher@myacademy.com'
                        : 'admin@myacademy.com'
                    }
                    className="w-full pl-10 pr-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors uppercase-placeholder"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="Enter your password"
                    className="w-full pl-10 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-0.5 rounded transition-colors"
                    title={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Signing in...
                  </>
                ) : (
                  'Sign In'
                )}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => { setPassword(''); setMode('forgot'); }}
                  className="text-sm text-amber-600 hover:text-amber-700 font-medium transition-colors"
                >
                  Forgot Password?
                </button>
              </div>
            </form>
          ) : (
            mode === 'change' ? (
              <form key="change" className="space-y-5 p-6 text-sm text-slate-700" onSubmit={handleLogin}>
                <p>Your admin set a temporary password. Choose a different password to open your dashboard.</p>
                <label className="block font-medium">New password
                  <input name="newPassword" type="password" autoComplete="new-password" minLength={8} required
                    className="mt-2 w-full rounded-lg border border-slate-300 p-3" placeholder="At least 8 characters" />
                </label>
                <label className="block font-medium">Confirm new password
                  <input name="confirm" type="password" autoComplete="new-password" minLength={8} required
                    className="mt-2 w-full rounded-lg border border-slate-300 p-3" />
                </label>
                <button type="submit" disabled={loading} className="w-full rounded-lg bg-amber-500 py-3 font-bold text-slate-950 disabled:opacity-60">
                  {loading ? 'Saving…' : 'Save password and sign in'}
                </button>
                <button type="button" disabled={loading} onClick={() => { setPassword(''); setMode('login'); }}
                  className="w-full font-medium">Back to sign in</button>
              </form>
            ) : <PasswordRecovery role={role} initialId={emailOrReg} token={mode === 'reset' ? resetToken : null}
              onBack={returnToLogin} />
          )}
        </div>
      </div>
    </div>
  );
}
