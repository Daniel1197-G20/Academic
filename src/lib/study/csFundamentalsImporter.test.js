import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCsQuestion,
  deduplicateQuestions,
  batchItems,
  CS_SOURCE_REPO,
} from './csFundamentalsImporter.js';

test('normalizeCsQuestion preserves metadata, options, answer, and explanations', () => {
  const raw = {
    id: 'algorithms-backtracking-01',
    area: 'algorithms',
    topic: 'backtracking',
    difficulty: 'basic',
    answer: 1,
    source: 'Deitel, Java How to Program',
    en: {
      statement: 'What is backtracking?',
      alternatives: ['Brute force', 'Depth-first search with undo'],
      explanations: ['Not brute force.', 'Correct: undoes infeasible choices.'],
      concept: 'Backtracking prunes infeasible branches.',
    },
  };

  const res = normalizeCsQuestion(raw);
  assert.equal(res.valid, true);
  assert.equal(res.record.external_id, 'algorithms-backtracking-01');
  assert.equal(res.record.source_repo, CS_SOURCE_REPO);
  assert.equal(res.record.difficulty, 'easy');
  assert.equal(res.record.correct_answer, 'Depth-first search with undo');
  assert.equal(res.record.options.length, 2);
  assert.equal(res.record.option_explanations.length, 2);
  assert.match(res.record.explanation, /undoes infeasible choices/);
});

test('normalizeCsQuestion rejects invalid answer index or missing statement', () => {
  const bad = normalizeCsQuestion({
    id: 'bad-1',
    answer: 5,
    en: { statement: 'Q?', alternatives: ['A', 'B'] },
  });
  assert.equal(bad.valid, false);
});

test('deduplicateQuestions removes duplicate external_ids and batchItems chunks properly', () => {
  const r1 = { source_repo: CS_SOURCE_REPO, external_id: 'q1' };
  const r2 = { source_repo: CS_SOURCE_REPO, external_id: 'q1' };
  const r3 = { source_repo: CS_SOURCE_REPO, external_id: 'q2' };

  const { unique, duplicates } = deduplicateQuestions([r1, r2, r3]);
  assert.equal(unique.length, 2);
  assert.deepEqual(duplicates, ['q1']);

  const batches = batchItems([1, 2, 3, 4, 5], 2);
  assert.equal(batches.length, 3);
  assert.deepEqual(batches[2], [5]);
});
