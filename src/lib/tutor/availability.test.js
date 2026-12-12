import assert from 'node:assert/strict';
import { validateAvailabilityRange } from './availability.js';

const rows = [
  { day_of_week: 1, start_time: '09:00:00', end_time: '12:00:00', is_active: true },
  { day_of_week: 1, start_time: '13:00:00', end_time: '14:00:00', is_active: false }
];

assert.equal(validateAvailabilityRange(rows, 1, '12:00', '13:00'), '');
assert.equal(validateAvailabilityRange(rows, 1, '11:00', '13:00'), 'This time overlaps another active range for that day.');
assert.equal(validateAvailabilityRange(rows, 1, '12:30', '13:30'), '');
assert.equal(validateAvailabilityRange(rows, 2, '14:00', '13:00'), 'Choose an end time after the start time.');
