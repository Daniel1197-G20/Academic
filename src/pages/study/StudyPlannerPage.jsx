import React, { useState, useMemo } from 'react';
import { 
  BookOpen, 
  Plus, 
  CheckCircle2, 
  Circle, 
  Flame, 
  Clock, 
  Calendar as CalendarIcon, 
  Trash2, 
  Timer, 
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  ChevronDown
} from 'lucide-react';
import { 
  Button, 
  Input, 
  Select, 
  Modal, 
  Badge, 
  ProgressBar, 
  AnimatedNumber,
  TactileCheckbox
} from '../../components/ui';
import { api } from '../../services/api/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';
import { useStudySessionTracker } from '../../hooks/useStudySessionTracker';
import { StudySessionTimerWidget } from '../../components/study/StudySessionTimerWidget';
import { DailyStudyCoachSection } from '../../components/study/DailyStudyCoachSection';
import { LearningStreakCard } from '../../components/study/LearningStreakCard';
import { useLearningActivityTracker } from '../../hooks/useLearningActivityTracker';
import { getTodayObjectives, getCalendarActivityMap, toDateKey } from '../../lib/study/studyPlannerUtils';

export function StudyPlannerPage({
  studyPlans = [],
  streakData = { streak: 0, totalHours: 0 },
  onRefreshData,
  onToggleTopic,
  onNavigateTab,
  onLaunchAssessment,
  showToast
}) {
  useLearningActivityTracker('study_plan_task');
  // Calendar month state
  const [viewDate, setViewDate] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => new Date().getDate());

  // Modal states
  const [isNewPlanOpen, setIsNewPlanOpen] = useState(false);
  const [isLogHoursOpen, setIsLogHoursOpen] = useState(false);
  const [selectedPlanForLog, setSelectedPlanForLog] = useState(null);

  // Active study session telemetry tracker hook
  const studyTracker = useStudySessionTracker({
    showToast,
    onSessionCompleted: async (res) => {
      if (res?.taskId && (res?.sessionId || res?.id)) {
        try {
          await api.request(`/api/study/daily-tasks/${res.taskId}/complete`, {
            method: 'POST',
            body: JSON.stringify({
              verifiedSessionId: res.sessionId || res.id,
              spentSeconds: res.activeDurationSeconds || 0
            })
          });
          syncEngine.broadcastUpdate(SYNC_EVENTS.STUDY_PLAN_UPDATED, { action: 'complete_task', taskId: res.taskId });
        } catch (err) {
          showToast?.({ type: 'error', title: 'Task Completion Failed', message: err.message });
        }
      }
      onRefreshData?.();
    }
  });

  // Optimistic local topics map for immediate instant visual feedback
  const [optimisticOverrides, setOptimisticOverrides] = useState({});

  // Merged plans with optimistic state
  const activeStudyPlans = useMemo(() => {
    return studyPlans.map(p => {
      if (!p.topics) return p;
      return {
        ...p,
        topics: p.topics.map(t => ({
          ...t,
          is_completed: optimisticOverrides[t.id] !== undefined ? optimisticOverrides[t.id] : t.is_completed
        }))
      };
    });
  }, [studyPlans, optimisticOverrides]);

  // New Plan form states
  const [subject, setSubject] = useState('');
  const [goal, setGoal] = useState('');
  const [deadline, setDeadline] = useState('');
  const [frequency, setFrequency] = useState('Daily (2 hours)');
  const [difficulty, setDifficulty] = useState('Medium');
  const [estimatedHours, setEstimatedHours] = useState('20');
  const [topicsInput, setTopicsInput] = useState('');
  const [isCreatingPlan, setIsCreatingPlan] = useState(false);
  const [isLoggingHours, setIsLoggingHours] = useState(false);
  const [expandedPlanIds, setExpandedPlanIds] = useState(() => new Set());

  // Log Hours form states
  const [logMinutes, setLogMinutes] = useState('60');
  const [logNotes, setLogNotes] = useState('');

  // Computed summary metrics
  const totalTopics = useMemo(() => {
    return activeStudyPlans.reduce((sum, p) => sum + (p.topics ? p.topics.length : 0), 0);
  }, [activeStudyPlans]);

  const completedTopics = useMemo(() => {
    return activeStudyPlans.reduce((sum, p) => sum + (p.topics ? p.topics.filter(t => t.is_completed).length : 0), 0);
  }, [activeStudyPlans]);

  // Focus objectives genuinely scheduled or due today
  const todayObjectives = useMemo(() => {
    return getTodayObjectives(activeStudyPlans);
  }, [activeStudyPlans]);

  const calendarActivityMap = useMemo(() => {
    return getCalendarActivityMap(activeStudyPlans, studyTracker.recentSessions || []);
  }, [activeStudyPlans, studyTracker.recentSessions]);

  // Calendar calculations
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthName = viewDate.toLocaleString('default', { month: 'long' });

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const prevMonth = () => {
    const next = new Date(year, month - 1, 1);
    const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    setViewDate(next);
    setSelectedDay((d) => Math.min(d, maxDay));
  };
  const nextMonth = () => {
    const next = new Date(year, month + 1, 1);
    const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    setViewDate(next);
    setSelectedDay((d) => Math.min(d, maxDay));
  };

  const selectedDateKey = toDateKey(new Date(year, month, selectedDay));
  const selectedAgenda = calendarActivityMap.get(selectedDateKey) || { sessions: [], deadlines: [] };

  // Handle Toggle Topic with Optimistic UI
  const handleToggleTopic = async (topicId, planSubject) => {
    // Immediate optimistic toggle
    setOptimisticOverrides(prev => {
      let currentVal = false;
      for (const p of studyPlans) {
        const found = p.topics?.find(t => t.id === topicId);
        if (found) {
          currentVal = prev[topicId] !== undefined ? prev[topicId] : found.is_completed;
          break;
        }
      }
      return { ...prev, [topicId]: !currentVal };
    });

    try {
      if (onToggleTopic) {
        await onToggleTopic(topicId);
      } else {
        await api.toggleTopic(topicId);
        onRefreshData();
      }
    } catch (err) {
      // Revert optimistic override
      setOptimisticOverrides(prev => {
        const copy = { ...prev };
        delete copy[topicId];
        return copy;
      });
      showToast({ type: 'error', title: 'Update Failed', message: err.message });
    }
  };

  // Handle Create Plan
  const handleCreatePlan = async (e) => {
    e.preventDefault();
    if (isCreatingPlan || !subject || !goal || !deadline) return;

    setIsCreatingPlan(true);
    try {
      const topicList = topicsInput
        .split('\n')
        .map(t => t.trim())
        .filter(Boolean);

      await api.createStudyPlan({
        subject,
        goal,
        deadline,
        studyFrequency: frequency,
        difficulty,
        estimatedHours: Number(estimatedHours),
        topics: topicList
      });

      syncEngine.broadcastUpdate(SYNC_EVENTS.STUDY_PLAN_UPDATED, { action: 'create_plan', subject });
      showToast({ type: 'success', title: 'Study Plan Created', message: `${subject} plan ready.` });
      setIsNewPlanOpen(false);
      setSubject('');
      setGoal('');
      setDeadline('');
      setTopicsInput('');
      onRefreshData();
    } catch (err) {
      showToast({ type: 'error', title: 'Failed to create plan', message: err.message });
    } finally {
      setIsCreatingPlan(false);
    }
  };

  // Handle Delete Plan
  const handleDeletePlan = async (planId, planSubject) => {
    if (!window.confirm(`Delete study plan for "${planSubject}"?`)) return;
    try {
      await api.deleteStudyPlan(planId);
      syncEngine.broadcastUpdate(SYNC_EVENTS.STUDY_PLAN_UPDATED, { action: 'delete_plan', planId });
      showToast({ type: 'info', title: 'Plan Deleted', message: `${planSubject} removed.` });
      onRefreshData();
    } catch (err) {
      showToast({ type: 'error', title: 'Delete Failed', message: err.message });
    }
  };

  // Open Log Hours Modal
  const openLogHoursModal = (plan) => {
    setSelectedPlanForLog(plan);
    setLogMinutes('60');
    setLogNotes('');
    setIsLogHoursOpen(true);
  };

  // Submit Logged Hours
  const handleSubmitLogHours = async (e) => {
    e.preventDefault();
    if (isLoggingHours || !selectedPlanForLog) return;

    setIsLoggingHours(true);
    try {
      await api.logStudySession(
        selectedPlanForLog.id,
        Number(logMinutes),
        logNotes
      );
      syncEngine.broadcastUpdate(SYNC_EVENTS.STUDY_PLAN_UPDATED, { action: 'log_hours', planId: selectedPlanForLog.id });
      showToast({ 
        type: 'success', 
        title: 'Study Session Logged', 
        message: `Logged ${logMinutes} minutes towards ${selectedPlanForLog.subject}.` 
      });
      setIsLogHoursOpen(false);
      onRefreshData();
    } catch (err) {
      showToast({ type: 'error', title: 'Failed to log hours', message: err.message });
    } finally {
      setIsLoggingHours(false);
    }
  };

  const togglePlanExpanded = (planId) => {
    setExpandedPlanIds((current) => {
      const next = new Set(current);
      if (next.has(planId)) next.delete(planId);
      else next.add(planId);
      return next;
    });
  };

  return (
    <div className="w-full space-y-6 pb-20 md:pb-8">
      {/* ── 1. HEADER (Matching Section 2_1) ───────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#111827] dark:text-white tracking-tight font-sans">
            Study Plans
          </h1>
          <p className="text-xs sm:text-sm text-[#667085] dark:text-white/70 mt-0.5">
            Organize your daily study schedule and track topic mastery
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {studyPlans.length > 0 && (
            <button
              type="button"
              onClick={() => openLogHoursModal(studyPlans[0])}
              className="min-h-11 px-3.5 py-2 rounded-xl bg-white/70 dark:bg-white/10 border border-gray-200 dark:border-gray-800 text-[#111827] dark:text-white text-xs font-bold hover:bg-black/5 dark:hover:bg-white/5 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer active:scale-[0.98]"
            >
              <Timer className="w-4 h-4 text-[#176B4D]" />
              <span>Log Hours</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsNewPlanOpen(true)}
            className="min-h-11 px-4 py-2 rounded-xl bg-[#176B4D] text-white text-xs font-bold hover:bg-[#12543C] transition-all shadow-sm flex items-center gap-1.5 cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            <span>Add Task</span>
          </button>
        </div>
      </div>

      {/* ── 1. STUDY OVERVIEW & STREAK ──────────────────────────────────── */}
      <LearningStreakCard
        streakData={streakData}
        onAction={() => {
          if (studyPlans.length > 0) {
            studyTracker.startSession({ studyPlanId: studyPlans[0].id });
          } else {
            setIsNewPlanOpen(true);
          }
        }}
      />

      <section aria-label="Study overview" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="glass-stat rounded-2xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-[#667085] dark:text-white/60">Study Streak</span>
          <p className="mt-1 font-mono text-xl font-bold text-[#111827] dark:text-white">
            {Number(streakData?.streak || 0)}d
          </p>
        </div>
        <div className="glass-stat rounded-2xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-[#667085] dark:text-white/60">Total Study Hours</span>
          <p className="mt-1 font-mono text-xl font-bold text-[#111827] dark:text-white">
            {Number(streakData?.totalHours || 0).toFixed(1)}h
          </p>
        </div>
        <div className="glass-stat rounded-2xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-[#667085] dark:text-white/60">Completed Topics</span>
          <p className="mt-1 font-mono text-xl font-bold text-[#176B4D] dark:text-[#8AC9A2]">
            {completedTopics} <span className="text-xs font-normal text-[#667085] dark:text-white/50">/ {totalTopics}</span>
          </p>
        </div>
        <div className="glass-stat rounded-2xl p-3.5 shadow-sm">
          <span className="text-[11px] font-semibold text-[#667085] dark:text-white/60">Completion</span>
          <p className="mt-1 font-mono text-xl font-bold text-[#176B4D] dark:text-[#8AC9A2]">
            {totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : 0}%
          </p>
        </div>
        <div className="glass-stat col-span-2 rounded-2xl p-3.5 shadow-sm sm:col-span-1">
          <span className="text-[11px] font-semibold text-[#667085] dark:text-white/60">Active Plans</span>
          <p className="mt-1 font-mono text-xl font-bold text-[#111827] dark:text-white">
            {activeStudyPlans.length}
          </p>
        </div>
      </section>

      {/* ── 2. DAILY AI STUDY COACH ─────────────────────────────────────── */}
      <DailyStudyCoachSection
        onOpenDrill={(task) => {
          onLaunchAssessment?.(task);
        }}
        onStartTaskSession={(task) => {
          studyTracker.startSession({
            subjectId: task.subjectId,
            topicId: task.topicId,
            taskId: task.id,
            source: 'study_coach_task'
          });
          showToast?.({
            type: 'info',
            title: 'Study Session Started',
            message: `Active timer initiated for: ${task.title}`
          });
        }}
        onDiscussVideo={(video) => {
          onNavigateTab?.('ai');
          showToast?.({
            type: 'info',
            title: 'NEXA AI Academic Tutor',
            message: `Ask NEXA: "Can you explain key concepts in ${video.title}?"`
          });
        }}
        showToast={showToast}
      />

      {/* ── 3. STUDY SESSION TIMER ──────────────────────────────────────── */}
      <StudySessionTimerWidget
        tracker={studyTracker}
        studyPlans={studyPlans}
        onFinish={onRefreshData}
      />

      {/* ── 3. MAIN WORKSPACE (2-COLUMN REFERENCE LAYOUT) ─────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Interactive Monthly Study Calendar & Schedule (span 7) */}
        <div className="lg:col-span-7 space-y-5">
          <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm">
            {/* Calendar Month Navigation */}
            <div className="flex items-center justify-between mb-4">
              <button
                type="button"
                onClick={prevMonth}
                className="w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-[#667085] transition-colors"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-sm font-bold text-[#111827] dark:text-white">
                {monthName} {year}
              </span>
              <button
                type="button"
                onClick={nextMonth}
                className="w-8 h-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-[#667085] transition-colors"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Weekday labels */}
            <div className="grid grid-cols-7 text-center mb-2">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                <div key={d} className="text-[11px] font-semibold text-[#667085] dark:text-white/50">
                  {d}
                </div>
              ))}
            </div>

            {/* Day cells */}
            <div className="grid grid-cols-7 gap-1 text-center">
              {cells.map((d, i) => {
                if (!d) return <div key={`empty-${i}`} className="h-9" />;
                const isSelected = d === selectedDay;
                const cellKey = toDateKey(new Date(year, month, d));
                const cellActivity = calendarActivityMap.get(cellKey);
                const hasActivity = Boolean(
                  cellActivity && (cellActivity.sessions.length > 0 || cellActivity.deadlines.length > 0)
                );
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setSelectedDay(d)}
                    className={`relative h-9 rounded-xl text-xs font-semibold flex items-center justify-center transition-all ${
                      isSelected
                        ? 'bg-[#176B4D] text-white font-bold shadow-sm'
                        : 'text-[#111827] dark:text-white/80 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    {d}
                    {hasActivity && (
                      <span
                        aria-hidden="true"
                        className={`absolute bottom-1 h-1 w-1 rounded-full ${
                          isSelected ? 'bg-white' : 'bg-[#176B4D] dark:bg-[#8AC9A2]'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Selected Date Agenda */}
            <div className="mt-4 pt-3 border-t border-gray-200 dark:border-gray-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#111827] dark:text-white">
                  Agenda for {monthName} {selectedDay}, {year}
                </span>
                <span className="font-mono text-[11px] text-[#667085] dark:text-white/60">
                  {selectedAgenda.sessions.length} sessions · {selectedAgenda.deadlines.length} due
                </span>
              </div>
              {selectedAgenda.sessions.length === 0 && selectedAgenda.deadlines.length === 0 ? (
                <p className="text-[11px] text-[#667085] dark:text-white/50">
                  No study sessions or plan deadlines recorded for this date.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {selectedAgenda.deadlines.map((plan) => (
                    <div
                      key={`due-${plan.id}`}
                      className="flex items-center justify-between rounded-lg bg-[#DDEFE5]/60 dark:bg-[#176B4D]/20 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-semibold text-[#176B4D] dark:text-[#8AC9A2]">
                        Due: {plan.subject}
                      </span>
                      <span className="text-[#667085] dark:text-white/60">{plan.goal}</span>
                    </div>
                  ))}
                  {selectedAgenda.sessions.map((sess, idx) => (
                    <div
                      key={`sess-${sess.id || idx}`}
                      className="flex items-center justify-between rounded-lg bg-black/5 dark:bg-white/5 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-medium text-[#111827] dark:text-white">
                        Study session ({Math.max(1, Math.round((sess.active_duration_seconds || sess.duration_minutes * 60 || 0) / 60))} min)
                      </span>
                      <span className="font-mono text-[#667085] dark:text-white/60">
                        {sess.status || 'completed'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Course Study Plans List */}
          <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#111827] dark:text-white">
                Active Course Schedules
              </h3>
              <span className="text-xs font-mono text-[#667085] dark:text-white/60">
                {studyPlans.length} Plans
              </span>
            </div>

            {studyPlans.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#667085] dark:text-white/50">
                No active course plans yet. Click "Add Task" to create your first plan.
              </div>
            ) : (
              <div className="space-y-3">
                {activeStudyPlans.map((plan) => {
                  const topics = plan.topics || [];
                  const doneCount = topics.filter(t => t.is_completed).length;
                  const percent = topics.length > 0 ? Math.round((doneCount / topics.length) * 100) : 0;

                  return (
                    <div
                      key={plan.id}
                      className="p-4 rounded-xl bg-white/70 dark:bg-white/5 border border-white/80 dark:border-white/10 shadow-sm space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <button type="button" onClick={() => togglePlanExpanded(plan.id)} aria-expanded={expandedPlanIds.has(plan.id)} className="group flex min-h-11 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg pr-2 text-left focus-visible:outline-none">
                          <span className="min-w-0">
                          <p className="text-xs font-bold text-[#111827] dark:text-white">{plan.subject}</p>
                          <p className="text-[11px] text-[#667085] dark:text-white/60">Due: {plan.deadline || 'This Term'}</p>
                          </span>
                          <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 text-[#667085] transition-transform duration-200 ${expandedPlanIds.has(plan.id) ? 'rotate-180' : ''}`} />
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openLogHoursModal(plan)}
                            className="min-h-11 min-w-11 rounded-lg bg-[#DDEFE5] px-3 text-[11px] font-bold text-[#176B4D] transition-colors hover:bg-[#176B4D] hover:text-white"
                          >
                            Log
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePlan(plan.id, plan.subject)}
                            aria-label={`Delete ${plan.subject}`}
                            className="min-h-11 min-w-11 rounded-lg text-[#667085] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400 flex items-center justify-center transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          <span className="text-xs font-mono font-bold text-[#176B4D] dark:text-[#8FC9AE]">
                            {percent}%
                          </span>
                        </div>
                      </div>
                      <div className="w-full bg-black/5 dark:bg-white/10 rounded-full h-1.5 overflow-hidden">
                        <div
                          className="bg-[#176B4D] h-full rounded-full transition-all duration-300"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                      <div className={`study-plan-disclosure ${expandedPlanIds.has(plan.id) ? 'is-open' : ''}`} aria-hidden={!expandedPlanIds.has(plan.id)}>
                        <div className="study-plan-disclosure-inner">
                          <div className="grid gap-2 border-t border-ink/5 pt-3 text-[11px] dark:border-white/10 sm:grid-cols-3">
                            <p className="text-muted dark:text-white/60"><span className="font-semibold text-ink dark:text-white">Goal:</span> {plan.goal || 'No goal added'}</p>
                            <p className="text-muted dark:text-white/60"><span className="font-semibold text-ink dark:text-white">Schedule:</span> {plan.study_frequency || plan.studyFrequency || 'Flexible'}</p>
                            <p className="text-muted dark:text-white/60"><span className="font-semibold text-ink dark:text-white">Topics:</span> {doneCount} of {topics.length} completed</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Today Tasks Checklist (span 5) */}
        <div className="lg:col-span-5 space-y-5">
          <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm space-y-4 flex flex-col justify-between min-h-[460px]">
            <div>
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="text-base font-bold text-[#111827] dark:text-white">
                    Today's Tasks
                  </h2>
                  <p className="text-xs text-[#667085] dark:text-white/60">
                    {todayObjectives.filter(s => !s.isCompleted).length} pending focus objectives
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsNewPlanOpen(true)}
                  className="w-7 h-7 rounded-lg bg-[#DDEFE5] text-[#176B4D] hover:bg-[#176B4D] hover:text-white flex items-center justify-center transition-colors"
                  title="Add Task"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              {todayObjectives.length === 0 ? (
                <div className="py-16 text-center text-xs text-[#667085] dark:text-white/50">
                  All tasks cleared for today! Create a new plan to add objectives.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {todayObjectives.slice(0, 7).map((item) => (
                    <div
                      key={item.id}
                      onClick={() => handleToggleTopic(item.id, item.subject)}
                      className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                        item.isCompleted
                          ? 'bg-black/5 dark:bg-white/5 border-transparent text-[#667085] line-through'
                          : 'bg-white/70 dark:bg-white/5 border-white/80 dark:border-white/10 text-[#111827] dark:text-white hover:border-[#176B4D]/40'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                          item.isCompleted
                            ? 'bg-[#176B4D] border-[#176B4D] text-white'
                            : 'border-gray-300 dark:border-gray-600'
                        }`}>
                          {item.isCompleted && <CheckCircle2 className="w-3.5 h-3.5" />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">{item.topicTitle}</p>
                          <p className="text-[10px] text-[#667085] dark:text-white/50 font-mono truncate">
                            {item.subject}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bottom Reminder Pill */}
            <div className="pt-4 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-xs text-[#667085] dark:text-white/60">
              <span>{completedTopics} of {totalTopics} completed</span>
              <span className="font-bold text-[#176B4D] dark:text-[#A7F3D0]">
                {totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : 0}% Mastered
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Modal: Create Study Plan ─────────────────────────────────── */}
      {isNewPlanOpen && (
        <Modal
          isOpen={isNewPlanOpen}
          onClose={() => setIsNewPlanOpen(false)}
          title="Create New Study Plan"
          description="Add a structured syllabus checklist to pace your academic preparation."
        >
          <form onSubmit={handleCreatePlan} className="space-y-4">
            <Input
              label="Course / Subject Code"
              placeholder="e.g. CSC 301 or Engineering Mathematics"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
            />
            <Input
              label="Learning Goal"
              placeholder="e.g. Master dynamic programming and graph traversals"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              required
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Target Deadline"
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                required
              />
              <Input
                label="Estimated Hours"
                type="number"
                value={estimatedHours}
                onChange={(e) => setEstimatedHours(e.target.value)}
                min="1"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#111827] dark:text-white">
                Topics (One per line)
              </label>
              <textarea
                rows={4}
                value={topicsInput}
                onChange={(e) => setTopicsInput(e.target.value)}
                placeholder="Topic 1: Divide and Conquer&#10;Topic 2: Greedy Methods&#10;Topic 3: Shortest Paths"
                className="w-full bg-white/70 dark:bg-white/5 text-[#111827] dark:text-white text-xs rounded-xl p-3 border border-gray-200 dark:border-gray-800 focus:outline-none focus:border-[#176B4D]"
              />
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsNewPlanOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[#667085] hover:bg-black/5 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isCreatingPlan}
                aria-busy={isCreatingPlan}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#176B4D] px-4 text-xs font-bold text-white hover:bg-[#12543C] disabled:cursor-wait disabled:opacity-65"
              >
                {isCreatingPlan && <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
                {isCreatingPlan ? 'Creating…' : 'Create Plan'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ── Modal: Log Hours ─────────────────────────────────────────── */}
      {isLogHoursOpen && selectedPlanForLog && (
        <Modal
          isOpen={isLogHoursOpen}
          onClose={() => setIsLogHoursOpen(false)}
          title={`Log Study Session: ${selectedPlanForLog.subject}`}
          description="Record study duration and track your daily velocity."
        >
          <form onSubmit={handleSubmitLogHours} className="space-y-4">
            <Input
              label="Duration (Minutes)"
              type="number"
              value={logMinutes}
              onChange={(e) => setLogMinutes(e.target.value)}
              min="15"
              step="15"
              required
            />
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[#111827] dark:text-white">
                Session Notes (Optional)
              </label>
              <textarea
                rows={3}
                value={logNotes}
                onChange={(e) => setLogNotes(e.target.value)}
                placeholder="Key concepts reviewed, formulas practiced, questions resolved..."
                className="w-full bg-white/70 dark:bg-white/5 text-[#111827] dark:text-white text-xs rounded-xl p-3 border border-gray-200 dark:border-gray-800 focus:outline-none focus:border-[#176B4D]"
              />
            </div>
            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsLogHoursOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[#667085] hover:bg-black/5 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isLoggingHours}
                aria-busy={isLoggingHours}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#176B4D] px-4 text-xs font-bold text-white hover:bg-[#12543C] disabled:cursor-wait disabled:opacity-65"
              >
                {isLoggingHours && <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
                {isLoggingHours ? 'Saving…' : 'Save Session'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
