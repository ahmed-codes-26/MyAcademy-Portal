import { useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../context/auth';
import { useToast } from '../context/toast';

export default function ChangePassword({ compact = false }) {
  const dialog = useRef(null);
  const { changePassword } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const { currentPassword, newPassword, confirmation } = Object.fromEntries(new FormData(event.currentTarget));
    if (newPassword !== confirmation) return setError('New passwords do not match.');
    setBusy(true);
    setError('');
    try {
      await changePassword(currentPassword, newPassword);
      dialog.current?.close();
      toast.success('Password updated. Other sessions have expired.');
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to change password. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => dialog.current.showModal()} aria-label="Change password"
        title="Change password" className={compact
          ? 'flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-amber-600'
          : 'flex items-center justify-center gap-2 w-full py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 rounded-lg border border-slate-200'}>
        <KeyRound className="w-4 h-4" />
        {compact ? <span className="hidden sm:inline">Password</span> : 'Change password'}
      </button>
      <dialog ref={dialog} aria-labelledby="password-title"
        onCancel={event => { if (busy) event.preventDefault(); }}
        onClose={() => { dialog.current?.querySelector('form').reset(); setError(''); }}
        className="m-auto w-96 max-w-[92vw] rounded-2xl p-6 bg-white text-slate-900 shadow-xl backdrop:bg-slate-900/50">
        <form onSubmit={submit} className="space-y-4">
          <h2 id="password-title" className="font-bold text-lg">Change password</h2>
          <p className="text-sm text-slate-600">Use at least 8 characters. Changing your password signs you out of other sessions.</p>
          {Object.entries({ currentPassword: 'Current password', newPassword: 'New password', confirmation: 'Confirm new password' })
            .map(([name, label]) => (
              <label key={name} className="block text-sm font-medium">
                {label}
                <input type="password" name={name} required disabled={busy}
                  minLength={name === 'currentPassword' ? 1 : 8}
                  autoComplete={name === 'currentPassword' ? 'current-password' : 'new-password'}
                  className="block w-full mt-1 rounded-lg border border-slate-300 p-2 focus:outline-amber-500" />
              </label>
            ))}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex justify-end gap-3 text-sm font-semibold">
            <button type="button" disabled={busy} onClick={() => dialog.current.close()}>Cancel</button>
            <button disabled={busy} className="rounded-lg px-4 py-2 bg-amber-400 hover:bg-amber-500 disabled:opacity-60">
              {busy ? 'Saving...' : 'Save password'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
