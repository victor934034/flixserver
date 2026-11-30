const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesPayment, selectPayment } = require('../src/services/mercadoPago');

const row = { id: 'checkout-local', amount: '19.90', provider_payment_id: '1' };
const attempt = (id, status, extra) => ({
  id, status, external_reference: row.id, transaction_amount: 19.90, currency_id: 'BRL', ...extra,
});

test('prefers the approved transaction over a newer attempt or a previously linked ID', () => {
  const approved = attempt(2, 'approved');
  assert.equal(selectPayment([attempt(3, 'rejected'), approved, attempt(1, 'pending')], row), approved);
});

test('resumes a new pending PIX after an earlier attempt was rejected', () => {
  const pending = attempt(2, 'pending');
  assert.equal(selectPayment([pending, attempt(1, 'rejected')], row), pending);
});

test('only accepts the order reference, amount and currency belonging to the checkout', () => {
  for (const details of [
    { external_reference: 'other' },
    { transaction_amount: 20 },
    { transaction_amount: undefined },
    { currency_id: 'USD' },
  ]) {
    assert.equal(matchesPayment(attempt(2, 'approved', details), row), false);
  }
  assert.equal(selectPayment([], row), null);
});
