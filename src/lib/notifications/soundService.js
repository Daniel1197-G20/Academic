const DEFAULT_PREFERENCES = Object.freeze({
  enabled: true,
  incomingCalls: true,
  messages: true,
  reminders: true,
  browserNotifications: false,
  volume: 0.3,
  doNotDisturb: false,
});

const STORAGE_PREFIX = 'studora.notification-sounds.v1:';
const DEDUPE_LIMIT = 300;
let preferences = { ...DEFAULT_PREFERENCES };
let preferenceUserId = null;
let audioContext = null;
let activeRingtone = null;
let pendingNodes = new Set();
let pendingRingtoneNodes = new Set();
let playedKeys = new Map();

export function normalizeSoundPreferences(value = {}) {
  return {
    enabled: value.enabled !== false,
    incomingCalls: value.incomingCalls !== false,
    messages: value.messages !== false,
    reminders: value.reminders !== false,
    browserNotifications: value.browserNotifications === true,
    volume: Math.min(1, Math.max(0, Number.isFinite(Number(value.volume)) ? Number(value.volume) : DEFAULT_PREFERENCES.volume)),
    doNotDisturb: value.doNotDisturb === true,
  };
}

export function classifyNotificationSound(notification = {}) {
  const category = String(notification.category || '').toLowerCase();
  const text = `${notification.title || ''} ${notification.event_key || ''}`.toLowerCase();
  if (/missed.?call/.test(text) || category === 'call') return 'missed-call';
  if (category === 'booking' || (category === 'tutor' && /booking|session/.test(text))) return 'booking';
  if ((category === 'academic' || category === 'reminder') && /remind|study plan|assessment|exam|test/.test(text)) return 'reminder';
  if (category === 'account' && /security|password|sign.?in|verification|critical/.test(text)) return 'important';
  return null;
}

export function shouldPlayMessageSound({ message, userId, muted = false, now = Date.now() } = {}) {
  if (!message?.id || !userId || !message.user?.id || message.user.id === userId || muted) return false;
  const createdAt = Date.parse(message.created_at || message.createdAt || '');
  // Reconnect snapshots and delayed event replay should not sound like new arrivals.
  if (!Number.isFinite(createdAt) || now - createdAt > 60_000 || createdAt > now + 10_000) return false;
  return true;
}

function storageKey(userId) { return `${STORAGE_PREFIX}${userId || 'anonymous'}`; }

export function loadSoundPreferences(userId) {
  try {
    const stored = window.localStorage.getItem(storageKey(userId));
    return normalizeSoundPreferences(stored ? JSON.parse(stored) : DEFAULT_PREFERENCES);
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function setSoundPreferences(userId, value) {
  preferenceUserId = userId || null;
  preferences = normalizeSoundPreferences(value);
  try { window.localStorage.setItem(storageKey(userId), JSON.stringify(preferences)); } catch { /* private mode */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('studora:sound-preferences', { detail: { userId: preferenceUserId, preferences } }));
  }
  if (!preferences.enabled || preferences.doNotDisturb) stopRingtone();
  return preferences;
}

export function getSoundPreferences() { return { ...preferences }; }

export function clearSoundPreferences(userId = preferenceUserId) {
  stopAllSounds();
  if (userId) {
    try { window.localStorage.removeItem(storageKey(userId)); } catch { /* private mode */ }
  }
  preferenceUserId = null;
  preferences = { ...DEFAULT_PREFERENCES };
}

export function unlockSoundAudio() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return Promise.resolve(false);
  try {
    audioContext ||= new AudioContextClass();
    return audioContext.state === 'suspended'
      ? audioContext.resume().then(() => audioContext.state === 'running').catch(() => false)
      : Promise.resolve(audioContext.state === 'running');
  } catch {
    return Promise.resolve(false);
  }
}

function audibleFor(kind) {
  if (!preferences.enabled || preferences.doNotDisturb || preferences.volume <= 0) return false;
  if (kind === 'incoming-call' && !preferences.incomingCalls) return false;
  if (kind === 'message' && !preferences.messages) return false;
  if (kind === 'reminder' && !preferences.reminders) return false;
  return true;
}

function makeTone(frequency, duration = 0.16, offset = 0, waveform = 'sine', ringtone = false) {
  if (!audioContext || audioContext.state !== 'running' || !Number.isFinite(frequency)) return;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  const start = audioContext.currentTime + offset;
  const peak = Math.max(0.0001, preferences.volume * 0.16);
  oscillator.type = waveform;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  pendingNodes.add(oscillator);
  if (ringtone) pendingRingtoneNodes.add(oscillator);
  oscillator.onended = () => {
    pendingNodes.delete(oscillator);
    pendingRingtoneNodes.delete(oscillator);
    try { oscillator.disconnect(); gain.disconnect(); } catch { /* already disconnected */ }
  };
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

const PATTERNS = {
  message: [[880, 0.09, 0], [1175, 0.1, 0.09]],
  'call-connected': [[660, 0.12, 0], [880, 0.17, 0.12]],
  'call-ended': [[660, 0.12, 0], [523, 0.18, 0.12]],
  'missed-call': [[660, 0.16, 0], [523, 0.2, 0.2]],
  booking: [[784, 0.12, 0], [988, 0.14, 0.14]],
  reminder: [[740, 0.13, 0]],
  important: [[660, 0.18, 0], [660, 0.18, 0.27]],
};

function playPattern(kind, dedupeKey) {
  if (!audibleFor(kind)) return false;
  if (dedupeKey) {
    const key = `${kind}:${dedupeKey}`;
    if (playedKeys.has(key)) return false;
    playedKeys.set(key, Date.now());
    if (playedKeys.size > DEDUPE_LIMIT) playedKeys.delete(playedKeys.keys().next().value);
  }
  void unlockSoundAudio().then((ready) => {
    if (!ready || !audibleFor(kind)) return;
    (PATTERNS[kind] || []).forEach(([frequency, duration, offset]) => makeTone(frequency, duration, offset));
  });
  return true;
}

export function playNotificationSound(kind, options = {}) {
  return playPattern(kind, options.dedupeKey);
}

export function startRingtone(kind, callKey) {
  if (!['incoming-call', 'outgoing-call'].includes(kind) || !callKey || !audibleFor(kind)) return;
  const key = String(callKey);
  if (activeRingtone?.key === key) return;
  stopRingtone();
  const tick = () => {
    if (!audibleFor(kind)) { stopRingtone(key); return; }
    if (kind === 'incoming-call') {
      makeTone(440, 0.62, 0, 'sine', true);
      makeTone(480, 0.62, 0, 'sine', true);
    } else {
      makeTone(440, 0.32, 0, 'sine', true);
      makeTone(480, 0.32, 0, 'sine', true);
    }
  };
  activeRingtone = { key, kind, timer: window.setInterval(tick, kind === 'incoming-call' ? 1500 : 2300) };
  tick();
}

export function stopRingtone(callKey) {
  if (!activeRingtone || (callKey && activeRingtone.key !== String(callKey))) return;
  window.clearInterval(activeRingtone.timer);
  activeRingtone = null;
  for (const node of pendingRingtoneNodes) {
    try { node.stop(); } catch { /* already stopped */ }
  }
  pendingRingtoneNodes.clear();
}

export function stopAllSounds() {
  stopRingtone();
  for (const node of pendingNodes) {
    try { node.stop(); } catch { /* already stopped */ }
  }
  pendingNodes.clear();
  pendingRingtoneNodes.clear();
}

export const DEFAULT_SOUND_PREFERENCES = DEFAULT_PREFERENCES;
