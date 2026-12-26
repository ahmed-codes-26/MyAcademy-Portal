import assert from 'node:assert/strict';
import test from 'node:test';
import { canRecordPayment, showPreviousOverdue } from '../src/utils/billing.js';

test('paid months remain history-only even with an older overdue balance', () => {
  for (const previous of [0, 400000]) {
    const row = { state: 'Paid', totalPaisa: previous, previousOverduePaisa: previous };
    assert.equal(canRecordPayment(row), false);
    assert.equal(showPreviousOverdue(row), false);
  }
});

test('open months retain payment controls and accurate older balance warnings', () => {
  for (const state of ['Unpaid', 'Partly paid', 'Overdue']) {
    const row = { state, totalPaisa: 500000, previousOverduePaisa: 400000 };
    assert.equal(canRecordPayment(row), true);
    assert.equal(showPreviousOverdue(row), true);
    assert.equal(showPreviousOverdue({ ...row, previousOverduePaisa: 0 }), false);
  }
});
