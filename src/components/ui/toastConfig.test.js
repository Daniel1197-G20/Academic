import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeToast } from './toastConfig.js';

test('toast variants receive their type-specific lifetime, with loading states persistent by default', () => {
  for (const type of ['success', 'error', 'warning', 'info']) {
    const toast = normalizeToast({ type, title: 'Title', message: 'Message' }, type);
    assert.equal(toast.type, type);
    assert.ok(toast.duration > 0);
    assert.equal(toast.title, 'Title');
    assert.equal(toast.message, 'Message');
  }
  assert.equal(normalizeToast({ type: 'loading' }, 'loading').duration, 0);
  assert.equal(normalizeToast({ type: 'progress' }, 'progress').duration, 0);
});

test('explicit duration and dedupe key are preserved, including persistent zero duration', () => {
  const toast = normalizeToast({ type: 'error', duration: 0, dedupeKey: 'avatar-upload', message: 'Failed' }, 'toast-id');
  assert.equal(toast.id, 'toast-id');
  assert.equal(toast.duration, 0);
  assert.equal(toast.dedupeKey, 'avatar-upload');
  assert.equal(toast.isExiting, false);
});
