import React, { useEffect, useMemo, useState } from 'react';
import { Search, FileCheck2 } from 'lucide-react';
import { supabase } from '../../lib/supabase/client';

export function AssessmentCoursePicker({ onStart, showToast }) {
  const [courses, setCourses] = useState([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [count, setCount] = useState(5);
  const [duration, setDuration] = useState(15);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    supabase.rpc('get_student_assessment_courses').then(({ data, error }) => {
      if (error) throw error;
      const rows = data || [];
      setCourses(rows);
      if (rows.length) setSelected(rows[0].id);
    }).catch((error) => showToast?.({ type: 'error', title: 'Courses unavailable', message: error.message }))
      .finally(() => setLoading(false));
  }, [showToast]);

  const visibleCourses = useMemo(() => courses.filter((course) => `${course.code} ${course.title} ${course.description || ''}`.toLowerCase().includes(search.toLowerCase())), [courses, search]);
  const course = courses.find((item) => item.id === selected);

  const start = async () => {
    setStarting(true);
    try {
      const { data, error } = await supabase.rpc('start_student_assessment', { p_subject_id: selected, p_question_count: Number(count), p_duration_minutes: Number(duration), p_difficulty: null });
      if (error) throw error;
      const drill = { ...data, backend: 'supabase', courseCode: course?.code, courseTitle: course?.title };
      onStart?.(drill);
      showToast?.({ type: 'success', title: 'Assessment started', message: `${drill.totalQuestions} questions loaded.` });
    } catch (error) {
      showToast?.({ type: 'error', title: 'Could not start assessment', message: error.message });
    } finally { setStarting(false); }
  };

  if (loading) return <div className="glass-panel rounded-2xl p-6 animate-pulse text-sm text-muted">Loading your courses…</div>;
  if (!courses.length) return <div className="glass-panel rounded-2xl p-8 text-center text-sm text-muted">No registered courses have questions available yet.</div>;

  return <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_.85fr] gap-5 items-start">
    <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
      <label className="relative block"><Search className="absolute left-3 top-3 w-4 h-4 text-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search courses" className="w-full min-h-11 pl-10 pr-3 rounded-xl bg-white/70 dark:bg-white/5 border border-border dark:border-white/10 text-sm" /></label>
      <div className="space-y-2 max-h-[440px] overflow-y-auto">
        {visibleCourses.map((item) => <button key={item.id} type="button" onClick={() => { setSelected(item.id); setCount(Math.min(Number(count), Number(item.question_count))); }} className={`w-full rounded-xl p-3 text-left transition ${selected === item.id ? 'bg-[#DDEFE5] dark:bg-[#176B4D]/25 ring-1 ring-[#176B4D]' : 'bg-white/50 dark:bg-white/5 hover:bg-white/80'}`}>
          <div className="flex gap-3"><FileCheck2 className="w-5 h-5 text-[#176B4D] shrink-0 mt-0.5" /><div className="min-w-0"><p className="text-sm font-bold text-ink dark:text-white">{item.code} · {item.title}</p>{item.description && <p className="text-xs text-muted mt-1">{item.description}</p>}<p className="text-xs text-muted mt-1">{item.question_count} available questions{item.previous_assessments ? ` · ${item.previous_assessments} prior attempts · best ${item.best_percentage ?? 0}%` : ''}</p></div></div>
        </button>)}
        {!visibleCourses.length && <p className="p-5 text-center text-sm text-muted">No matching courses.</p>}
      </div>
    </section>
    <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
      <h2 className="text-base font-bold text-ink dark:text-white">Configure assessment</h2>
      <label className="block text-xs font-semibold text-muted">Question count<input type="number" min="1" max={Math.min(100, Number(course?.question_count || 1))} value={count} onChange={(event) => setCount(event.target.value)} className="mt-1 w-full min-h-11 rounded-xl px-3 bg-white/70 dark:bg-white/5 border border-border dark:border-white/10 text-sm text-ink dark:text-white" /></label>
      <label className="block text-xs font-semibold text-muted">Duration<select value={duration} onChange={(event) => setDuration(event.target.value)} className="mt-1 w-full min-h-11 rounded-xl px-3 bg-white/70 dark:bg-white/5 border border-border dark:border-white/10 text-sm text-ink dark:text-white">{[15, 30, 45, 60, 90].map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}</select></label>
      <div className="rounded-xl bg-[#DDEFE5]/70 dark:bg-[#176B4D]/15 p-3 text-xs text-ink dark:text-white"><b>{course?.code} · {course?.title}</b><p className="mt-1">{count || 0} questions · {duration} minutes</p></div>
      <button type="button" disabled={starting || !course || Number(count) < 1 || Number(count) > Math.min(100, Number(course?.question_count || 0))} onClick={start} className="w-full min-h-11 rounded-xl bg-[#176B4D] hover:bg-[#12543C] disabled:opacity-50 text-white text-sm font-bold">{starting ? 'Preparing…' : 'Start Assessment'}</button>
    </section>
  </div>;
}
