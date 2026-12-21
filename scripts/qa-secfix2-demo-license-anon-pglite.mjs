// Isolated database execution. Never reads environment files or connects to production.
// 보안 검토 2차(SECFIX2, 12/21: SEC2 5·7번 · SEC 2번 · GAP 사소) 회귀 시험 — supabase/tests/secfix2_demo_license_anon_revoke_transaction.sql 을
// PGlite(메모리 Postgres)에서 돌린다. 표시(-- APPLY_MIGRATION) 자리에 새 마이그레이션을 두 번 넣는다(여러 번 돌려도 같은지).
// 실행: node scripts/qa-secfix2-demo-license-anon-pglite.mjs [@electric-sql/pglite 모듈 폴더] [old]
//   old 를 주면 마이그레이션 없이 돌린다 — 시험이 패치 전 DB 에서 실제로 실패하는지 볼 때.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const base = process.argv[2] ? pathToFileURL(process.argv[2].replace(/\/?$/, '/')).href : '@electric-sql/pglite/';
const { PGlite } = await import(process.argv[2] ? base + 'dist/index.js' : '@electric-sql/pglite');
const { pgcrypto } = await import(process.argv[2] ? base + 'dist/contrib/pgcrypto.js' : '@electric-sql/pglite/contrib/pgcrypto');
const root = new URL('../', import.meta.url).pathname;
const read = (name) => readFileSync(root + name, 'utf8');
const MIGRATION = 'supabase/migrations/20261223020000_demo_license_guard_anon_revoke_bank_log.sql';
const applied = process.argv[3] === 'old' ? '' : [read(MIGRATION), read(MIGRATION)].join('\n');
const test = read('supabase/tests/secfix2_demo_license_anon_revoke_transaction.sql');
if (!test.includes('-- APPLY_MIGRATION')) throw new Error('APPLY_MIGRATION 표시를 찾지 못했어요.');
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
`);
try {
  const results = await db.exec(test.replace('-- APPLY_MIGRATION', () => applied));
  const pass = results.map((r) => r.rows?.[0]?.result).filter((v) => typeof v === 'string' && v.startsWith('PASS')).at(-1);
  if (!pass) throw new Error('PASS 줄이 나오지 않았어요.');
  console.log(pass);
} catch (error) {
  console.error('FAIL', String(error?.message ?? error).split('\n')[0]);
  process.exitCode = 1;
}
