import test from 'node:test';
import assert from 'node:assert/strict';
import { getBottomNavItems } from './bottomNavModel.js';

test('student navigation keeps five useful destinations in the requested positions', () => {
  const items = getBottomNavItems({ isTutor: false });
  assert.deepEqual(items.map(({ label }) => label), ['Find Tutor', 'Chat', 'Home', 'Learn', 'Study']);
  assert.deepEqual(items.map(({ id }) => id), ['tutors', 'messages', 'dashboard', 'learning', 'study']);
  assert.equal(items.some(({ id }) => id === 'profile' || id === 'calls' || id === 'tutor-dashboard'), false);
});

test('approved tutor navigation uses the existing tutor dashboard route', () => {
  const items = getBottomNavItems({ isTutor: true });
  assert.deepEqual(items.map(({ label }) => label), ['Find Tutor', 'Chat', 'Home', 'Tutor', 'Study']);
  assert.equal(items[3].id, 'tutor-dashboard');
  assert.equal(items[3].isActive('tutor-dashboard'), true);
});

test('Home stays centered, Chat includes calls, and unread messages are reflected', () => {
  const items = getBottomNavItems({ isTutor: false, unreadMessages: 7 });
  assert.equal(items[2].primary, true);
  assert.equal(items[2].isActive('dashboard'), true);
  assert.equal(items[1].isActive('calls'), true);
  assert.equal(items[1].badge, 7);
});
