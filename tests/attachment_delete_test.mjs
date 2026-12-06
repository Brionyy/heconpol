import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../assets/js/lab/api-supabase.js', import.meta.url), 'utf8');
const ids = [23, 24];
const paths = ids.map(id => 'fixture/' + id + '.pdf');

function fixture() {
  const s = {
    post: { id: 17, board: 'test', title: '기존 글', author_id: 'fixture', status: 'published' },
    rows: ids.map((id, i) => ({ id, owner_id: 'fixture', bucket: 'files', path: paths[i] })),
    objects: new Set(paths), calls: [], fail: '', infoError: null
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'fixture' } } } }) },
    rpc: async name => {
      assert.equal(name, 'my_profile');
      return { data: [{ role: 'member', status: 'active' }] };
    },
    storage: { from: bucket => {
      assert.equal(bucket, 'files');
      return {
        async remove(names) {
          const data = [];
          for (const name of names) {
            s.calls.push('remove ' + name);
            if (name === paths[1] && s.fail === 'reject') return { error: { message: 'Storage unavailable' } };
            if (name === paths[1] && s.fail === 'omitted') continue;
            if (s.objects.delete(name)) data.push({ name });
          }
          return { data };
        },
        async info(name) {
          s.calls.push('info ' + name);
          if (s.infoError) return { error: s.infoError };
          return s.objects.has(name) ? { data: { name } } : { error: { code: 'NoSuchKey' } };
        }
      };
    } },
    from(table) {
      let op = 'read', fields, selectedIds;
      const query = {
        select() { return query; }, eq() { return query; },
        in(field, values) { assert.equal(field, 'id'); selectedIds = values; return query; },
        maybeSingle() { return query; }, single() { return query; },
        update(value) { op = 'update'; fields = value; return query; },
        delete() { op = 'delete'; return query; },
        then(resolve) {
          s.calls.push(op + ' ' + table);
          if (table === 'posts') {
            if (op === 'update') Object.assign(s.post, fields);
            if (op === 'delete') { s.post = null; s.rows = []; return resolve({ data: [{ id: 17 }] }); }
            return resolve({ data: { ...s.post } });
          }
          assert.equal(table, 'attachments');
          if (op === 'delete') {
            const deleted = s.rows.filter(a => selectedIds.includes(a.id) && !(s.fail === 'row' && a.id === ids[1]));
            s.rows = s.rows.filter(a => !deleted.includes(a));
            return resolve({ data: deleted });
          }
          return resolve({ data: s.rows.filter(a => !selectedIds || selectedIds.includes(a.id)) });
        }
      };
      return query;
    }
  };
  const window = {
    LAB_CONFIG: { backend: 'supabase', supabaseUrl: 'https://fixture.invalid', publishableKey: 'fixture' },
    supabase: { createClient: () => client },
    Lab: {
      pageData: () => ({ boards: [{ slug: 'test', files: true }] }),
      userError: message => Object.assign(new Error(message), { userMessage: message })
    }
  };
  runInNewContext(source, { window, Blob });
  return { api: window.LabSupabaseApi, state: s };
}
test('첨부 목록 일부만 삭제되면 수정한 글을 저장하지 않고 남은 줄만 재시도한다', async () => {
  const { api, state } = fixture();
  const edit = () => api.savePost({ id: 17, title: '수정한 글', remove: ids }, []);
  state.fail = 'row';
  await assert.rejects(edit(), /첨부 목록에서 모두 지우지 못했습니다/);
  assert.equal(state.post.title, '기존 글');
  assert.deepEqual(state.rows.map(a => a.id), [ids[1]]);
  state.fail = '';
  await edit();
  assert.equal(state.post.title, '수정한 글');
  assert.equal(state.rows.length, 0);
});

const cases = [
  ['글 편집', api => api.savePost({ id: 17, title: '수정한 글', remove: ids }, [])],
  ['글 삭제', api => api.deletePost(17)]
];
for (const [name, action] of cases) {
  for (const failure of ['reject', 'omitted']) {
    test(name + ' 부분 실패, 기존 글·목록 보존 및 재시도 (' + failure + ')', async () => {
      const { api, state } = fixture();
      state.fail = failure;
      await assert.rejects(action(api), /첨부 파일을 모두 지웠는지 확인하지 못했습니다/);
      assert.equal(state.post.title, '기존 글');
      assert.equal(state.rows.length, 2);
      assert.deepEqual([...state.objects], [paths[1]]);
      state.fail = '';
      assert.ok(await action(api));
      assert.equal(state.rows.length, 0);
      assert.equal(state.objects.size, 0);
      assert.ok(state.calls.includes('info ' + paths[0]));
      assert.equal(state.post?.title, name === '글 편집' ? '수정한 글' : undefined);
    });
  }
  test(name + ' 저장소 조회 오류와 정상 삭제', async () => {
    const { api, state } = fixture();
    state.fail = 'omitted';
    state.infoError = { code: 'NoSuchBucket', statusCode: '404' };
    await assert.rejects(action(api), /첨부 파일을 모두 지웠는지 확인하지 못했습니다/);
    assert.equal(state.rows.length, 2);
    const fresh = fixture();
    assert.ok(await action(fresh.api));
    assert.equal(fresh.state.rows.length, 0);
    assert.equal(fresh.state.objects.size, 0);
  });
}
