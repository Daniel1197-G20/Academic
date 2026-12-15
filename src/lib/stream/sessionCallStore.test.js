import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearTutorSessionCall,
  getTutorSessionCall,
  setTutorSessionCall,
  subscribeTutorSessionCall,
} from './sessionCallStore.js';

test('tutor session call handoff notifies subscribers and clears only the matching call', () => {
  clearTutorSessionCall();
  const first = { call: { id: 'call-one' }, bookingId: 'booking-one' };
  const second = { call: { id: 'call-two' }, bookingId: 'booking-two' };
  let updates = 0;
  const unsubscribe = subscribeTutorSessionCall(() => { updates += 1; });

  setTutorSessionCall(first);
  assert.equal(getTutorSessionCall(), first);
  clearTutorSessionCall('different-call');
  assert.equal(getTutorSessionCall(), first);
  setTutorSessionCall(second);
  clearTutorSessionCall('call-one');
  assert.equal(getTutorSessionCall(), second);
  clearTutorSessionCall('call-two');
  assert.equal(getTutorSessionCall(), null);
  assert.equal(updates, 3);

  unsubscribe();
});
