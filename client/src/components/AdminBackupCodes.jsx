import { useEffect, useState } from 'react';
import { Download, KeyRound, Printer } from 'lucide-react';
import api from '../api/axios';

const button = 'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-50';
const primary = button + ' bg-amber-500 text-slate-950 hover:bg-amber-400';
const secondary = button + ' bg-slate-100 text-slate-800 hover:bg-slate-200';

export default function AdminBackupCodes() {
  const [remaining, setRemaining] = useState(null);
  const [codes, setCodes] = useState([]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const { data } = await api.get('/auth/backup-codes');
        if (active) setRemaining(data.remaining);
      } catch {
        if (active) setRemaining(null);
      }
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('focus', refresh); };
  }, []);

  async function generate(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    try {
      const currentPassword = new FormData(form).get('currentPassword');
      const { data } = await api.post('/auth/backup-codes', { currentPassword });
      setCodes(data.codes);
      setRemaining(data.codes.length);
      setConfirming(false);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not confirm generation. Check your connection and try again.');
    } finally {
      form.reset();
      setBusy(false);
    }
  }

  function download() {
    const content = ['MyAcademy Portal — Admin backup codes', new Date().toISOString(),
      'Keep private. Each code works once. Generating a new set replaces this list.', '', ...codes].join('\r\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'myacademy-admin-backup-codes.txt';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm text-sm text-slate-700 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <KeyRound size={19} className="text-amber-700" />
        <h2 className="font-bold text-lg text-slate-900">Admin backup codes</h2>
        <span className="ml-auto rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold" role="status">
          {remaining === null ? 'Count unavailable' : remaining + ' of 10 remaining'}
        </span>
      </div>
      {codes.length > 0 ? (
        <>
          <div id="print-backup-codes" className="space-y-3">
            <h3 className="font-bold text-slate-900">MyAcademy Portal · Admin recovery</h3>
            <p>Save these codes somewhere private now. Each works once. You cannot view this list again after closing it.</p>
            <ol className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
              {codes.map((code, index) => <li key={index} className="flex gap-2 items-baseline">
                <span className="w-5 shrink-0 text-right text-slate-500">{index + 1}.</span>
                <code className="text-xs sm:text-sm break-all select-all">{code}</code>
              </li>)}
            </ol>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={download}><Download size={16} /> Download .txt</button>
            <button type="button" className={secondary} onClick={() => window.print()}><Printer size={16} /> Print</button>
            <button type="button" className={primary} onClick={() => setCodes([])}>I’ve saved my codes</button>
          </div>
        </>
      ) : confirming ? (
        <form className="space-y-4" onSubmit={generate}>
          <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Generating 10 new codes immediately invalidates all previous codes. You’ll see the new list only once.</p>
          <label className="block font-medium">Current admin password
            <input className="mt-1.5 w-full rounded-lg border border-slate-300 p-2.5" type="password"
              name="currentPassword" autoComplete="current-password" required />
          </label>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex gap-2 flex-wrap">
            <button className={primary} disabled={busy}>{busy ? 'Generating…' : 'Generate 10 new codes'}</button>
            <button type="button" className={secondary} disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          <p>Use a single-use code to reset your password if you cannot access your email. Keep your saved copy separate from your password.</p>
          <button type="button" className={secondary} onClick={() => { setError(''); setConfirming(true); }}>
            {remaining ? 'Regenerate backup codes' : 'Generate backup codes'}
          </button>
        </>
      )}
    </section>
  );
}
