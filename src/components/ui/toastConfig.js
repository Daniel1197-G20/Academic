const DEFAULT_DURATIONS = {
  success: 4200,
  error: 7000,
  warning: 5600,
  info: 4500,
  loading: 0,
  progress: 0,
};

const TOAST_TYPES = new Set(Object.keys(DEFAULT_DURATIONS));

export function normalizeToast(toast = {}, id) {
  const type = TOAST_TYPES.has(toast.type) ? toast.type : 'info';
  const duration = Number.isFinite(toast.duration)
    ? Math.max(0, toast.duration)
    : DEFAULT_DURATIONS[type];

  return {
    id,
    type,
    title: toast.title,
    message: toast.message,
    duration,
    dedupeKey: toast.dedupeKey || null,
    isExiting: false,
  };
}
