import test from 'node:test';
import assert from 'node:assert/strict';
import { getTodayObjectives, getCalendarActivityMap, toDateKey } from './studyPlannerUtils.js';

test('getTodayObjectives includes daily plans and plans due today, excluding unscheduled future plans', () => {
  const refDate = new Date('2027-01-15T10:00:00Z');
  const plans = [
    {
      id: 'p1',
      subject: 'CSC 301',
      study_frequency: 'Daily (2 hours)',
      deadline: '2027-02-01',
      topics: [
        { id: 't1', title: 'Dynamic Programming', is_completed: false },
      ],
    },
    {
      id: 'p2',
      subject: 'MTH 201',
      study_frequency: 'Weekly',
      deadline: '2027-01-15',
      topics: [
        { id: 't2', title: 'Eigenvalues', is_completed: true },
      ],
    },
    {
      id: 'p3',
      subject: 'PHY 101',
      study_frequency: 'Weekly',
      deadline: '2027-01-25',
      topics: [
        { id: 't3', title: 'Thermodynamics', is_completed: false },
        { id: 't4', title: 'Optics', is_completed: false, scheduled_date: '2027-01-15' },
      ],
    },
  ];

  const objectives = getTodayObjectives(plans, refDate);
  assert.deepEqual(
    objectives.map((o) => o.id),
    ['t1', 't2', 't4']
  );
});

test('getCalendarActivityMap groups sessions and deadlines by YYYY-MM-DD', () => {
  const plans = [
    { id: 'p1', subject: 'CSC 301', deadline: '2027-01-15' },
    { id: 'p2', subject: 'MTH 201', deadline: null },
  ];
  const sessions = [
    { id: 's1', started_at: '2027-01-15T14:30:00Z', active_duration_seconds: 1200 },
    { id: 's2', created_at: '2027-01-16T09:00:00Z', duration_minutes: 30 },
  ];

  const map = getCalendarActivityMap(plans, sessions);
  assert.equal(map.get('2027-01-15').deadlines.length, 1);
  assert.equal(map.get('2027-01-15').sessions.length, 1);
  assert.equal(map.get('2027-01-16').sessions.length, 1);
  assert.equal(map.get('2027-01-16').deadlines.length, 0);
  assert.equal(toDateKey('invalid-date'), '');
});
