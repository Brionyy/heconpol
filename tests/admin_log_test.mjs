import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const client = readFileSync(new URL('../assets/js/lab/api-supabase.js', import.meta.url), 'utf8');
function fixture(initial, next) {
  let current = initial;
  let refreshes = 0;
  const stub = {
    auth: { getSession: () => ({ data: { session: { user: { id: 'admin' } } } }) },
    rpc: () => ({ data: [{ role: 'admin', status: 'active' }] }),
    from(name) {
      assert.equal(name, 'admin_log');
      return {
        select() { return this; },
        order() { return this; },
        limit() { return { data: [{ id: 1, changes: { commit: 'test' }, publish_state: current }] }; },
      };
    },
  };
  const window = {
    LAB_CONFIG: { backend: 'supabase', supabaseUrl: 'https://member.invalid', publishableKey: 'fixture' },
    supabase: { createClient: () => stub },
    Lab: { userError: (msg) => Error(msg) },
  };
  async function fetch(url, options) {
    assert.equal(url, 'https://member.invalid/functions/v1/site-content');
    assert.deepEqual(JSON.parse(options.body), { action: 'status' });
    refreshes++;
    if (!next) return { ok: false, json: () => ({ error: '확인 실패' }) };
    current = next;
    return { ok: true, json: () => ({ ok: true }) };
  }
  runInNewContext(client, { window, fetch });
  return { api: window.LabSupabaseApi, refreshes: () => refreshes };
}

test('기록을 열면 대기 중인 배포의 성공·실패·진행 상태를 다시 읽는다', async () => {
  for (const next of ['published', 'failed', 'waiting']) {
    const f = fixture('waiting', next);
    const rows = await f.api.adminLog(() => assert.fail());
    assert.equal(rows[0].publish_state, next);
    assert.equal(f.refreshes(), 1);
  }
});
test('배포 결과를 확인하지 못하면 마지막 상태를 유지하고 화면에 알린다', async () => {
  const f = fixture('waiting', null);
  let warned = false;
  const rows = await f.api.adminLog(() => { warned = true; });
  assert.equal(rows[0].publish_state, 'waiting');
  assert.equal(warned, true);
});
test('공개가 끝난 기록만 있으면 다시 조회하지 않는다', async () => {
  const f = fixture('published', null);
  const rows = await f.api.adminLog(() => assert.fail());
  assert.equal(rows[0].publish_state, 'published');
  assert.equal(f.refreshes(), 0);
});
