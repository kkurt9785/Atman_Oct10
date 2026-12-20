import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레포 맨 위 기준으로 읽는다(이 파일은 apps/worker-web/lib/__tests__).
const read = (file: string) => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');

// 12/20 시연 사업장 이름 바꾸기에서 workers.last_workplace 가 빠져, 약국 시연 지원자 카드에
// '수원 온누리약국'(실제 약국 체인 이름)이 남았다(QA 12/20 D-01). 20261221060000 마이그레이션이
// 시연 근무자의 그 열만 지어낸 이름으로 바꾼다. DB 에서 실제로 확인하는 시험은
// supabase/tests/demo_worker_last_workplace_assertions.sql(로컬 DB 에서 실행).
const FILE = '20261221060000_demo_worker_last_workplace_invented_names.sql';
const migration = read(`supabase/migrations/${FILE}`);
// 주석을 뺀 실행문만 본다.
const sql = migration
  .split('\n')
  .map((line) => line.replace(/--.*$/, ''))
  .join('\n');
const pairs = [...sql.matchAll(/\('([^']+)',\s*'([^']+)'\)/g)].map((m) => ({ oldName: m[1], newName: m[2] }));
const REAL_PHARMACY_NAMES = ['수원 온누리 데모약국', '수원 온누리약국', '온누리약국'];

describe('시연 근무자 최근 근무지 — 지어낸 이름만', () => {
  it('실제 약국 이름 세 가지를 모두 바꾸고, 새 이름은 전부 잇닿 으로 시작한다', () => {
    for (const name of REAL_PHARMACY_NAMES) expect(pairs.map((p) => p.oldName)).toContain(name);
    expect(pairs.length).toBeGreaterThanOrEqual(REAL_PHARMACY_NAMES.length);
    for (const p of pairs) {
      expect(p.newName.startsWith('잇닿 '), p.newName).toBe(true);
      expect(p.newName).not.toMatch(/온누리|W여성|수원요양/);
    }
  });

  it('약국 지원자의 최근 근무지는 지원하는 시연 약국(잇닿 약국)과 다른 이름이다', () => {
    for (const p of pairs.filter((x) => REAL_PHARMACY_NAMES.includes(x.oldName))) expect(p.newName).not.toBe('잇닿 약국');
  });

  it('병원 이름은 12/20 마이그레이션의 새 이름과 같다', () => {
    const byOld = Object.fromEntries(pairs.map((p) => [p.oldName, p.newName]));
    const dec20 = read('supabase/migrations/20261220100000_demo_facility_invented_names.sql');
    expect(byOld['W여성병원']).toBe('잇닿 여성병원');
    expect(byOld['수원요양병원']).toBe('잇닿 요양병원');
    expect(dec20).toContain("('DEMO-TARGET-0001', '잇닿 여성병원')");
    expect(dec20).toContain("('DEMO-TARGET-0026', '잇닿 요양병원')");
  });

  it('시연 근무자만, 목록과 정확히 같을 때만 바꾸고 확인 단계가 있다', () => {
    const select = sql.slice(sql.indexOf('SELECT w.id'), sql.indexOf('LOOP'));
    expect(select).toMatch(/JOIN\s+names\s+n\s+ON\s+btrim\(w\.last_workplace\)\s*=\s*n\.old_name/);
    expect(select).toMatch(/WHERE\s+w\.is_demo\b/);
    expect(sql).not.toMatch(/LIKE|~|replace\(/i);
    expect(sql).toMatch(/RAISE EXCEPTION/);
    // 다른 표는 건드리지 않는다.
    expect(new Set(sql.match(/UPDATE\s+public\.\w+/g))).toEqual(new Set(['UPDATE public.workers']));
    expect(sql).not.toMatch(/\b(DELETE|INSERT|DROP|ALTER|CREATE)\b/i);
  });

  it('이름을 바꿔도 심사 값(상태·승인 시각·반려 사유)은 그대로 둔다 — 자동 승인 트리거 대응', () => {
    // 20260729100000 의 트리거는 last_workplace 등이 바뀌면 다 찬 전산 직원 프로필을 승인으로 바꾼다.
    const trigger = read('supabase/migrations/20260729100000_pharmacy_pricing_and_staff_approval.sql');
    const cols = trigger.match(/BEFORE INSERT OR UPDATE OF ([\w,]+)/)![1].split(',');
    expect(cols).toContain('last_workplace');
    const review = ['verification_status', 'verified_at', 'rejection_reason'];
    const updates = [...sql.matchAll(/UPDATE public\.workers\s+SET([\s\S]*?)WHERE/g)].map((m) =>
      [...m[1].matchAll(/(\w+)\s*=/g)].map((x) => x[1]),
    );
    // ① 이름 바꾸기: last_workplace 한 열만 ② 되돌리기: 심사 세 열만(트리거 열 목록에 없어 트리거가 다시 돌지 않음)
    expect(updates).toEqual([['last_workplace'], review]);
    for (const c of review) expect(cols).not.toContain(c);
    // 바꾸기 전 값을 보관해 되돌리고, 끝에 같은지 다시 본다.
    const select = sql.slice(sql.indexOf('SELECT w.id'), sql.indexOf('LOOP'));
    for (const c of review) {
      expect(select).toContain(`w.${c}`);
      expect(sql).toContain(`${c} = r.${c}`);
      expect(sql).toMatch(new RegExp(`w\\.${c} IS DISTINCT FROM r\\.${c}`));
    }
  });

  it('DB 시험은 실제 마이그레이션 파일을 넣어 심사 대기·심사 중·반려 전산 직원을 확인한다', () => {
    const fixture = read('supabase/tests/demo_worker_last_workplace_assertions.sql');
    const runner = read('scripts/qa-demo-worker-last-workplace-sql.mjs');
    expect(runner).toContain(`supabase/migrations/${FILE}`);
    expect(fixture.match(/^-- APPLY_MIGRATION$/gm)).toHaveLength(2);
    for (const st of ['pending', 'reviewing', 'rejected']) expect(fixture).toContain(`verification_status = '${st}'`);
    expect(fixture).toMatch(/qa_d01_before/);
    expect(fixture).toMatch(/ROLLBACK;\s*$/);
  });

  it('이 마이그레이션 뒤에 오는 마이그레이션이 실제 약국 이름을 다시 넣지 않는다', () => {
    const files = readdirSync(new URL('../../../../supabase/migrations', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
    const later = files.slice(files.indexOf(FILE) + 1);
    for (const f of later) {
      const body = read(`supabase/migrations/${f}`);
      for (const name of REAL_PHARMACY_NAMES) expect(body.includes(name), `${f} 에 '${name}'`).toBe(false);
    }
  });
});
