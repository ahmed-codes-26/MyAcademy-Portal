# Monthly fee ledger

Open **Fees** in the admin navigation or **Fee** in the teacher sidebar. Teachers need payment permission to change records and can access only their active roster.

1. Choose a billing month. The portal bills active students automatically from their enrollment month, including the full first month. Each monthly fee is due on the last day of that month. **Monthly status** applies only to the selected month. A paid month stays **Paid** even if an earlier balance is overdue. **Previous dues** shows older balances and identifies the overdue portion. **Total payable** adds previous dues to the selected month's unpaid balance.
2. Use **Record payment** to enter a full or partial amount in PKR, payment date and method. Check the preview before saving. Money goes to the oldest open month first. Each portion appears in its original billing month. The eye control reveals the amounts in the table.
3. To correct a payment, open **View history** or **Record payment**, choose **Reverse** beside the original receipt and enter a reason. For a split payment, reverse each affected portion in its own billing month. Each portion can be reversed once. Enter a replacement payment separately if needed.
4. Students can expand **All billing months and payment history** in their dashboard. Staff identities and reversal reasons stay private.

## Accounting rules

- Amounts are stored in integer paisa. An unpaid balance becomes overdue on the day after its due date in Pakistan. A paid balance stays paid.
- The regular server checks on startup and hourly. Opening the fee ledger or student dashboard also catches up missing months, including in the local demo. Months skipped during a recorded pause do not become due on reactivation.
- Before rollout, review historical records. Missing months without a recorded waiver, charge or paid flag use the saved monthly fee. The portal cannot infer older rates or unrecorded breaks. Once issued, a charge keeps its original amount. Rate changes apply to the next unbilled month.
- Existing monthly paid flags remain settled. They lack itemized payment amounts, so the previous profile-rate calculation is retained for these estimates. No receipt or reversible payment is created from a flag.
- An older student profile amount without a billing month is shown to admins for reconciliation. Check the original records before assigning it to a month. It is never automatically posted as a receipt.
- Private exemptions keep their previous paid appearance and are excluded from teacher collection totals. They do not create receipts. Disabling the exemption reveals the underlying ledger.
- Use a MongoDB replica set or Atlas. The existing index setup script includes FeeCharge and Payment. Verify the unique monthly charge, request ID and reversal indexes before deployment.
