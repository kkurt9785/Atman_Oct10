import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { displayBirthDate } from '../birth-date';
import { distanceKm, nearestArea, NEAR_AREA_LIMIT_KM } from '../signup-area';
import { WORKER_ROLE_LABEL } from '../roles';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const COORDS = { '수원 팔달구': { lat: 37.2636, lng: 127.0305 }, '수원 영통구': { lat: 37.2905, lng: 127.0574 }, '광주 광산구': { lat: 35.1795, lng: 126.8121 } };
const LABELS = Object.keys(COORDS);

// 깎기 8 — 근무자 앱(2026-12-22). 화면·문구만, 서버·RPC 모양은 그대로.
describe('③ 가입 생년월일은 한 형식(1990.01.01)', () => {
  it('저장값 YYYY-MM-DD 를 약관 화면과 같은 점 형식으로 보여 준다', () => {
    expect(displayBirthDate('1990-01-01')).toBe('1990.01.01');
    expect(displayBirthDate('')).toBe('');
  });
  it('가입 마지막 화면이 저장값을 그대로 찍지 않는다', () => {
    const basic = read('components/onboarding/BasicInfo.tsx');
    expect(basic).toContain('{displayBirthDate(birthDate)}');
    expect(basic).not.toMatch(/items-center mb-5">\{birthDate\}<\/div>/);
  });
});

describe('③ 활동 지역은 빈 칩으로 시작, 내 위치로 가장 가까운 서비스 지역 제안', () => {
  it('가장 가까운 서비스 지역을 고르고, 30km 밖이면 고르지 않는다', () => {
    expect(nearestArea({ lat: 37.29, lng: 127.06 }, LABELS, COORDS)).toBe('수원 영통구');
    expect(nearestArea({ lat: 35.18, lng: 126.81 }, LABELS, COORDS)).toBe('광주 광산구');
    expect(nearestArea({ lat: 35.1, lng: 129.04 }, LABELS, COORDS)).toBeNull(); // 부산
    expect(distanceKm(COORDS['수원 팔달구'], COORDS['광주 광산구'])).toBeGreaterThan(NEAR_AREA_LIMIT_KM);
  });
  it('처음엔 아무것도 고르지 않고, 고르지 않으면 지금처럼 기본 지역으로 가입한다(RPC 모양 그대로)', () => {
    const basic = read('components/onboarding/BasicInfo.tsx');
    expect(basic).toContain('useState<string | null>(null)');
    expect(basic).toContain("area: attendanceInvite ? null : area");
    const page = read('app/onboarding/page.tsx');
    expect(page).toContain('p_areas: attendanceInvite ? [] : [signupArea(info.area)]');
    expect(page).toMatch(/radius_km: DEFAULT_AREA\.radius_km, lat: at\.lat, lng: at\.lng \} : DEFAULT_AREA/);
  });
});

describe('④ 직군 표기는 한글 하나', () => {
  it('가입 직군 고르기도 lib/roles 와 같은 이름(약어 없음)', () => {
    const role = read('components/onboarding/RoleSelect.tsx');
    expect(role).not.toMatch(/title: '[^']*\((RN|NA)\)'/);
    expect(role).toContain(`title: '${WORKER_ROLE_LABEL.rn}'`);
    expect(role).toContain(`title: '${WORKER_ROLE_LABEL.na}'`);
  });
});

describe('⑤ 계속 쓰게 하는 고리', () => {
  it('근무 중·오늘 근무 카드에 공고에 저장된 세전 예상액을 보여 준다(새 계산 없음)', () => {
    const agenda = read('components/worker/WorkAgenda.tsx');
    expect(agenda).toContain('estimated_total_pay,facilities!facility_id(name)');
    expect(agenda).toContain('data-shift-pay="1"');
    expect(agenda).toContain("세전 예상 <b");
    expect(agenda).not.toMatch(/estimatedShiftPay|hourly_wage \*/);
  });
  it("홈 공고는 '내 조건 공고 · 날짜순', 이력으로 고른 카드는 없다", () => {
    const picks = read('components/worker/HomeShiftPicks.tsx');
    expect(picks).toContain('<h2 className="text-lg font-extrabold">내 조건 공고</h2>');
    expect(picks).toContain("'날짜순'");
    expect(picks).toContain('href="/settings/location"');
    expect(picks).not.toMatch(/>나에게 맞는|"나에게 맞는/);
    expect(picks).not.toContain('repeatSlot');
    expect(picks).toContain("compareShifts(a, b, 'date')");
  });
});
