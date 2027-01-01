import { useEffect, useRef } from 'react';
import { api } from '../services/api/client';
import {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_INACTIVITY_TIMEOUT_MS,
} from '../lib/study/learningActivityTracker';

const LOCK_KEY = 'sabihub_active_learning_tab_lock';

export function useLearningActivityTracker(
  activityType,
  {
    enabled = true,
    heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
    inactivityTimeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS,
    onProgressUpdate,
  } = {}
) {
  const sessionIdRef = useRef(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  const lastInteractionRef = useRef(Date.now());
  const seqRef = useRef(0);

  useEffect(() => {
    if (!enabled || !activityType || typeof window === 'undefined') return undefined;

    const markActive = () => {
      lastInteractionRef.current = Date.now();
    };

    const events = ['pointerdown', 'keydown', 'scroll', 'input', 'touchstart'];
    events.forEach((evt) => window.addEventListener(evt, markActive, { passive: true }));

    const tryAcquireTabLock = () => {
      try {
        const now = Date.now();
        const raw = window.localStorage.getItem(LOCK_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.sessionId !== sessionIdRef.current && now - parsed.ts < heartbeatIntervalMs + 5000) {
            return false;
          }
        }
        window.localStorage.setItem(LOCK_KEY, JSON.stringify({ sessionId: sessionIdRef.current, ts: now }));
        return true;
      } catch {
        return true;
      }
    };

    const sendHeartbeat = async () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastInteractionRef.current > inactivityTimeoutMs) return;
      if (!tryAcquireTabLock()) return;

      seqRef.current += 1;
      const idempotencyKey = `${sessionIdRef.current}:${seqRef.current}`;
      try {
        const res = await api.recordLearningHeartbeat(activityType, sessionIdRef.current, idempotencyKey);
        if (res && onProgressUpdate) {
          onProgressUpdate(res);
        }
      } catch {
        // Recover gracefully on transient network interruptions
      }
    };

    const timer = window.setInterval(sendHeartbeat, heartbeatIntervalMs);

    return () => {
      window.clearInterval(timer);
      events.forEach((evt) => window.removeEventListener(evt, markActive));
      try {
        const raw = window.localStorage.getItem(LOCK_KEY);
        if (raw && JSON.parse(raw).sessionId === sessionIdRef.current) {
          window.localStorage.removeItem(LOCK_KEY);
        }
      } catch {
        // ignore
      }
    };
  }, [activityType, enabled, heartbeatIntervalMs, inactivityTimeoutMs, onProgressUpdate]);
}
