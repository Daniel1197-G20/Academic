import test from 'node:test';
import assert from 'node:assert/strict';
import { getBottomNavItems } from './bottomNavModel.js';

test('student navigation keeps five useful destinations in the requested positions', () => {
  const items = getBottomNavItems({ isTutor: false });
  assert.deepEqual(items.map(({ label }) => label), ['Find Tutor', 'Study', 'Home', 'NEXA', 'Chat']);
  assert.deepEqual(items.map(({ id }) => id), ['tutors', 'study', 'dashboard', 'learning', 'messages']);
  assert.equal(items.some(({ id }) => id === 'profile' || id === 'calls' || id === 'tutor-dashboard'), false);
  assert.equal(items[0].isActive('tutors'), true);
  assert.equal(items[1].isActive('study'), true);
  assert.equal(items[2].isActive('dashboard'), true);
  assert.equal(items[3].isActive('learning'), true);
  assert.equal(items[3].isActive('ai'), true);
  assert.equal(items[4].isActive('messages'), true);
});

test('tutor navigation opens the tutor dashboard in place of tutor discovery', () => {
  const items = getBottomNavItems({ isTutor: true });
  assert.deepEqual(items.map(({ label }) => label), ['Tutor Dashboard', 'Study', 'Home', 'NEXA', 'Chat']);
  assert.equal(items[0].id, 'tutor-dashboard');
  assert.equal(items[0].isActive('tutor-dashboard'), true);
  assert.equal(items[3].id, 'learning');
  assert.equal(items[4].id, 'messages');
});

test('Home stays centered, Chat includes calls, and unread messages are reflected', () => {
  const items = getBottomNavItems({ isTutor: false, unreadMessages: 7 });
  assert.equal(items[2].primary, true);
  assert.equal(items[2].isActive('dashboard'), true);
  assert.equal(items[4].isActive('calls'), true);
  assert.equal(items[4].badge, 7);
});
