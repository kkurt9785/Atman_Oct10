import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 로그인 안 한 사용자(anon)가 계좌 암호화 키 함수·정보 함수 5개를 부르고, RLS 가 꺼진 표 4개를
// 읽고 쓸 수 있었다(QA 12/20 B-01·B-06·B-09). 20261221020000 마이그레이션이 그 권한을 거둔다.
// DB 에서 실제로 확인하는 시험은 supabase/tests/anon_privilege_assertions.sql(로컬 DB 에서 실행).
// 이 파일은 ① 마이그레이션이 빠짐없이 거두는지 ② 앱이 이 함수·표를 직접 부르지 않는지(= 권한을
// 거둬도 화면 동작이 그대로인지)를 본다.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const migration = read('supabase/migrations/20261221020000_anon_privilege_revoke_rls.sql');
// 주석을 뺀 실행문만 본다.
const sql = migration
  .split('\n')
  .map((line) => line.replace(/--.*$/, ''))
  .join('\n')
  .replace(/\s+/g, ' ');

const INFO_FUNCTIONS = [
  'facility_notification_recipients(uuid)',
  'has_overlapping_accepted_shift(uuid, uuid)',
  'can_cover_shift(uuid, uuid)',
  'prior_facility_credential(uuid, uuid)',
  'recompute_facility_worker_pool(uuid, uuid)',
];
const TABLES = ['job_categories', 'worker_jobs', 'attendance_audit'];
const NAMES = [
  'bank_encryption_key',
  ...INFO_FUNCTIONS.map((f) => f.slice(0, f.indexOf('('))),
  ...TABLES,
  'demo_worker_location_slots',
];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name === '__tests__' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(path);
  }
  return out;
}

describe('anon 권한 회수·RLS (20261221020000)', () => {
  it('계좌 암호화 키 함수는 PUBLIC·anon·authenticated 모두에서 거둔다', () => {
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.bank_encryption_key() FROM PUBLIC, anon, authenticated;');
  });

  it('정보 함수 5개는 PUBLIC·anon 에서 거두고 authenticated 권한은 건드리지 않는다', () => {
    for (const fn of INFO_FUNCTIONS) {
      expect(sql, fn).toContain(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC, anon;`);
    }
    expect(sql).not.toMatch(/REVOKE [^;]*ON FUNCTION public\.(?!bank_encryption_key)[a-z_]+\([^)]*\) FROM [^;]*authenticated/);
  });

  it('RLS 꺼진 표 4개에 RLS 를 켜고 anon·authenticated 권한을 거둔다(시드 표는 있을 때만)', () => {
    for (const table of TABLES) {
      expect(sql, table).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql, table).toContain(`REVOKE ALL ON TABLE public.${table} FROM anon, authenticated;`);
    }
    expect(sql).toContain("IF to_regclass('public.demo_worker_location_slots') IS NOT NULL THEN");
    expect(sql).toContain("EXECUTE 'ALTER TABLE public.demo_worker_location_slots ENABLE ROW LEVEL SECURITY';");
    expect(sql).toContain("EXECUTE 'REVOKE ALL ON TABLE public.demo_worker_location_slots FROM anon, authenticated';");
  });

  it('권한을 새로 주거나 정책을 만들지 않는다(직접 접근 0)', () => {
    expect(sql).not.toMatch(/\bGRANT\b/i);
    expect(sql).not.toMatch(/\bCREATE POLICY\b/i);
    expect(sql).not.toMatch(/\bFORCE ROW LEVEL SECURITY\b/i);
  });

  it('두 앱 코드가 이 함수·표를 직접 부르지 않는다 — 거둬도 화면 동작이 그대로다', () => {
    const files = ['apps/worker-web', 'apps/admin-web', 'packages'].flatMap((dir) => sourceFiles(join(ROOT, dir)));
    expect(files.length).toBeGreaterThan(100);
    const hits: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const name of NAMES) {
        if (new RegExp(`['"\`]${name}['"\`]`).test(source)) hits.push(`${file.slice(ROOT.length)}: ${name}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
