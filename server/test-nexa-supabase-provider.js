import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (file) => fs.readFileSync(path.resolve(file), 'utf8');

test('NEXA provider credentials and Groq requests are confined to the Supabase Edge Function', () => {
  const edge = read('supabase/functions/nexa-ai/index.ts');
  const serverAi = read('server/ai-tutor-service.js');
  const config = read('supabase/config.toml');

  assert.match(edge, /Deno\.env\.get\('GROQ_API_KEY'\)/);
  assert.match(edge, /\^gsk_\[A-Za-z0-9_\-\]\{20,\}\$/);
  assert.match(edge, /Authorization:\s*`Bearer \$\{providerKey\}`/);
  assert.match(config, /\[functions\.nexa-ai\][\s\S]*?verify_jwt\s*=\s*true/);
  assert.doesNotMatch(serverAi, /GROQ_API_KEY|GROK_API_KEY|XAI_API_KEY|api\.groq\.com|https\.request/);
  assert.doesNotMatch(read('.env.example'), /GROQ_API_KEY|GROQ_API_URL|GROQ_MODEL/);
});

test('NEXA reserves the shared quota before Groq and preserves streamed SSE events', () => {
  const edge = read('supabase/functions/nexa-ai/index.ts');
  assert.ok(edge.indexOf("rpc('consume_feature_usage'") < edge.indexOf('fetch(providerUrl'));
  for (const eventType of ['start', 'token', 'done', 'error']) {
    assert.ok(edge.includes(`type: '${eventType}'`), `missing ${eventType} stream event`);
  }
  assert.match(edge, /release_feature_usage/);
});

test('NEXA browser entry points use the Supabase function and no longer fall back to Vercel chat', () => {
  const client = read('src/services/api/client.js');
  const learning = read('src/pages/study/LearningWorkspacePage.jsx');
  assert.match(client, /functions\/v1\/nexa-ai/);
  assert.match(client, /AUTH_REQUIRED/);
  assert.doesNotMatch(client, /fetch\('\/api\/ai\/chat'/);
  assert.match(learning, /api\.streamNexaChat\(/);
  assert.doesNotMatch(learning, /api\.request\('\/api\/ai\/chat'/);
  assert.match(learning, /api\.getNexaConversations\(\)/);
  assert.match(learning, /api\.getNexaMessages\(convId\)/);
});

test('verified education video catalog stays shared by Vercel and Supabase', () => {
  const serverVideos = read('server/educational-video-service.js');
  const edge = read('supabase/functions/nexa-ai/index.ts');
  const shared = read('shared/verified-educational-videos.js');
  assert.match(serverVideos, /\.\.\/shared\/verified-educational-videos\.js/);
  assert.match(edge, /\.\.\/\.\.\/\.\.\/shared\/verified-educational-videos\.js/);
  assert.match(shared, /export const VERIFIED_EDUCATIONAL_VIDEOS/);
});
