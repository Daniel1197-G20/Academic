export const CS_SOURCE_REPO = 'AlexGalhardo/computer-science-fundamentals';

export function formatCategoryName(slug = '') {
  return String(slug)
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function normalizeCsQuestion(raw, { area = '', topic = '' } = {}) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Question must be an object' };
  }
  const externalId = String(raw.id || '').trim();
  const en = raw.en;
  if (!externalId) {
    return { valid: false, error: 'Missing question id' };
  }
  if (!en || typeof en.statement !== 'string' || !en.statement.trim()) {
    return { valid: false, error: `Question ${externalId} missing English statement` };
  }
  if (!Array.isArray(en.alternatives) || en.alternatives.length < 2) {
    return { valid: false, error: `Question ${externalId} must have at least 2 alternatives` };
  }
  const answerIndex = Number(raw.answer);
  if (!Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= en.alternatives.length) {
    return { valid: false, error: `Question ${externalId} has invalid answer index ${raw.answer}` };
  }

  const options = en.alternatives.map((opt) => String(opt));
  const correctAnswer = options[answerIndex];
  const explanations = Array.isArray(en.explanations) ? en.explanations.map((e) => String(e || '')) : [];
  const correctExplanation = explanations[answerIndex] || '';
  const conceptSummary = typeof en.concept === 'string' ? en.concept.trim() : '';
  const explanation = [correctExplanation, conceptSummary].filter(Boolean).join('\n\n');

  const rawDiff = String(raw.difficulty || 'medium').toLowerCase();
  const difficulty = ['basic', 'easy'].includes(rawDiff)
    ? 'easy'
    : ['advanced', 'hard'].includes(rawDiff)
    ? 'hard'
    : 'medium';

  return {
    valid: true,
    record: {
      external_id: externalId,
      source_repo: CS_SOURCE_REPO,
      source_attribution: typeof raw.source === 'string' ? raw.source.trim() : CS_SOURCE_REPO,
      area: String(raw.area || area || 'computer-science').trim(),
      topic: String(raw.topic || topic || 'general').trim(),
      question: en.statement.trim(),
      question_type: 'multiple_choice',
      options,
      correct_answer: correctAnswer,
      explanation,
      option_explanations: explanations,
      concept_summary: conceptSummary,
      difficulty,
      status: 'active',
    },
  };
}

export function deduplicateQuestions(records = []) {
  const seen = new Set();
  const unique = [];
  const duplicates = [];

  for (const rec of records) {
    const key = `${rec.source_repo}:${rec.external_id}`;
    if (seen.has(key)) {
      duplicates.push(rec.external_id);
      continue;
    }
    seen.add(key);
    unique.push(rec);
  }

  return { unique, duplicates };
}

export function batchItems(items = [], batchSize = 100) {
  const size = Math.max(1, Number(batchSize) || 100);
  const batches = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}
