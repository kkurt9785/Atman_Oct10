import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { demoGigPreview } from '@/lib/gig-demo-preview';
import { buildGigArchive } from '@/lib/gig-archive';
import { returnSummary } from '@/lib/gig-return';

// 레포 맨 위 기준으로 읽는다(이 파일은 apps/worker-web/lib/__tests__).
const read = (file: string) => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261222001000_demo_showcase_always_ready.sql');
const revive = read('apps/admin-web/lib/demo/revive-showcase.ts');

// 2026-12-20 운영 시연 점검: ① 23시 뒤 간호 직군 공고 0건 ② 단기 관리자 선택 지급 대상 0명 ③ 초대 수락 전 답장·지급 기록 못 보여 줌
describe('시연이 시간과 상관없이 준비돼 있다', () => {
  it('내일·모레 시연 공고를 시연 병원에만 만들고, 날짜 열쇠로 여러 번 돌려도 늘지 않는다', () => {
    expect(migration).toContain("CROSS JOIN (VALUES (1), (2)) AS d(n)");
    expect(migration).toContain("format('DEMO-SHOWCASE-NEXT-%s-%s', lpad(t.rn::text, 4, '0'), to_char(v_today + d.n, 'YYYYMMDD'))");
    expect(migration).toContain('WHERE NOT EXISTS (SELECT 1 FROM public.shifts x WHERE x.facility_id = w.facility_id AND x.notes = w.notes)');
    // 대상은 시연 사업장뿐 — is_demo 와 DEMO-TARGET-* 를 둘 다 본다. 지난 공고 정리도 같다.
    expect(migration.match(/f\.is_demo/g)?.length).toBeGreaterThanOrEqual(3);
    expect(migration.match(/LIKE 'DEMO-TARGET-%'/g)?.length).toBe(2);
    expect(migration).toContain("CASE WHEN (t.rn + d.n) % 3 = 0 THEN 'na' ELSE 'rn' END");
    expect(migration).toContain("cron.schedule('demo-upcoming-open-shifts-hourly'");
  });

  it('지급 가능한 시연 근무자 2명은 시연 사업장·시연 근무자(로그인 없는 kakao_demo_*)만 쓴다', () => {
    expect(migration).toContain("business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo");
    expect(migration).toContain("w.is_demo AND w.deleted_at IS NULL AND w.auth_user_id IS NULL AND w.kakao_id LIKE 'kakao_demo_%'");
    // 시연용 가상 계좌는 verified·1원 인증 없음 — 방문자 계좌 지우기(패치 01)의 대상이 아니다
    expect(migration).toMatch(/'verified', now\(\), true\)/);
    expect(migration).not.toMatch(/one_won_sent_at\s*=\s*now/);
    // 고정 직원 id 가 시연 사업장 밖에 있으면 아무것도 하지 않는다
    expect(migration).toContain('WHERE s.id = ANY (v_staff) AND s.facility_id <> v_facility) THEN');
    expect(migration).toContain('WHERE public.facility_staff.facility_id = v_facility;');
  });

  it('지난 주말 한 쌍: 7요일 모두 같은 주의 토·일(일요일 먼저, 그 전날 토요일), 계좌 전달은 마지막 근무 뒤', () => {
    expect(migration).toContain("v_sun := v_today - extract(isodow FROM v_today)::integer;");
    expect(migration).toContain('v_sat := v_sun - 1;');
    expect(migration).toContain("(v_sun + time '19:30') AT TIME ZONE 'Asia/Seoul'");
    // SQL 산식을 그대로 옮긴다: isodow 월 1 … 일 7
    const day = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const isodow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;
    const weekend = (today: string) => { const sun = day(today, -isodow(today)); return { sat: day(sun, -1), sun }; };
    const cases: Array<[string, string, string]> = [
      ['2026-12-14', '2026-12-12', '2026-12-13'], // 월
      ['2026-12-15', '2026-12-12', '2026-12-13'], // 화
      ['2026-12-16', '2026-12-12', '2026-12-13'], // 수
      ['2026-12-17', '2026-12-12', '2026-12-13'], // 목
      ['2026-12-18', '2026-12-12', '2026-12-13'], // 금
      ['2026-12-19', '2026-12-12', '2026-12-13'], // 토 — 오늘 토요일은 아직 끝나지 않은 주말
      ['2026-12-20', '2026-12-12', '2026-12-13'], // 일 — 반려 사례(앞 산식: 토 12/19·일 12/13)
      ['2026-12-21', '2026-12-19', '2026-12-20'], // 다음 월
      ['2027-01-01', '2026-12-26', '2026-12-27'], // 해 넘김(금)
    ];
    for (const [today, sat, sun] of cases) {
      const got = weekend(today);
      expect(got, today).toEqual({ sat, sun });
      expect(isodow(got.sat)).toBe(6);
      expect(isodow(got.sun)).toBe(7);
      expect(got.sun < today).toBe(true);
      // 계좌 전달(일요일 19:30)은 마지막 퇴근(일요일 19:03)보다 뒤, 오늘보다 앞
      expect(`${got.sun}T19:30` > `${got.sun}T19:03`).toBe(true);
      expect(`${got.sun}T19:30` < `${today}T00:00`).toBe(true);
    }
  });

  it('되살리기가 정리 뒤에 두 함수를 부른다(정리·청소가 먼저 지우므로 순서가 중요)', () => {
    const cleanup = revive.indexOf("rpc/cleanup_gig_demo_facility");
    const payable = revive.indexOf("rpc/seed_gig_demo_payable_examples");
    const purge = revive.indexOf("notes=like.DEMO-SHOWCASE-*");
    const upcoming = revive.indexOf("rpc/ensure_demo_upcoming_open_shifts");
    expect(cleanup).toBeGreaterThan(0);
    expect(payable).toBeGreaterThan(cleanup);
    expect(upcoming).toBeGreaterThan(purge);
  });

  it('근무자 초대 시연 입구의 정리 뒤에도 지급 예시 2명이 남는다: 정리 함수가 끝에서 다시 만든다(DEMOFIXb-v2 반려)', () => {
    const start = migration.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_gig_demo_facility(p_keep_staff uuid, p_keep_invite uuid)');
    expect(start).toBeGreaterThan(0);
    const body = migration.slice(start, migration.indexOf('$$;', start));
    // 20261112120000 정의를 통째로 옮겼다 — 직원 정리 뒤 근무 건·대화를 다시 넣고, 맨 끝에 지급 예시
    const staffDelete = body.indexOf('DELETE FROM public.facility_staff WHERE facility_id = v_facility AND id <> p_keep_staff;');
    const projects = body.indexOf('PERFORM public.seed_gig_demo_projects();');
    const workroom = body.indexOf('PERFORM public.seed_demo_workroom(v_facility);');
    const payable = body.indexOf('PERFORM public.seed_gig_demo_payable_examples();');
    expect(staffDelete).toBeGreaterThan(0);
    expect(projects).toBeGreaterThan(staffDelete);
    expect(workroom).toBeGreaterThan(projects);
    expect(payable).toBeGreaterThan(workroom);
    // 지급 예시가 실패해도 시연 입구(503)는 막지 않는다
    expect(body).toContain("RAISE WARNING 'seed_gig_demo_payable_examples skipped: %', SQLERRM;");
    // 지금 정의에 이 본문에 없는 줄이 있으면 덮어쓰지 않고 멈춘다
    expect(migration).toContain("regexp_split_to_table(o.prosrc, E'\\n')");
    expect(migration.indexOf('$check$')).toBeGreaterThan(start);
  });

  it('지급 예시 완전 초기화: 고정 2명의 정정 기록→지급→근태→계좌 전달을 시연 사업장 id·고정 직원 id 둘 다로 지운다(DEMOc-v1·v2 반려)', () => {
    const start = migration.indexOf('CREATE OR REPLACE FUNCTION public.clear_gig_demo_payable_examples()');
    expect(start).toBeGreaterThan(0);
    const body = migration.slice(start, migration.indexOf('$$;', start));
    // 인자를 받지 않는다 — 실제 사업장을 가리킬 길이 없다. 사업장은 시연 표시(is_demo)까지 본다
    expect(body).toContain("WHERE f.business_registration_number = 'DEMO-GIGWORKER-2026' AND f.is_demo = true");
    expect(body).toContain("ARRAY['20261222-0000-4000-8000-0000000000c1', '20261222-0000-4000-8000-0000000000c2']::uuid[]");
    const deletes = [...body.matchAll(/DELETE FROM public\.(\w+)[\s\S]*?;/g)];
    expect(deletes.map(d => d[1])).toEqual(['staff_attendance_change_logs', 'gig_payouts', 'staff_attendances', 'gig_bank_account_shares']);
    for (const [stmt] of deletes) {
      expect(stmt, stmt).toMatch(/facility_id = v_facility/);
      expect(stmt, stmt).toMatch(/staff_id = ANY \(v_staff\)/);
    }
    // 권한: 서비스 역할만
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.clear_gig_demo_payable_examples() FROM PUBLIC, anon, authenticated;');
    // 지급 예시 함수는 만들기 전에 전부 지운다 — 지급 기록이 있어도 -1 로 멈추지 않는다
    const seed = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.seed_gig_demo_payable_examples()'));
    const seedBody = seed.slice(0, seed.indexOf('$$;'));
    expect(seedBody).not.toContain('RETURN -1');
    expect(seedBody.indexOf('PERFORM public.clear_gig_demo_payable_examples();')).toBeGreaterThan(0);
    expect(seedBody.indexOf('PERFORM public.clear_gig_demo_payable_examples();')).toBeLessThan(seedBody.indexOf('INSERT INTO public.facility_staff'));
    // 정리 함수는 직원 삭제 앞에서 초기화한다(정정 기록이 삭제를 막지 않게)
    const cleanup = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.cleanup_gig_demo_facility('));
    const clear = cleanup.indexOf('PERFORM public.clear_gig_demo_payable_examples();');
    expect(clear).toBeGreaterThan(0);
    expect(clear).toBeLessThan(cleanup.indexOf('DELETE FROM public.facility_staff WHERE facility_id = v_facility AND id <> p_keep_staff;'));
  });

  it('초대 근무 시연 예시: 다음 하루 근무 답장 1건과 사업장 2곳의 지급 기록', () => {
    const { reply, sites, entries } = demoGigPreview('2026-12-20');
    expect(reply.date).toBe('2026-12-26');
    expect(returnSummary(reply).when).toBe('2026-12-26 (토) · 11:00–19:00');
    const { rows, owners, regulars } = buildGigArchive(sites, entries);
    expect(rows).toHaveLength(3);
    expect(owners.size).toBe(2);
    // 예시는 대화 링크(실제 사업장 id)를 만들지 않는다
    expect(regulars).toHaveLength(0);
    expect(sites.every(site => site.facilityId === null && site.name.startsWith('잇닿 '))).toBe(true);
    expect(rows.every(row => row.statement.status === 'paid' && row.statement.netAmount === row.statement.amount)).toBe(true);
  });

  it('예시 날짜는 오늘 기준으로 굴러간다(지난 지급은 과거, 하루 근무는 미래)', () => {
    const today = '2027-03-01';
    const { reply, entries } = demoGigPreview(today);
    expect(reply.date > today).toBe(true);
    expect(entries.every(entry => (entry.statement.payAt ?? '') < today)).toBe(true);
  });
});
