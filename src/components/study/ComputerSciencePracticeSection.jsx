import React, { useState, useEffect, useMemo } from 'react';
import { Code2, Play, Clock, Layers, ShieldCheck, AlertCircle } from 'lucide-react';
import { Button, Badge } from '../ui';
import { supabase } from '../../lib/supabase/client';

export function ComputerSciencePracticeSection({
  onStartDrill,
  onCancel,
  drillLoading = false,
  canStart = true,
  showToast,
}) {
  const [catalog, setCatalog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [selectedTopicId, setSelectedTopicId] = useState('');
  const [selectedDifficulty, setSelectedDifficulty] = useState('all');
  const [questionCount, setQuestionCount] = useState(10);
  const [durationMinutes, setDurationMinutes] = useState(15);

  useEffect(() => {
    let active = true;
    async function loadCatalog() {
      setLoading(true);
      setError(null);
      try {
        const { data, error: rpcErr } = await supabase.rpc('get_cs_practice_catalog');
        if (rpcErr) throw rpcErr;
        if (!active) return;
        const subjects = Array.isArray(data?.subjects) ? data.subjects : [];
        setCatalog(subjects);
        if (subjects.length > 0) {
          setSelectedSubjectId(subjects[0].id);
        }
      } catch (err) {
        if (!active) return;
        setError(err.message || 'Unable to load Computer Science question catalog.');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadCatalog();
    return () => { active = false; };
  }, []);

  const selectedSubject = useMemo(
    () => catalog.find((s) => s.id === selectedSubjectId) || null,
    [catalog, selectedSubjectId]
  );

  const topics = selectedSubject?.topics || [];
  const difficulties = selectedSubject?.difficulties || ['easy', 'medium', 'hard'];

  const handleLaunch = () => {
    if (!selectedSubjectId) {
      showToast?.({ type: 'info', title: 'Select a Subject', message: 'Choose a Computer Science subject to begin.' });
      return;
    }
    onStartDrill?.({
      subjectId: selectedSubjectId,
      topicId: selectedTopicId || null,
      difficulty: selectedDifficulty === 'all' ? null : selectedDifficulty,
      limit: Number(questionCount) || 10,
      durationMinutes: Number(durationMinutes) || 15,
    });
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-2xl p-6 text-xs text-muted">
        Loading Computer Science question bank...
      </div>
    );
  }

  if (error) {
    return (
      <div className="glass-panel rounded-2xl p-6 flex items-center gap-3 text-xs text-rose-600 dark:text-rose-400">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (catalog.length === 0) {
    return (
      <div className="glass-panel rounded-2xl p-6 space-y-2 text-xs text-muted">
        <p className="font-bold text-ink dark:text-white">Computer Science Question Bank</p>
        <p>No Computer Science questions have been imported yet. Run the CS Fundamentals importer to populate this section.</p>
      </div>
    );
  }

  return (
    <div className="glass-panel rounded-2xl p-5 sm:p-6 shadow-sm space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Code2 className="w-5 h-5 text-[#176B4D]" />
            <h3 className="text-base font-bold text-ink dark:text-white">
              Computer Science Practice
            </h3>
            <Badge variant="academic" size="sm">MIT Open Source</Badge>
          </div>
          <p className="text-xs text-muted mt-1">
            Topic-based practice, timed assessments, and answer explanations from CS Fundamentals.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-muted">
          <ShieldCheck className="w-4 h-4 text-[#176B4D]" />
          <span>Server-graded via Sabihub CBT</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-ink dark:text-white">
            CS Subject
          </label>
          <select
            value={selectedSubjectId}
            onChange={(e) => {
              setSelectedSubjectId(e.target.value);
              setSelectedTopicId('');
            }}
            className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-white/5 px-3 py-2 text-xs text-ink dark:text-white"
          >
            {catalog.map((subj) => (
              <option key={subj.id} value={subj.id}>
                {subj.name} ({subj.questionCount} Qs)
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-ink dark:text-white">
            Topic
          </label>
          <select
            value={selectedTopicId}
            onChange={(e) => setSelectedTopicId(e.target.value)}
            className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-white/5 px-3 py-2 text-xs text-ink dark:text-white"
          >
            <option value="">All Topics</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.questionCount} Qs)
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-ink dark:text-white">
            Difficulty
          </label>
          <select
            value={selectedDifficulty}
            onChange={(e) => setSelectedDifficulty(e.target.value)}
            className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-white/5 px-3 py-2 text-xs text-ink dark:text-white"
          >
            <option value="all">All Difficulties</option>
            {difficulties.map((d) => (
              <option key={d} value={d}>
                {d.charAt(0).toUpperCase() + d.slice(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-ink dark:text-white flex items-center gap-1">
            <Layers className="w-3.5 h-3.5" />
            <span>Questions</span>
          </label>
          <select
            value={questionCount}
            onChange={(e) => setQuestionCount(Number(e.target.value))}
            className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-white/5 px-3 py-2 text-xs text-ink dark:text-white"
          >
            <option value={5}>5 Questions (Quick)</option>
            <option value={10}>10 Questions (Standard)</option>
            <option value={20}>20 Questions (Deep)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-ink dark:text-white flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            <span>Time Limit</span>
          </label>
          <select
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Number(e.target.value))}
            className="w-full rounded-xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-white/5 px-3 py-2 text-xs text-ink dark:text-white"
          >
            <option value={10}>10 Minutes</option>
            <option value={15}>15 Minutes</option>
            <option value={25}>25 Minutes</option>
            <option value={30}>30 Minutes</option>
          </select>
        </div>

        <div className="flex items-end gap-2">
          {onCancel && (
            <Button
              variant="secondary"
              size="sm"
              disabled={drillLoading}
              onClick={onCancel}
              className="min-h-10"
            >
              Cancel
            </Button>
          )}
          <Button
            variant="academic"
            size="sm"
            disabled={drillLoading || !canStart || !selectedSubjectId}
            onClick={handleLaunch}
            icon={Play}
            className="w-full min-h-10 bg-[#176B4D] hover:bg-[#12543C] text-white"
          >
            {drillLoading ? 'Starting...' : 'Start CS Practice'}
          </Button>
        </div>
      </div>
    </div>
  );
}
