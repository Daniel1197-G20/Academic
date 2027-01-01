import { supabase } from '../../lib/supabase/client';
import { clientConfig } from '../../config/clientConfig';

function safeUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch (_) {}
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const TOKEN_KEY = 'academic_platform_token';
const memoryTokenStore = new Map();
const inFlightRequests = new Map();

class ApiClient {
  constructor() {
    let token = null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        token = localStorage.getItem(TOKEN_KEY);
      }
    } catch (err) {
      console.warn('LocalStorage token read failed, using memory fallback:', err);
    }
    this.token = token || memoryTokenStore.get(TOKEN_KEY) || null;
  }

  setToken(token) {
    this.token = token;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        if (token) {
          localStorage.setItem(TOKEN_KEY, token);
        } else {
          localStorage.removeItem(TOKEN_KEY);
        }
        return;
      }
    } catch (err) {
      console.warn('LocalStorage token write failed, using memory fallback:', err);
    }
    if (token) {
      memoryTokenStore.set(TOKEN_KEY, token);
    } else {
      memoryTokenStore.delete(TOKEN_KEY);
    }
  }

  getToken() {
    return this.token;
  }

  async getSupabaseSession() {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    return data.session;
  }

  async streamNexaChat(payload, { signal } = {}) {
    const session = await this.getSupabaseSession();
    if (!session?.access_token) {
      return new Response(JSON.stringify({ error: 'Sign in with your Sabihub account to use NEXA.', code: 'AUTH_REQUIRED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return fetch(`${clientConfig.supabase.url}/functions/v1/nexa-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: clientConfig.supabase.anonKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      signal,
      body: JSON.stringify(payload),
    });
  }

  async getNexaConversations() {
    const session = await this.getSupabaseSession();
    if (!session?.user?.id) return this.request('/api/ai/conversations');
    const { data, error } = await supabase.from('ai_chat_conversations')
      .select('id, title, created_at, updated_at')
      .eq('user_id', session.user.id)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return { conversations: data || [] };
  }

  async getNexaMessages(conversationId) {
    const session = await this.getSupabaseSession();
    if (!session?.user?.id) return this.request(`/api/ai/conversations/${conversationId}/messages`);
    const { data, error } = await supabase.from('ai_chat_messages')
      .select('id, sender, content, created_at')
      .eq('conversation_id', conversationId)
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return { messages: data || [] };
  }

  async deleteNexaConversation(conversationId) {
    const session = await this.getSupabaseSession();
    if (!session?.user?.id) return this.request(`/api/ai/conversations/${conversationId}`, { method: 'DELETE' });
    const { data, error } = await supabase.from('ai_chat_conversations')
      .delete().eq('id', conversationId).eq('user_id', session.user.id).select('id');
    if (error) throw error;
    return { success: true, deleted: Boolean(data?.length) };
  }

  async request(endpoint, options = {}) {
    const method = (options.method || 'GET').toUpperCase();

    // Deduplicate identical GET requests while in-flight (Rule 17)
    if (method === 'GET' && !options.noDedupe) {
      const cacheKey = `${endpoint}:${this.token || 'anon'}`;
      if (inFlightRequests.has(cacheKey)) {
        return inFlightRequests.get(cacheKey);
      }
      const promise = this._executeRequest(endpoint, options).finally(() => {
        inFlightRequests.delete(cacheKey);
      });
      inFlightRequests.set(cacheKey, promise);
      return promise;
    }

    return this._executeRequest(endpoint, options);
  }

  async _executeRequest(endpoint, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      ...(options.headers || {})
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || 12000);

    const config = {
      ...options,
      headers,
      signal: options.signal || controller.signal
    };

    try {
      const response = await fetch(endpoint, config);

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');

      let data = {};
      if (isJson) {
        try {
          data = await response.json();
        } catch (parseError) {
          if (controller.signal.aborted) throw parseError;
          data = {};
        }
      } else {
        // Guard against HTML returned on SPA fallback
        let text;
        try {
          text = await response.text();
        } catch (readError) {
          if (controller.signal.aborted) throw readError;
          text = '';
        }
        if (text.trim().startsWith('<') || text.trim().startsWith('<!DOCTYPE')) {
          const err = new Error(`API endpoint ${endpoint} returned HTML instead of JSON.`);
          err.status = response.status;
          throw err;
        }
        try {
          data = JSON.parse(text);
        } catch {
          data = {};
        }
      }
      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 401 && endpoint !== '/api/auth/login') {
          this.setToken(null);
        }
        const error = new Error(data.error || `HTTP ${response.status}: Request failed`);
        error.status = response.status;
        error.data = data;
        throw error;
      }

      return data;
    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError' || controller.signal.aborted) {
        const timeoutError = new Error(`Request to ${endpoint} timed out.`);
        timeoutError.status = 408;
        throw timeoutError;
      }
      throw err;
    }
  }

  // --- Auth ---
  async login(email, password) {
    const res = await this.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (res.token) this.setToken(res.token);
    return res;
  }

  async register(formData) {
    const res = await this.request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(formData)
    });
    if (res.token) this.setToken(res.token);
    return res;
  }

  async getMe() {
    return this.request('/api/auth/me');
  }

  logout() {
    this.setToken(null);
  }

  // --- Profile ---
  async updateProfile(updates) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const profileUpdates = {};
      const fields = {
        fullName: 'full_name',
        avatarUrl: 'avatar_url',
        institution: 'institution',
        department: 'department',
        courseOfStudy: 'course_of_study',
        academicLevel: 'academic_level',
        matricNumber: 'matric_number',
        bio: 'bio',
        academicInterests: 'academic_interests',
        studyPreferences: 'study_preferences',
        registeredSubjects: 'registered_subject_ids'
      };
      for (const [inputKey, column] of Object.entries(fields)) {
        if (updates[inputKey] !== undefined) profileUpdates[column] = updates[inputKey];
      }
      profileUpdates.updated_at = new Date().toISOString();

      const { data, error } = await supabase
        .from('profiles')
        .update(profileUpdates)
        .eq('id', session.user.id)
        .select('*')
        .single();
      if (error) throw error;
      return { profile: data };
    }
    return this.request('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  }

  async uploadProfileAvatar(file, onProgress) {
    const session = await this.getSupabaseSession();
    if (!session?.access_token) throw new Error('Sign in again to upload a profile picture.');

    const form = new FormData();
    form.append('avatar', file);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${clientConfig.supabase.url}/functions/v1/profile-avatar`);
      xhr.setRequestHeader('Authorization', `Bearer ${session.access_token}`);
      xhr.setRequestHeader('apikey', clientConfig.supabase.anonKey);
      xhr.timeout = 60000;
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* use generic error below */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || 'Could not upload profile picture.'));
      };
      xhr.onerror = () => reject(new Error('Could not reach the server to upload your profile picture.'));
      xhr.ontimeout = () => reject(new Error('Profile picture upload timed out. Please try again.'));
      xhr.send(form);
    });
  }

  // --- Academic / CGPA ---
  async getScales() {
    const { data, error } = await supabase
      .from('grading_scales')
      .select('id, name, max_scale, rules, classifications')
      .order('max_scale', { ascending: true });
    if (error) throw error;
    return { scales: data || [] };
  }

  async getAcademicRecords() {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const userId = session.user.id;
      const [semestersResult, coursesResult, settingsResult] = await Promise.all([
        supabase
          .from('semesters')
          .select('id, user_id, academic_year, semester_name, display_order')
          .eq('user_id', userId)
          .order('display_order', { ascending: true }),
        supabase
          .from('student_courses')
          .select('id, semester_id, user_id, course_code, course_title, credit_units, letter_grade')
          .eq('user_id', userId),
        supabase
          .from('user_settings')
          .select('selected_scale')
          .eq('user_id', userId)
          .maybeSingle()
      ]);

      const queryError = semestersResult.error || coursesResult.error || settingsResult.error;
      if (queryError) throw queryError;
      const coursesBySemester = new Map();
      for (const course of coursesResult.data || []) {
        const courses = coursesBySemester.get(course.semester_id) || [];
        courses.push(course);
        coursesBySemester.set(course.semester_id, courses);
      }

      return {
        semesters: (semestersResult.data || []).map(semester => ({
          ...semester,
          courses: coursesBySemester.get(semester.id) || []
        })),
        selectedScale: settingsResult.data?.selected_scale || '5.0'
      };
    }
    return this.request('/api/academic/records');
  }

  async updateSelectedScale(scaleId) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { error } = await supabase
        .from('user_settings')
        .upsert({ user_id: session.user.id, selected_scale: scaleId });
      if (error) throw error;
      return { success: true, selectedScale: scaleId };
    }
    return this.request('/api/academic/settings/scale', {
      method: 'PUT',
      body: JSON.stringify({ scaleId })
    });
  }

  async createSemester(academicYear, semesterName) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const userId = session.user.id;
      const { data: lastSemester, error: orderError } = await supabase
        .from('semesters')
        .select('display_order')
        .eq('user_id', userId)
        .order('display_order', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (orderError) throw orderError;

      const semester = {
        id: `sem_${safeUUID()}`,
        user_id: userId,
        academic_year: academicYear || 'Year 1',
        semester_name: semesterName || 'First Semester',
        display_order: (lastSemester?.display_order || 0) + 1
      };
      const { data, error } = await supabase
        .from('semesters')
        .insert(semester)
        .select('id, user_id, academic_year, semester_name, display_order')
        .single();
      if (error) throw error;
      return { semester: { ...data, courses: [] } };
    }
    return this.request('/api/academic/semesters', {
      method: 'POST',
      body: JSON.stringify({ academicYear, semesterName })
    });
  }

  async deleteSemester(id) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { error } = await supabase.from('semesters').delete().eq('id', id);
      if (error) throw error;
      return { success: true, deleted: 1 };
    }
    return this.request(`/api/academic/semesters/${id}`, {
      method: 'DELETE'
    });
  }

  async duplicateSemester(id) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { data, error } = await supabase.rpc('duplicate_semester', { p_semester_id: id });
      if (error) throw error;
      return data;
    }
    return this.request(`/api/academic/semesters/${id}/duplicate`, {
      method: 'POST'
    });
  }

  async addCourse(courseData) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const userId = session.user.id;
      const semesterId = courseData.semesterId;
      if (!semesterId || !courseData.courseCode || !courseData.creditUnits) {
        throw new Error('Semester ID, Course Code, and Units are required.');
      }
      const { data: semester, error: semesterError } = await supabase
        .from('semesters')
        .select('id')
        .eq('id', semesterId)
        .eq('user_id', userId)
        .maybeSingle();
      if (semesterError) throw semesterError;
      if (!semester) throw new Error('Unauthorized access to semester.');

      const course = {
        id: `crs_${safeUUID()}`,
        semester_id: semesterId,
        user_id: userId,
        course_code: courseData.courseCode.toUpperCase().trim(),
        course_title: (courseData.courseTitle || '').trim(),
        credit_units: Number(courseData.creditUnits),
        letter_grade: courseData.letterGrade || 'A'
      };
      const { data, error } = await supabase
        .from('student_courses')
        .insert(course)
        .select('id, semester_id, user_id, course_code, course_title, credit_units, letter_grade')
        .single();
      if (error) throw error;
      return { course: data };
    }
    return this.request('/api/academic/courses', {
      method: 'POST',
      body: JSON.stringify(courseData)
    });
  }

  async updateCourse(id, courseData) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const updates = {};
      if (courseData.courseCode) updates.course_code = courseData.courseCode.toUpperCase().trim();
      if (courseData.courseTitle) updates.course_title = courseData.courseTitle.trim();
      if (courseData.creditUnits) updates.credit_units = Number(courseData.creditUnits);
      if (courseData.letterGrade !== undefined) updates.letter_grade = courseData.letterGrade;
      const { data, error } = await supabase
        .from('student_courses')
        .update(updates)
        .eq('id', id)
        .eq('user_id', session.user.id)
        .select('id, semester_id, user_id, course_code, course_title, credit_units, letter_grade')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('Course not found.');
      return { course: data };
    }
    return this.request(`/api/academic/courses/${id}`, {
      method: 'PUT',
      body: JSON.stringify(courseData)
    });
  }

  async deleteCourse(id) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { error } = await supabase
        .from('student_courses')
        .delete()
        .eq('id', id)
        .eq('user_id', session.user.id);
      if (error) throw error;
      return { success: true };
    }
    return this.request(`/api/academic/courses/${id}`, {
      method: 'DELETE'
    });
  }

  // --- Study Planner & Progress ---
  async getStudyPlans() {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const userId = session.user.id;
      const [plansResult, topicsResult] = await Promise.all([
        supabase
          .from('study_plans')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false }),
        supabase
          .from('study_topics')
          .select('*')
          .eq('user_id', userId)
          .order('display_order', { ascending: true })
      ]);
      const queryError = plansResult.error || topicsResult.error;
      if (queryError) throw queryError;

      const topicsByPlan = new Map();
      for (const topic of topicsResult.data || []) {
        const topics = topicsByPlan.get(topic.study_plan_id) || [];
        topics.push(topic);
        topicsByPlan.set(topic.study_plan_id, topics);
      }
      return {
        plans: (plansResult.data || []).map(plan => ({
          ...plan,
          topics: topicsByPlan.get(plan.id) || []
        }))
      };
    }
    return this.request('/api/study/plans');
  }

  async createStudyPlan(planData) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { data, error } = await supabase.rpc('create_study_plan', {
        p_subject: planData.subject,
        p_goal: planData.goal,
        p_deadline: planData.deadline,
        p_study_frequency: planData.studyFrequency || 'Daily',
        p_difficulty: planData.difficulty || 'Medium',
        p_estimated_hours: Number(planData.estimatedHours) || 10,
        p_topics: Array.isArray(planData.topics) ? planData.topics : []
      });
      if (error) throw error;
      return data;
    }
    return this.request('/api/study/plans', {
      method: 'POST',
      body: JSON.stringify(planData)
    });
  }

  async deleteStudyPlan(id) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { error } = await supabase
        .from('study_plans')
        .delete()
        .eq('id', id)
        .eq('user_id', session.user.id);
      if (error) throw error;
      return { success: true };
    }
    return this.request(`/api/study/plans/${id}`, {
      method: 'DELETE'
    });
  }

  async toggleTopic(id) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { data, error } = await supabase.rpc('toggle_study_topic', { p_topic_id: id });
      if (error) throw error;
      return data;
    }
    return this.request(`/api/study/topics/${id}/toggle`, {
      method: 'PATCH'
    });
  }

  async logStudySession(planId, durationMinutes, notes) {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { data, error } = await supabase.rpc('log_study_session', {
        p_plan_id: planId || null,
        p_duration_minutes: Number(durationMinutes) || 60,
        p_notes: notes || null
      });
      if (error) throw error;
      this.recordStreakActivity('study_log', data?.id || planId || '').catch(() => {});
      return data;
    }
    return this.request('/api/study/logs', {
      method: 'POST',
      body: JSON.stringify({ planId, durationMinutes, notes })
    });
  }

  async recordLearningHeartbeat(activityType, sessionId, idempotencyKey) {
    const session = await this.getSupabaseSession();
    if (!session?.user?.id) return null;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const { data, error } = await supabase.rpc('record_learning_heartbeat', {
      p_activity_type: activityType,
      p_session_id: String(sessionId || ''),
      p_idempotency_key: String(idempotencyKey || ''),
      p_timezone: timezone
    });
    if (error) return null;
    return data;
  }

  async recordStreakActivity(activityType, sourceId = '') {
    const session = await this.getSupabaseSession();
    if (!session?.user?.id) return null;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const { data, error } = await supabase.rpc('record_learning_streak_activity', {
      p_activity_type: activityType,
      p_source_id: String(sourceId || ''),
      p_timezone: timezone
    });
    if (error) return null;
    return data;
  }

  async getStreak() {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const { data: rpcData, error: rpcError } = await supabase.rpc('get_student_learning_streak', {
        p_timezone: timezone
      });
      if (!rpcError && rpcData) {
        return {
          streak: Number(rpcData.current_streak || 0),
          bestStreak: Number(rpcData.best_streak || 0),
          todayCompleted: Boolean(rpcData.today_completed),
          goalCompleted: Boolean(rpcData.goal_completed),
          todaySeconds: Number(rpcData.today_seconds || 0),
          streakThresholdSeconds: Number(rpcData.streak_threshold_seconds || 600),
          dailyGoalSeconds: Number(rpcData.daily_goal_seconds || 900),
          atRisk: Boolean(rpcData.at_risk),
          weeklyDays: Array.isArray(rpcData.weekly_days) ? rpcData.weekly_days : [],
          lastActivityDate: rpcData.last_activity_date || null,
          totalHours: 0,
          activeDays: Number(rpcData.current_streak || 0)
        };
      }

      const { data, error } = await supabase
        .from('study_logs')
        .select('logged_at, duration_minutes')
        .eq('user_id', session.user.id)
        .order('logged_at', { ascending: false });
      if (error) throw error;

      const toLocalDateStr = (d) => new Date(d).toLocaleDateString('en-CA');
      const dates = [...new Set((data || []).map(row => toLocalDateStr(row.logged_at)))];
      let streak = 0;
      const now = new Date();
      const today = toLocalDateStr(now);
      const yesterdayDate = new Date(now);
      yesterdayDate.setDate(yesterdayDate.getDate() - 1);
      const yesterday = toLocalDateStr(yesterdayDate);

      if (dates.length && (dates.includes(today) || dates.includes(yesterday))) {
        const current = new Date(dates.includes(today) ? today : yesterday);
        while (dates.includes(current.toISOString().slice(0, 10))) {
          streak += 1;
          current.setUTCDate(current.getUTCDate() - 1);
        }
      }
      const weeklyDays = Array.from({ length: 7 }, (_, idx) => {
        const d = new Date(now);
        d.setDate(now.getDate() - (6 - idx));
        const iso = toLocalDateStr(d);
        return {
          date: iso,
          label: d.toLocaleDateString(undefined, { weekday: 'short' }),
          completed: dates.includes(iso),
          is_today: iso === today
        };
      });
      const totalMinutes = (data || []).reduce((sum, row) => sum + Number(row.duration_minutes || 0), 0);
      return {
        streak,
        bestStreak: streak,
        todayCompleted: dates.includes(today),
        atRisk: streak > 0 && !dates.includes(today) && dates.includes(yesterday),
        weeklyDays,
        totalHours: Number((totalMinutes / 60).toFixed(1)),
        activeDays: dates.length
      };
    }
    return this.request('/api/study/streak');
  }

  // --- Privacy, Consent & Account Management ---
  async recordConsent(consents, context = 'cookie_banner') {
    const session = await this.getSupabaseSession();
    if (!session && this.getToken()) {
      return this.request('/api/consent', {
        method: 'POST',
        body: JSON.stringify({ consents, context })
      });
    }
    const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : 'browser';
    const rows = (Array.isArray(consents) ? consents : [])
      .filter((item) => item?.type && item?.status)
      .map((item) => ({
        id: `c_${safeUUID()}`,
        user_id: session?.user?.id || null,
        consent_type: item.type,
        consent_status: item.status,
        policy_version: item.version || '1.0',
        context: context || 'cookie_banner',
        user_agent: userAgent,
      }));
    if (rows.length === 0) throw new Error('Consents array is required.');
    const { error } = await supabase.from('consent_records').insert(rows);
    if (error) throw error;
    return { success: true, recorded: Array.isArray(consents) ? consents.length : rows.length };
  }

  async getConsent() {
    const session = await this.getSupabaseSession();
    if (!session && this.getToken()) return this.request('/api/consent');
    if (!session?.user?.id) throw new Error('Unauthorized.');
    const { data, error } = await supabase.from('consent_records')
      .select('consent_type, consent_status, policy_version, context, created_at')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return { records: data || [] };
  }

  async exportUserData() {
    const response = await fetch('/api/auth/export-data', {
      headers: {
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {})
      }
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || 'Failed to export data');
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sabihub-student-data-export.json`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
    return true;
  }

  async deleteAccount(password) {
    const res = await this.request('/api/auth/account', {
      method: 'DELETE',
      body: JSON.stringify({ password })
    });
    this.logout();
    return res;
  }

  // --- Billing & Subscription (Paystack) ---
  async getBillingPlans() {
    const { data: plans, error } = await supabase
      .from('subscription_plans')
      .select('id, code, name, description, amount_kobo, currency, interval, display_order, plan_entitlements(feature_code, is_enabled, limit_value, feature_definitions(name))')
      .eq('is_active', true)
      .order('display_order', { ascending: true });
    if (!error) {
      return { plans: (plans || []).map((plan) => ({
        id: plan.id,
        code: plan.code,
        name: plan.name,
        description: plan.description,
        amount: plan.amount_kobo / 100,
        amountKobo: plan.amount_kobo,
        currency: plan.currency,
        interval: plan.interval,
        displayOrder: plan.display_order,
        entitlements: (plan.plan_entitlements || []).map((entry) => ({
          featureCode: entry.feature_code,
          featureName: entry.feature_definitions?.name,
          isEnabled: entry.is_enabled,
          limit: entry.limit_value
        }))
      })) };
    }
    return this.request('/api/billing/plans');
  }

  async getSubscription() {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('billing', { body: { action: 'subscription' } });
      if (error) throw error;
      return data;
    }
    return this.request('/api/billing/subscription');
  }

  async getEntitlements() {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('billing', { body: { action: 'entitlements' } });
      if (error) throw error;
      return data;
    }
    return this.request('/api/billing/entitlements');
  }

  async invokeBillingFunction(body) {
    const { data, error } = await supabase.functions.invoke('billing', { body });
    if (error) {
      let message = error.message || 'Billing request failed.';
      if (error.context && typeof error.context.json === 'function') {
        const payload = await error.context.json().catch(() => null);
        if (payload?.error) message = payload.error;
      }
      throw new Error(message);
    }
    return data;
  }

  async initializeCheckout(planCode, callbackUrl) {
    if ((await this.getSupabaseSession())?.user?.id) {
      return this.invokeBillingFunction({ action: 'checkout', planCode, callbackUrl });
    }
    return this.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ planCode, callbackUrl })
    });
  }

  async verifyPayment(reference) {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('billing', {
        body: { action: 'verify', reference }
      });
      if (error) throw error;
      return data;
    }
    return this.request('/api/billing/verify', {
      method: 'POST',
      body: JSON.stringify({ reference })
    });
  }

  async cancelSubscription() {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('billing', { body: { action: 'cancel' } });
      if (error) throw error;
      return data;
    }
    return this.request('/api/billing/cancel', {
      method: 'POST'
    });
  }

  async getBillingHistory() {
    const session = await this.getSupabaseSession();
    if (session?.user?.id) {
      const { data, error } = await supabase
        .from('payment_transactions')
        .select('id, reference, amount_kobo, currency, status, paid_at, created_at, subscription_plans(name, code)')
        .eq('user_id', session.user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return { history: (data || []).map((row) => ({
        id: row.id,
        reference: row.reference,
        planName: row.subscription_plans?.name,
        planCode: row.subscription_plans?.code,
        amount: row.amount_kobo / 100,
        amountKobo: row.amount_kobo,
        currency: row.currency,
        status: row.status,
        paidAt: row.paid_at,
        createdAt: row.created_at
      })) };
    }
    return this.request('/api/billing/history');
  }

  async getAdminBillingMetrics() {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('billing', { body: { action: 'admin_metrics' } });
      if (error) throw error;
      return data;
    }
    return this.request('/api/admin/billing');
  }

  // --- Real-time Communication (GetStream) ---
  async getStreamToken() {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('stream', { body: { action: 'token' } });
      if (error) throw error;
      return data;
    }
    return this.request('/api/stream/token', {
      method: 'POST'
    });
  }

  async getOrCreateStreamConversation({ tutorId, recipientId, bookingId, subject, channelName } = {}) {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('stream', {
        body: { action: 'conversation', tutorId, recipientId, bookingId, subject, channelName }
      });
      if (error) throw error;
      return data;
    }
    return this.request('/api/stream/conversation', {
      method: 'POST',
      body: JSON.stringify({ tutorId, recipientId, bookingId, subject, channelName })
    });
  }

  async createBookedClassroomConversation(studentIds) {
    if ((await this.getSupabaseSession())?.user?.id) {
      const { data, error } = await supabase.functions.invoke('stream', { body: { action: 'classroom', studentIds } });
      if (error) throw error;
      return data;
    }
    return this.request('/api/stream/classroom', {
      method: 'POST',
      body: JSON.stringify({ studentIds }),
    });
  }
}

export const api = new ApiClient();
