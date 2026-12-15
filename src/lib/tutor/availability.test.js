import assert from 'node:assert/strict';
import {
  availabilityDayForDate,
  isSessionWithinAvailability,
  tutorLocalDateTimeToIso,
  validateAvailabilityRange
} from './availability.js';

const rows = [
  { day_of_week: 1, start_time: '09:00:00', end_time: '12:00:00', is_active: true },
  { day_of_week: 1, start_time: '13:00:00', end_time: '14:00:00', is_active: false }
];

assert.equal(validateAvailabilityRange(rows, 1, '12:00', '13:00'), '');
assert.equal(validateAvailabilityRange(rows, 1, '11:00', '13:00'), 'This time overlaps another active range for that day.');
assert.equal(validateAvailabilityRange(rows, 1, '12:30', '13:30'), '');
assert.equal(validateAvailabilityRange(rows, 2, '14:00', '13:00'), 'Choose an end time after the start time.');

const published = [
  { day_of_week: 1, start_time: '09:00:00', end_time: '12:00:00', is_active: true },
  { day_of_week: 2, start_time: '09:00:00', end_time: '12:00:00', is_active: false }
];
assert.equal(availabilityDayForDate('2026-12-14'), 1, 'date input weekday follows the published calendar date');
assert.equal(availabilityDayForDate('not-a-date'), null);
assert.equal(isSessionWithinAvailability(published, '2026-12-14', '09:00', 1), true, 'opening time is valid');
assert.equal(isSessionWithinAvailability(published, '2026-12-14', '10:00', 2), true, 'duration may end exactly at closing time');
assert.equal(isSessionWithinAvailability(published, '2026-12-14', '11:00', 2), false, 'duration may not pass closing time');
assert.equal(isSessionWithinAvailability(published, '2026-12-14', '08:59', 1), false, 'time before opening is unavailable');
assert.equal(isSessionWithinAvailability(published, '2026-12-14', '12:00', 1), false, 'time at closing is unavailable');
assert.equal(isSessionWithinAvailability(published, '2026-12-15', '09:00', 1), false, 'inactive weekday rows are ignored');
assert.equal(tutorLocalDateTimeToIso('2026-12-14', '09:00'), '2026-12-14T08:00:00.000Z', 'Lagos wall time is converted to the same instant used by the backend');
assert.equal(tutorLocalDateTimeToIso('2026-02-30', '09:00'), null, 'invalid calendar dates are rejected');
