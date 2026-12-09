// Isolated database execution. Never reads environment files or connects to production.
// 지원할 때 자격 확인 상태 DB 시험 — supabase/tests/application_prior_credential.sql 을 PGlite(메모리 Postgres)에서 돌린다.
// 표시(-- APPLY_MIGRATION) 자리에 아래 마이그레이션을 넣는다. 레포에는 pglite 가 없어 모듈 경로를 인자로 준다.
// 실행: node scripts/qa-application-credential-pglite.mjs <@electric-sql/pglite 의 dist/index.js 경로>
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.argv[2] ?? '@electric-sql/pglite');
const root = new URL('../', import.meta.url).pathname;
const read = (name) => readFileSync(root + name, 'utf8');
const MIGRATION = 'supabase/migrations/20261209110000_application_prior_facility_credential.sql';
const test = read('supabase/tests/application_prior_credential.sql');
if (!test.includes('-- APPLY_MIGRATION')) throw new Error('APPLY_MIGRATION 표시를 찾지 못했어요.');
const db = new PGlite();
try {
  // 바꿀 글을 함수로 넘긴다 — 문자열로 넘기면 replace 가 SQL 의 $$ 를 $ 하나로 줄인다
  const results = await db.exec(test.replace('-- APPLY_MIGRATION', () => read(MIGRATION)));
  const pass = results.map((r) => r.rows?.[0]?.result).filter((v) => typeof v === 'string' && v.startsWith('PASS')).at(-1);
  if (!pass) throw new Error('PASS 줄이 나오지 않았어요.');
  console.log(pass);
} catch (error) {
  console.error('FAIL', String(error?.message ?? error).split('\n')[0]);
  process.exitCode = 1;
} finally {
  await db.close();
}
