import test from 'node:test';
import assert from 'node:assert/strict';
import { uniqueBanksByCode } from './bankOptions.js';

test('keeps the first bank for each stable Paystack bank code', () => {
  const banks = [
    { name: 'Example Bank', code: 50840 },
    { name: 'Duplicate Example Bank', code: '50840' },
    { name: 'Second Bank', code: '51253' },
    { name: 'Missing code' },
  ];
  assert.deepEqual(uniqueBanksByCode(banks), [banks[0], banks[2]]);
});
