/**
 * server/educational-video-service.js
 *
 * Authoritative Educational Video Recommendation Service for Studora / NEXA (Phase C).
 *
 * Responsibilities:
 *  1. Curated, verified catalog of academic video resources from recognized universities,
 *     leading educators, and reputable institutions (MIT OpenCourseWare, 3Blue1Brown,
 *     Khan Academy, Stanford Online, CrashCourse, StatQuest, etc.).
 *  2. Multi-tier deterministic personalization hierarchy:
 *     - Tier 1: Empirically diagnosed weak topics (<60% accuracy over >=5 attempts).
 *     - Tier 2: Developing topics needing conceptual reinforcement (1-4 attempts).
 *     - Tier 3: Registered subjects & declared course of study.
 *     - Tier 4: Curriculum baseline recommendations for unassessed/incomplete profiles.
 *  3. Verifiable metadata: Title, publisher, URL, duration, topic citation, and clear pedagogical rationale.
 *  4. Grounded NEXA context injection for multi-turn coaching discussions.
 */

import { generateStudentAcademicAnalysis } from './academic-analysis-engine.js';
import { getStudentStudyPreferences } from './study-coach-service.js';
import { db } from './db.js';
import { createClient } from '@supabase/supabase-js';
import { VERIFIED_EDUCATIONAL_VIDEOS } from '../shared/verified-educational-videos.js';

let supabaseAdminClient;
function getSupabaseAdminClient() {
  if (supabaseAdminClient !== undefined) return supabaseAdminClient;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  supabaseAdminClient = url && key
    ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } })
    : null;
  return supabaseAdminClient;
}

function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getRecommendationDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function mapCatalogRow(row) {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    topicId: row.topic_id,
    topicName: row.topic_name,
    title: row.title,
    publisher: row.publisher,
    channel: row.channel,
    videoUrl: row.video_url,
    durationMinutes: row.duration_minutes,
    verificationStatus: row.verification_status,
    difficulty: row.difficulty,
    learningObjective: row.learning_objective,
  };
}

/**
 * Authoritative Catalog of Verified Academic Video Resources.
 * Every video references genuine educational publishers, active accessible URLs,
 * verified durations, and exact taxonomy mappings.
 */
export { VERIFIED_EDUCATIONAL_VIDEOS };


/**
 * Recommends personalized educational videos for a student based on:
 *  1. Empirical weak topics (<60% accuracy, >=5 attempts)
 *  2. Developing topics (1-4 attempts)
 *  3. Student registered subjects & course of study
 *  4. Curriculum baseline (fallback)
 *
 * Integrates reliable tracking of previously viewed or completed videos.
 *
 * @param {string} studentId
 * @param {Object} [options]
 * @param {number} [options.limit=12]
 * @returns {Promise<Object>}
 */
export async function getPersonalizedEducationalVideos(studentId, { limit = 12, supabaseUserId = studentId, recommendationDate: requestedDate } = {}) {
  if (!studentId) throw new Error('studentId is required');
  const targetCount = Math.max(1, Math.min(12, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 12));
  const recommendationDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate || '') ? requestedDate : getRecommendationDate();
  const supabase = isUuid(supabaseUserId) ? getSupabaseAdminClient() : null;

  const [analysis, prefs, progressRes, historyRes, todayRes, catalogRes] = await Promise.all([
    generateStudentAcademicAnalysis(studentId),
    getStudentStudyPreferences(studentId),
    supabase
      ? supabase.from('student_video_progress').select('video_id,status,last_watched_at,completed_at').eq('user_id', supabaseUserId)
          .then(({ data, error }) => { if (error) throw error; return { rows: data || [] }; })
      : db.query(`
      SELECT video_id, status, last_watched_at, completed_at
      FROM student_video_progress
      WHERE user_id = $1;
    `, [studentId]).catch(() => ({ rows: [] })),
    supabase
      ? supabase.from('student_video_recommendations').select('video_id,recommendation_date').eq('user_id', supabaseUserId).lt('recommendation_date', recommendationDate).order('recommendation_date', { ascending: false })
          .then(({ data, error }) => { if (error) throw error; return { rows: data || [] }; })
      : db.query(`
      SELECT video_id, MAX(recommendation_date) AS last_recommended_on
      FROM student_video_recommendations
      WHERE user_id = $1 AND recommendation_date < $2::date
      GROUP BY video_id;
    `, [studentId, recommendationDate]).catch(() => ({ rows: [] })),
    supabase
      ? supabase.from('student_video_recommendations').select('video_id,position').eq('user_id', supabaseUserId).eq('recommendation_date', recommendationDate).order('position', { ascending: true })
          .then(({ data, error }) => { if (error) throw error; return { rows: data || [] }; })
      : db.query(`
      SELECT video_id, position
      FROM student_video_recommendations
      WHERE user_id = $1 AND recommendation_date = $2::date
      ORDER BY position ASC;
    `, [studentId, recommendationDate]).catch(() => ({ rows: [] })),
    supabase
      ? supabase.from('educational_videos').select('*').eq('is_active', true).order('subject_name').order('topic_name')
          .then(({ data, error }) => { if (error) throw error; return { rows: data || [] }; })
      : Promise.resolve({ rows: VERIFIED_EDUCATIONAL_VIDEOS.map(video => ({
          id: video.id, subject_id: video.subjectId, subject_name: video.subjectName,
          topic_id: video.topicId, topic_name: video.topicName, title: video.title,
          publisher: video.publisher, channel: video.channel, video_url: video.videoUrl,
          duration_minutes: video.durationMinutes, verification_status: video.verificationStatus,
          difficulty: video.difficulty, learning_objective: video.learningObjective,
        })) })
  ]);
  const videoCatalog = catalogRes.rows.map(mapCatalogRow);

  const progressMap = new Map();
  for (const row of progressRes.rows) {
    progressMap.set(row.video_id, {
      status: row.status,
      lastWatchedAt: row.last_watched_at,
      completedAt: row.completed_at
    });
  }

  const registeredSubjects = Array.isArray(analysis.registeredSubjects) ? analysis.registeredSubjects : [];
  const weaknesses = analysis.topicMastery?.weaknesses || [];
  const developing = analysis.topicMastery?.developing || [];

  const candidates = new Map();
  const lastRecommended = new Map();
  for (const row of historyRes.rows) {
    if (!lastRecommended.has(row.video_id)) {
      lastRecommended.set(row.video_id, String(row.last_recommended_on || row.recommendation_date).slice(0, 10));
    }
  }
  for (const row of progressRes.rows) {
    if (!lastRecommended.has(row.video_id) && row.last_watched_at) {
      lastRecommended.set(row.video_id, new Date(row.last_watched_at).toISOString().slice(0, 10));
    }
  }

  // Keep all eligible videos so the daily set can exclude recent picks before
  // it fills any remaining places with the least recently recommended videos.
  const addVideo = (v, reason, priorityTier) => {
    if (candidates.has(v.id)) return false;
    const userProgress = progressMap.get(v.id) || null;
    candidates.set(v.id, {
      id: v.id,
      title: v.title,
      publisher: v.publisher,
      channel: v.channel,
      subjectId: v.subjectId,
      subjectName: v.subjectName,
      topicId: v.topicId,
      topicName: v.topicName,
      videoUrl: v.videoUrl,
      durationMinutes: v.durationMinutes,
      verificationStatus: v.verificationStatus,
      difficulty: v.difficulty,
      learningObjective: v.learningObjective,
      recommendationReason: reason,
      priorityTier, // 'weakness_remediation' | 'developing_reinforcement' | 'course_alignment' | 'curriculum_baseline'
      viewStatus: userProgress ? userProgress.status : 'unwatched', // 'unwatched' | 'viewed' | 'completed'
      lastWatchedAt: userProgress ? userProgress.lastWatchedAt : null,
      completedAt: userProgress ? userProgress.completedAt : null
    });
    return true;
  };

  // ── Tier 1: Remediation for Empirically Diagnosed Weak Topics ──
  for (const w of weaknesses) {
    const matchingVideos = videoCatalog.filter(v => v.topicId === w.topicId);
    for (const vid of matchingVideos) {
      addVideo(
        vid,
        `Remediation video recommended because you scored ${w.accuracyPercentage}% on ${w.topicName}.`,
        'weakness_remediation'
      );
    }
  }

  // ── Tier 2: Conceptual Reinforcement for Developing Topics ──
  for (const d of developing) {
    const matchingVideos = videoCatalog.filter(v => v.topicId === d.topicId);
    for (const vid of matchingVideos) {
      addVideo(
        vid,
        `Recommended to reinforce ${d.topicName} as you build diagnostic evidence (${d.questionsAttempted} attempts).`,
        'developing_reinforcement'
      );
    }
  }

  // ── Tier 3: Registered Subjects & Declared Course of Study ──
  if (registeredSubjects.length > 0) {
    for (const sId of registeredSubjects) {
      const matchingVideos = videoCatalog.filter(v => v.subjectId === sId);
      for (const vid of matchingVideos) {
        addVideo(
          vid,
          `Aligned with your registered subject enrollment in ${vid.subjectName}.`,
          'course_alignment'
        );
      }
    }
  }

  // ── Tier 4: Curriculum Baseline Fallback (Clean & Verified) ──
  {
    for (const vid of videoCatalog) {
      addVideo(
        vid,
        `Core academic foundation video recommended to establish verified subject mastery.`,
        'curriculum_baseline'
      );
    }
  }

  const priorityOrder = {
    weakness_remediation: 0,
    developing_reinforcement: 1,
    course_alignment: 2,
    curriculum_baseline: 3,
  };
  const dailyHash = (id) => {
    let hash = 2166136261;
    for (const char of `${studentId}:${recommendationDate}:${id}`) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };
  const orderedCandidates = [...candidates.values()].sort((a, b) => {
    const aLast = lastRecommended.get(a.id);
    const bLast = lastRecommended.get(b.id);
    if (Boolean(aLast) !== Boolean(bLast)) return aLast ? 1 : -1;
    if (aLast && bLast && aLast !== bLast) return aLast.localeCompare(bLast);
    const priorityDifference = priorityOrder[a.priorityTier] - priorityOrder[b.priorityTier];
    if (priorityDifference) return priorityDifference;
    return dailyHash(a.id) - dailyHash(b.id);
  });

  // The database rows are the daily cache. Preserve their order after refresh,
  // then deterministically extend a smaller legacy set if a larger count is asked.
  const todayIds = todayRes.rows.map(row => row.video_id);
  const todayPositions = new Map(todayRes.rows.map(row => [row.video_id, Number(row.position)]));
  const cachedIds = todayIds.filter(id => candidates.has(id));
  const selection = cachedIds.length >= targetCount
    ? cachedIds.slice(0, targetCount)
    : [...cachedIds, ...orderedCandidates.map(video => video.id).filter(id => !cachedIds.includes(id))].slice(0, targetCount);
  const recommendationMap = new Map(orderedCandidates.map(video => [video.id, video]));
  const recommended = selection.map(id => recommendationMap.get(id)).filter(Boolean);
  let nextPosition = todayRes.rows.reduce((highest, row) => Math.max(highest, Number(row.position) || 0), -1) + 1;
  const positionedRows = recommended.map(video => {
    if (todayPositions.has(video.id)) return { video, position: todayPositions.get(video.id) };
    const position = nextPosition;
    nextPosition += 1;
    return { video, position };
  });

  // Store one row per student/video/day; unique keys make concurrent refreshes safe.
  if (supabase) {
    if (recommended.length) {
      const { error } = await supabase.from('student_video_recommendations').upsert(
        positionedRows.map(({ video, position }) => ({
          user_id: supabaseUserId,
          video_id: video.id,
          recommendation_date: recommendationDate,
          position,
        })),
        { onConflict: 'user_id,video_id,recommendation_date', ignoreDuplicates: true }
      );
      if (error) throw error;
    }
  } else {
    for (const { video, position } of positionedRows) {
      if (todayPositions.has(video.id)) continue;
      await db.query(`
        INSERT INTO student_video_recommendations (user_id, video_id, recommendation_date, position)
        VALUES ($1, $2, $3::date, $4)
        ON CONFLICT (user_id, video_id, recommendation_date) DO NOTHING;
      `, [studentId, video.id, recommendationDate, position]);
    }
  }

  const primaryRationale = weaknesses.length > 0
    ? `Targeted video recommendations prioritized to address your identified weak topics.`
    : registeredSubjects.length > 0
      ? `Curriculum-aligned video recommendations based on your registered subjects (${registeredSubjects.join(', ')}).`
      : `Foundational educational video recommendations to build core academic competencies.`;

  return {
    studentId,
    courseOfStudy: analysis.courseOfStudy || null,
    department: analysis.department || null,
    totalRecommendations: recommended.length,
    recommendationDate,
    rationale: primaryRationale,
    videos: recommended
  };
}

/**
 * Records or updates student engagement/completion status on a verified educational video.
 *
 * @param {string} studentId
 * @param {string} videoId
 * @param {'viewed' | 'completed'} [status='viewed']
 * @returns {Promise<Object>}
 */
export async function trackVideoProgress(studentId, videoId, status = 'viewed', { supabaseUserId = studentId } = {}) {
  if (!studentId) throw new Error('studentId is required');
  if (!videoId) throw new Error('videoId is required');

  const validStatuses = ['viewed', 'completed'];
  if (!validStatuses.includes(status)) {
    throw new Error(`Invalid status: ${status}. Must be one of: ${validStatuses.join(', ')}`);
  }

  const supabase = isUuid(supabaseUserId) ? getSupabaseAdminClient() : null;
  let video;
  if (supabase) {
    const { data, error } = await supabase.from('educational_videos').select('id')
      .eq('id', videoId).eq('is_active', true).maybeSingle();
    if (error) throw error;
    video = data;
  } else {
    video = VERIFIED_EDUCATIONAL_VIDEOS.find(v => v.id === videoId);
  }
  if (!video) {
    throw new Error(`Video not found in the active educational catalog: ${videoId}`);
  }

  const id = `vprog_${studentId}_${videoId}`;
  const isCompleted = status === 'completed';

  if (supabase) {
    const { data: existing, error: readError } = await supabase.from('student_video_progress')
      .select('status,completed_at').eq('user_id', supabaseUserId).eq('video_id', videoId).maybeSingle();
    if (readError) throw readError;
    const nextStatus = existing?.status === 'completed' && status === 'viewed' ? 'completed' : status;
    const { data, error } = await supabase.from('student_video_progress').upsert({
      user_id: supabaseUserId,
      video_id: videoId,
      status: nextStatus,
      last_watched_at: new Date().toISOString(),
      completed_at: isCompleted ? (existing?.completed_at || new Date().toISOString()) : (existing?.completed_at || null),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,video_id' }).select('user_id,video_id,status,last_watched_at,completed_at').single();
    if (error) throw error;
    return { success: true, progress: data };
  }

  const res = await db.query(`
    INSERT INTO student_video_progress (
      id, user_id, video_id, status, last_watched_at, completed_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, CURRENT_TIMESTAMP, $5, CURRENT_TIMESTAMP
    )
    ON CONFLICT (user_id, video_id) DO UPDATE SET
      status = CASE 
        WHEN student_video_progress.status = 'completed' AND $4 = 'viewed' THEN 'completed'
        ELSE $4
      END,
      last_watched_at = CURRENT_TIMESTAMP,
      completed_at = CASE
        WHEN $4 = 'completed' AND student_video_progress.completed_at IS NULL THEN CURRENT_TIMESTAMP
        ELSE student_video_progress.completed_at
      END,
      updated_at = CURRENT_TIMESTAMP
    RETURNING id, user_id, video_id, status, last_watched_at, completed_at;
  `, [id, studentId, videoId, status, isCompleted ? new Date().toISOString() : null]);

  return {
    success: true,
    progress: res.rows[0]
  };
}

export function formatVideoRecommendationsForAi(videoData) {
  if (!videoData || !Array.isArray(videoData.videos) || videoData.videos.length === 0) {
    return 'No specific educational videos currently recommended for this student.';
  }

  const videoLines = videoData.videos.map(v => 
    `- "${v.title}" by ${v.publisher} (${v.durationMinutes} mins) | Topic: ${v.topicName} (${v.subjectName}) | URL: ${v.videoUrl} | Rationale: ${v.recommendationReason}`
  ).join('\n');

  return `### VERIFIED EDUCATIONAL VIDEO RECOMMENDATIONS (DO NOT FABRICATE OTHER VIDEOS OR URLS)
${videoLines}

GUIDANCE FOR DISCUSSING VIDEOS WITH THE STUDENT:
1. When asked about video resources, recommend ONLY the verified titles and URLs listed above.
2. Explain the pedagogical reason why the video was selected (e.g., addressing a weak topic or supporting their registered subject).
3. Connect the video to their learning objectives and suggest supplementary practice questions from the Assessments tab.`;
}
