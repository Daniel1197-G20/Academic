/**
 * DailyStudyCoachSection.jsx
 *
 * Studora Phase 3: Personal Daily AI Study Coach & Adaptive Study Planning Interface.
 *
 * Features:
 *  - Displays Today's Adaptive Study Plan with real-time completion metrics
 *  - Priority & Urgent Badges for Exam Prep and Struggling Topics
 *  - Direct Actions: "Start Study Timer" (telemetry tracked) & "Practice Drill"
 *  - Task Lifecycle: Mark Completed (verified), Skip, Reschedule
 *  - Explicit Plan Regeneration button (adaptive re-calibration)
 *  - Personal Study Preferences Modal (Available hours, target GPA, upcoming exams)
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Sparkles,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  Flame,
  ArrowRight,
  RefreshCw,
  SlidersHorizontal,
  Plus,
  Play,
  RotateCcw,
  BookOpen,
  ChevronRight,
  ShieldCheck,
  Award
} from 'lucide-react';
import { Button, Badge, Modal, Input, Select, ProgressBar } from '../ui';
import { api } from '../../services/api/client';
import { supabase } from '../../lib/supabase/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';
import { EducationalVideoRecommendationsSection } from './EducationalVideoRecommendationsSection';

export function DailyStudyCoachSection({ onStartTaskSession, onOpenDrill, onDiscussVideo, showToast }) {
  const [dailyPlan, setDailyPlan] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [dailyQuestionsData, setDailyQuestionsData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const loadRequestIdRef = useRef(0);
  const [regenerating, setRegenerating] = useState(false);
  const [launchingTaskId, setLaunchingTaskId] = useState(null);
  const [skippingTaskId, setSkippingTaskId] = useState(null);
  const [isPrefsModalOpen, setIsPrefsModalOpen] = useState(false);
  const [showQuestionsPreview, setShowQuestionsPreview] = useState(false);

  // Form states for preferences
  const [prefDailyMinutes, setPrefDailyMinutes] = useState(60);
  const [prefAcademicGoals, setPrefAcademicGoals] = useState('');
  const [prefTargetGpa, setPrefTargetGpa] = useState('');
  const [examSubject, setExamSubject] = useState('');
  const [examDate, setExamDate] = useState('');
  const [prefReminderEnabled, setPrefReminderEnabled] = useState(true);
  const [prefReminderTime, setPrefReminderTime] = useState('09:00');
  const [prefReminderTimezone, setPrefReminderTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

  const fetchDailyPlanAndPrefs = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [planResult, prefResult, questionsResult] = await Promise.allSettled([
        api.request('/api/study/daily-plan'),
        api.request('/api/study/preferences'),
        supabase.rpc('get_daily_student_questions', { p_limit: 5 }).then(({ data, error }) => {
          if (error) throw error;
          return { success: true, ...data };
        })
      ]);
      if (requestId !== loadRequestIdRef.current) return;

      const planRes = planResult.status === 'fulfilled' ? planResult.value : null;
      const prefRes = prefResult.status === 'fulfilled' ? prefResult.value : null;
      const questionsRes = questionsResult.status === 'fulfilled' ? questionsResult.value : null;
      const failures = [];

      if (planRes?.plan) {
        setDailyPlan(planRes.plan);
      } else {
        console.warn('Failed to load daily study plan:', planResult.status === 'rejected' ? planResult.reason : planRes?.error);
        failures.push('study plan');
      }
      if (prefRes?.preferences) {
        setPreferences(prefRes.preferences);
        setPrefDailyMinutes(prefRes.preferences.dailyAvailableMinutes || 60);
        setPrefAcademicGoals(prefRes.preferences.academicGoals || '');
        setPrefTargetGpa(prefRes.preferences.targetGpa || '');
        setPrefReminderEnabled(prefRes.preferences.reminderEnabled !== false);
        setPrefReminderTime(prefRes.preferences.reminderTime || '09:00');
        setPrefReminderTimezone(prefRes.reminderTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
      } else {
        console.warn('Failed to load study preferences:', prefResult.status === 'rejected' ? prefResult.reason : prefRes?.error);
        failures.push('study preferences');
      }
      if (questionsRes?.success) {
        setDailyQuestionsData(questionsRes);
      } else {
        console.warn('Failed to load daily practice questions:', questionsResult.status === 'rejected' ? questionsResult.reason : questionsRes?.error);
        failures.push('daily practice');
      }

      if (failures.length) setLoadError(`Unable to load ${failures.join(' and ')}. Check your connection and retry.`);
    } catch (err) {
      if (requestId !== loadRequestIdRef.current) return;
      console.warn('Failed to load daily plan or preferences:', err);
      setLoadError('Unable to load your study plan. Check your connection and retry.');
    } finally {
      if (requestId === loadRequestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDailyPlanAndPrefs();
    const unsubPlan = syncEngine.subscribe(SYNC_EVENTS.STUDY_PLAN_UPDATED, () => {
      fetchDailyPlanAndPrefs();
    });
    const unsubAcademic = syncEngine.subscribe(SYNC_EVENTS.ACADEMIC_UPDATED, () => {
      fetchDailyPlanAndPrefs();
    });
    return () => {
      unsubPlan();
      unsubAcademic();
    };
  }, [fetchDailyPlanAndPrefs]);

  const handleRegeneratePlan = async () => {
    setRegenerating(true);
    try {
      const res = await api.request('/api/study/daily-plan/regenerate', { method: 'POST' });
      if (res && res.plan) {
        setDailyPlan(res.plan);
        showToast?.({ type: 'success', title: 'Plan Re-calibrated', message: 'Daily tasks adapted to your current academic progress.' });
      }
    } catch (err) {
      showToast?.({ type: 'error', title: 'Error', message: 'Failed to adapt study plan.' });
    } finally {
      setRegenerating(false);
    }
  };

  const handleLaunchTask = async (task) => {
    if (launchingTaskId || task.status === 'completed' || task.status === 'skipped') return;
    const isDiagnostic = task.activityType === 'practice_drill' || task.actionRoute === '/study/drill';
    setLaunchingTaskId(task.id);
    try {
      if (isDiagnostic) {
        await onOpenDrill?.(task);
      } else {
        await onStartTaskSession?.(task);
      }
    } finally {
      setLaunchingTaskId(null);
    }
  };

  const handleSkipTask = async (taskId) => {
    if (skippingTaskId) return;
    setSkippingTaskId(taskId);
    try {
      const res = await api.request(`/api/study/daily-tasks/${taskId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'skipped' })
      });
      if (res && res.plan) {
        setDailyPlan(res.plan);
        showToast?.({ type: 'info', title: 'Task Skipped', message: 'Task skipped for today.' });
      }
    } catch (err) {
      showToast?.({ type: 'error', title: 'Error', message: err.message });
    } finally {
      setSkippingTaskId(null);
    }
  };

  const handleSavePreferences = async (e) => {
    e.preventDefault();
    try {
      let upcomingExams = preferences?.upcomingExams || [];
      if (examSubject && examDate) {
        upcomingExams = [...upcomingExams, { subjectName: examSubject.trim(), examDate }];
      }

      const res = await api.request('/api/study/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          dailyAvailableMinutes: Number(prefDailyMinutes),
          academicGoals: prefAcademicGoals,
          targetGpa: prefTargetGpa ? Number(prefTargetGpa) : null,
          upcomingExams,
          reminderEnabled: prefReminderEnabled,
          reminderTime: prefReminderTime,
          reminderTimezone: prefReminderTimezone
        })
      });

      if (res && res.preferences) {
        setPreferences(res.preferences);
        setIsPrefsModalOpen(false);
        setExamSubject('');
        setExamDate('');
        showToast?.({ type: 'success', title: 'Preferences Updated', message: res.reminderScheduleSynced ? 'Your reminder schedule is saved.' : 'Your preferences are saved. Scheduled reminders need the Supabase server key configured.' });
        // Auto regenerate to reflect new preferences
        handleRegeneratePlan();
      }
    } catch (err) {
      showToast?.({ type: 'error', title: 'Error', message: err.message });
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-[#10271E] border border-border dark:border-[#AAD2B9]/10 rounded-card p-6 text-center space-y-2">
        <div className="w-8 h-8 rounded-xl bg-academic-50 text-academic flex items-center justify-center mx-auto animate-pulse">
          <Sparkles className="w-4 h-4 animate-spin" />
        </div>
        <p className="text-xs text-muted">Calibrating your personalized daily study plan…</p>
      </div>
    );
  }

  const tasks = dailyPlan?.tasks || [];
  const actionableTasks = tasks.filter(t => t.status !== 'skipped');
  const completedTasks = actionableTasks.filter(t => t.status === 'completed');
  const pendingTasks = actionableTasks.filter(t => t.status !== 'completed');

  return (
    <div className="space-y-4">
      {loadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{loadError}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={fetchDailyPlanAndPrefs} icon={RotateCcw} className="shrink-0">Retry</Button>
        </div>
      )}
      {/* ── Top Header Strip ── */}
      <div className="bg-white dark:bg-[#10271E] border border-border dark:border-[#AAD2B9]/10 rounded-card p-5 shadow-tactile-surface flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-academic-100 dark:bg-[#176B4D]/20 text-academic dark:text-[#A8D8B8] flex items-center justify-center shrink-0">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-ink dark:text-white">Daily AI Study Coach</h2>
              <Badge variant="academic" className="dark:bg-[#176B4D]/20 dark:text-[#B8E5C8] dark:border-[#8FC9AE]/20 dark:shadow-none">Today's Adaptive Plan</Badge>
            </div>
            <p className="text-xs text-muted dark:text-[#A8B8AE] mt-0.5 leading-relaxed">
              {dailyPlan?.aiCoachingNote || "Evidence-calibrated learning plan tailored to your strengths, weaknesses, and exams."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start md:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setIsPrefsModalOpen(true)}
            className="px-3 py-1.5 rounded-xl border border-border dark:border-[#AAD2B9]/12 bg-canvas dark:bg-[#0B1D16] hover:bg-black/5 dark:hover:bg-white/5 text-xs text-ink dark:text-[#DCE9E0] font-semibold flex items-center gap-1.5 transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-muted" />
            <span>Preferences</span>
          </button>
          <button
            type="button"
            onClick={handleRegeneratePlan}
            disabled={regenerating}
            className="p-2 rounded-xl bg-canvas dark:bg-[#0B1D16] hover:bg-black/5 dark:hover:bg-white/5 text-muted dark:text-[#A8B8AE] hover:text-ink dark:hover:text-white text-xs transition-colors"
            title="Re-calibrate Plan"
          >
            <RefreshCw className={`w-4 h-4 ${regenerating ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* ── Progress Metrics Strip ── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="glass-stat rounded-2xl p-3.5 flex flex-col justify-between">
          <span className="text-[11px] font-bold text-muted">Daily Target</span>
          <div className="flex items-baseline gap-1.5 my-0.5">
            <span className="text-xl font-extrabold text-ink dark:text-white font-mono">{dailyPlan?.targetStudyMinutes || 60}</span>
            <span className="text-[11px] text-academic font-semibold">minutes</span>
          </div>
          <span className="text-[10px] text-muted">{dailyPlan?.completedStudyMinutes || 0}m completed</span>
        </div>

        <div className="glass-stat rounded-2xl p-3.5 flex flex-col justify-between">
          <span className="text-[11px] font-bold text-muted">Tasks Completed</span>
          <div className="flex items-baseline gap-1.5 my-0.5">
            <span className="text-xl font-extrabold text-emerald-600 font-mono">{completedTasks.length}</span>
            <span className="text-xs text-muted font-mono">/ {tasks.length}</span>
          </div>
          <span className="text-[10px] text-muted">{dailyPlan?.progressPercentage || 0}% completed</span>
        </div>

        <div className="glass-stat rounded-2xl p-3.5 flex flex-col justify-between">
          <span className="text-[11px] font-bold text-muted">Urgent & High Priority</span>
          <div className="flex items-baseline gap-1.5 my-0.5">
            <span className="text-xl font-extrabold text-amber-600 font-mono">
              {tasks.filter(t => t.priority === 'urgent' || t.priority === 'high').length}
            </span>
            <span className="text-xs text-muted">tasks</span>
          </div>
          <span className="text-[10px] text-muted">Exams & weak areas</span>
        </div>

        <div className="glass-stat rounded-2xl p-3.5 flex flex-col justify-between">
          <span className="text-[11px] font-bold text-muted">Upcoming Exams</span>
          <div className="flex items-baseline gap-1.5 my-0.5">
            <span className="text-xl font-extrabold text-ink dark:text-white font-mono">
              {preferences?.upcomingExams?.length || 0}
            </span>
            <span className="text-xs text-muted">scheduled</span>
          </div>
          <span className="text-[10px] text-muted">Tracked for prep</span>
        </div>
      </div>

      {/* ── Daily Personalized Questions Card (Phase B) ── */}
      {dailyQuestionsData && dailyQuestionsData.questions && dailyQuestionsData.questions.length > 0 && (
        <div className="bg-gradient-to-r from-[#DDEFE5]/70 to-white dark:from-[#176B4D]/20 dark:via-[#142D23] dark:to-[#10271E] border border-[#176B4D]/30 dark:border-[#8FC9AE]/15 rounded-card p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#176B4D] dark:bg-[#21865F] text-white flex items-center justify-center shrink-0 shadow-sm">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-ink dark:text-white">Daily Personalized Questions</h3>
                  <Badge variant="academic" className="dark:bg-[#176B4D]/20 dark:text-[#B8E5C8] dark:border-[#8FC9AE]/20 dark:shadow-none">Profile Grounded</Badge>
                </div>
                <p className="text-xs text-muted dark:text-white/70 mt-0.5">
                  {dailyQuestionsData.rationale}
                </p>
                {dailyQuestionsData.targetCourseOfStudy && (
                  <p className="text-[11px] text-[#176B4D] dark:text-[#A7F3D0] font-medium mt-0.5">
                    Course of Study: {dailyQuestionsData.targetCourseOfStudy}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowQuestionsPreview(prev => !prev)}
                className="cursor-pointer text-xs"
              >
                {showQuestionsPreview ? 'Hide Details' : `Preview (${dailyQuestionsData.totalQuestions})`}
              </Button>
              <Button
                variant="academic"
                size="sm"
                onClick={() => onOpenDrill?.({
                  subjectId: dailyQuestionsData.questions[0]?.subjectId,
                  topicId: dailyQuestionsData.questions[0]?.topicId
                })}
                icon={Play}
                className="cursor-pointer bg-[#176B4D] hover:bg-[#12543C] text-white text-xs"
              >
                Launch Drill
              </Button>
            </div>
          </div>

          {/* Collapsible Questions Preview */}
          {showQuestionsPreview && (
            <div className="pt-3 border-t border-[#176B4D]/20 space-y-2">
              {dailyQuestionsData.questions.map((q, idx) => (
                <div key={q.id || idx} className="p-3 rounded-xl bg-white dark:bg-[#142D23] border border-border dark:border-[#AAD2B9]/10 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-ink dark:text-white flex items-center gap-2">
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-[#0B1D16] text-muted dark:text-[#A8B8AE]">
                        Q{idx + 1}
                      </span>
                      {q.topicName || q.subjectName || 'Curriculum Practice'}
                    </span>
                    <span className="text-[10px] uppercase font-mono text-muted">{q.difficulty}</span>
                  </div>
                  <p className="text-ink dark:text-white/90 leading-relaxed font-sans">{q.question}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Today's Tasks List ── */}
      <div className="space-y-2.5">
        {actionableTasks.length === 0 ? (
          <div className="bg-white dark:bg-surface-raised border border-border dark:border-border/15 rounded-card p-8 text-center space-y-3">
            <div className="w-10 h-10 rounded-2xl bg-academic-50 text-academic flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-5 h-5 text-academic" />
            </div>
            <p className="text-xs text-muted">All clear! No pending tasks remaining for today.</p>
            <Button variant="secondary" size="sm" onClick={handleRegeneratePlan} icon={RefreshCw}>
              Re-generate Schedule
            </Button>
          </div>
        ) : (
          actionableTasks.map((task) => {
            const isCompleted = task.status === 'completed';
            const isUrgent = task.priority === 'urgent';
            const isHigh = task.priority === 'high';
            const isDiagnostic = task.activityType === 'practice_drill' || task.actionRoute === '/study/drill';
            const isLaunching = launchingTaskId === task.id;
            const isSkipping = skippingTaskId === task.id;

            return (
              <div
                key={task.id}
                className={`p-4 rounded-card border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 ${
                  isCompleted
                    ? 'bg-canvas/50 border-border dark:border-border/15 opacity-60'
                    : isUrgent
                    ? 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/40 shadow-tactile-surface'
                    : isHigh
                    ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/40 shadow-tactile-surface'
                    : 'bg-white dark:bg-[#142D23] border-border dark:border-[#AAD2B9]/10 shadow-tactile-surface'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                      isCompleted
                        ? 'bg-emerald-600 text-white'
                        : 'border border-border dark:border-[#8FC9AE]/35 text-transparent'
                    }`}
                    title={isCompleted ? 'Completed' : 'Pending'}
                    aria-label={isCompleted ? 'Completed' : 'Pending'}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </div>

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-xs font-bold ${isCompleted ? 'line-through text-muted' : 'text-ink dark:text-[#F1F7F3]'}`}>
                        {task.title}
                      </span>
                      {isUrgent && <Badge variant="danger" size="sm" className="dark:bg-[#482322]/70 dark:text-[#F2B5AE] dark:border-[#D97970]/25 dark:shadow-none">Urgent Exam</Badge>}
                      {isHigh && <Badge variant="warning" size="sm" className="dark:bg-[#3A301A]/75 dark:text-[#E8CF91] dark:border-[#C7A95B]/25 dark:shadow-none">Priority Weakness</Badge>}
                      <span className="text-[11px] font-mono text-muted dark:text-[#A8B8AE] flex items-center gap-1">
                        <Clock className="w-3 h-3 text-current" />
                        {task.estimatedDurationMinutes} mins
                      </span>
                    </div>

                    <p className="text-[11px] text-muted dark:text-[#A8B8AE] leading-relaxed">
                      {task.learningObjective}
                    </p>

                    <p className="text-[10px] text-academic font-medium flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-academic" />
                      <span>{task.recommendationReason}</span>
                    </p>
                  </div>
                </div>

                {/* Right Action Button */}
                {!isCompleted && (
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      disabled={isSkipping || isLaunching}
                      onClick={() => handleSkipTask(task.id)}
                      className="px-2.5 py-1 text-[11px] text-muted dark:text-[#A8B8AE] hover:text-ink dark:hover:text-white transition-colors disabled:opacity-50"
                    >
                      {isSkipping ? 'Skipping...' : 'Skip'}
                    </button>
                    <Button
                      variant="academic"
                      size="sm"
                      disabled={isLaunching || isSkipping}
                      onClick={() => handleLaunchTask(task)}
                      icon={Play}
                      className="shadow-tactile-btn text-xs py-1.5"
                    >
                      {isLaunching ? 'Starting...' : isDiagnostic ? 'Start Assessment' : 'Start Studying'}
                    </Button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* ── Educational Video Recommendations (Phase C) ── */}
      <EducationalVideoRecommendationsSection
        onDiscussVideoWithNexa={onDiscussVideo}
        showToast={showToast}
      />

      {/* ── Preferences Modal ── */}
      <Modal
        isOpen={isPrefsModalOpen}
        onClose={() => setIsPrefsModalOpen(false)}
        title="Personal Study Preferences"
      >
        <form onSubmit={handleSavePreferences} className="space-y-4 text-xs">
          <div>
            <label className="font-bold text-ink block mb-1">Daily Available Study Time (minutes)</label>
            <Input
              type="number"
              min="15"
              max="720"
              value={prefDailyMinutes}
              onChange={(e) => setPrefDailyMinutes(e.target.value)}
              placeholder="e.g. 60"
              required
            />
          </div>

          <div>
            <label className="font-bold text-ink block mb-1">Academic Goals</label>
            <Input
              type="text"
              value={prefAcademicGoals}
              onChange={(e) => setPrefAcademicGoals(e.target.value)}
              placeholder="e.g., First Class Honors, Target A in Linear Algebra"
            />
          </div>

          <div>
            <label className="font-bold text-ink block mb-1">Target GPA</label>
            <Input
              type="number"
              step="0.01"
              min="0.0"
              max="5.0"
              value={prefTargetGpa}
              onChange={(e) => setPrefTargetGpa(e.target.value)}
              placeholder="e.g. 4.50"
            />
          </div>

          <div className="border-t border-border pt-3 space-y-2">
            <label className="flex items-center gap-2 font-semibold text-ink">
              <input type="checkbox" checked={prefReminderEnabled} onChange={(e) => setPrefReminderEnabled(e.target.checked)} />
              Enable daily study reminders
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-muted">Local reminder time
                <Input type="time" value={prefReminderTime} onChange={(e) => setPrefReminderTime(e.target.value)} disabled={!prefReminderEnabled} />
              </label>
              <label className="text-muted">Timezone (IANA)
                <Input type="text" value={prefReminderTimezone} onChange={(e) => setPrefReminderTimezone(e.target.value)} placeholder="Africa/Lagos" disabled={!prefReminderEnabled} />
              </label>
            </div>
          </div>

          <div className="border-t border-border pt-3">
            <label className="font-bold text-ink block mb-1">Add Upcoming Examination</label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="text"
                placeholder="Course (e.g. MTH 101)"
                value={examSubject}
                onChange={(e) => setExamSubject(e.target.value)}
              />
              <Input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
              />
            </div>
            {preferences?.upcomingExams?.length > 0 && (
              <div className="mt-2 space-y-1">
                <span className="text-[10px] text-muted font-bold block">Current Exams:</span>
                {preferences.upcomingExams.map((ex, i) => (
                  <div key={i} className="text-[11px] text-muted flex items-center justify-between bg-canvas p-1.5 rounded-lg border border-border">
                    <span>{ex.subjectName}</span>
                    <span className="font-mono text-ink">{ex.examDate}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => setIsPrefsModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="academic" size="sm" type="submit">
              Save Preferences
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
