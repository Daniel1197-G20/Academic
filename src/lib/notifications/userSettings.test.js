import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('notification settings reads await Supabase thenables, share concurrent reads, and preserve errors', async () => {
  const vite = await createServer({ configFile: './vite.config.js', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { supabase } = await vite.ssrLoadModule('/src/lib/supabase/client.js');
    const { loadNotificationSettings } = await vite.ssrLoadModule('/src/lib/notifications/userSettings.js');
    const originalFrom = supabase.from;
    const calls = [];
    supabase.from = (table) => {
      const query = { table, columns: null, userId: null };
      calls.push(query);
      return {
        select(columns) { query.columns = columns; return this; },
        eq(_column, userId) { query.userId = userId; return this; },
        maybeSingle() {
          // Supabase's PostgREST builder is thenable; it has no native finally().
          return { then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); } };
        }
      };
    };

    try {
      const [empty, shared] = await Promise.all([
        loadNotificationSettings('user-without-settings'),
        loadNotificationSettings('user-without-settings')
      ]);
      assert.deepEqual(empty, { data: null, error: null });
      assert.deepEqual(shared, empty);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].table, 'user_settings');
      assert.equal(calls[0].userId, 'user-without-settings');

      supabase.from = () => ({
        select() { return this; },
        eq() { return this; },
        maybeSingle() { return Promise.resolve({ data: null, error: { message: 'PostgREST unavailable' } }); }
      });
      const failed = await loadNotificationSettings('user-query-error');
      assert.equal(failed.error.message, 'PostgREST unavailable');

      supabase.from = () => ({
        select() { return this; },
        eq() { return this; },
        maybeSingle() { return Promise.reject(new Error('Network unavailable')); }
      });
      await assert.rejects(loadNotificationSettings('user-network-error'), /Network unavailable/);
    } finally {
      supabase.from = originalFrom;
    }
  } finally {
    await vite.close();
  }
});
