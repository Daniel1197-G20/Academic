export function toDateKey(dateInput) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateInput)) {
    return dateInput.slice(0, 10);
  }
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns genuinely scheduled / due objectives for today rather than dumping every topic.
 */
export function getTodayObjectives(plans = [], referenceDate = new Date()) {
  const todayKey = toDateKey(referenceDate);
  const objectives = [];

  for (const plan of plans) {
    if (!Array.isArray(plan.topics) || plan.topics.length === 0) continue;

    const freq = String(plan.study_frequency || plan.studyFrequency || '').toLowerCase();
    const isDailyPlan = freq.includes('daily');
    const isDueToday = toDateKey(plan.deadline) === todayKey;

    for (const topic of plan.topics) {
      const topicDate = toDateKey(topic.scheduled_date || topic.due_date);
      const isTopicScheduledToday = topicDate ? topicDate === todayKey : (isDailyPlan || isDueToday);

      if (!isTopicScheduledToday) continue;

      objectives.push({
        id: topic.id,
        subject: plan.subject,
        topicTitle: topic.title,
        isCompleted: !!topic.is_completed,
        planId: plan.id,
      });
    }
  }

  return objectives;
}

/**
 * Builds a map of YYYY-MM-DD -> { sessions: [], deadlines: [] } from real study data.
 */
export function getCalendarActivityMap(plans = [], sessions = []) {
  const map = new Map();

  const ensure = (key) => {
    if (!map.has(key)) {
      map.set(key, { sessions: [], deadlines: [] });
    }
    return map.get(key);
  };

  for (const plan of plans) {
    const key = toDateKey(plan.deadline);
    if (key) {
      ensure(key).deadlines.push(plan);
    }
  }

  for (const sess of sessions) {
    const key = toDateKey(sess.started_at || sess.created_at || sess.completed_at);
    if (key) {
      ensure(key).sessions.push(sess);
    }
  }

  return map;
}
