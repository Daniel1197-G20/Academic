import test from 'node:test';
import assert from 'node:assert/strict';
import { getCallRecordDetails, recordStreamCallOutcome } from './callHistory.js';

const baseCall = (overrides = {}) => ({
  id: 'call-1',
  isCreatedByMe: false,
  state: {
    createdBy: { id: 'caller', name: 'Caller' },
    members: [
      { user_id: 'caller', user: { id: 'caller', name: 'Caller' } },
      { user_id: 'callee', user: { id: 'callee', name: 'Callee' } },
    ],
    custom: { callType: 'audio', channelId: 'dm-one' },
    session: { accepted_by: {}, rejected_by: {}, missed_by: {}, participants: [] },
    ...overrides,
  },
});

test('connected incoming calls stay Completed even when a late missed marker exists', () => {
  const call = baseCall({
    endedAt: new Date('2026-12-01T10:02:00.000Z'),
    session: {
      started_at: '2026-12-01T10:00:00.000Z',
      ended_at: '2026-12-01T10:02:00.000Z',
      accepted_by: { callee: '2026-12-01T10:00:00.000Z' },
      rejected_by: {},
      missed_by: { callee: '2026-12-01T10:00:02.000Z' },
      participants: [{ user: { id: 'caller' } }, { user: { id: 'callee' } }],
    },
  });
  const details = getCallRecordDetails(call, 'callee');
  assert.equal(details.status, 'Completed');
  assert.equal(details.duration, '2m 00s');
  assert.equal(details.wasMissed, false);
});

test('connected incoming calls are Answered until the Stream session ends', () => {
  const call = baseCall({ session: {
    started_at: '2026-12-01T10:00:00.000Z',
    accepted_by: { callee: '2026-12-01T10:00:00.000Z' },
    rejected_by: {}, missed_by: {},
    participants: [{ user: { id: 'caller' } }, { user: { id: 'callee' } }],
  } });
  assert.equal(getCallRecordDetails(call, 'callee').status, 'Answered');
});

test('unanswered incoming and outgoing calls use direction-specific labels', () => {
  const incoming = baseCall({ endedAt: '2026-12-01T10:01:00.000Z', session: {
    accepted_by: {}, rejected_by: {}, missed_by: { callee: '2026-12-01T10:01:00.000Z' }, participants: [],
  } });
  const outgoing = baseCall({ isCreatedByMe: true, endedAt: '2026-12-01T10:01:00.000Z', session: {
    accepted_by: {}, rejected_by: {}, missed_by: { callee: '2026-12-01T10:01:00.000Z' }, participants: [],
  } });
  assert.equal(getCallRecordDetails(incoming, 'callee').status, 'Missed');
  assert.equal(getCallRecordDetails(outgoing, 'caller').status, 'No answer');
});

test('explicit decline, caller cancellation, and failed connection remain distinct', () => {
  const declined = baseCall({ endedAt: '2026-12-01T10:01:00.000Z', session: {
    accepted_by: {}, rejected_by: { callee: '2026-12-01T10:01:00.000Z' }, missed_by: {}, participants: [],
  } });
  const cancelled = baseCall({ custom: {
    callType: 'audio', channelId: 'dm-one',
    studoraOutcome: { status: 'cancelled' },
  } });
  const failed = baseCall({ endedAt: '2026-12-01T10:01:00.000Z', session: {
    started_at: '2026-12-01T10:00:00.000Z', accepted_by: { callee: '2026-12-01T10:00:00.000Z' },
    rejected_by: {}, missed_by: {}, participants: [{ user: { id: 'callee' } }],
  } });
  assert.equal(getCallRecordDetails(declined, 'caller').status, 'Declined');
  assert.equal(getCallRecordDetails(cancelled, 'caller').status, 'Cancelled');
  assert.equal(getCallRecordDetails(failed, 'caller').status, 'Failed');
});

test('a call without a terminal outcome remains Ringing and has no duration', () => {
  const details = getCallRecordDetails(baseCall(), 'caller');
  assert.equal(details.status, 'Ringing');
  assert.equal(details.duration, null);
});

test('explicit outcomes persist idempotently and terminal events do not overwrite one another', async () => {
  const call = baseCall({ custom: {
    callType: 'audio', channelId: 'dm-one',
    studoraOutcome: { status: 'cancelled', actorId: 'caller' },
  } });
  call.update = async ({ custom }) => { call.state.custom = custom; };
  assert.equal(await recordStreamCallOutcome(call, 'failed', 'callee'), false);
  assert.equal(await recordStreamCallOutcome(call, 'declined', 'callee'), false);
  assert.equal(await recordStreamCallOutcome(call, 'cancelled', 'caller'), true);
  assert.equal(call.state.custom.studoraOutcome.status, 'cancelled');
});
