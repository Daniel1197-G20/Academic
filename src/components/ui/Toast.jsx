import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { normalizeToast } from './toastConfig.js';
import './toast.css';

const ToastContext = createContext(null);
const EXIT_DURATION = 220;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [theme, setTheme] = useState('light');
  const autoDismissTimers = useRef(new Map());
  const exitTimers = useRef(new Map());
  const dedupedToastIds = useRef(new Map());
  const exitingToastIds = useRef(new Set());

  useEffect(() => {
    let appShell;
    let appShellObserver;
    let bodyObserver;
    const syncTheme = () => setTheme(appShell?.classList.contains('dark') ? 'dark' : 'light');
    const findAppShell = () => {
      if (appShell) return;
      appShell = document.querySelector('.app-responsive-shell');
      if (!appShell) return;
      bodyObserver.disconnect();
      syncTheme();
      appShellObserver = new MutationObserver(syncTheme);
      appShellObserver.observe(appShell, { attributes: true, attributeFilter: ['class'] });
    };
    bodyObserver = new MutationObserver(findAppShell);
    bodyObserver.observe(document.body, { childList: true, subtree: true });
    findAppShell();
    return () => {
      bodyObserver.disconnect();
      appShellObserver?.disconnect();
    };
  }, []);

  useEffect(() => () => {
    autoDismissTimers.current.forEach((timer) => window.clearTimeout(timer));
    exitTimers.current.forEach((timer) => window.clearTimeout(timer));
  }, []);

  const finalizeToast = useCallback((id) => {
    setToasts((previous) => previous.filter((entry) => entry.id !== id));
    exitingToastIds.current.delete(id);
    const exitTimer = exitTimers.current.get(id);
    if (exitTimer) window.clearTimeout(exitTimer);
    exitTimers.current.delete(id);
    const autoTimer = autoDismissTimers.current.get(id);
    if (autoTimer) window.clearTimeout(autoTimer);
    autoDismissTimers.current.delete(id);
    for (const [key, toastId] of dedupedToastIds.current) {
      if (toastId === id) dedupedToastIds.current.delete(key);
    }
  }, []);

  const removeToast = useCallback((id) => {
    if (exitingToastIds.current.has(id)) return;
    exitingToastIds.current.add(id);
    const autoTimer = autoDismissTimers.current.get(id);
    if (autoTimer) window.clearTimeout(autoTimer);
    autoDismissTimers.current.delete(id);
    setToasts((previous) => previous.map((toast) => toast.id === id ? { ...toast, isExiting: true } : toast));
    exitTimers.current.set(id, window.setTimeout(() => finalizeToast(id), EXIT_DURATION));
  }, [finalizeToast]);

  const addToast = useCallback((toast = {}) => {
    const normalized = normalizeToast(toast);
    const dedupeKey = toast.dedupeKey || (normalized.title || normalized.message
      ? `${normalized.type}:${normalized.title || ''}:${normalized.message || ''}`
      : null);
    const id = (dedupeKey && dedupedToastIds.current.get(dedupeKey)) || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const newToast = normalizeToast({ ...toast, dedupeKey }, id);
    const previousAutoTimer = autoDismissTimers.current.get(id);
    if (previousAutoTimer) window.clearTimeout(previousAutoTimer);
    const previousExitTimer = exitTimers.current.get(id);
    if (previousExitTimer) window.clearTimeout(previousExitTimer);
    exitTimers.current.delete(id);
    exitingToastIds.current.delete(id);
    dedupedToastIds.current.set(dedupeKey, id);

    setToasts((previous) => previous.some((entry) => entry.id === id)
      ? previous.map((entry) => entry.id === id ? newToast : entry)
      : [...previous, newToast]);

    if (newToast.duration > 0) {
      autoDismissTimers.current.set(id, window.setTimeout(() => removeToast(id), newToast.duration));
    }
    return id;
  }, [removeToast]);

  const icons = {
    success: <CheckCircle2 aria-hidden="true" />,
    error: <AlertCircle aria-hidden="true" />,
    warning: <TriangleAlert aria-hidden="true" />,
    info: <Info aria-hidden="true" />,
    loading: <LoaderCircle aria-hidden="true" className="studora-toast-spinner" />,
    progress: <LoaderCircle aria-hidden="true" className="studora-toast-spinner" />,
  };

  return (
    <ToastContext.Provider value={{ addToast, removeToast }}>
      {children}
      <div className="studora-toast-viewport" data-theme={theme} aria-label="Notifications">
        {toasts.map((toast) => (
          <section
            key={toast.id}
            className={`studora-toast studora-toast--${toast.type} ${toast.isExiting ? 'studora-toast--exiting' : ''}`}
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
          >
            <span className="studora-toast-icon">{icons[toast.type]}</span>
            <div className="studora-toast-copy">
              {toast.title && <p className="studora-toast-title">{toast.title}</p>}
              {toast.message && <p className="studora-toast-message">{toast.message}</p>}
            </div>
            <button type="button" onClick={() => removeToast(toast.id)} className="studora-toast-close" aria-label="Dismiss notification">
              <X aria-hidden="true" />
            </button>
          </section>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within a ToastProvider');
  return context;
}
