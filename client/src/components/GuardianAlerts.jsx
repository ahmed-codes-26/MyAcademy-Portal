import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, RefreshCw } from 'lucide-react';
import api from '../api/axios';
import { useToast } from '../context/toast';
import ConfirmDialog from './ConfirmDialog';

const path = '/teacher/attendance/alerts';
const colors = {
  queued: 'bg-amber-50 text-amber-800',
  sent: 'bg-blue-50 text-blue-800',
  delivered: 'bg-emerald-50 text-emerald-800',
  failed: 'bg-rose-50 text-rose-800',
  unknown: 'bg-slate-100 text-slate-700',
};

export default function GuardianAlerts({ date, sending, setSending, disabled }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState([]);
  const [confirmation, setConfirmation] = useState(null);
  const [queue, setQueue] = useState([]);
  const reader = useRef(null);
  const active = useRef(true);
  const available = (rows || []).filter(row => row.eligible && !row.attempts.length);
  const chosen = available.filter(row => selected.includes(row.attendanceId));
  const totals = { queued: 0, sent: 0, delivered: 0, failed: 0, unknown: 0 };
  for (const row of rows || []) {
    const status = queue.includes(row.attendanceId) ? 'queued' : row.attempts[0]?.status;
    if (status) totals[status]++;
  }
  const finished = totals.sent + totals.delivered + totals.failed + totals.unknown;
  const total = finished + totals.queued;
  const waiting = totals.queued || totals.sent || totals.unknown;
  const locked = disabled || sending || error;

  const refresh = useCallback(async () => {
    reader.current?.abort();
    const controller = new AbortController();
    reader.current = controller;
    try {
      const { data } = await api.get(path, { params: { date }, signal: controller.signal });
      if (!controller.signal.aborted) {
        setRows(data);
        setError(false);
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    }
  }, [date]);

  useEffect(() => {
    active.current = true;
    refresh();
    return () => { active.current = false; reader.current?.abort(); };
  }, [refresh]);

  useEffect(() => {
    if (!waiting || sending || confirmation || error) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, totals.queued ? 2000 : 15000);
    return () => clearInterval(timer);
  }, [waiting, totals.queued, sending, confirmation, error, refresh]);

  async function send() {
    const batch = confirmation;
    setConfirmation(null);
    setSending(true);
    reader.current?.abort();
    setSelected([]);
    setQueue(batch.map(row => row.attendanceId));
    let sent = 0;
    let problem = '';
    try {
      for (const row of batch) {
        if (!active.current) break;
        try {
          const { data } = await api.post(path, {
            attendanceId: row.attendanceId, resendOf: row.attempts[0]?._id,
          }, { timeout: 35000 });
          if (['sent', 'delivered'].includes(data.status)) sent++;
          setRows(list => list.map(item => item.attendanceId === row.attendanceId
            ? { ...item, attempts: [data, ...item.attempts] } : item));
        } catch (err) {
          problem = err.response?.data?.message || 'Check message history before trying again.';
          if (!err.response || err.response.status === 401 || err.response.status === 429) break;
        }
        setQueue(ids => ids.slice(1));
      }
      if (!active.current) return;
      if (sent === batch.length) toast.success(sent === 1 ? 'Message sent.' : sent + ' messages sent.');
      else toast.warning(sent + ' of ' + batch.length + ' confirmed sent. ' + (problem || 'Review the statuses below.'));
      await refresh();
    } finally {
      setQueue([]);
      setSending(false);
    }
  }

  const resend = confirmation?.[0].attempts.length > 0;
  return (
    <section aria-label="Guardian messages" className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <MessageCircle className="h-4 w-4 text-emerald-700" /> Guardian messages
          </h3>
          <p className="mt-1 text-xs text-slate-500">WhatsApp absence alerts for {date}</p>
        </div>
        <div className="flex gap-4 text-xs font-semibold">
          {!sending && <Link to="/teacher/whatsapp" className="text-emerald-700">WhatsApp connection</Link>}
          <button type="button" className="flex items-center gap-1 text-slate-600" disabled={sending || disabled}
            onClick={refresh}><RefreshCw className="h-3.5 w-3.5" /> Refresh</button>
        </div>
      </div>
      {error && <p role="alert" className="px-6 pb-4 text-sm text-rose-700">Cannot load current message status. Refresh to try again.</p>}
      {!error && !rows?.length && <p className="px-6 pb-4 text-sm text-slate-500">
        {rows ? 'No saved absences for this date.' : 'Loading messages…'}
      </p>}
      {!!rows?.length && <>
        {total > 0 && (
          <div className="px-4 sm:px-6 pb-4 text-xs font-semibold text-slate-600" role="status">
            <div className="flex flex-wrap justify-between gap-2 mb-2">
              <span>{finished} of {total} processed</span>
              <span>{totals.sent + totals.delivered} sent ({totals.delivered} delivered) / {totals.failed} failed / {totals.unknown} unknown</span>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-amber-100" aria-hidden="true">
              <span className="bg-emerald-600" style={{ width: (totals.sent + totals.delivered) / total * 100 + '%' }} />
              <span className="bg-rose-500" style={{ width: totals.failed / total * 100 + '%' }} />
              <span className="bg-slate-400" style={{ width: totals.unknown / total * 100 + '%' }} />
            </div>
          </div>
        )}
        {available.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 sm:px-6 py-3 text-xs font-semibold">
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" className="accent-emerald-700" disabled={locked || !available.length}
              checked={!!available.length && chosen.length === available.length}
              onChange={event => setSelected(event.target.checked ? available.map(row => row.attendanceId) : [])} />
            Select all eligible ({available.length})
          </label>
          <button type="button" disabled={locked || !chosen.length} onClick={() => setConfirmation(chosen)}
            className="rounded-lg bg-emerald-700 px-4 py-2 text-white hover:bg-emerald-800 disabled:opacity-50">
            {sending ? 'Sending... (' + queue.length + ' left)' : 'Send selected (' + chosen.length + ')'}
          </button>
        </div>}
        <ul className="divide-y divide-slate-100">
          {rows.map(row => {
            const latest = row.attempts[0];
            const id = row.attendanceId;
            const canRetry = row.eligible && ['failed', 'unknown'].includes(latest?.status) &&
              !row.attempts.some(item => ['sent', 'delivered'].includes(item.status));
            return (
              <li key={id} className="px-4 sm:px-6 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-3">
                    {row.eligible && !latest && <input type="checkbox" className="accent-emerald-700" disabled={locked}
                      checked={chosen.some(item => item.attendanceId === id)}
                      onChange={event => setSelected(ids => event.target.checked ? [...ids, id] : ids.filter(value => value !== id))} />}
                    <span className="font-semibold text-slate-800">{row.name}
                      <span className="block text-xs font-normal text-slate-500">{row.rollNumber}</span>
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {!row.eligible && <span className="text-slate-500">{row.absent ? 'Consent or guardian contact missing' : 'Absence corrected'}</span>}
                    {queue.includes(id) ? <span className="rounded-full px-2.5 py-1 font-bold bg-amber-50 text-amber-800">Queued</span>
                      : latest && <span className={'rounded-full px-2.5 py-1 font-bold capitalize ' + colors[latest.status]}>{latest.status}</span>}
                    {row.eligible && !latest && !queue.includes(id) && <span className="text-slate-500">Not sent</span>}
                    {canRetry && !queue.includes(id) && <button type="button" disabled={locked}
                      onClick={() => setConfirmation([row])} className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-50">Resend</button>}
                  </div>
                </div>
                {latest && ['failed', 'unknown'].includes(latest.status) && !queue.includes(id) && (
                  <p className="mt-1 text-xs text-rose-700">
                    {latest.reason || (latest.status === 'failed' ? 'Message could not be sent.' : 'Check WhatsApp before resending.')}
                  </p>
                )}
                {latest && <details className="mt-1 ml-6 text-xs text-slate-500">
                  <summary className="cursor-pointer">Message history ({row.attempts.length})</summary>
                  {row.attempts.map(item => <p key={item._id} className="mt-1">
                    {new Date(item.createdAt).toLocaleString()} · {item.status} {item.reason}
                  </p>)}
                </details>}
              </li>
            );
          })}
        </ul>
      </>}
      {sending && <p role="status" className="px-6 pb-4 text-xs text-slate-600">Keep this page open until all selected messages are processed.</p>}
      {confirmation && <ConfirmDialog title={resend ? 'Resend absence alert?' : 'Send absence alerts?'}
        message={resend
          ? 'The guardian of ' + confirmation[0].name + ' may have already received this alert for ' + date + '. Send another copy?'
          : 'Send a WhatsApp alert for ' + date + ' to the guardians of these students?'}
        confirmLabel={resend ? 'Resend' : 'Send'} busyLabel="Sending…" tone="send"
        confirmDisabled={locked} onCancel={() => setConfirmation(null)} onConfirm={send}>
        {!resend && <ul className="mt-2 max-h-36 overflow-auto text-sm text-slate-700">
          {confirmation.map(row => <li key={row.attendanceId}>{row.name} · {row.rollNumber}</li>)}
        </ul>}
      </ConfirmDialog>}
    </section>
  );
}
