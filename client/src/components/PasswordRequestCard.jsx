import { useState } from 'react';
import { KeyRound } from 'lucide-react';

const primary = 'rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-2 font-semibold text-slate-950 disabled:opacity-50';
const secondary = 'rounded-lg px-3 py-2 font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50';

export default function PasswordRequestCard({ request, onAction }) {
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canEmail = request.role === 'student' && Boolean(request.studentEmail);
  const [emailStudent, setEmailStudent] = useState(canEmail);
  const linked = request.accountId && request.role;
  const resolving = action === 'resolve';

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const temporaryPassword = data.get('temporaryPassword');
    if (resolving && temporaryPassword !== data.get('confirm')) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      await onAction(request._id, action, resolving ? {
        temporaryPassword, verified: data.has('verified'),
        expectedStudentEmail: canEmail && emailStudent ? request.studentEmail : undefined,
      } : {});
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to update this request. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="min-w-0 rounded-xl border border-amber-200 p-4 text-sm text-slate-700 space-y-3">
      <div className="flex gap-2 items-center">
        <KeyRound size={16} className="text-amber-700 shrink-0" />
        <span className="font-semibold capitalize">{request.role || 'Unlinked request'}</span>
        <span className="ml-auto text-xs text-slate-500">{new Date(request.createdAt).toLocaleString('en-PK')}</span>
      </div>
      <div className="break-words">
        <p className="font-bold text-slate-900">{request.accountName}</p>
        <p>{request.identifier}</p>
      </div>
      {request.message && <blockquote className="rounded-lg bg-slate-50 p-3 break-words whitespace-pre-wrap max-h-36 overflow-auto">{request.message}</blockquote>}
      {!linked && <p>This older request has no linked account. Ask the user to submit a new request.</p>}
      {!action ? (
        <div className="flex gap-2 flex-wrap">
          {linked && <button type="button" className={primary} onClick={() => setAction('resolve')}>Set temporary password</button>}
          <button type="button" className={secondary} onClick={() => setAction('reject')}>Reject</button>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={submit}>
          {resolving ? (
            <>
              <label className="flex gap-2 items-start text-sm">
                <input className="mt-1 accent-amber-600 shrink-0" name="verified" type="checkbox" required />
                I verified the account holder independently of this message.
              </label>
              <label className="block font-medium">Temporary password
                <input type="password" name="temporaryPassword" autoComplete="new-password" required minLength={8}
                  placeholder="At least 8 characters" className="mt-1 w-full rounded-lg border border-slate-300 p-2" />
              </label>
              <label className="block font-medium">Confirm temporary password
                <input type="password" name="confirm" autoComplete="new-password" required minLength={8}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2" />
              </label>
              {canEmail ? (
                <label className="flex items-start gap-2 rounded-lg bg-slate-50 p-3">
                  <input type="checkbox" checked={emailStudent} disabled={busy}
                    onChange={event => setEmailStudent(event.target.checked)} className="mt-1 shrink-0 accent-amber-600" />
                  <span className="min-w-0">Email the temporary password to
                    <strong className="block break-all">{request.studentEmail}</strong>
                  </span>
                </label>
              ) : request.role === 'student' && <p>No email saved for this student.</p>}
              <p className="text-xs leading-5">
                {emailStudent ? 'Confirm the student can access this inbox. ' : 'Share the password privately with the verified user. '}
                It expires in 24 hours and must be changed at sign-in.
              </p>
            </>
          ) : <p>Reject this request? The current password will stay unchanged.</p>}
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy}>{busy ? 'Saving…' : resolving ? (emailStudent ? 'Set and email password' : 'Set and resolve') : 'Confirm rejection'}</button>
            <button type="button" disabled={busy} className={secondary} onClick={() => { setAction(''); setError(''); }}>Cancel</button>
          </div>
        </form>
      )}
    </article>
  );
}
