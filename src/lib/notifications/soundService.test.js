import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyNotificationSound, normalizeSoundPreferences, playNotificationSound, shouldPlayMessageSound } from './soundService.js';

test('sound preferences clamp volume and retain sensible defaults', () => {
  assert.deepEqual(normalizeSoundPreferences({ volume: 8, doNotDisturb: true }), {
    enabled: true, incomingCalls: true, messages: true, reminders: true, browserNotifications: false, volume: 1, doNotDisturb: true,
  });
  assert.equal(normalizeSoundPreferences({ volume: -2 }).volume, 0);
});

test('notification categories only sound for selected meaningful events', () => {
  assert.equal(classifyNotificationSound({ category: 'booking' }), 'booking');
  assert.equal(classifyNotificationSound({ category: 'academic', title: 'Study plan reminder' }), 'reminder');
  assert.equal(classifyNotificationSound({ category: 'reminder', title: 'Assessment reminder' }), 'reminder');
  assert.equal(classifyNotificationSound({ category: 'account', title: 'Security verification required' }), 'important');
  assert.equal(classifyNotificationSound({ category: 'announcement', title: 'Weekly update' }), null);
  assert.equal(classifyNotificationSound({ category: 'tutor', title: 'Tutor profile updated' }), null);
});

test('message alerts exclude own, muted, missing, and stale messages', () => {
  const now = Date.now();
  const message = { id: 'msg-1', user: { id: 'recipient' }, created_at: new Date(now - 1000).toISOString() };
  assert.equal(shouldPlayMessageSound({ message, userId: 'receiver', now }), true);
  assert.equal(shouldPlayMessageSound({ message: { ...message, user: { id: 'sender' } }, userId: 'sender', now }), false);
  assert.equal(shouldPlayMessageSound({ message, userId: 'receiver', muted: true, now }), false);
  assert.equal(shouldPlayMessageSound({ message: { ...message, created_at: new Date(now - 120000).toISOString() }, userId: 'receiver', now }), false);
});

test('notification sound events de-duplicate by message or notification key', () => {
  const key = `test-${Date.now()}`;
  assert.equal(playNotificationSound('message', { dedupeKey: key }), true);
  assert.equal(playNotificationSound('message', { dedupeKey: key }), false);
});
