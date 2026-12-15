import assert from 'node:assert/strict';
import test from 'node:test';
import { isAuthorizedClassroomWhiteboardCallEvent } from './classroomWhiteboardCallEvents.js';

const context = { callCid: 'default:session-call', classroomId: 'booking-1', bookingIds: ['booking-1'], participantIds: ['tutor-1', 'student-1'] };
const event = { type: 'custom', call_cid: context.callCid, user: { id: 'tutor-1' }, custom: { studoraEvent: 'classroom-whiteboard', classroomId: 'booking-1', bookingIds: ['booking-1'], event: 'stroke', item: { id: 'stroke-1', type: 'pen', color: '#172033', width: 3, points: [[0.1, 0.2], [0.3, 0.4]] } } };

test('whiteboard call events require the exact call, booking, and an authenticated session participant', () => {
  assert.equal(isAuthorizedClassroomWhiteboardCallEvent(event, context), true);
  assert.equal(isAuthorizedClassroomWhiteboardCallEvent({ ...event, call_cid: 'default:other-call' }, context), false);
  assert.equal(isAuthorizedClassroomWhiteboardCallEvent({ ...event, user: { id: 'outsider' } }, context), false);
  assert.equal(isAuthorizedClassroomWhiteboardCallEvent({ ...event, custom: { ...event.custom, bookingIds: ['booking-2'] } }, context), false);
  assert.equal(isAuthorizedClassroomWhiteboardCallEvent({ ...event, custom: { ...event.custom, item: { ...event.custom.item, points: Array.from({ length: 1201 }, () => [0.2, 0.2]) } } }, context), false);
});
