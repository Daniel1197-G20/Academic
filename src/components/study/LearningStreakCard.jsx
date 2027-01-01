import React from 'react';
import { Flame, CheckCircle2, AlertTriangle, Trophy, Sparkles, Clock } from 'lucide-react';
import {
  evaluateDailyProgress,
  getStreakMotivation,
  formatLearningMinutes,
} from '../../lib/study/learningActivityTracker';

const MILESTONES = [3, 7, 14, 30, 60, 100];

export function LearningStreakCard({ streakData, onAction }) {
  const streak = Number(streakData?.streak ?? streakData?.current_streak ?? 0);
  const bestStreak = Math.max(streak, Number(streakData?.bestStreak ?? streakData?.best_streak ?? 0));
  const todaySeconds = Number(streakData?.todaySeconds ?? streakData?.today_seconds ?? 0);
  const progress = evaluateDailyProgress(todaySeconds);
  const todayCompleted = Boolean(streakData?.todayCompleted ?? streakData?.today_completed) || progress.streakEarned;
  const atRisk = Boolean(streakData?.atRisk ?? streakData?.at_risk);
  const weeklyDays = Array.isArray(streakData?.weeklyDays ?? streakData?.weekly_days)
    ? (streakData?.weeklyDays ?? streakData?.weekly_days)
    : [];

  const hitMilestone = MILESTONES.includes(streak) ? streak : null;
  const nextMilestone = MILESTONES.find((m) => m > streak) || null;
  const motivation = getStreakMotivation(todaySeconds, streak, atRisk);

  return (
    <section
      aria-label="Learning streak"
      className="glass-stat rounded-2xl border border-[#176B4D]/15 bg-white/80 p-4 shadow-sm backdrop-blur-md dark:border-[#AAD2B9]/15 dark:bg-[#0D251B]/75 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#DDEFE5] text-[#176B4D] dark:bg-[#176B4D]/30 dark:text-[#8AC9A2]">
            <Flame className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-2xl font-bold tracking-tight text-[#172033] dark:text-white">
                {streak} {streak === 1 ? 'day' : 'days'}
              </span>
              {todayCompleted ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#DDEFE5] px-2.5 py-0.5 text-[11px] font-semibold text-[#176B4D] dark:bg-[#176B4D]/35 dark:text-[#A9DFBB]">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Today secured
                </span>
              ) : atRisk ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  At risk
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted dark:text-white/65">{motivation}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 rounded-xl border border-[#176B4D]/15 bg-[#F6F7F3] px-3 py-1.5 dark:border-white/10 dark:bg-white/5">
            <Trophy className="h-3.5 w-3.5 text-[#176B4D] dark:text-[#8AC9A2]" aria-hidden="true" />
            <span className="text-muted dark:text-white/65">Best:</span>
            <strong className="font-mono text-[#172033] dark:text-white">{bestStreak}d</strong>
          </div>
          {onAction && (
            <button
              type="button"
              onClick={onAction}
              className="min-h-9 rounded-xl bg-[#176B4D] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#135940] dark:bg-[#286548] dark:hover:bg-[#2f7554]"
            >
              {todayCompleted ? 'Keep learning' : 'Study now'}
            </button>
          )}
        </div>
      </div>

      {/* Daily 15-minute goal progress with 10-minute streak threshold */}
      <div className="mt-3.5 rounded-xl border border-[#176B4D]/10 bg-[#F6F7F3]/80 p-3 dark:border-white/10 dark:bg-white/5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#172033] dark:text-white">
            <Clock className="h-3.5 w-3.5 text-[#176B4D] dark:text-[#8AC9A2]" aria-hidden="true" />
            Today: <span className="font-mono">{formatLearningMinutes(todaySeconds)}</span> / 15 min
          </span>
          <span className="text-[11px] font-medium text-muted dark:text-white/65">
            {progress.goalCompleted
              ? '15 min goal complete'
              : progress.streakEarned
                ? '10 min streak earned'
                : '10 min to earn streak'}
          </span>
        </div>
        <div
          className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-[#176B4D]/12 dark:bg-white/10"
          role="progressbar"
          aria-label="Daily learning goal progress"
          aria-valuemin={0}
          aria-valuemax={15}
          aria-valuenow={Math.min(15, progress.minutes)}
        >
          <div
            className="h-full rounded-full bg-[#176B4D] transition-[width] duration-300 dark:bg-[#38946B]"
            style={{ width: `${progress.progressPercent}%` }}
          />
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white/90 dark:bg-[#0D251B]/90"
            style={{ left: `${progress.thresholdPercent}%` }}
            title="10-minute streak threshold"
            aria-hidden="true"
          />
        </div>
      </div>

      {hitMilestone && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#176B4D]/20 bg-[#DDEFE5]/70 px-3 py-2 text-xs font-semibold text-[#176B4D] dark:border-[#8AC9A2]/25 dark:bg-[#176B4D]/25 dark:text-[#B9E4CB]">
          <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{hitMilestone}-day milestone reached! Consistency builds mastery.</span>
        </div>
      )}

      {weeklyDays.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-muted dark:text-white/60">
            <span>Last 7 days</span>
            {nextMilestone && <span>Next milestone: {nextMilestone} days</span>}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {weeklyDays.map((day) => {
              const completed = Boolean(day.completed);
              const isToday = Boolean(day.is_today ?? day.isToday);
              return (
                <div
                  key={day.date}
                  className={`flex flex-col items-center justify-center rounded-xl border py-2 text-center transition ${
                    completed
                      ? 'border-[#176B4D]/30 bg-[#176B4D] text-white dark:border-[#8AC9A2]/30 dark:bg-[#286548]'
                      : isToday
                        ? 'border-dashed border-[#176B4D]/50 bg-[#DDEFE5]/40 text-[#176B4D] dark:border-[#8AC9A2]/50 dark:bg-[#176B4D]/15 dark:text-[#A9DFBB]'
                        : 'border-black/5 bg-[#F6F7F3] text-muted dark:border-white/10 dark:bg-white/5 dark:text-white/50'
                  }`}
                >
                  <span className="text-[10px] font-semibold uppercase tracking-wider">{day.label}</span>
                  <span className="mt-1 flex h-4 w-4 items-center justify-center text-[11px] font-bold">
                    {completed ? '✓' : '·'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
