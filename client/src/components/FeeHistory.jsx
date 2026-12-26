import { money } from '../utils/billing';

export function FeeState({ state }) {
  const theme = { 'No fee': 'bg-slate-100 text-slate-700', Upcoming: 'bg-slate-100 text-slate-600', Paid: 'bg-emerald-50 text-emerald-800', Overdue: 'bg-rose-50 text-rose-800',
    'Partly paid': 'bg-amber-50 text-amber-800', Unpaid: 'bg-slate-100 text-slate-700' };
  return <span className={'inline-flex rounded-lg px-2.5 py-1 text-xs font-semibold whitespace-nowrap ' + theme[state]}>{state}</span>;
}

export default function FeeHistory({ entries, onReverse }) {
  const reversed = new Set(entries.map(item => item.reversesId).filter(Boolean));
  return (
    <ol className="divide-y divide-slate-100 text-sm">
      {entries.map(item => {
        const undo = item.kind === 'reversal';
        const original = undo && entries.find(entry => entry._id === item.reversesId);
        return (
          <li key={item._id} className="flex flex-wrap items-start justify-between gap-2 py-3">
            <div className="min-w-0">
              <p className={'font-semibold ' + (undo ? 'text-rose-700' : 'text-slate-800')}>
                {undo ? 'Reversal' : item.method} · {money(item.amountPaisa)}
                {reversed.has(item._id) && <span className="ml-2 text-xs text-slate-500">Reversed</span>}
              </p>
              <p className="mt-1 text-xs text-slate-500">{item.date}
                {original && ' · Payment from ' + original.date}
                {item.actor && ' · ' + item.actor.name + ' (' + item.actor.role + ')'}
              </p>
              {item.reason && <p className="mt-1 break-words text-xs text-slate-600">{item.reason}</p>}
            </div>
            {onReverse && !undo && !reversed.has(item._id) && (
              <button type="button" className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                onClick={() => onReverse(item)}>Reverse</button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
