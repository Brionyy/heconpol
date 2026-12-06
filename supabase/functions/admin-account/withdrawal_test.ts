// 계정과 파일을 메모리에 둔 채 실제 withdraw_done 처리 순서를 확인한다.
Deno.env.set('SUPABASE_URL', 'https://storage.invalid');
Deno.env.set('SUPABASE_SECRET_KEY', 'fixture');
Deno.env.set('SITE_ORIGIN', 'https://site.invalid');
const { handle } = await import('./index.ts');
const target = '00000000-0000-4000-8000-000000000001';
const admin = '00000000-0000-4000-8000-000000000002';
const token = 'x.' + btoa(JSON.stringify({ sub: admin, aal: 'aal2' })) + '.x';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
function check(ok: boolean, label: string) { if (!ok) throw Error(label); }

function fixture() {
  const files: Record<string, Set<string>> = {
    gallery: new Set([`${target}/a.jpg`, `${admin}/unrelated.jpg`]),
    files: new Set([`${target}/d/archive.pdf`]),
    'profile-photos': new Set(Array.from({ length: 101 }, (_, i) => `${target}/photo-${i}.jpg`)),
  };
  const state = { failList: false, failDelete: false, deleted: 0, accountsRemoved: 0 };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin !== 'https://storage.invalid') throw Error('외부 요청');
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const path = url.pathname;
    if (path === '/auth/v1/user') return json({ id: admin });
    if (path === '/rest/v1/rpc/my_profile') return json([{ role: 'admin', status: 'active', display_name: '시험관리자' }]);
    if (path === '/rest/v1/rpc/admin_remove_user') {
      check(body.target === target && body.keep_name, '지정한 계정만 처리');
      if (Object.values(files).some(bucket => [...bucket].some(n => n.startsWith(target + '/')))) return json({ message: '파일 남음' }, 400);
      state.accountsRemoved++;
      return json(null);
    }
    const bucket = path.split('/').at(-1)!;
    if (path.startsWith('/storage/v1/object/list/')) {
      if (bucket === 'profile-photos' && state.failList) return json({}, 503);
      const prefix = body.prefix.replace(/\/$/, '') + '/';
      const children = new Map<string, string | null>();
      for (const name of files[bucket]) {
        if (!name.startsWith(prefix)) continue;
        const parts = name.slice(prefix.length).split('/');
        children.set(parts[0], parts.length === 1 ? 'file-id' : null);
      }
      const offset = body.offset || 0;
      return json([...children.keys()].sort().slice(offset, offset + body.limit).map(name => ({ name, id: children.get(name) })));
    }
    if (path.startsWith('/storage/v1/object/') && init?.method === 'DELETE') {
      if (bucket === 'files' && state.failDelete) return json({}, 503);
      for (const name of body.prefixes) {
        check(name.startsWith(target + '/'), '다른 회원 파일에 접근');
        check(files[bucket].delete(name), '계정이 올린 실물 파일만 지움');
        state.deleted++;
      }
      return json([]);
    }
    throw Error('예상 밖의 시험 경로');
  };
  return { files, state, fetch };
}

async function run(f: ReturnType<typeof fixture>) {
  const savedFetch = globalThis.fetch;
  globalThis.fetch = f.fetch;
  try {
    return await handle(new Request('https://storage.invalid/functions/v1/admin-account', {
      method: 'POST', headers: { origin: 'https://site.invalid', authorization: 'Bearer ' + token },
      body: JSON.stringify({ action: 'withdraw_done', user_id: target }),
    }));
  } finally { globalThis.fetch = savedFetch; }
}

Deno.test('탈퇴 시 신청 사진 101개와 중첩 폴더를 모두 정리하고 다른 회원 파일을 유지한다', async () => {
  const f = fixture();
  check((await run(f)).ok, '탈퇴 완료');
  check(f.state.deleted === 103 && f.state.accountsRemoved === 1, '파일 정리 후 계정 처리');
  check(f.files.gallery.has(admin + '/unrelated.jpg'), '다른 회원 파일 보존');
});

Deno.test('세 번째 칸의 목록을 읽지 못하면 파일도 계정도 지우지 않는다', async () => {
  const f = fixture();
  f.state.failList = true;
  check(!(await run(f)).ok && f.state.deleted === 0 && f.state.accountsRemoved === 0, '목록 오류');
});

Deno.test('파일 삭제 중 장애가 나면 계정을 보존하고 재시도에서 남은 파일을 정리한다', async () => {
  const f = fixture();
  f.state.failDelete = true;
  const interrupted = await run(f);
  check(!interrupted.ok && (await interrupted.json()).error.includes('다시 처리'), '재시도 안내');
  check(f.state.deleted === 1 && f.state.accountsRemoved === 0, '중단 시 계정 보존');
  f.state.failDelete = false;
  check((await run(f)).ok && f.state.deleted === 103 && f.state.accountsRemoved === 1, '재시도 완료');
});
