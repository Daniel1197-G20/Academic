import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STREAK_THRESHOLD_SECONDS,
  DAILY_GOAL_SECONDS,
  evaluateDailyProgress,
  getStreakMotivation,
  formatLearningMinutes,
} from './learningActivityTracker.js';

test('5 minutes (300s) does not earn a streak', () => {
  const res = evaluateDailyProgress(300);
  assert.equal(res.streakEarned, false);
  assert.equal(res.goalCompleted, false);
  assert.equal(res.minutes, 5);
  assert.equal(getStreakMotivation(300), "You're building today's progress. Keep going!");
});

test('9 minutes 59 seconds (599s) does not earn a streak', () => {
  const res = evaluateDailyProgress(599);
  assert.equal(res.streakEarned, false);
  assert.equal(res.goalCompleted, false);
  assert.equal(res.minutes, 9);
});

test('exactly 10 minutes (600s) earns a streak but does not complete 15m goal', () => {
  const res = evaluateDailyProgress(STREAK_THRESHOLD_SECONDS);
  assert.equal(res.streakEarned, true);
  assert.equal(res.goalCompleted, false);
  assert.equal(res.minutes, 10);
  assert.equal(
    getStreakMotivation(STREAK_THRESHOLD_SECONDS),
    'Your daily streak is secured. Keep learning towards 15 minutes!'
  );
});

test('15 minutes (900s) completes the daily goal', () => {
  const res = evaluateDailyProgress(DAILY_GOAL_SECONDS);
  assert.equal(res.streakEarned, true);
  assert.equal(res.goalCompleted, true);
  assert.equal(res.progressPercent, 100);
  assert.equal(getStreakMotivation(DAILY_GOAL_SECONDS), 'Daily learning goal completed!');
});

test('formatLearningMinutes formats seconds into whole minutes', () => {
  assert.equal(formatLearningMinutes(0), '0 min');
  assert.equal(formatLearningMinutes(599), '9 min');
  assert.equal(formatLearningMinutes(600), '10 min');
  assert.equal(formatLearningMinutes(900), '15 min');
});
