import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 깎기 11(2026-12-23) — 처음 쓰는 요양병원 관리자·근무자의 첫날. 동작은 그대로, 표시·문구·펼침만.
const admin = (path: string) => readFileSync(new URL('../../../admin-web/' + path, import.meta.url), 'utf8');
const worker = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

describe('깎기 11 관리자 첫날', () => {
  const home = admin('app/page.tsx');

  it('직원 0명·처리할 일 0건이면 처리할 일 묶음을 그리지 않는다(시작 안내가 위로)', () => {
    expect(home).toContain('const firstDayEmpty = clinicStaff.length === 0 && todoTotal === 0 && missingCheckouts.total === 0 && leftovers.length === 0;');
    expect(home).toContain('{!firstDayEmpty && <section className="mt-4" data-credential-check={credentialCheckCount}>');
    expect(home).toContain('{firstDayEmpty && <div hidden data-credential-check={credentialCheckCount} />}');
    // 근무자 모집은 확인 전에도 주소 그대로(/shifts/new 가 확인 전 안내를 보여 준다)
    expect(home.match(/<Link href="\/shifts\/new"/g)?.length).toBe(2);
    // 셈에 홈 줄의 모든 숫자가 들어간다
    for (const term of ['coverToApprove', 'pendingCount', 'pendingLeaveCount', 'attendanceReviewCount', 'credentialCheckCount', 'ops.pendingWageCount']) {
      expect(home.slice(home.indexOf('const todoTotal'), home.indexOf('const firstDayEmpty'))).toContain(term);
    }
  });

  it('셀프 등록 확인 전: 근무자 모집은 흐리게 \'확인 끝나면 열려요\', 함께한 근무자 입구는 숨김, 흐름 띠는 직원용', () => {
    expect(home).toContain("const awaitingApproval = shop.approvedAt === null && shop.registrationSource.startsWith('self_');");
    expect(home).toContain('확인 끝나면 열려요');
    expect(home).toContain("{!awaitingApproval && <Link href=\"/workforce\"");
    expect(home).toContain("variant={staffFirst||awaitingApproval?'staff':'recruit'}");
    // 확인 전 노란 띠 조건과 같다
    expect(home).toContain("shop.approvedAt === null && shop.registrationSource.startsWith('self_') && (");
  });

  it('사업장 등록: 요양병원을 먼저 부르고, 초대 코드가 없으면 기존 등록 요청 시트로', () => {
    const claim = admin('app/setup/claim-facility/page.tsx');
    expect(claim).toContain("'요양병원·병의원·약국으로 시작'");
    expect(claim).toContain('placeholder="요양병원·병의원·약국 이름 검색"');
    // 연결 요청은 이름·주소만 채우고 메모는 채우지 않는다(일반 등록 요청과 같은 양식이라 값이 남지 않게)
    expect(claim).toContain("name:selected?.name??current.name,address:selected?.address??''}));");
    expect(claim).toContain('data-claim-no-code');
    expect(claim).toContain('초대 코드가 없어요 → 연결 요청하기');
    // 다른 사업장 주소가 남지 않게 — 선택한 사업장 주소가 없으면 비운다
    // 새 저장 경로 없이 이미 있는 시트를 연다
    expect(claim.match(/setShowRequest\(true\)/g)?.length).toBe(2);
    expect(claim.slice(claim.indexOf("data-claim-no-code"), claim.indexOf("연결 요청하기"))).toContain("setShowRequest(true)");
  });
});

describe('깎기 11 근무자 첫날', () => {
  it('직원 연결만 있고 확정 공고 근무가 없으면 계좌 칸을 한 줄로 접는다(저장·조건 그대로)', () => {
    const bank = worker('components/worker/HomeBankCard.tsx');
    expect(bank).toContain('if (staffLinked && !hasConfirmedShift) return <details data-home-bank-staff aria-label="급여 받을 계좌" className=');
    // 기본은 접힘(open 없음)
    expect(bank.slice(bank.indexOf('<details data-home-bank-staff'), bank.indexOf('<summary', bank.indexOf('<details data-home-bank-staff')))).not.toContain('open');
    // 확정 근무 조회가 실패하면 접지 않는다
    expect(bank).toContain('setHasConfirmedShift(Boolean(confirmedError) || (confirmed?.length ?? 0) > 0);');
    expect(bank).toContain('setNeeded(!bank && ((confirmed?.length ?? 0) > 0 || staffLinked));');
    expect(bank).toContain("supabase.rpc('upsert_my_bank_account', {");
    expect(bank).not.toMatch(/매칭|추천/);
  });
  it('첫 출근: 안내 카드는 [출근하기] 아래(375×667 첫 화면에서 버튼이 잘리지 않게), 보이는 조건은 그대로', () => {
    const wp = worker('app/workplace/page.tsx');
    const guide = wp.indexOf('id="worker-attendance"');
    const button = wp.indexOf('<TouchToCheckButton key={staff.id');
    expect(button).toBeGreaterThan(0);
    expect(guide).toBeGreaterThan(button);
    expect(wp).toContain("{!currentAttendance?.check_in_at&&['gps','gps_or_qr'].includes(staffAttendanceMode)&&<BetaGuide id=\"worker-attendance\"");
    expect(wp).toContain("'위 [출근하기]를 테두리가 다 찰 때까지 1초 꾹 눌러요.'");
  });
  it('가입 직군: 요양보호사를 간호조무사 바로 아래로(순서만), 활동 지역은 선택이라고 적는다', () => {
    const role = worker('components/onboarding/RoleSelect.tsx');
    const order = ['rn', 'na', 'care_worker', 'pharmacist', 'pharmacy_staff', 'dental_hygienist', 'other'].map((id) => role.indexOf(`id: '${id}'`));
    expect(order.every((at) => at > 0)).toBe(true);
    for (const id of ['rn', 'na', 'care_worker']) expect(role.split(`id: '${id}'`).length).toBe(2);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(worker('components/onboarding/BasicInfo.tsx')).toContain('· 공고 알림을 받을 곳 · 선택</span>');
  });
});
