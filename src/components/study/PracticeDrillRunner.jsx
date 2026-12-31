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
    if (result || !drillData?.expiresAt) return undefined;
    const tick = () => setSecondsLeft(Math.max(0, Math.ceil((new Date(drillData.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [drillData?.expiresAt, result]);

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
  return (
    <div className="bg-white dark:bg-surface-raised border border-border dark:border-border/15 rounded-2xl p-6 shadow-tactile-raised space-y-5">
      {/* Header with progress */}
      <div className="flex items-center justify-between border-b border-border dark:border-border/15 pb-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-bold text-ink dark:text-white">{drillData.courseCode || ''} {drillData.courseTitle || ''}</span>
          <Badge variant="academic">Question {currentIndex + 1} of {questions.length}</Badge>
          <span className="text-muted dark:text-white/60 capitalize">{currentQ.difficulty}</span>
        </div>
        <div className={`font-mono font-bold ${secondsLeft < 60 ? 'text-red-600' : 'text-[#176B4D]'}`} aria-live="polite">{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</div>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-muted dark:text-white/60 hover:text-ink dark:hover:text-white cursor-pointer"
        >
          Exit Drill
        </button>
      </div>

      <div className="h-1.5 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden"><div className="h-full bg-[#176B4D] transition-all" style={{ width: `${((currentIndex + 1) / Math.max(1, questions.length)) * 100}%` }} /></div>
      <div className="flex gap-1.5 overflow-x-auto py-1" aria-label="Question navigation">{questions.map((q, index) => <button key={q.id} type="button" onClick={() => setCurrentIndex(index)} aria-label={`Question ${index + 1}${marked[q.id] ? ', marked for review' : ''}`} className={`shrink-0 w-9 h-9 rounded-lg text-xs font-bold ${index === currentIndex ? 'bg-[#176B4D] text-white' : selectedAnswers[q.id] ? 'bg-[#DDEFE5] text-[#176B4D]' : 'bg-gray-100 dark:bg-white/10 text-muted'} ${marked[q.id] ? 'ring-2 ring-amber-400' : ''}`}>{index + 1}</button>)}</div>

      {/* Question Prompt */}
      <div>
        <h3 className="text-sm sm:text-base font-bold text-ink dark:text-white leading-relaxed">
          {currentQ.question}
        </h3>
      </div>

      {/* Answer Options */}
      <div className="space-y-2">
        {currentOptions.map((opt) => {
          const isSelected = selectedAnswers[currentQ.id] === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleSelectOption(opt.id)}
              className={`w-full p-3.5 rounded-xl border text-left text-xs transition-all flex items-center justify-between cursor-pointer ${
                isSelected
                  ? 'bg-[#DDEFE5] dark:bg-[#176B4D]/30 border-[#176B4D] text-[#176B4D] dark:text-[#A7F3D0] font-bold shadow-sm'
                  : 'bg-white dark:bg-surface-inset border-border dark:border-border/15 text-ink dark:text-white hover:border-gray-400 dark:hover:border-gray-700'
              }`}
            >
              <span><span className="font-mono mr-2">{opt.id}.</span> {opt.text}</span>
            </button>
          );
        })}
      </div>

      <button type="button" onClick={() => setMarked((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))} className="text-xs text-amber-700 dark:text-amber-300 font-semibold">{marked[currentQ.id] ? 'Remove review mark' : 'Mark for review'}</button>

      {/* Navigation & Submit Bar */}
      <div className="flex items-center justify-between pt-3 border-t border-border dark:border-border/15">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
          disabled={currentIndex === 0}
          className="cursor-pointer"
        >
          Previous
        </Button>

        {currentIndex < questions.length - 1 ? (
          <Button variant="academic" size="sm" onClick={() => setCurrentIndex((prev) => Math.min(questions.length - 1, prev + 1))}>Next</Button>
        ) : (
          <Button
            variant="academic"
            size="sm"
            onClick={handleSubmit}
            disabled={submitting}
            icon={submitting ? Loader2 : CheckCircle2}
            className="bg-[#176B4D] hover:bg-[#12543C] text-white cursor-pointer"
          >
            Submit Assessment
          </Button>
        )}
      </div>
    </div>
  );
}
