#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
  normalizeCsQuestion,
  deduplicateQuestions,
  batchItems,
  formatCategoryName,
} from '../src/lib/study/csFundamentalsImporter.js';

const args = process.argv.slice(2);
const sourceArgIdx = args.indexOf('--source');
const sourceDir = sourceArgIdx !== -1 && args[sourceArgIdx + 1]
  ? args[sourceArgIdx + 1]
  : '/tmp/cs-fundamentals/quiz/content';
const dryRun = args.includes('--dry-run') || !process.env.SUPABASE_SERVICE_ROLE_KEY;

function scanQuestions(rootDir) {
  const validRecords = [];
  const errors = [];
  let filesScanned = 0;

  if (!fs.existsSync(rootDir)) {
    throw new Error(`Source directory not found: ${rootDir}`);
  }

  for (const areaDir of fs.readdirSync(rootDir)) {
    const areaPath = path.join(rootDir, areaDir);
    if (!fs.statSync(areaPath).isDirectory()) continue;

    for (const file of fs.readdirSync(areaPath)) {
      if (!file.endsWith('.json') || file === 'coverage.json') continue;
      filesScanned += 1;
      const topicSlug = file.replace(/\.json$/, '');
      const filePath = path.join(areaPath, file);

      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const list = Array.isArray(parsed) ? parsed : (parsed.questions || []);
        for (const item of list) {
          const res = normalizeCsQuestion(item, { area: areaDir, topic: topicSlug });
          if (res.valid) {
            validRecords.push(res.record);
          } else {
            errors.push({ file: filePath, error: res.error });
          }
        }
      } catch (err) {
        errors.push({ file: filePath, error: err.message });
      }
    }
  }

  return { filesScanned, validRecords, errors };
}

async function main() {
  const { filesScanned, validRecords, errors } = scanQuestions(sourceDir);
  const { unique, duplicates } = deduplicateQuestions(validRecords);
  const batches = batchItems(unique, 100);

  console.log('=== CS Fundamentals Import Summary ===');
  console.log(`Source: ${sourceDir}`);
  console.log(`Files scanned: ${filesScanned}`);
  console.log(`Valid questions: ${validRecords.length}`);
  console.log(`Unique questions: ${unique.length}`);
  console.log(`Duplicates skipped: ${duplicates.length}`);
  console.log(`Validation errors: ${errors.length}`);
  console.log(`Batches (size 100): ${batches.length}`);

  if (dryRun) {
    console.log('Dry-run mode: no database writes performed.');
    return;
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    throw new Error('SUPABASE_URL/VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for live import.');
  }

  const supabase = createClient(supabaseUrl, serviceKey);
  const subjectCache = new Map();
  const topicCache = new Map();
  let upserted = 0;

  for (const batch of batches) {
    const rows = [];
    for (const q of batch) {
      if (!subjectCache.has(q.area)) {
        const code = `CS-${q.area.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)}`;
        const name = `CS: ${formatCategoryName(q.area)}`;
        const { data: subj, error: subjErr } = await supabase
          .from('subjects')
          .upsert({ code, name }, { onConflict: 'code' })
          .select('id')
          .single();
        if (subjErr) throw subjErr;
        subjectCache.set(q.area, subj.id);
      }
      const subjectId = subjectCache.get(q.area);
      const topicKey = `${subjectId}:${q.topic}`;
      if (!topicCache.has(topicKey)) {
        const topicName = formatCategoryName(q.topic);
        const { data: top, error: topErr } = await supabase
          .from('topics')
          .upsert({ subject_id: subjectId, name: topicName }, { onConflict: 'subject_id,name' })
          .select('id')
          .single();
        if (topErr) throw topErr;
        topicCache.set(topicKey, top.id);
      }

      rows.push({
        subject_id: subjectId,
        topic_id: topicCache.get(topicKey),
        external_id: q.external_id,
        source_repo: q.source_repo,
        source_attribution: q.source_attribution,
        question: q.question,
        question_type: q.question_type,
        options: q.options,
        correct_answer: q.correct_answer,
        explanation: q.explanation,
        option_explanations: q.option_explanations,
        concept_summary: q.concept_summary,
        difficulty: q.difficulty,
        status: q.status,
      });
    }

    const { error: upsertErr } = await supabase
      .from('question_bank')
      .upsert(rows, { onConflict: 'source_repo,external_id' });
    if (upsertErr) throw upsertErr;
    upserted += rows.length;
  }

  console.log(`Successfully upserted ${upserted} questions into question_bank.`);
}

main().catch((err) => {
  console.error('Import failed:', err);
  process.exit(1);
});
