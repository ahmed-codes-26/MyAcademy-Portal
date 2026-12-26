import portalStorage from '../utils/portalStorage';
import { useEffect, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import api from '../api/axios';
import { useToast } from '../context/toast';
import { useAuth } from '../context/auth';

const completedKey = 'myacademy:completed-recovery';
const field = 'mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal focus:ring-2 focus:ring-amber-500';
const link = 'text-sm font-semibold text-amber-800 hover:underline disabled:opacity-50';

export default function PasswordRecovery({ role, initialId, token, onBack }) {
  const [id, setId] = useState(initialId);
  const [step, setStep] = useState(token ? 'reset' : 'email');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(null);
  const [lastId, setLastId] = useState('');
  const [remaining, setSeconds] = useState(0);
  const seconds = lastId === id.trim().toLowerCase() ? remaining : 0;
  const { logout } = useAuth();
  const toast = useToast();
  const [ticket, setTicket] = useState('');
  const verifying = step === 'backup' && role === 'admin';
  const backup = step === 'backup-password' && role === 'admin';
  const resetting = step === 'reset' || backup;
  const assistance = step === 'admin';
  const sent = step === 'sent';

  useEffect(() => {
    if (!remaining) return;
    const timer = setTimeout(() => setSeconds(remaining - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);

  useEffect(() => {
    if (!sent || !requestId) return;
    let stopped = false;
    let pending = false;
    const controller = new AbortController();
    const deadline = Date.now() + 31 * 60 * 1000;

    function finish() {
      if (stopped) return;
      stopped = true;
      onBack();
      toast.success('Password updated. Sign in with your new password.');
    }

    function onStorage(event) {
      if (event.key === completedKey && event.newValue === requestId) finish();
    }

    async function checkCompletion() {
      if (stopped || pending || document.hidden || Date.now() > deadline) return;
      if (portalStorage.getItem(completedKey) === requestId) return finish();
      pending = true;
      try {
        const { data } = await api.get('/auth/reset-status', {
          params: { role, requestId }, signal: controller.signal, timeout: 8000,
        });
        if (data.completed) finish();
      } catch {
        // A lost connection must leave the resend controls available.
      } finally {
        pending = false;
      }
    }

    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', checkCompletion);
    window.addEventListener('focus', checkCompletion);
    document.addEventListener('visibilitychange', checkCompletion);
    const timer = setInterval(checkCompletion, 4000);
    checkCompletion();
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', checkCompletion);
      window.removeEventListener('focus', checkCompletion);
      document.removeEventListener('visibilitychange', checkCompletion);
    };
  }, [sent, requestId, role, onBack, toast]);

  const change = next => { setTicket(''); setError(''); setStep(next); };
  const waiting = !resetting && !verifying && !assistance && seconds > 0;

  async function submit(event) {
    event.preventDefault();
    if (busy || waiting) return;
    setError('');
    setBusy(true);
    try {
      if (verifying) {
        const code = new FormData(event.currentTarget).get('code');
        const { data } = await api.post('/auth/verify-backup-code', { code });
        setTicket(data.ticket);
        setStep('backup-password');
      } else if (resetting) {
        const data = new FormData(event.currentTarget);
        const password = data.get('password');
        if (password !== data.get('confirm')) return setError('Passwords do not match.');
        const response = backup
          ? await api.post('/auth/reset-with-code', { ticket, password })
          : await api.post('/auth/reset-password', { token, role, password });
        // Only share the random request ID. The link and password stay in this tab.
        if (response.data.requestId) portalStorage.setItem(completedKey, response.data.requestId);
        await logout();
        toast.success('Password updated. Sign in with your new password.');
        onBack();
      } else if (assistance) {
        await api.post('/auth/forgot-password', { role, identifier: id.trim(), message });
        toast.success('If the account matches, the admin can review your request.');
        onBack();
      } else {
        if (role === 'student' && id.includes('@')) {
          return setError('Enter your student registration number. We send the link to the email saved on your account.');
        }
        const { data } = await api.post('/auth/request-reset', { role, identifier: id.trim() });
        setRequestId(data.requestId);
        setLastId(id.trim().toLowerCase());
        setSeconds(60);
        change('sent');
      }
    } catch (err) {
      if (backup && err.response?.data?.verifyAgain) change('backup');
      setError(err.response?.data?.message || 'Unable to reach the portal. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form key={step} onSubmit={submit} className="space-y-5 p-6 text-sm text-slate-700">
      <button type="button" disabled={busy} onClick={onBack} className="flex items-center gap-2 hover:underline">
        <ArrowLeft size={16} /> Back to sign in
      </button>
      <h2 className="text-xl font-bold text-slate-900">
        {verifying ? 'Use a backup code' : resetting ? 'Choose a new password' : assistance ? 'Ask the admin for help' : sent ? 'Check your inbox' : 'Get a reset link'}
      </h2>
      {verifying ? (
        <>
          <p>Step 1 of 2 · Enter one unused admin backup code.</p>
          <label className="block font-medium">Backup code
            <input className={field} type="password" name="code" autoComplete="one-time-code" required
              maxLength={80} placeholder="Paste one saved code" />
          </label>
        </>
      ) : resetting ? (
        <>
          {backup && <p>Step 2 of 2 · Code verified. Choose a new password within 10 minutes.</p>}
          <label className="block font-medium">New password
            <input className={field} type="password" autoComplete="new-password" name="password" required minLength={8} placeholder="At least 8 characters" />
          </label>
          <label className="block font-medium">Confirm new password
            <input className={field} type="password" autoComplete="new-password" name="confirm" required minLength={8} />
          </label>
        </>
      ) : sent ? (
        <p role="status" className="break-words">
          If the account has a registered email, a reset link will be sent there.
          {' '}The link works once and expires in 30 minutes. Check your spam folder too.
        </p>
      ) : (
        <>
          {!assistance && <p>Enter your {role === 'student' ? 'registration number' : 'email'} to receive a link at the address on your account.</p>}
          <label className="block font-medium">{role === 'student' ? 'Registration number' : 'Email address'}
            <input className={field} type={role === 'student' ? 'text' : 'email'} autoComplete="username"
              disabled={busy} value={id} onChange={e => { setId(e.target.value); setError(''); }} required maxLength={254} />
          </label>
          {assistance && <label className="block font-medium">Message (optional)
            <textarea className={field} value={message} onChange={e => setMessage(e.target.value)} rows={3} maxLength={2000} placeholder="Do not include any passwords." />
          </label>}
        </>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button type="submit" disabled={busy || waiting}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 py-3 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60">
        {busy && <Loader2 className="animate-spin" size={16} />}
        {verifying ? 'Verify code' : resetting ? 'Update password' : assistance ? 'Send request to admin' : seconds ? 'Resend in ' + seconds + 's' : sent ? 'Resend link' : 'Send reset link'}
      </button>
      <div className="flex flex-col items-center gap-3">
        {(sent || resetting || verifying || assistance) && <button type="button" disabled={busy} className={link} onClick={() => change('email')}>
          {sent ? 'Edit login details' : 'Request a new email link'}
        </button>}
        {role === 'admin' && !verifying && <button type="button" disabled={busy} className={link} onClick={() => change('backup')}>
          {backup ? 'Use a different code' : 'Use a backup code'}
        </button>}
        {!resetting && !assistance && role !== 'admin' && <button type="button" disabled={busy} className={link} onClick={() => change('admin')}>
          No email access? Ask the admin
        </button>}
      </div>
    </form>
  );
}
