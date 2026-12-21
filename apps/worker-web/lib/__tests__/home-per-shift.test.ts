import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const home = read('app/home/page.tsx');
const picks = read('components/worker/HomeShiftPicks.tsx');
const pay = read('components/worker/HomePayCard.tsx');
const agenda = read('components/worker/WorkAgenda.tsx');
const shifts = read('app/shifts/page.tsx');
const card = read('components/shifts/ShiftCard.tsx');

// 바닥: 근무마다 근무자만 할 수 있는 것은 지원하기로 정함 1 · 출근 1(첫 번만 위치 권한 1) · 퇴근 1 · 입금 확인 1
// (scripts/review/floor-worker.json find·attend·pay). 2026-12-09 홈에서 끝나게 해 첫 근무 10 → 6, 두 번째 9 → 5.
describe('근무마다 드는 이동 — 홈에서 지원·출퇴근·입금 확인', () => {
  it('홈은 받을 돈 카드와 나에게 맞는 근무를 그리고, 홈에서 지원하면 일정도 다시 읽는다', () => {
    expect(home).toContain('<HomePayCard />');
    expect(home).toMatch(/<HomeShiftPicks onApplied=\{\(\) => setRevision\(/);
    expect(home).toContain('<WorkAgenda compact revision={String(revision)} />');
  });

  it('직원 홈의 직장 메뉴 다음에 근무 찾기와 대타 요청 바로가기가 있다', () => {
    const staff = home.split('{staffFirst === true &&')[1].split('{staffFirst === false &&')[0];
    expect(staff).toMatch(/내 직장 바로가기[\s\S]*다른 근무도 찾아보기[\s\S]*href="\/shifts"[\s\S]*href="\/cover"/);
    expect(staff).not.toContain('<details');
  });

  it('나에게 맞는 근무: 근무 찾기와 같은 목록·거름, 카드의 지원하기가 바로 지원 시트를 연다', () => {
    expect(picks).toContain("supabase.rpc('get_nearby_open_shifts_secure'");
    expect(picks).toContain("in('status', ['applied', 'accepted'])");
    expect(picks).toContain('!applied.has(shift.id) && !hasStarted(shift)');
    expect(picks).toContain('aria-label="나에게 맞는 근무"');
    expect(picks).toMatch(/<ShiftCard[^>]*onApply=\{\(\) => setSelected\(shift\)\}/);
    expect(picks).toContain('<ApplySheet shift={selected}');
    // 공표 정보(직업안정법 §25) 배지를 근무 찾기 카드와 똑같이 보여 준다
    expect(picks).toContain('loadPublicFlags(');
    expect(picks).toContain('flags={flags.get(shift.facility_id)}');
    // 아직 공고를 볼 수 없는 직군·읽기 실패는 예전 '근무 찾기 →' 카드
    expect(picks).toMatch(/state === 'fallback'[\s\S]*href="\/shifts"/);
  });

  it('공고 카드는 한 곳에서만 정의하고 근무 찾기 화면도 같은 카드를 쓴다', () => {
    expect(card).toContain('export function ShiftCard(');
    expect(shifts).toContain("import { ShiftCard } from '@/components/shifts/ShiftCard';");
    expect(shifts).not.toMatch(/function ShiftCard\(/);
  });

  it('오늘 확정된 공고 근무는 홈에서 바로 출근·퇴근, 직원 근무는 출퇴근 화면으로', () => {
    expect(agenda).toContain("compact && attendanceTarget && !attendanceTarget.id.startsWith('staff-')");
    expect(agenda).toContain('aria-label="오늘 출퇴근"');
    expect(agenda).toMatch(/<AttendanceActionButton key=\{`\$\{shiftTarget\.id\}-\$\{shiftAction\}`\} targetType="shift" targetId=\{shiftTarget\.id\} action=\{shiftAction\}/);
    expect(agenda).toContain("shiftTarget?.kind === 'active' ? 'check_out' : 'check_in'");
    // 기록 결과는 버튼이 바뀌거나 사라져도 한 줄 남는다
    expect(agenda).toMatch(/recorded && <p role="status"/);
  });

  it('받을 돈: 지급 완료 건은 홈에서 한 번에 입금 확인, 문의·확인 요청은 지급 현황으로', () => {
    expect(pay).toContain("supabase.rpc('update_wage_payment_status', { p_instruction_id: id, p_action: 'confirm'");
    expect(pay).toContain('입금 확인했어요');
    expect(pay).not.toContain('내 계좌 입금 확인');
    // 입금 확인 목록은 본인의 지급 완료(paid) 건만 읽는다(2026-12-21 2판 01 — 본인 worker_id 조건)
    expect(pay).toContain(".eq('worker_id', workerId).eq('status', 'paid')");
    expect(pay).toContain('href="/earnings"');
    expect(pay).toContain('aria-label="받을 돈"');
    // 받을 돈이 없으면 홈에 빈 카드를 세우지 않는다
    expect(pay).toContain('if (!awaitingCount && !upcomingCount && !confirmed && !error) return null;');
  });
});
