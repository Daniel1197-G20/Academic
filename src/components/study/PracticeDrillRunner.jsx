/**
 * PracticeDrillRunner.jsx
 *
 * Interactive student practice drill and diagnostic question runner.
 * Fetches standardized test questions from /api/practice/start and submits
 * answers for server-side evaluation and topic mastery updates.
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  FileCheck2,
  CheckCircle2,
  XCircle,
  HelpCircle,
  ArrowRight,
  RotateCcw,
  Sparkles,
  Loader2,
  Award
} from 'lucide-react';
import { Button, Badge } from '../ui';
import { api } from '../../services/api/client';
import { supabase } from '../../lib/supabase/client';

export function PracticeDrillRunner({
  drillData,
  onComplete,
  onCancel,
  showToast
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState({}); // { [questionId]: 'A' }
  const [submitting, setSubmitting] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showNavigator, setShowNavigator] = useState(true);
  const [exited, setExited] = useState(false);
  const [result, setResult] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(() => Math.max(0, Math.ceil((new Date(drillData?.expiresAt || Date.now() + 15 * 60000).getTime() - Date.now()) / 1000)));
  const [marked, setMarked] = useState({});

  const questions = drillData?.questions || [];
  const currentQ = questions[currentIndex];

  useEffect(() => {
    const remote = Object.fromEntries((drillData?.savedAnswers || []).filter((answer) => answer.selected_option).map((answer) => [answer.question_id, answer.selected_option]));
    let cached = {};
    try { cached = JSON.parse(window.localStorage.getItem(`sabihub_assessment_${drillData?.attemptId}`) || '{}'); } catch {}
    const merged = { ...remote, ...cached };
    setSelectedAnswers(merged);
    if (drillData?.backend === 'supabase') {
      Object.entries(cached).forEach(async ([questionId, selectedOption]) => {
        try {
          await supabase.rpc('save_student_assessment_answer', {
            p_attempt_id: drillData.attemptId,
            p_question_id: questionId,
            p_selected_option: selectedOption
          });
        } catch {
          // Best-effort sync of locally cached answers
        }
      });
    }
  }, [drillData?.attemptId]);

  useEffect(() => {
    if (!drillData?.attemptId) return;
    try { window.localStorage.setItem(`sabihub_assessment_${drillData.attemptId}`, JSON.stringify(selectedAnswers)); } catch {}
  }, [drillData?.attemptId, selectedAnswers]);

  useEffect(() => {
    if (result || exited || !drillData?.expiresAt) return undefined;
    const tick = () => setSecondsLeft(Math.max(0, Math.ceil((new Date(drillData.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [drillData?.expiresAt, result, exited]);

  const handleConfirmExit = async () => {
    if (exiting) return;
    setExiting(true);
    setExited(true);
    try {
      if (drillData?.backend === 'supabase' && drillData?.attemptId) {
        await supabase.rpc('abandon_student_assessment', { p_attempt_id: drillData.attemptId });
      }
      if (drillData?.attemptId) {
        try { window.localStorage.removeItem(`sabihub_assessment_${drillData.attemptId}`); } catch {}
      }
      onCancel?.();
    } catch (err) {
      setExited(false);
      showToast?.({ type: 'error', title: 'Exit Failed', message: err.message || 'Could not exit drill.' });
    } finally {
      setExiting(false);
      setShowExitConfirm(false);
    }
  };

  // Safely parse options whether stringified JSON or native Array
  const currentOptions = useMemo(() => {
    if (!currentQ || !currentQ.options) return [];
    if (Array.isArray(currentQ.options)) return currentQ.options;
    if (typeof currentQ.options === 'string') {
      try {
        const parsed = JSON.parse(currentQ.options);
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    }
    return [];
  }, [currentQ]);

  const handleSelectOption = (optId) => {
    if (result) return; // Locked after submission
    setSelectedAnswers((prev) => ({
      ...prev,
      [currentQ.id]: optId
    }));
    const saved = drillData.backend === 'supabase'
      ? supabase.rpc('save_student_assessment_answer', { p_attempt_id: drillData.attemptId, p_question_id: currentQ.id, p_selected_option: optId })
      : api.request('/api/practice/answer', { method: 'POST', body: JSON.stringify({ attemptId: drillData.attemptId, questionId: currentQ.id, selectedOption: optId }) });
    saved.then(({ error }) => { if (error) throw error; }).catch((error) => showToast?.({ type: 'error', title: 'Answer not saved', message: error.message }));
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const payloadAnswers = Object.entries(selectedAnswers).map(([qId, opt]) => ({
        questionId: qId,
        selectedOption: opt
      }));

      let res;
      if (drillData.backend === 'supabase') {
        const { data, error } = await supabase.rpc('submit_student_assessment', {
          p_attempt_id: drillData.attemptId,
          p_answers: Object.fromEntries(payloadAnswers.map((answer) => [answer.questionId, answer.selectedOption]))
        });
        if (error) throw error;
        res = data;
      } else {
        res = await api.request('/api/practice/submit', {
          method: 'POST',
          body: JSON.stringify({ attemptId: drillData.attemptId, answers: payloadAnswers, timeSpentSeconds: Math.max(0, (drillData.durationMinutes || 15) * 60 - secondsLeft) })
        });
      }

      setResult(res);
      try { window.localStorage.removeItem(`sabihub_assessment_${drillData.attemptId}`); } catch {}
      showToast?.({
        type: 'success',
        title: 'Drill Evaluated',
        message: `Score: ${res.score}% (${res.correctCount}/${res.totalQuestions} correct)`
      });
      onComplete?.(res);
      api.recordStreakActivity('learning_drill', drillData.attemptId || '').catch(() => {});
    } catch (err) {
      showToast?.({ type: 'error', title: 'Submission Error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (secondsLeft === 0 && !result && !submitting && questions.length) handleSubmit();
  }, [secondsLeft, result, submitting, questions.length]);

  if (!currentQ && !result) {
    return (
      <div className="p-8 text-center bg-white dark:bg-surface-raised border border-border dark:border-border/15 rounded-2xl shadow-sm">
        <p className="text-sm text-muted dark:text-white/60">No questions found in this practice drill.</p>
        <Button variant="secondary" size="sm" onClick={onCancel} className="mt-3 cursor-pointer">Back to Assessments</Button>
      </div>
    );
  }

  // ── Result Summary View ──
  if (result) {
    return (
      <div className="bg-white dark:bg-surface-raised border border-border dark:border-border/15 rounded-2xl p-6 shadow-tactile-raised space-y-6">
        <div className="flex items-center justify-between border-b border-border dark:border-border/15 pb-4">
          <div className="flex items-center gap-3">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-lg ${
              result.passed 
                ? 'bg-[#DDEFE5] text-[#176B4D] dark:bg-[#176B4D]/30 dark:text-[#A7F3D0]' 
                : 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
            }`}>
              {result.score}%
            </div>
            <div>
              <h3 className="text-base font-bold text-ink dark:text-white">
                {result.passed ? 'Drill Completed Successfully' : 'Drill Completed — Review Recommended'}
              </h3>
              <p className="text-xs text-muted dark:text-white/60 mt-0.5">
                {result.correctCount} correct · {result.incorrectCount ?? 0} incorrect · {result.unansweredCount ?? 0} unanswered · {Math.ceil((result.timeSpentSeconds || 0) / 60)} min
              </p>
            </div>
          </div>
          <Badge variant={result.passed ? 'academic' : 'default'}>
            {result.passed ? 'Passed' : 'Needs Practice'}
          </Badge>
        </div>

        {result.topicBreakdown?.length > 0 && <div className="grid sm:grid-cols-2 gap-2">{result.topicBreakdown.map((topic) => <div key={topic.topicId || 'general'} className="rounded-lg bg-[#DDEFE5]/60 dark:bg-[#176B4D]/15 p-3 text-xs"><b>{topic.topicName || topic.topicId || 'General'}</b><span className="float-right">{topic.correct}/{topic.total} · {topic.percentage}%</span></div>)}</div>}

        {/* Detailed Breakdown */}
        <div className="space-y-4 max-h-[420px] overflow-y-auto pr-1">
          {result.gradedResults?.map((gr, idx) => (
            <div key={gr.questionId} className="p-4 rounded-xl border border-border dark:border-border/15 bg-[#F6F7F3] dark:bg-white/5 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink dark:text-white">Question {idx + 1}</span>
                {gr.isCorrect ? (
                  <span className="flex items-center gap-1 text-[#176B4D] dark:text-[#A7F3D0] font-bold">
                    <CheckCircle2 className="w-4 h-4" /> Correct
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-danger font-bold">
                    <XCircle className="w-4 h-4" /> Incorrect (Your answer: {gr.selectedOption || 'None'})
                  </span>
                )}
              </div>
              <p className="text-muted dark:text-white/60 text-[11px] font-mono">Correct Answer: {gr.correctAnswer}</p>
              {gr.explanation && (
                <div className="p-2.5 rounded-lg bg-white dark:bg-surface-inset border border-border dark:border-border/15 text-[11px] text-ink dark:text-white leading-relaxed">
                  <span className="font-bold block text-muted dark:text-white/60 mb-0.5">Explanation:</span>
                  {gr.explanation}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-border dark:border-border/15">
          <Button variant="academic" size="sm" onClick={onCancel} className="cursor-pointer">
            Done
          </Button>
        </div>
      </div>
    );
  }

  // ── Question Runner View ──
  const answeredCount = Object.keys(selectedAnswers).filter((k) => selectedAnswers[k] != null).length;
  const unansweredCount = Math.max(0, questions.length - answeredCount);

  return (
    <div className="bg-white dark:bg-[#172033] border border-gray-200/80 dark:border-white/10 rounded-2xl p-4 sm:p-6 shadow-sm space-y-5 font-sans">
      {/* Assessment Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 dark:border-white/10 pb-3.5 text-xs">
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          <span className="font-bold text-[#111827] dark:text-white truncate">
            {drillData.courseCode ? `${drillData.courseCode} · ` : ''}{drillData.courseTitle || 'Practice Assessment'}
          </span>
          <Badge variant="academic">Question {currentIndex + 1} of {questions.length}</Badge>
          {currentQ.difficulty && (
            <span className="text-[#667085] dark:text-white/60 capitalize">{currentQ.difficulty}</span>
          )}
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            className={`px-2.5 py-1 rounded-lg font-mono font-bold ${
              secondsLeft < 60
                ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400'
                : 'bg-[#DDEFE5]/70 text-[#176B4D] dark:bg-[#176B4D]/25 dark:text-[#A7F3D0]'
            }`}
            aria-live="polite"
          >
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </div>
          <button
            type="button"
            onClick={() => setShowNavigator((v) => !v)}
            className="min-h-9 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-white/15 text-xs font-semibold text-[#111827] dark:text-white/80 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer transition-colors"
          >
            {showNavigator ? 'Hide Map' : 'Questions'}
          </button>
          <button
            type="button"
            onClick={() => setShowExitConfirm(true)}
            className="min-h-9 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-white/15 text-xs font-semibold text-[#667085] dark:text-white/70 hover:text-[#111827] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer transition-colors"
          >
            Exit Drill
          </button>
        </div>
      </div>

      {/* Visual Progress Bar */}
      <div className="space-y-1">
        <div className="h-1.5 rounded-full bg-[#F6F7F3] dark:bg-white/10 overflow-hidden">
          <div
            className="h-full bg-[#176B4D] transition-all duration-300"
            style={{ width: `${((currentIndex + 1) / Math.max(1, questions.length)) * 100}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-[#667085] dark:text-white/50">
          <span>{answeredCount} answered · {unansweredCount} remaining</span>
          <span>{Math.round(((currentIndex + 1) / Math.max(1, questions.length)) * 100)}%</span>
        </div>
      </div>

      {showExitConfirm && (
        <div role="dialog" aria-modal="true" aria-labelledby="exit-drill-title" className="p-4 rounded-xl border border-amber-300/70 dark:border-amber-700/50 bg-amber-50/70 dark:bg-amber-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p id="exit-drill-title" className="text-xs font-bold text-[#111827] dark:text-white">
              Exit this assessment?
            </p>
            <p className="text-[11px] text-[#667085] dark:text-white/70">
              Your timer will stop and this attempt will be marked as abandoned.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={exiting}
              onClick={() => setShowExitConfirm(false)}
            >
              Continue Assessment
            </Button>
            <Button
              variant="academic"
              size="sm"
              disabled={exiting}
              onClick={handleConfirmExit}
              className="bg-rose-600 hover:bg-rose-700 text-white"
            >
              {exiting ? 'Exiting...' : 'Exit Drill'}
            </Button>
          </div>
        </div>
      )}

      {showSubmitConfirm && (
        <div role="dialog" aria-modal="true" aria-labelledby="submit-drill-title" className="p-4 rounded-xl border border-[#176B4D]/30 bg-[#DDEFE5]/50 dark:bg-[#176B4D]/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p id="submit-drill-title" className="text-xs font-bold text-[#111827] dark:text-white">
              Submit Assessment?
            </p>
            <p className="text-[11px] text-[#667085] dark:text-white/70">
              Answered: <span className="font-bold">{answeredCount}</span> · Unanswered: <span className="font-bold">{unansweredCount}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={() => setShowSubmitConfirm(false)}
            >
              Review Questions
            </Button>
            <Button
              variant="academic"
              size="sm"
              disabled={submitting}
              onClick={() => {
                setShowSubmitConfirm(false);
                handleSubmit();
              }}
              icon={submitting ? Loader2 : CheckCircle2}
              className="bg-[#176B4D] hover:bg-[#12543C] text-white"
            >
              {submitting ? 'Submitting...' : 'Confirm Submit'}
            </Button>
          </div>
        </div>
      )}

      {/* Main Content + Collapsible Navigator */}
      <div className={`grid gap-5 ${showNavigator ? 'lg:grid-cols-[1fr_220px]' : 'grid-cols-1'}`}>
        <div className="min-w-0 space-y-5">
          {/* Question Prompt */}
          <div className="p-4 sm:p-5 rounded-xl bg-[#F6F7F3] dark:bg-white/5 border border-gray-200/60 dark:border-white/10">
            <h3 className="text-sm sm:text-base font-bold text-[#111827] dark:text-white leading-relaxed break-words">
              {currentQ.question}
            </h3>
          </div>

          {/* Answer Options */}
          <div className="space-y-2.5">
            {currentOptions.map((opt) => {
              const isSelected = selectedAnswers[currentQ.id] === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={submitting || exiting}
                  onClick={() => handleSelectOption(opt.id)}
                  className={`w-full p-3.5 rounded-xl border text-left text-xs sm:text-sm transition-all flex items-start gap-3 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#176B4D] disabled:opacity-60 ${
                    isSelected
                      ? 'bg-[#DDEFE5] dark:bg-[#176B4D]/30 border-[#176B4D] text-[#176B4D] dark:text-[#A7F3D0] font-semibold shadow-sm'
                      : 'bg-white dark:bg-white/5 border-gray-200 dark:border-white/10 text-[#111827] dark:text-white hover:border-[#176B4D]/50'
                  }`}
                >
                  <span className="font-mono font-bold shrink-0">{opt.id}.</span>
                  <span className="break-words">{opt.text}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setMarked((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))}
              className="text-xs text-amber-700 dark:text-amber-300 font-semibold hover:underline cursor-pointer"
            >
              {marked[currentQ.id] ? '★ Remove review mark' : '☆ Mark for review'}
            </button>
          </div>
        </div>

        {/* Collapsible Question Navigator */}
        {showNavigator && (
          <aside aria-label="Question navigation" className="p-3.5 rounded-xl bg-[#F6F7F3] dark:bg-white/5 border border-gray-200/70 dark:border-white/10 space-y-3 self-start">
            <p className="text-xs font-bold text-[#111827] dark:text-white">Question Navigator</p>
            <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-4 gap-1.5">
              {questions.map((q, index) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIndex(index)}
                  aria-label={`Question ${index + 1}${marked[q.id] ? ', marked for review' : ''}`}
                  className={`h-9 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    index === currentIndex
                      ? 'bg-[#176B4D] text-white'
                      : selectedAnswers[q.id]
                      ? 'bg-[#DDEFE5] text-[#176B4D] dark:bg-[#176B4D]/30 dark:text-[#A7F3D0]'
                      : 'bg-white dark:bg-white/10 text-[#667085] dark:text-white/70 border border-gray-200 dark:border-white/10'
                  } ${marked[q.id] ? 'ring-2 ring-amber-400' : ''}`}
                >
                  {index + 1}
                </button>
              ))}
            </div>
            <div className="pt-2 border-t border-gray-200/70 dark:border-white/10 flex flex-wrap gap-2 text-[10px] text-[#667085] dark:text-white/60">
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-[#176B4D]" /> Current</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-[#DDEFE5] border border-[#176B4D]/30" /> Answered</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded ring-2 ring-amber-400" /> Flagged</span>
            </div>
          </aside>
        )}
      </div>

      {/* Navigation & Submit Bar */}
      <div className="flex items-center justify-between gap-3 pt-3 border-t border-gray-200/80 dark:border-white/10">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
          disabled={currentIndex === 0}
          className="min-h-10 cursor-pointer"
        >
          Previous
        </Button>

        <div className="flex items-center gap-2">
          {currentIndex < questions.length - 1 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1))}
              className="min-h-10 cursor-pointer"
            >
              Next
            </Button>
          )}
          <Button
            variant="academic"
            size="sm"
            onClick={() => setShowSubmitConfirm(true)}
            disabled={submitting}
            icon={submitting ? Loader2 : CheckCircle2}
            className="min-h-10 bg-[#176B4D] hover:bg-[#12543C] text-white cursor-pointer"
          >
            Submit Assessment
          </Button>
        </div>
      </div>
    </div>
  );
}
