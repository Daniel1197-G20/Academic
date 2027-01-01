/**
 * LearningWorkspacePage.jsx
 *
 * Dedicated Studora Learning Workspace (/learning).
 * Consolidates the complete NEXA academic learning architecture into one
 * coherent, cohesive student experience:
 *
 *  A. Learning Overview — Personalized greeting, course of study, level, registered subjects, priorities.
 *  B. NEXA Academic Assistant — Context-aware multi-turn AI chat grounded in student data, documents, and videos.
 *  C. Daily Practice & Drills — Personalized daily questions, instant diagnostic drill runner, evidence-based feedback.
 *  D. Recommended Videos — Curated lectures & tutorials from verified universities/educators with watch tracking.
 *  E. My Learning Materials — Uploaded syllabus PDFs/notes, extracted summaries, and conceptual flashcards.
 *  F. Academic Progress — Empirical topic mastery breakdown, strengths, weaknesses, and telemetry metrics.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Sparkles,
  BookOpen,
  BrainCircuit,
  GraduationCap,
  FileCheck2,
  Video,
  FileText,
  BarChart2,
  Calendar,
  Clock,
  CheckCircle2,
  Play,
  RotateCcw,
  ShieldCheck,
  ChevronRight,
  TrendingUp,
  AlertCircle,
  HelpCircle,
  Eye,
  Plus,
  X,
  MessageSquare
} from 'lucide-react';
import { Button, Badge, ProgressBar } from '../../components/ui';
import { api } from '../../services/api/client';
import { supabase } from '../../lib/supabase/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';

// Reuse existing proven components
import { DailyStudyCoachSection } from '../../components/study/DailyStudyCoachSection';
import { EducationalVideoRecommendationsSection } from '../../components/study/EducationalVideoRecommendationsSection';
import { AcademicAnalysisSection } from '../../components/study/AcademicAnalysisSection';
import { DocumentLearningSection } from '../../components/study/DocumentLearningSection';
import { PracticeDrillRunner } from '../../components/study/PracticeDrillRunner';
import { ComputerSciencePracticeSection } from '../../components/study/ComputerSciencePracticeSection';
import { SubscriptionQuotaPanel } from '../../components/billing/SubscriptionQuotaPanel';
import { useBilling } from '../../context/BillingContext';
import './nexa-chat.css';

export function LearningWorkspacePage({
  userProfile,
  onNavigateTab,
  initialAssessmentTask,
  onClearInitialAssessmentTask,
  showToast
}) {
  const { refetchBilling, canAccess, getRemaining } = useBilling();
  // Navigation sub-views within /learning
  const [activeSection, setActiveSection] = useState('overview'); // 'overview' | 'nexa' | 'practice' | 'videos' | 'materials' | 'progress'

  // Workspace data states
  const [analysis, setAnalysis] = useState(null);
  const [dailyQuestions, setDailyQuestions] = useState(null);
  const [activeDrill, setActiveDrill] = useState(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillMode, setDrillMode] = useState('basic');
  const [analysisLoading, setAnalysisLoading] = useState(true);
  const [questionsLoading, setQuestionsLoading] = useState(true);
  const [analysisError, setAnalysisError] = useState(false);
  const [questionsError, setQuestionsError] = useState(false);
  const analysisRequestIdRef = useRef(0);
  const questionsRequestIdRef = useRef(0);

  // NEXA Chat direct prompt transfer
  const [nexaInitialPrompt, setNexaInitialPrompt] = useState('');

  // Fetch student academic intelligence & daily questions
  const fetchAnalysis = useCallback(async () => {
    const requestId = ++analysisRequestIdRef.current;
    setAnalysisLoading(true);
    setAnalysisError(false);
    try {
      const result = await api.request('/api/academic/analysis');
      if (requestId !== analysisRequestIdRef.current) return;
      if (!result?.success) throw new Error(result?.error || 'Academic analysis response was invalid.');
      setAnalysis(result);
    } catch (error) {
      if (requestId !== analysisRequestIdRef.current) return;
      console.warn('Failed to load learning workspace academic analysis:', error);
      setAnalysisError(true);
    } finally {
      if (requestId === analysisRequestIdRef.current) setAnalysisLoading(false);
    }
  }, []);

  const fetchDailyQuestions = useCallback(async () => {
    const requestId = ++questionsRequestIdRef.current;
    setQuestionsLoading(true);
    setQuestionsError(false);
    try {
      const { data, error } = await supabase.rpc('get_daily_student_questions', { p_limit: 5 });
      if (error) throw error;
      const result = { success: true, ...data };
      if (requestId !== questionsRequestIdRef.current) return;
      if (!result?.success) throw new Error(result?.error || 'Daily practice response was invalid.');
      setDailyQuestions(result);
    } catch (error) {
      if (requestId !== questionsRequestIdRef.current) return;
      console.warn('Failed to load learning workspace daily practice:', error);
      setQuestionsError(true);
    } finally {
      if (requestId === questionsRequestIdRef.current) setQuestionsLoading(false);
    }
  }, []);

  const fetchWorkspaceData = useCallback(() => {
    fetchAnalysis();
    fetchDailyQuestions();
  }, [fetchAnalysis, fetchDailyQuestions]);

  useEffect(() => {
    fetchWorkspaceData();

    const unsub = syncEngine.subscribe(SYNC_EVENTS.ACADEMIC_UPDATED, () => {
      fetchWorkspaceData();
    });
    return () => unsub();
  }, [fetchWorkspaceData]);

  // Handle Launching a Practice Drill
  const handleStartDrill = async (options = {}) => {
    if (drillLoading) return;
    const featureCode = (options.mode || drillMode) === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC';
    if (!canAccess(featureCode) || getRemaining(featureCode) === 0) {
      showToast?.({ type: 'info', title: 'Assessment Drill unavailable', message: 'This drill allowance is unavailable on your plan or has been used for this month.' });
      return;
    }
    const dailyQuestion = dailyQuestions?.questions?.[0];
    const subjectId = options.subjectId || dailyQuestion?.subjectId;
    if (!subjectId) {
      showToast?.({ type: 'info', title: 'No registered course questions', message: 'Add an active course question bank to start a practice drill.' });
      return;
    }
    setDrillLoading(true);
    try {
      const featureCode = (options.mode || drillMode) === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC';
      const { data, error } = await supabase.rpc('start_student_assessment', {
        p_subject_id: subjectId,
        p_topic_id: options.topicId || dailyQuestion?.topicId || null,
        p_question_count: options.limit || 5,
        p_duration_minutes: Number(options.durationMinutes) || 15,
        p_feature_code: featureCode,
        p_difficulty: options.difficulty || null
      });
      if (error) throw error;
      const drill = { ...data, backend: 'supabase', coachTaskId: options.coachTaskId || null };

      if (drill) {
        await refetchBilling();
        setActiveDrill(drill);
        setActiveSection('practice');
        showToast?.({
          type: 'success',
          title: 'Diagnostic Drill Started',
          message: 'Questions loaded from authoritative curriculum bank.'
        });
      }
    } catch (err) {
      showToast?.({
        type: 'error',
        title: 'Notice',
        message: err.message || 'Failed to start diagnostic drill.'
      });
    } finally {
      setDrillLoading(false);
    }
  };

  useEffect(() => {
    if (!initialAssessmentTask) return;
    onClearInitialAssessmentTask?.();
    handleStartDrill({
      subjectId: initialAssessmentTask.subjectId,
      topicId: initialAssessmentTask.topicId,
      durationMinutes: initialAssessmentTask.estimatedDurationMinutes,
      coachTaskId: initialAssessmentTask.id
    });
  }, [initialAssessmentTask]);

  // Discuss a specific topic or video with NEXA
  const handleDiscussWithNexa = (promptText) => {
    setNexaInitialPrompt(promptText);
    setActiveSection('nexa');
  };

  // Student profile display details
  const studentName = userProfile?.fullName || analysis?.studentName || 'Student';
  const courseOfStudy = userProfile?.courseOfStudy || analysis?.courseOfStudy || null;
  const department = userProfile?.department || analysis?.department || null;
  const institution = userProfile?.institution || analysis?.institution || null;
  const academicLevel = userProfile?.academicLevel || analysis?.academicLevel || null;
  const registeredSubjects = Array.isArray(userProfile?.registeredSubjects)
    ? userProfile.registeredSubjects
    : (Array.isArray(analysis?.registeredSubjects) ? analysis.registeredSubjects : []);

  // Empirical learning metrics
  const totalHours = analysis?.learningBehavior?.totalActiveHours || '0.0';
  const streakDays = analysis?.learningBehavior?.studyStreakDays || 0;
  const questionsAnswered = analysis?.summary?.totalQuestionsAnswered || 0;
  const weaknesses = analysis?.topicMastery?.weaknesses || [];
  const strengths = analysis?.topicMastery?.strengths || [];

  return (
    <div className="space-y-6 sm:space-y-8 animate-fade-in pb-16">
      {/* ── 1. LEARNING WORKSPACE HEADER ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border dark:border-border/15 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-bold uppercase tracking-wider text-[#176B4D] dark:text-[#A7F3D0] flex items-center gap-1.5 font-mono">
              <Sparkles className="w-3.5 h-3.5" />
              NEXA Academic Learning Workspace
            </span>
            <Badge variant="academic">Central Intelligence</Badge>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#111827] dark:text-white tracking-tight">
            Welcome back, {studentName}
          </h1>
          <p className="text-xs sm:text-sm text-[#667085] dark:text-white/70 mt-0.5">
            {courseOfStudy ? `${courseOfStudy} • ` : ''}
            {department ? `${department} • ` : ''}
            {institution || 'Sabihub Academic Platform'}
            {academicLevel ? ` (${academicLevel})` : ''}
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <Button
            variant="academic"
            size="sm"
            onClick={() => handleStartDrill()}
            disabled={drillLoading || !canAccess(drillMode === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC') || getRemaining(drillMode === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC') === 0}
            icon={Play}
            className="shadow-tactile-btn text-xs bg-[#176B4D] hover:bg-[#12543C] text-white cursor-pointer"
          >
            {drillLoading ? 'Loading…' : 'Quick Diagnostic Drill'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setActiveSection('nexa')}
            icon={BrainCircuit}
            className="text-xs cursor-pointer"
          >
            Ask NEXA
          </Button>
        </div>
      </div>

      {/* ── 2. WORKSPACE NAVIGATION TABS ── */}
      <div className="relative min-w-0 max-w-full">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pr-8 no-scrollbar border-b border-border/70 dark:border-border/15">
        {[
          { id: 'overview', label: 'Overview', icon: BookOpen },
          { id: 'nexa', label: 'NEXA Tutor', icon: BrainCircuit },
          { id: 'practice', label: 'Daily Practice', icon: FileCheck2 },
          { id: 'cs_practice', label: 'CS Practice', icon: FileCheck2 },
          { id: 'videos', label: 'Recommended Videos', icon: Video },
          { id: 'materials', label: 'My Materials', icon: FileText },
          { id: 'progress', label: 'Academic Progress', icon: BarChart2 }
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSection(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-[#176B4D] text-white shadow-sm'
                  : 'text-[#667085] dark:text-white/70 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#F6F7F3] to-transparent dark:from-[#0a1510]" />
      </div>

      {questionsError && activeSection === 'practice' && (
        <div role="alert" className="flex items-center justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 truncate">Unable to load daily practice.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={fetchDailyQuestions} icon={RotateCcw} className="shrink-0 min-h-8 px-2.5 text-xs">
            Retry
          </Button>
        </div>
      )}

      {(analysisLoading || questionsLoading) && (
        <div role="status" aria-live="polite" className="rounded-xl border border-[#DDEFE5] bg-[#F6F7F3] px-4 py-3 text-xs text-[#667085]">
          {analysisLoading && 'Loading academic analysis…'}{analysisLoading && questionsLoading && ' '}{questionsLoading && 'Loading daily practice…'}
        </div>
      )}
      {analysisError && (
        <div role="alert" className="flex items-center justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 truncate">Unable to load academic analysis.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={fetchAnalysis} icon={RotateCcw} className="shrink-0 min-h-8 px-2.5 text-xs">
            Retry
          </Button>
        </div>
      )}

      {/* ── 3. WORKSPACE SECTIONS ── */}

      {/* ── SECTION A: LEARNING OVERVIEW ── */}
      {activeSection === 'overview' && (
        <div className="space-y-6">
          {/* Top Metric Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div className="glass-stat rounded-2xl p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-[#667085] dark:text-white/60">Study Streak</span>
              <div className="flex items-baseline gap-2 my-1">
                <span className="text-2xl font-extrabold text-[#111827] dark:text-white font-mono">{streakDays}</span>
                <span className="text-xs text-[#176B4D] dark:text-[#A7F3D0] font-semibold">days active</span>
              </div>
              <span className="text-[10px] text-[#667085] dark:text-white/50">Verified daily cadence</span>
            </div>

            <div className="glass-stat rounded-2xl p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-[#667085] dark:text-white/60">Verified Hours</span>
              <div className="flex items-baseline gap-2 my-1">
                <span className="text-2xl font-extrabold text-[#111827] dark:text-white font-mono">{totalHours}</span>
                <span className="text-xs text-[#176B4D] dark:text-[#A7F3D0] font-semibold">active hours</span>
              </div>
              <span className="text-[10px] text-[#667085] dark:text-white/50">Telemetry tracked</span>
            </div>

            <div className="glass-stat rounded-2xl p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-[#667085] dark:text-white/60">Questions Answered</span>
              <div className="flex items-baseline gap-2 my-1">
                <span className="text-2xl font-extrabold text-[#111827] dark:text-white font-mono">{questionsAnswered}</span>
                <span className="text-xs text-[#667085] dark:text-white/60 font-mono">attempts</span>
              </div>
              <span className="text-[10px] text-[#667085] dark:text-white/50">Diagnostic evaluation</span>
            </div>

            <div className="glass-stat rounded-2xl p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-[#667085] dark:text-white/60">Enrolled Subjects</span>
              <div className="flex items-baseline gap-2 my-1">
                <span className="text-2xl font-extrabold text-[#111827] dark:text-white font-mono">
                  {registeredSubjects.length}
                </span>
                <span className="text-xs text-[#176B4D] dark:text-[#A7F3D0] font-semibold">registered</span>
              </div>
              <span className="text-[10px] text-[#667085] dark:text-white/50">Curriculum alignment</span>
            </div>
          </div>

          {/* Academic Profile & Priorities Brief */}
          <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-[#176B4D] dark:text-[#A7F3D0]" />
                <h3 className="text-sm font-bold text-[#111827] dark:text-white">
                  Current Academic Learning Priorities
                </h3>
              </div>
              <span className="text-xs font-mono text-[#667085] dark:text-white/60">
                Calibrated to your records
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Card 1: Diagnosed Weakness / Remediation */}
              <div className="p-4 rounded-xl bg-white/70 dark:bg-[#142D23] border border-border dark:border-[#AAD2B9]/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Priority Remediation
                  </span>
                  <span className="text-[10px] font-mono text-muted">Tier 1</span>
                </div>
                {weaknesses.length > 0 ? (
                  <>
                    <p className="text-xs font-bold text-ink dark:text-white">{weaknesses[0].topicName}</p>
                    <p className="text-[11px] text-muted">
                      Score: {weaknesses[0].accuracyPercentage}% across {weaknesses[0].questionsAttempted} attempts.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleStartDrill({ subjectId: weaknesses[0].subjectId, topicId: weaknesses[0].topicId })}
                      className="text-[11px] font-bold text-[#176B4D] dark:text-[#A7F3D0] hover:underline flex items-center gap-1 cursor-pointer pt-1"
                    >
                      Practice Weak Topic <ChevronRight className="w-3 h-3" />
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-muted">
                    No empirical weaknesses diagnosed. Complete drills in the Assessments tab to identify areas for growth.
                  </p>
                )}
              </div>

              {/* Card 2: Daily Questions Summary */}
              <div className="p-4 rounded-xl bg-white/70 dark:bg-[#142D23] border border-border dark:border-[#AAD2B9]/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#176B4D] dark:text-[#A7F3D0] flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5" />
                    Today's Practice
                  </span>
                  <span className="text-[10px] font-mono text-muted">5 Questions</span>
                </div>
                <p className="text-xs font-bold text-ink dark:text-white">Curriculum Calibrated Drill</p>
                <p className="text-[11px] text-muted line-clamp-2">
                  {dailyQuestions?.rationale || 'Questions targeted to your registered subjects and active coursework.'}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveSection('practice')}
                  className="text-[11px] font-bold text-[#176B4D] dark:text-[#A7F3D0] hover:underline flex items-center gap-1 cursor-pointer pt-1"
                >
                  View Daily Questions <ChevronRight className="w-3 h-3" />
                </button>
              </div>

              {/* Card 3: Educational Videos */}
              <div className="p-4 rounded-xl bg-white/70 dark:bg-[#142D23] border border-border dark:border-[#AAD2B9]/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1">
                    <Video className="w-3.5 h-3.5" />
                    Video Recommendations
                  </span>
                  <span className="text-[10px] font-mono text-muted">Verified</span>
                </div>
                <p className="text-xs font-bold text-ink dark:text-white">Authoritative Lectures</p>
                <p className="text-[11px] text-muted">
                  Curated video recommendations from MIT, Stanford, 3Blue1Brown, and verified educators.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveSection('videos')}
                  className="text-[11px] font-bold text-[#176B4D] dark:text-[#A7F3D0] hover:underline flex items-center gap-1 cursor-pointer pt-1"
                >
                  Browse Videos <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Integrated Daily Study Coach Tasks */}
          <DailyStudyCoachSection
            onOpenDrill={(drillOptions) => handleStartDrill(drillOptions)}
            onDiscussVideo={(vid) => handleDiscussWithNexa(`Can you explain the key concepts taught in ${vid.title}?`)}
            showToast={showToast}
          />
        </div>
      )}

      {/* ── SECTION B: NEXA LEARNING ASSISTANT ── */}
      {activeSection === 'nexa' && (
        <div className="space-y-3">
        <SubscriptionQuotaPanel featureCode="AI_TUTOR" title="NEXA AI monthly usage" compact />
        <NexaChatContainer
          initialPrompt={nexaInitialPrompt}
          userProfile={userProfile}
          showToast={showToast}
        />
        </div>
      )}

      {/* ── SECTION C: DAILY PRACTICE ── */}
      {activeSection === 'cs_practice' && (
        <ComputerSciencePracticeSection
          onStartDrill={(opts) => handleStartDrill(opts)}
          onCancel={() => setActiveSection('overview')}
          drillLoading={drillLoading}
          canStart={canAccess('TEST_PREP_BASIC') && getRemaining('TEST_PREP_BASIC') !== 0}
          showToast={showToast}
        />
      )}

      {activeSection === 'practice' && (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <SubscriptionQuotaPanel featureCode="TEST_PREP_BASIC" title="Basic Assessment Drill" compact />
            <SubscriptionQuotaPanel featureCode="TEST_PREP_ADVANCED" title="Advanced Assessment Drill" compact />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted">Drill mode</span>
            {['basic', 'advanced'].map((mode) => (
              <button key={mode} type="button" onClick={() => setDrillMode(mode)} aria-pressed={drillMode === mode}
                className={`min-h-9 rounded-btn border px-3 text-xs font-semibold capitalize ${drillMode === mode ? 'border-academic bg-academic text-white' : 'border-border bg-white text-muted dark:bg-[#10271E]'}`}>
                {mode}
              </button>
            ))}
          </div>
          {activeDrill ? (
            <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4 border-b border-border dark:border-border/15 pb-3">
                <div>
                  <h3 className="text-base font-bold text-ink dark:text-white flex items-center gap-2">
                    <FileCheck2 className="w-5 h-5 text-[#176B4D]" />
                    Active Practice Drill
                  </h3>
                  <p className="text-xs text-muted">
                    Submit answers to update your empirical mastery records
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setActiveDrill(null)}
                  className="text-xs text-muted hover:text-ink cursor-pointer"
                >
                  Exit Drill
                </Button>
              </div>

              <PracticeDrillRunner
                drillData={activeDrill}
                onComplete={async (result) => {
                  const coachTaskId = activeDrill?.coachTaskId;
                  const verifiedAttemptId = result?.attemptId || result?.id || activeDrill?.attemptId || null;
                  if (coachTaskId && verifiedAttemptId) {
                    try {
                      await api.request(`/api/study/daily-tasks/${coachTaskId}/complete`, {
                        method: 'POST',
                        body: JSON.stringify({
                          verifiedAttemptId,
                          spentSeconds: result?.timeSpentSeconds || 0
                        })
                      });
                      syncEngine.broadcastUpdate(SYNC_EVENTS.STUDY_PLAN_UPDATED, { action: 'complete_task', taskId: coachTaskId });
                    } catch (err) {
                      showToast?.({ type: 'error', title: 'Task Completion Failed', message: err.message });
                    }
                  }
                  syncEngine.broadcastUpdate(SYNC_EVENTS.ACADEMIC_UPDATED, { action: 'assessment_completed' });
                  fetchWorkspaceData();
                  showToast?.({
                    type: 'success',
                    title: 'Drill Completed',
                    message: 'Topic mastery and performance records updated!'
                  });
                }}
                onCancel={() => setActiveDrill(null)}
                showToast={showToast}
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-ink dark:text-white">
                    Personalized Daily Questions
                  </h3>
                  <p className="text-xs text-muted mt-0.5">
                    {dailyQuestions?.rationale || 'Targeted practice calibrated to your academic records.'}
                  </p>
                </div>
                <Button
                  variant="academic"
                  size="sm"
                  onClick={() => handleStartDrill()}
                  disabled={drillLoading || !canAccess(drillMode === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC') || getRemaining(drillMode === 'advanced' ? 'TEST_PREP_ADVANCED' : 'TEST_PREP_BASIC') === 0}
                  icon={Play}
                  className="shadow-tactile-btn text-xs bg-[#176B4D] text-white shrink-0 cursor-pointer"
                >
                  {drillLoading ? 'Loading…' : 'Launch Daily Drill'}
                </Button>
              </div>

              {/* Questions List */}
              {dailyQuestions && Array.isArray(dailyQuestions.questions) && (
                <div className="space-y-3">
                  {dailyQuestions.questions.map((q, idx) => (
                    <div
                      key={q.id || idx}
                      className="p-4 rounded-xl bg-white dark:bg-[#142D23] border border-border dark:border-[#AAD2B9]/10 shadow-sm space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-xs text-ink dark:text-white flex items-center gap-2">
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-gray-100 dark:bg-[#0B1D16] text-muted dark:text-[#A8B8AE]">
                            Q{idx + 1}
                          </span>
                          {q.topicName || q.subjectName}
                        </span>
                        <span className="text-[10px] uppercase font-mono text-muted">{q.difficulty}</span>
                      </div>
                      <p className="text-xs text-ink dark:text-white/90 leading-relaxed font-sans">{q.question}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── SECTION D: RECOMMENDED VIDEOS ── */}
      {activeSection === 'videos' && (
        <div className="space-y-4">
          <EducationalVideoRecommendationsSection
            onDiscussVideoWithNexa={(vid) => handleDiscussWithNexa(`Can you explain the key concepts in ${vid.title}?`)}
            showToast={showToast}
          />
        </div>
      )}

      {/* ── SECTION E: MY LEARNING MATERIALS ── */}
      {activeSection === 'materials' && (
        <div className="space-y-4">
          <DocumentLearningSection
            onAskAiAboutDocument={(promptText) => handleDiscussWithNexa(promptText)}
            showToast={showToast}
          />
        </div>
      )}

      {/* ── SECTION F: ACADEMIC PROGRESS ── */}
      {activeSection === 'progress' && (
        <div className="space-y-4">
          <AcademicAnalysisSection
            onAskCoach={(promptText) => handleDiscussWithNexa(promptText)}
            showToast={showToast}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Embedded NEXA Academic Assistant Sub-Workspace.
 * Reuses the existing multi-turn chat protocol and conversation persistence.
 */
function NexaChatContainer({ initialPrompt = '', userProfile, showToast }) {
  const { canAccess, getRemaining, refetchBilling } = useBilling();
  const [nexaMode, setNexaMode] = useState('standard');
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputPrompt, setInputPrompt] = useState(initialPrompt || '');
  const [loading, setLoading] = useState(false);
  const [fetchingMsgs, setFetchingMsgs] = useState(false);
  const [error, setError] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const messagesEndRef = useRef(null);
  const messageLoadRequestRef = useRef(0);

  const fetchConversations = useCallback(async () => {
    try {
      const data = await api.getNexaConversations();
      if (data && data.conversations) {
        setConversations(data.conversations);
        setActiveConvId((current) => current || data.conversations[0]?.id || null);
      }
    } catch (err) {
      console.warn('Failed to load conversations:', err.message);
      setError('Could not load saved discussions. Try again in a moment.');
    }
  }, []);

  useEffect(() => {
    fetchConversations();
  }, [fetchConversations]);

  const loadMessages = useCallback(async (convId) => {
    const requestId = ++messageLoadRequestRef.current;
    if (!convId) {
      setMessages([]);
      setFetchingMsgs(false);
      return;
    }
    setFetchingMsgs(true);
    try {
      const data = await api.getNexaMessages(convId);
      if (requestId === messageLoadRequestRef.current && data && data.messages) {
        setMessages(data.messages);
      }
    } catch (err) {
      if (requestId === messageLoadRequestRef.current) {
        showToast?.({ type: 'error', title: 'Error', message: 'Failed to load messages.' });
      }
    } finally {
      if (requestId === messageLoadRequestRef.current) setFetchingMsgs(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (activeConvId) {
      loadMessages(activeConvId);
    } else {
      setMessages([]);
    }
  }, [activeConvId, loadMessages]);

  useEffect(() => {
    if (initialPrompt && initialPrompt !== inputPrompt) {
      setInputPrompt(initialPrompt);
    }
  }, [initialPrompt]);

  const handleSendMessage = async (textOverride) => {
    const text = (textOverride || inputPrompt).trim();
    if (!text || loading) return;
    const quotaFeature = nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR';
    if (!canAccess(quotaFeature) || getRemaining(quotaFeature) === 0) {
      setError(!canAccess(quotaFeature)
        ? 'This NEXA mode is not included in your current plan. Choose another mode or upgrade.'
        : 'Your monthly allowance for this NEXA mode is used. Upgrade or return after the monthly reset.');
      return;
    }

    setInputPrompt('');
    setError(null);

    const tempUserMsg = {
      id: 'temp_' + Date.now(),
      sender: 'user',
      content: text,
      created_at: new Date().toISOString()
    };
    setMessages(prev => [...prev, tempUserMsg]);
    setLoading(true);
    const assistantId = `stream_${Date.now()}`;
    const submittedUserId = `user_${Date.now()}`;

    try {
      let streamConversationId = activeConvId;
      let streamedContent = '';
      const response = await api.streamNexaChat({
        conversationId: activeConvId,
        prompt: text,
        stream: true,
        mode: nexaMode,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        const error = new Error(result.error || `NEXA request failed (${response.status}).`);
        error.code = result.code;
        throw error;
      }
      if (!response.body) throw new Error('NEXA returned an empty stream. Please retry.');

      setMessages((prev) => [
        ...prev.filter((message) => message.id !== tempUserMsg.id),
        { ...tempUserMsg, id: submittedUserId },
        { id: assistantId, sender: 'assistant', content: '', created_at: new Date().toISOString() },
      ]);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError = null;
      let completed = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || '';
        for (const eventText of events) {
          const dataLine = eventText.split(/\r?\n/).find((line) => line.startsWith('data:'));
          if (!dataLine) continue;
          let event;
          try { event = JSON.parse(dataLine.slice(5).trim()); } catch { continue; }
          if (event.type === 'start') {
            streamConversationId = event.conversationId || streamConversationId;
            if (!activeConvId && streamConversationId) setActiveConvId(streamConversationId);
          } else if (event.type === 'token' && typeof event.token === 'string') {
            streamedContent += event.token;
            setMessages((prev) => prev.map((message) => message.id === assistantId ? { ...message, content: streamedContent } : message));
          } else if (event.type === 'done') {
            completed = true;
            const finalContent = typeof event.fullContent === 'string' ? event.fullContent : streamedContent;
            setMessages((prev) => prev.map((message) => message.id === assistantId
              ? { ...message, id: event.messageId || assistantId, content: finalContent }
              : message));
            fetchConversations();
          } else if (event.type === 'error') {
            streamError = event.error || 'NEXA could not complete the response.';
          }
        }
      }
      decoder.decode();
      if (streamError) throw new Error(streamError);
      if (!completed) throw new Error('NEXA connection ended before the response was saved. Please retry.');
    } catch (err) {
      setMessages((prev) => prev.filter((message) => ![tempUserMsg.id, submittedUserId, assistantId].includes(message.id)));
      setError(err.message || 'Failed to get answer from NEXA.');
    } finally {
      await refetchBilling();
      setLoading(false);
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleNewChat = () => {
    setActiveConvId(null);
    setMessages([]);
    setInputPrompt('');
  };

  return (
    <div className="nexa-chat-shell flex min-h-[min(690px,72vh)] gap-3 md:h-[min(720px,calc(100vh-300px))] md:min-h-[520px]">
      {/* Conversations History Sidebar */}
      <div className={`${historyOpen ? 'fixed inset-0 z-50 flex' : 'hidden'} md:relative md:z-auto md:flex md:w-64 md:shrink-0`}>
      {historyOpen && <button type="button" aria-label="Close conversation history" className="absolute inset-0 bg-black/40 md:hidden" onClick={() => setHistoryOpen(false)} />}
      <aside id="learning-nexa-history" aria-label="Conversation history" className="nexa-chat-history relative z-10 flex w-[min(21rem,88vw)] flex-col justify-between overflow-hidden p-4 md:w-full">
        <div>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold text-ink dark:text-white flex items-center gap-1.5">
              <BrainCircuit className="w-4 h-4 text-[#176B4D]" />
              Discussions
            </span>
            <button
              type="button"
              onClick={handleNewChat}
              className="flex h-10 items-center justify-center gap-2 rounded-xl px-3 text-academic hover:bg-academic/5 dark:hover:bg-white/5"
              title="New Chat"
            >
              <Plus className="w-4 h-4" />
              <span className="text-xs font-semibold">New Chat</span>
            </button>
            <button type="button" onClick={() => setHistoryOpen(false)} className="grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-canvas md:hidden" aria-label="Close history"><X className="h-4 w-4" /></button>
          </div>

          <div className="max-h-full space-y-1.5 overflow-y-auto">
            {conversations.length === 0 ? (
              <p className="text-xs text-muted py-4 text-center">No previous chats.</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => { setActiveConvId(c.id); setHistoryOpen(false); }}
                  aria-current={activeConvId === c.id ? 'true' : undefined}
                  title={c.title || 'Untitled'}
                  className={`nexa-chat-history-item min-h-11 w-full rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    activeConvId === c.id
                      ? 'border-academic/20 bg-academic/5 text-academic dark:bg-academic/15 dark:text-emerald-200'
                      : 'border-transparent text-muted hover:border-border hover:bg-canvas hover:text-ink dark:hover:bg-white/5 dark:hover:text-white'
                  }`}
                >
                  {c.title || 'Academic Discussion'}
                </button>
              ))
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-border/70 dark:border-border/15 text-[11px] text-muted">
          Grounded in student records & course syllabi.
        </div>
      </aside>
      </div>

      {/* Main Chat Workspace */}
      <section className="nexa-chat-workspace flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Messages Stream */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-6 md:p-8">
          {messages.length === 0 ? (
            <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center py-6 text-center">
              <div className="mx-auto mb-4 grid h-10 w-10 place-items-center text-academic dark:text-emerald-200">
                <Sparkles className="h-6 w-6" />
              </div>
              <h4 className="min-w-0 max-w-full break-words text-lg font-bold text-ink dark:text-white">
                How can NEXA help with your coursework today?
              </h4>
              <p className="mx-auto min-w-0 max-w-md break-words text-sm leading-6 text-muted">
                Ask questions about your enrolled subjects, request step-by-step concept explanations, or discuss recommended educational videos.
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.sender === 'user';
              return (
                <div
                  key={m.id}
                  className={`mx-auto flex w-full max-w-3xl gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="w-8 h-8 rounded-xl bg-[#176B4D] text-white flex items-center justify-center shrink-0 text-xs font-bold shadow-sm">
                      N
                    </div>
                  )}
                  <div
                    className={`min-w-0 max-w-[88%] md:max-w-[75%] break-words rounded-2xl px-4 py-3 text-sm leading-7 ${isUser ? 'nexa-chat-user whitespace-pre-wrap' : 'nexa-chat-assistant'} ${
                      isUser
                        ? 'bg-[#172033] text-white rounded-tr-sm dark:bg-academic-active'
                        : 'text-ink dark:text-white font-sans'
                    }`}
                  >
                    {isUser ? (
                      m.content
                    ) : (
                      <div className="nexa-markdown min-w-0 text-sm leading-7 text-ink dark:text-white">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            p: ({ children }) => <p className="my-2.5 first:mt-0 last:mb-0">{children}</p>,
                            ul: ({ children }) => <ul className="my-2.5 list-disc space-y-1 pl-5">{children}</ul>,
                            ol: ({ children }) => <ol className="my-2.5 list-decimal space-y-1 pl-5">{children}</ol>,
                            li: ({ children }) => <li className="pl-1">{children}</li>,
                            code: ({ children }) => <code className="rounded bg-black/5 px-1.5 py-0.5 text-xs dark:bg-white/10">{children}</code>,
                            pre: ({ children }) => <pre className="my-3 max-w-full overflow-x-auto rounded-xl bg-[#172033] p-3 text-xs text-white">{children}</pre>,
                          }}
                        >
                          {m.content}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
          {error && (
            <div role="alert" className="mx-auto max-w-lg rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </div>
          )}
          {loading && !messages.some((m) => String(m.id || '').startsWith('stream_') && m.content) && (
            <div className="nexa-message-row mx-auto flex w-full max-w-3xl justify-start gap-3" role="status" aria-label="NEXA is typing">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#176B4D] text-xs font-bold text-white shadow-sm">
                N
              </div>
              <div className="nexa-chat-assistant rounded-2xl px-4 py-3">
                <span className="nexa-typing-dots" aria-hidden="true">
                  <i /><i /><i />
                </span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <div className="nexa-chat-composer shrink-0 border-t border-border bg-white p-3 sm:p-4 dark:border-[#AAD2B9]/10 dark:bg-[#0B1D16]">
          <button type="button" className="mb-2 flex min-h-10 items-center gap-2 rounded-lg px-2 text-xs font-semibold text-muted hover:bg-canvas hover:text-ink md:hidden dark:hover:bg-white/5 dark:hover:text-white" onClick={() => setHistoryOpen(true)} aria-controls="learning-nexa-history" aria-expanded={historyOpen}><MessageSquare className="h-4 w-4 text-academic" /> History <span className="rounded-full bg-academic/10 px-2 py-0.5 text-academic">{conversations.length}</span></button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="mx-auto flex max-w-4xl items-end gap-2"
          >
            <label className="sr-only" htmlFor="learning-nexa-mode">NEXA mode</label>
            <select id="learning-nexa-mode" value={nexaMode} onChange={(event) => setNexaMode(event.target.value)}
              className="min-h-11 max-w-28 shrink-0 rounded-xl border border-border bg-canvas px-2 text-xs text-ink dark:bg-[#10271E] dark:text-white sm:max-w-32">
              <option value="standard">Standard</option>
              <option value="advanced">Advanced</option>
            </select>
            <textarea
              rows={1}
              value={inputPrompt}
              onChange={(e) => setInputPrompt(e.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); handleSendMessage(); } }}
              placeholder="Ask NEXA about your course of study, weak topics, or video recommendations…"
              disabled={loading || !canAccess(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') || getRemaining(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') === 0}
              aria-label="Write a message to NEXA"
              className="max-h-32 min-h-11 min-w-0 flex-1 resize-y rounded-xl border border-border bg-canvas px-3 py-3 text-base leading-5 text-ink placeholder:text-muted focus:border-academic focus:outline-none focus:ring-2 focus:ring-academic/20 disabled:opacity-60 dark:border-[#AAD2B9]/12 dark:bg-[#10271E] dark:text-white sm:text-sm"
            />
            <Button
              variant="academic"
              size="sm"
              type="submit"
              disabled={loading || !inputPrompt.trim() || !canAccess(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') || getRemaining(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') === 0}
              className="min-h-11 min-w-11 bg-[#176B4D] px-4 text-xs text-white"
            >
              Send
            </Button>
          </form>
        </div>
      </section>
    </div>
  );
}
