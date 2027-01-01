export const STREAK_THRESHOLD_SECONDS = 600; // 10 minutes
export const DAILY_GOAL_SECONDS = 900; // 15 minutes
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30000; // 30 seconds
export const DEFAULT_INACTIVITY_TIMEOUT_MS = 120000; // 2 minutes

export function evaluateDailyProgress(todaySeconds = 0) {
  const seconds = Math.max(0, Math.floor(Number(todaySeconds) || 0));
  const streakEarned = seconds >= STREAK_THRESHOLD_SECONDS;
  const goalCompleted = seconds >= DAILY_GOAL_SECONDS;
  const progressPercent = Math.min(100, Math.round((seconds / DAILY_GOAL_SECONDS) * 100));
  const thresholdPercent = Math.round((STREAK_THRESHOLD_SECONDS / DAILY_GOAL_SECONDS) * 100);
  return {
    seconds,
    minutes: Math.floor(seconds / 60),
    streakEarned,
    goalCompleted,
    progressPercent,
    thresholdPercent,
  };
}

export function getStreakMotivation(todaySeconds = 0, streak = 0, atRisk = false) {
  const { streakEarned, goalCompleted } = evaluateDailyProgress(todaySeconds);
  if (goalCompleted) {
    return 'Daily learning goal completed!';
  }
  if (streakEarned) {
    return 'Your daily streak is secured. Keep learning towards 15 minutes!';
  }
  if (atRisk && streak > 0) {
    return "You're building today's progress. Reach 10 minutes today to keep your streak alive!";
  }
  return "You're building today's progress. Keep going!";
}

export function formatLearningMinutes(seconds = 0) {
  const mins = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
  return `${mins} min`;
}
