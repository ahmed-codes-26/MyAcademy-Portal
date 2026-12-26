import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import api from '../api/axios';

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 disabled:opacity-50';
const formatTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC',
});

function person(account) {
  return [account.name || account.id, account.role, account.rollNumber].filter(Boolean).join(' · ');
}

function details(item) {
  return [
    item.day,
    item.before && item.before + ' → ' + item.after,
    item.fields?.map(key => key.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase())).join(', '),
    item.replacement ? item.count + ' reassigned to teacher ' + item.replacement
      : item.count && item.count + ' records removed',
  ].filter(Boolean).join(' · ');
}

export default function ActivityLog() {
  const [filters, setFilters] = useState({ page: 1 });
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = next => {
    setResult(null);
    setFailed(false);
    setFilters({ ...next });
  };

  useEffect(() => {
    const controller = new AbortController();
    api.get('/admin/activity', { params: filters, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [filters]);

  return (
    <section aria-label="Activity log" className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6">
      <div className="flex justify-between items-center gap-3 mb-4">
        <h2 className="font-semibold text-slate-900">Activity log</h2>
        <button className={control} onClick={() => load(filters)}>
          <RefreshCw className="inline w-4 h-4 mr-2" />Refresh
        </button>
      </div>
      <form className="flex flex-wrap gap-2 items-end" onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        load({ page: 1, q: form.get('q').trim(), category: form.get('category') || undefined,
          day: form.get('day') || undefined });
      }} onReset={() => load({ page: 1 })}>
        <input name="q" aria-label="Search activity" type="search" maxLength={80} placeholder="Name, roll number or action"
          className={control + ' min-w-0 flex-auto'} />
        <select className={control} name="category" aria-label="Activity category">
          <option value="">All categories</option>
          {['Accounts', 'Recovery', 'Attendance', 'Fees'].map(value => <option key={value}>{value}</option>)}
        </select>
        <label className="text-xs text-slate-600">Event date (UTC)
          <input className={control + ' block mt-1'} type="date" name="day" />
        </label>
        <button className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm">Search</button>
        <button type="reset" className={control}>Clear</button>
      </form>
      <div aria-live="polite" className="mt-5 text-sm text-slate-600">
        {failed ? <p role="alert">Activity could not be loaded. Try Refresh.</p>
          : !result ? <p>Loading activity…</p>
          : !result.items.length ? <p>No activity found for this page.</p>
          : <ol className="divide-y divide-slate-100 border-y border-slate-200">
            {result.items.map(item => (
              <li key={item._id} className="grid sm:grid-cols-[1fr_2fr_auto] gap-2 py-4 break-words">
                <div>
                  <span className="text-xs font-medium text-amber-800">{item.category}</span>
                  <p title={item.actor.id}>{person(item.actor)}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-900">{item.action}</p>
                  {item.target && <p title={item.target.id}>{person(item.target)}</p>}
                  <p className="text-xs mt-1">{details(item)}</p>
                </div>
                <time className="text-xs" dateTime={item.createdAt}>{formatTime.format(new Date(item.createdAt))} UTC</time>
              </li>
            ))}
          </ol>}
      </div>
      <div className="flex items-center justify-end gap-3 mt-4 text-sm">
        <button className={control} disabled={filters.page === 1}
          onClick={() => load({ ...filters, page: filters.page - 1 })}>Previous</button>
        Page {filters.page}
        <button className={control} disabled={!result?.hasMore}
          onClick={() => load({ ...filters, page: filters.page + 1 })}>Next</button>
      </div>
    </section>
  );
}
