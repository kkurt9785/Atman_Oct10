import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 레포 맨 위 기준으로 읽는다(이 파일은 apps/worker-web/lib/__tests__).
const read = (file: string) => readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');

// 공개 시연은 로그인 없이 열리고 스토어 심사자도 본다. 시연 사업장에 실제 병원·약국 이름을 쓰면
// 그 기관이 잇닿에 공고를 낸 것처럼 보인다(2026-12-20 까지 50곳이 실제 병원 이름이었다).
// 시연 사업장 이름은 전부 '잇닿 '으로 시작하고, 코드는 이름이 아니라 사업자번호·유형으로 사업장을 찾는다.
const migration = read('supabase/migrations/20261220100000_demo_facility_invented_names.sql');
const mapped = [...migration.matchAll(/^\s*\('(DEMO-TARGET-[0-9A-Z]+)', '([^']+)'\)[,;]$/gm)].map((m) => ({ brn: m[1], name: m[2] }));
const REAL_NAMES = ['W여성병원', '수원요양병원', '온누리약국', '성빈센트', '아주대학교병원', '백성병원'];

describe('시연 사업장 이름 — 지어낸 이름만', () => {
  it("마이그레이션이 시연 51곳(병원 50 + 약국)에 '잇닿 '으로 시작하는 서로 다른 이름을 준다", () => {
    expect(mapped).toHaveLength(51);
    expect(new Set(mapped.map((m) => m.brn)).size).toBe(51);
    expect(new Set(mapped.map((m) => m.name)).size).toBe(51);
    expect(mapped.every((m) => m.name.startsWith('잇닿 '))).toBe(true);
    expect(Object.fromEntries(mapped.map((m) => [m.brn, m.name]))).toMatchObject({
      'DEMO-TARGET-0001': '잇닿 여성병원',
      'DEMO-TARGET-0026': '잇닿 요양병원',
      'DEMO-TARGET-PHARMACY': '잇닿 약국',
    });
  });

  it('시연을 만들고 여는 코드에 실제 기관 이름이 없다', () => {
    const files = [
      'apps/admin-web/lib/demo/revive-showcase.ts',
      'apps/admin-web/app/api/set-facility/route.ts',
      'apps/admin-web/app/login/page.tsx',
      'apps/worker-web/app/page.tsx',
      'apps/worker-web/app/gig/demo/page.tsx',
    ];
    for (const file of files) {
      const source = read(file);
      for (const name of REAL_NAMES) expect(source.includes(name), `${file} 에 '${name}'`).toBe(false);
    }
  });

  it('매일 되살리기와 시연 로그인은 이름이 아니라 사업자번호·유형으로 병원 시연을 찾는다', () => {
    expect(read('apps/admin-web/lib/demo/revive-showcase.ts')).toContain("f.business_registration_number==='DEMO-TARGET-0001'");
    const route = read('apps/admin-web/app/api/set-facility/route.ts');
    expect(route).toContain('facility.is_demo===true&&!isGigworkerFacility(facility)');
    expect(route).not.toMatch(/facility\.name===['"]/);
  });

  it('관리자 로그인 화면의 시연 입구 이름이 마이그레이션의 새 이름과 같다', () => {
    const login = read('apps/admin-web/app/login/page.tsx');
    for (const name of ['잇닿 여성병원', '잇닿 약국', '잇닿 요양병원']) expect(login).toContain(`detail: '${name}'`);
  });

  it('로컬 시드의 시연 사업장 50곳도 같은 이름이다', () => {
    const seed = read('supabase/seed_demo_showcase.sql');
    const rows = [...seed.matchAll(/^\s*\((\d+), '[a-z_]+', '[^']+', '([^']+)', '(?:small_hospital|general_hospital|care_hospital|clinic)'/gm)];
    expect(rows).toHaveLength(50);
    for (const row of rows) {
      const brn = `DEMO-TARGET-${row[1].padStart(4, '0')}`;
      expect(row[2], brn).toBe(mapped.find((m) => m.brn === brn)?.name);
    }
    for (const name of REAL_NAMES) expect(seed.includes(name), `시드에 '${name}'`).toBe(false);
  });
});
