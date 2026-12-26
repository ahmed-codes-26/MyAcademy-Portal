export const money = paisa => 'PKR ' + (paisa / 100).toLocaleString('en-PK', {
  minimumFractionDigits: paisa % 100 ? 2 : 0, maximumFractionDigits: 2,
});

export const billingToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Karachi' }).format(new Date());
