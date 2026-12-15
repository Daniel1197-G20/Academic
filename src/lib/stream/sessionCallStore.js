let tutorSessionCall = null;
const listeners = new Set();

function emitChange() {
  listeners.forEach((listener) => listener());
}

export function getTutorSessionCall() {
  return tutorSessionCall;
}

export function subscribeTutorSessionCall(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setTutorSessionCall(value) {
  tutorSessionCall = value;
  emitChange();
  return tutorSessionCall;
}

export function requestTutorCallCancellation(callId) {
  if (!tutorSessionCall || tutorSessionCall.call.id !== callId) return false;
  tutorSessionCall = { ...tutorSessionCall, phase: 'cancelling', cancelRequested: true };
  emitChange();
  return true;
}

export function clearTutorSessionCall(callId) {
  if (!tutorSessionCall || (callId && tutorSessionCall.call.id !== callId)) return;
  tutorSessionCall = null;
  emitChange();
}

function storageKey(bookingId) {
  return `studora:tutor-session-call:${bookingId}`;
}

export function getStoredTutorCallId(bookingId) {
  try { return bookingId ? window.sessionStorage.getItem(storageKey(bookingId)) : null; }
  catch { return null; }
}

export function storeTutorCallId(bookingId, callId) {
  try { if (bookingId && callId) window.sessionStorage.setItem(storageKey(bookingId), callId); }
  catch { /* The in-memory call store still supports route changes when storage is unavailable. */ }
}

export function clearStoredTutorCallId(bookingId, callId) {
  try {
    const key = storageKey(bookingId);
    if (bookingId && (!callId || window.sessionStorage.getItem(key) === callId)) window.sessionStorage.removeItem(key);
  } catch { /* Ignore unavailable browser storage. */ }
}
