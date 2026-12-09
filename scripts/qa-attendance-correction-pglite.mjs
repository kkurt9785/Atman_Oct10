// Isolated database execution. Never reads environment files or connects to production.
// 근태 기록 수정(correct_staff_attendance · set_attendance_period_state) DB 시험 — supabase/tests/attendance_correction_transaction.sql 을
// PGlite(메모리 Postgres)에서 그대로 돌린다. 표시(-- APPLY_MIGRATION) 자리에 아래 마이그레이션을 차례로 넣는다.
// 실행: node scripts/qa-attendance-correction-pglite.mjs [@electric-sql/pglite 모듈 경로]
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.argv[2] ?? '@electric-sql/pglite');
const root = new URL('../', import.meta.url).pathname;
const read = (name) => readFileSync(root + name, 'utf8');
const MIGRATIONS = [
  'supabase/migrations/20261014220000_atomic_attendance_corrections.sql',
  'supabase/migrations/20261209100000_attendance_correction_overnight_check_in.sql', // 밤샘·자정 근무 출근 날짜 검사 완화
  'supabase/migrations/20261209120000_attendance_correction_reason_optional.sql', // 수정 사유 선택(비우면 '사유 없이 수정')
];
// 넷째 인자로 'old' 를 주면 12/09 마이그레이션들 없이 돌린다 — 새 시험이 옛 함수에서 실제로 실패하는지 볼 때
const applied = process.argv[3] === 'old' ? MIGRATIONS.slice(0, 1) : MIGRATIONS;
const test = read('supabase/tests/attendance_correction_transaction.sql');
if (!test.includes('-- APPLY_MIGRATION')) throw new Error('APPLY_MIGRATION 표시를 찾지 못했어요.');
const db = new PGlite();
await db.exec(`
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
GRANT USAGE ON SCHEMA auth TO anon, authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
`);
try {
  // 바꿀 글을 함수로 넘긴다 — 문자열로 넘기면 replace 가 SQL 의 $$ 를 $ 하나로 줄인다
  const results = await db.exec(test.replace('-- APPLY_MIGRATION', () => applied.map(read).join('\n')));
  const pass = results.map((r) => r.rows?.[0]?.result).filter((v) => typeof v === 'string' && v.startsWith('PASS')).at(-1);
  if (!pass) throw new Error('PASS 줄이 나오지 않았어요.');
  console.log(pass, `(마이그레이션 ${applied.length}개)`);
} catch (error) {
  console.error('FAIL', String(error?.message ?? error).split('\n')[0]);
  process.exitCode = 1;
}
