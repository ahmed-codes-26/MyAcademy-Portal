export const money = paisa => 'PKR ' + (paisa / 100).toLocaleString('en-PK', {
  minimumFractionDigits: paisa % 100 ? 2 : 0, maximumFractionDigits: 2,
});

export const billingToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Karachi' }).format(new Date());

// Older balances still count toward totals, but never reopen a paid month.
export const canRecordPayment = row => row.state !== 'Paid' && row.totalPaisa > 0;
export const showPreviousOverdue = row => row.state !== 'Paid' && row.previousOverduePaisa > 0;
