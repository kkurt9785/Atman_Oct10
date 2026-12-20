import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pickAttendanceRealtimeLog } from '../../../admin-web/lib/attendance-realtime';

// 사업장 관리자에게 근무자 출퇴근 위·경도를 주지 않는다(2026-12-20 QA E-03, H8 ①, 승-06).
// 처리방침·데이터 보안 답은 '사업장에는 거리만'·'공유 아니요'다. 출퇴근 판정(거리 계산)은 그대로여야 한다.
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const MIGRATION = 'supabase/migrations/20261221130000_attendance_coordinates_hidden_from_admin.sql';
const HIDDEN: Record<string, string[]> = {
  attendance_auth_logs: ['latitude', 'longitude'],
  staff_attendances: ['check_in_location', 'check_out_location'],
  shift_attendances: ['check_in_location', 'check_out_location'],
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '.next' || name === '__tests__') return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe('관리자 실시간 근태 알림 — 좌표를 들고 있지 않는다', () => {
  it('받은 행에서 알림 문구에 쓰는 열만 남기고 위·경도는 버린다', () => {
    const log = pickAttendanceRealtimeLog({
      id: 'log-1', action: 'check_in', result: 'FAIL', staff_id: 'staff-1', application_id: null,
      failure_reason: 'OUT_OF_RANGE', latitude: 37.2636, longitude: 127.0286, distance_meters: 412,
    });
    expect(log).toEqual({ action: 'check_in', result: 'FAIL', staff_id: 'staff-1', application_id: null, failure_reason: 'OUT_OF_RANGE' });
    expect(Object.keys(log)).not.toContain('latitude');
    expect(Object.keys(log)).not.toContain('longitude');
  });

  it('화면 코드는 받은 행을 그대로 쓰지 않고 고르는 함수를 거친다', () => {
    const screen = read('apps/admin-web/app/timesheet/AttendanceRealtime.tsx');
    expect(screen).toContain('pickAttendanceRealtimeLog(raw)');
    expect(screen).not.toMatch(/raw as /);
  });
});

describe('좌표 열 권한 회수 마이그레이션', () => {
  const sql = read(MIGRATION);

  it('세 표의 좌표 열만 빼고 로그인 사용자에게 열 단위 SELECT 를 다시 준다', () => {
    for (const [table, columns] of Object.entries(HIDDEN)) {
      expect(sql).toContain(`('${table}',`);
      for (const column of columns) expect(sql).toContain(`'${column}'`);
    }
    expect(sql).toMatch(/REVOKE SELECT ON public\.%I FROM anon, authenticated/);
    expect(sql).toMatch(/attname <> ALL\(v_target\.hidden_columns\)/);
    expect(sql).toMatch(/GRANT SELECT \(%s\) ON public\.%I TO authenticated/);
    expect(sql).not.toMatch(/GRANT SELECT ON public\./);
  });

  it('좌표를 쓰는 출퇴근 함수는 모두 SECURITY DEFINER 라 판정(거리 계산·저장)이 그대로 돈다', () => {
    // 같은 함수가 여러 파일에 다시 정의돼 있으므로 마지막 정의만 본다
    const latest = new Map<string, { file: string; head: string; body: string }>();
    const files = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const text = read(`supabase/migrations/${file}`);
      for (const m of text.matchAll(/CREATE (?:OR REPLACE )?FUNCTION\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\$(\w*)\$([\s\S]*?)\$\3\$/gi)) {
        latest.set(m[1], { file, head: m[2], body: m[4] });
      }
    }
    const writers = [...latest.entries()].filter(([, def]) =>
      /attendance_auth_logs[\s\S]*latitude|check_in_location|check_out_location/.test(def.body) && /INSERT|UPDATE/i.test(def.body));
    expect(writers.length).toBeGreaterThan(3);
    const invoker = writers.filter(([, def]) => !/SECURITY DEFINER/i.test(def.head)).map(([name]) => name);
    // refresh_demo_showcase_day 는 cron(postgres)만 돌린다
    expect(invoker.filter((name) => name !== 'refresh_demo_showcase_day')).toEqual([]);
  });

  it('로그인 사용자 키로 세 표를 읽는 앱 코드는 좌표 열도 * 도 고르지 않는다(서비스 키 조회 1곳 제외)', () => {
    const offenders: string[] = [];
    for (const path of [...walk(join(root, 'apps/admin-web')), ...walk(join(root, 'apps/worker-web'))]) {
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(/from\('(attendance_auth_logs|staff_attendances|shift_attendances)'\)\s*\.select\('([^']*)'/g)) {
        const cols = m[2];
        const rel = path.slice(root.length);
        const usesHidden = HIDDEN[m[1]].some((column) => cols.includes(column));
        const star = /(^|,)\s*\*/.test(cols);
        if (usesHidden || (star && rel !== 'apps/admin-web/lib/db/clinic-workforce.ts')) offenders.push(`${rel}: ${m[1]} ${cols}`);
      }
    }
    expect(offenders).toEqual([]);
    expect(read('apps/admin-web/lib/db/clinic-workforce.ts')).toMatch(/const sb = adminClient\(\);[\s\S]{0,600}from\('staff_attendances'\)\.select\('\*'\)/);
  });
});

describe('근태 수정 이력 JSON 에도 좌표를 남기지 않는다(검증 v3·v4 반려 고침)', () => {
  const sql = read('supabase/migrations/20261221131000_attendance_change_log_coordinates_removed.sql');

  it('새 이력은 저장 직전에 트리거가 before_data·after_data 에서 좌표 키 두 개를 지운다', () => {
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE OF before_data, after_data ON public\.staff_attendance_change_logs\s+FOR EACH ROW EXECUTE FUNCTION public\.strip_attendance_change_log_coordinates\(\)/);
    expect(sql).toMatch(/NEW\.before_data := NEW\.before_data - ARRAY\['check_in_location','check_out_location'\]/);
    expect(sql).toMatch(/NEW\.after_data := NEW\.after_data - ARRAY\['check_in_location','check_out_location'\]/);
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS staff_attendance_change_logs_strip_coordinates/);
  });

  it('기존 이력도 좌표 키가 든 행만 한 번 고친다(다른 감사 정보는 그대로)', () => {
    expect(sql).toMatch(/UPDATE public\.staff_attendance_change_logs\s+SET before_data = /);
    expect(sql).toMatch(/before_data \?\| ARRAY\['check_in_location','check_out_location'\]/);
    expect(sql).toMatch(/after_data \?\| ARRAY\['check_in_location','check_out_location'\]/);
    expect(sql).not.toMatch(/DELETE FROM public\.staff_attendance_change_logs/);
  });

  it('이력에 근태 행 전체를 복사하는 함수가 있어(트리거가 필요한 까닭) 이력 표 전체에 트리거를 건다', () => {
    const latest = new Map<string, string>();
    const files = readdirSync(join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const text = read(`supabase/migrations/${file}`);
      for (const m of text.matchAll(/CREATE (?:OR REPLACE )?FUNCTION\s+(?:public\.)?(\w+)\s*\([\s\S]*?\$(\w*)\$([\s\S]*?)\$\2\$/gi)) {
        latest.set(m[1], m[3]);
      }
    }
    const copiers = [...latest.entries()]
      .filter(([, body]) => /INSERT INTO public\.staff_attendance_change_logs[\s\S]*to_jsonb\(/.test(body))
      .map(([name]) => name);
    expect(copiers).toEqual(expect.arrayContaining(['correct_staff_attendance', 'confirm_gig_attendance_terms']));
  });
});
