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
import { VERIFIED_EDUCATIONAL_VIDEOS } from '../shared/verified-educational-videos.js';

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
 * @param {number} [options.limit=4]
 * @returns {Promise<Object>}
 */
export async function getPersonalizedEducationalVideos(studentId, { limit = 4 } = {}) {
  if (!studentId) throw new Error('studentId is required');

  const [analysis, prefs, progressRes] = await Promise.all([
    generateStudentAcademicAnalysis(studentId),
    getStudentStudyPreferences(studentId),
    db.query(`
      SELECT video_id, status, last_watched_at, completed_at
      FROM student_video_progress
      WHERE user_id = $1;
    `, [studentId]).catch(() => ({ rows: [] }))
  ]);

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

  const recommended = [];
  const addedVideoIds = new Set();

  // Helper to add video
  const addVideo = (v, reason, priorityTier) => {
    if (addedVideoIds.has(v.id)) return false;
    addedVideoIds.add(v.id);
    const userProgress = progressMap.get(v.id) || null;
    recommended.push({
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
    const matchingVideos = VERIFIED_EDUCATIONAL_VIDEOS.filter(v => v.topicId === w.topicId);
    for (const vid of matchingVideos) {
      if (recommended.length >= limit) break;
      addVideo(
        vid,
        `Remediation video recommended because you scored ${w.accuracyPercentage}% on ${w.topicName}.`,
        'weakness_remediation'
      );
    }
    if (recommended.length >= limit) break;
  }

  // ── Tier 2: Conceptual Reinforcement for Developing Topics ──
  if (recommended.length < limit) {
    for (const d of developing) {
      const matchingVideos = VERIFIED_EDUCATIONAL_VIDEOS.filter(v => v.topicId === d.topicId);
      for (const vid of matchingVideos) {
        if (recommended.length >= limit) break;
        addVideo(
          vid,
          `Recommended to reinforce ${d.topicName} as you build diagnostic evidence (${d.questionsAttempted} attempts).`,
          'developing_reinforcement'
        );
      }
      if (recommended.length >= limit) break;
    }
  }

  // ── Tier 3: Registered Subjects & Declared Course of Study ──
  if (recommended.length < limit && registeredSubjects.length > 0) {
    for (const sId of registeredSubjects) {
      const matchingVideos = VERIFIED_EDUCATIONAL_VIDEOS.filter(v => v.subjectId === sId);
      for (const vid of matchingVideos) {
        if (recommended.length >= limit) break;
        addVideo(
          vid,
          `Aligned with your registered subject enrollment in ${vid.subjectName}.`,
          'course_alignment'
        );
      }
      if (recommended.length >= limit) break;
    }
  }

  // ── Tier 4: Curriculum Baseline Fallback (Clean & Verified) ──
  if (recommended.length < limit) {
    for (const vid of VERIFIED_EDUCATIONAL_VIDEOS) {
      if (recommended.length >= limit) break;
      addVideo(
        vid,
        `Core academic foundation video recommended to establish verified subject mastery.`,
        'curriculum_baseline'
      );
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
export async function trackVideoProgress(studentId, videoId, status = 'viewed') {
  if (!studentId) throw new Error('studentId is required');
  if (!videoId) throw new Error('videoId is required');

  const validStatuses = ['viewed', 'completed'];
  if (!validStatuses.includes(status)) {
    throw new Error(`Invalid status: ${status}. Must be one of: ${validStatuses.join(', ')}`);
  }

  // Ensure video exists in verified catalog
  const video = VERIFIED_EDUCATIONAL_VIDEOS.find(v => v.id === videoId);
  if (!video) {
    throw new Error(`Video not found in verified catalog: ${videoId}`);
  }

  const id = `vprog_${studentId}_${videoId}`;
  const isCompleted = status === 'completed';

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
