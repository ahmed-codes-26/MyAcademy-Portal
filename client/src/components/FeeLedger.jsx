import { useEffect, useRef, useState } from 'react';
import { Calendar, X } from 'lucide-react';
import api from '../api/axios';
import { useToast } from '../context/toast';
import { FeeVisibilityButton } from './FeeAmount';
import FeeHistory, { FeeState } from './FeeHistory';
import { billingToday, canRecordPayment, money, showPreviousOverdue } from '../utils/billing';

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const control = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-amber-500';
const primary = 'rounded-lg bg-amber-400 px-4 py-2 text-xs font-bold text-slate-900 hover:bg-amber-500 disabled:opacity-50';

function LedgerDialog({ row, year, month, close, refresh }) {
  const dialog = useRef(null);
  const toast = useToast();
  const [reversal, setReversal] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState(String(row.totalPaisa / 100));
  const pay = canRecordPayment(row);
  let remaining = Math.round(Number(amount) * 100);
  const allocations = [];
  for (const bill of [...row.previous, row]) {
    if (!bill.chargeId || !bill.balancePaisa || !(remaining > 0)) continue;
    const part = Math.min(remaining, bill.balancePaisa);
    allocations.push({ chargeId: bill.chargeId, balancePaisa: bill.balancePaisa, amountPaisa: part,
      label: months[bill.month] + ' ' + bill.year });
    remaining -= part;
  }
  const today = billingToday();
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);

  async function save(event) {
    event.preventDefault();
    if (saving || (!pay && !reversal)) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const route = reversal ? row.chargeId + '/reversals' : 'payments';
    const body = reversal ? { paymentId: reversal._id, reason: fields.reason }
      : { studentId: row._id, year, month, requestId, ...fields,
        allocations: allocations.map(({ chargeId, amountPaisa, balancePaisa }) => ({ chargeId, amountPaisa, balancePaisa })) };
    setSaving(true);
    setError('');
    try {
      await api.post('/fees/' + route, body);
      toast.success(reversal ? 'Payment reversed.' : 'Payment recorded.');
      refresh();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not confirm this change. Refresh the ledger before retrying.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="fee-title" onCancel={event => { event.preventDefault(); if (!saving) close(); }}
      className="m-auto max-h-[90vh] w-[min(92vw,30rem)] rounded-2xl bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/50">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-500">{months[month]} {year} · {row.rollNumber}</p>
          <h2 id="fee-title" className="my-1 text-lg font-bold">{row.name}</h2>
        </div>
        <button aria-label="Close fee record" disabled={saving} onClick={close} className="p-1"><X size={18} /></button>
      </div>
      {row.unallocatedPaisa > 0 && <p className="my-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
        Older undated amount: {money(row.unallocatedPaisa)}. Verify the original record before entering payments. This amount has no billing month.
      </p>}
      <div className="my-3 space-y-1 rounded-xl bg-slate-50 p-3 text-sm">
        <div className="flex justify-between"><span>Monthly fee</span><strong>{money(row.amountPaisa)}</strong></div>
        <div className="flex justify-between"><span>Paid this month</span><strong>{money(row.paidPaisa)}</strong></div>
        <div className="flex justify-between"><span>Previous dues</span><strong>{money(row.previousPaisa)}</strong></div>
        {showPreviousOverdue(row) && <p className="text-xs text-rose-700">Includes {money(row.previousOverduePaisa)} overdue from earlier months</p>}
        {row.state === 'Paid' && row.previousPaisa > 0 && <p className="text-xs text-slate-600">This month is paid. Select an earlier billing month to manage its balance.</p>}
        <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Total payable</span><strong>{money(row.totalPaisa)}</strong></div>
        {row.dueDate && row.state !== 'Paid' && <p className="text-xs text-slate-500">Due {row.dueDate}</p>}
      </div>
      {(pay || reversal) && <form key={reversal?._id || 'record'} onSubmit={save} className="mt-4">
        <fieldset disabled={saving} className="space-y-3 text-sm font-semibold">
          <legend className="mb-2 font-bold">{reversal ? 'Reverse ' + money(reversal.amountPaisa) + ' from ' + reversal.date : 'Record payment'}</legend>
          {reversal ? <label className="block">Reason for reversal
            <textarea name="reason" required maxLength={500} rows={3} className={control + ' mt-1 block w-full'} />
            <span className="text-xs font-normal text-slate-500">The original payment stays in history. This adds a separate reversal.</span>
          </label> : <>
            <label className="block">Amount (PKR)
              <input type="number" inputMode="decimal" name="amount" min="0.01" step="0.01" required
                max={row.totalPaisa / 100} value={amount} onChange={e => setAmount(e.target.value)}
                className={control + ' mt-1 block w-full'} />
            </label>
            {row.previousPaisa > 0 && (
              <div className="rounded-lg border border-slate-200 p-3 text-xs text-slate-600">
                <p>Oldest dues are paid first</p>
                <ul className="mt-1 max-h-32 overflow-auto font-normal">
                  {allocations.map(part => <li className="flex justify-between py-1" key={part.chargeId}>
                    <span>{part.label}</span><span>{money(part.amountPaisa)}</span>
                  </li>)}
                </ul>
                <p className="mt-1 font-normal">Open a billing month to review or reverse its payment.</p>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <label className="min-w-0 flex-1">Payment date
                <input type="date" name="date" required max={today}
                  defaultValue={today} className={control + ' mt-1 block w-full'} />
              </label>
              <label className="flex-1">Method
                <select name="method" className={control + ' mt-1 block w-full'}>
                  {['Cash', 'Bank transfer', 'Mobile wallet', 'Other'].map(method => <option key={method}>{method}</option>)}
                </select>
              </label>
            </div>
          </>}
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => { setError(''); if (reversal) setReversal(null); else close(); }}>Cancel</button>
            <button type="submit" className={reversal ? 'rounded-lg bg-rose-700 px-4 py-2 text-xs font-bold text-white' : primary}>
              {saving ? 'Saving…' : reversal ? 'Confirm reversal' : 'Record payment'}
            </button>
          </div>
        </fieldset>
      </form>}
      {!reversal && <div className="mt-5 border-t border-slate-200 pt-4">
        <h3 className="text-sm font-bold">Payment history for {months[month]} {year}</h3>
        {row.entries.length ? <FeeHistory entries={row.entries} onReverse={saving ? null : item => { setError(''); setReversal(item); }} />
          : <p className="mt-2 text-xs text-slate-500">No itemized transactions for this month.</p>}
      </div>}
    </dialog>
  );
}

export default function FeeLedger({ admin = false }) {
  const [year, setYear] = useState(Number(billingToday().slice(0, 4)));
  const [month, setMonth] = useState(Number(billingToday().slice(5, 7)) - 1);
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [revision, setRevision] = useState(0);
  const currentYear = Number(billingToday().slice(0, 4));
  const refresh = () => setRevision(value => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    setRows(null);
    setFailed(false);
    api.getPages('/fees', { params: { month, year }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setRows(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [month, year, revision]);

  const filtered = (rows || []).filter(row => (row.name + ' ' + row.rollNumber).toLowerCase().includes(search.trim().toLowerCase()));
  const active = rows?.find(row => row._id === selected);
  const overdueCount = filtered.filter(row => row.state === 'Overdue').length;
  const canWrite = rows?.[0]?.canRecordFees;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Monthly Fee Overview</h1>
          <p className="mt-1 text-sm text-slate-500">{canWrite === false ? 'View only. Ask the admin for fee permission.' :
            ('Monthly fees are automatic. ' + (admin ? 'Showing the academy roster.' : 'Showing your batch.'))}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="h-4 w-4 text-amber-600" />
          <select aria-label="Billing month" value={month} onChange={e => { setSelected(''); setMonth(Number(e.target.value)); }} className={control}>
            {months.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
          <select aria-label="Billing year" value={year} onChange={e => { setSelected(''); setYear(Number(e.target.value)); }} className={control}>
            {Array.from({ length: 14 }, (_, i) => currentYear - 10 + i).map(y => <option key={y}>{y}</option>)}
          </select>
        </div>
      </div>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} aria-label="Search students"
            placeholder="Name or registration number" className={control + ' w-full sm:w-64'} />
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
            {filtered.length} students{overdueCount > 0 && ` · ${overdueCount} overdue for ${months[month]}`}
            {canWrite && <FeeVisibilityButton visible={visible} onToggle={() => setVisible(!visible)} label="fee amounts" />}
          </div>
        </div>
        {failed ? <button onClick={refresh} className="p-6 text-sm text-rose-700">Could not load fees. Retry</button>
          : !filtered.length ? <p className="p-8 text-center text-sm text-slate-500">{rows ? 'No matching students for this month.' : 'Loading fees…'}</p>
          : <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>{['Student', ...(canWrite ? ['Monthly fee', 'Paid this month', 'Previous dues', 'Total payable'] : []), 'Monthly status', 'Action'].map(label =>
                  <th key={label} className="px-4 py-3">{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map(row => {
                  return <tr key={row._id} className="hover:bg-slate-50">
                    <td className="px-4 py-4 font-semibold text-slate-800">{row.name}<span className="block text-xs font-normal text-slate-500">{row.rollNumber}</span></td>
                    {canWrite && [row.amountPaisa, row.paidPaisa, row.previousPaisa, row.totalPaisa].map((amount, index) =>
                      <td key={index} className="whitespace-nowrap px-4 py-4 tabular-nums text-slate-700">
                        {visible ? money(amount) : '••••'}
                        {index === 2 && showPreviousOverdue(row) && <span className="block text-xs text-rose-700">
                          {visible ? money(row.previousOverduePaisa) + ' overdue' : 'Past due'}
                        </span>}
                      </td>)}
                    <td className="px-4 py-4"><FeeState state={row.state} />
                      {row.dueDate && row.state !== 'Paid' && <span className="mt-1 block whitespace-nowrap text-xs text-slate-500">Due {row.dueDate}</span>}
                    </td>
                    <td className="px-4 py-4">{canWrite ? <button type="button" className={primary + ' whitespace-nowrap'}
                      onClick={() => setSelected(row._id)}>{canRecordPayment(row) ? 'Record payment' : 'View history'}</button> : 'View only'}</td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>}
      </section>
      {active && <LedgerDialog row={active} year={year} month={month} close={() => setSelected('')} refresh={refresh} />}
    </>
  );
}
