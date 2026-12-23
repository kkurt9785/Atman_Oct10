// 고리 3차 ②·⑤ — 관리자 홈 카드 두 개의 '언제 보이나·누구를 세나'(표시 전용, 저장·계산은 그대로).
// 금액 비교는 기존 함수(belowMinimumHourlyWage)만 쓴다. 날짜는 모두 KST 'YYYY-MM-DD' 문자열로 받는다(lib/date todayKST).
// 최저임금 표는 빌드 범위 안 사본 하나 — lib/pay.ts 가 다시 내보내는 것을 쓴다(U-W19 import 목록 시험)
import { belowMinimumHourlyWage } from './pay';
import type { MissingCheckout } from './missing-checkouts';

// ② 2027 최저임금 미리 점검: 12월 23일~1월 31일만 보인다(결정 카드 기준, 2월 1일부터 자동으로 숨김).
export const NEXT_WAGE_YEAR_START = '2027-01-01';
const WAGE_NOTICE_FROM = '2026-12-23';
const WAGE_NOTICE_UNTIL = '2027-01-31';

export function wageNoticePhase(today: string): 'before' | 'after' | null {
  if (today < WAGE_NOTICE_FROM || today > WAGE_NOTICE_UNTIL) return null;
  return today < NEXT_WAGE_YEAR_START ? 'before' : 'after';
}

type WageStaff = {
  id: string; name: string; status: string; workerKind: string;
  payBasis: string | null; payRate: number | null; contractEnd: string | null;
};
export type WageCheckRow = { id: string; name: string; workerKind: string; rate: number; minimum: number };

// 시급제이고, 1월 1일 뒤에도 계약이 이어지고(종료일 없음 포함), 저장된 시급이 2027 기준보다 낮은 직원.
// 월급·일급은 앱이 시급으로 환산하지 않는다(수습 감액도 판단하지 않음). 급여 열람 권한이 없으면 payRate 가 비어 0명이다.
export function staffBelowNextMinimum(staff: WageStaff[]): WageCheckRow[] {
  const rows: WageCheckRow[] = [];
  for (const s of staff) {
    if (s.status === 'ended' || s.payBasis !== 'hourly' || s.payRate == null) continue;
    if (s.contractEnd && s.contractEnd < NEXT_WAGE_YEAR_START) continue;
    const minimum = belowMinimumHourlyWage(s.payRate, NEXT_WAGE_YEAR_START);
    if (minimum !== null) rows.push({ id: s.id, name: s.name, workerKind: s.workerKind, rate: s.payRate, minimum });
  }
  return rows;
}

// 직원은 급여 기준·이력 화면으로, 단기 근무자는 직원 목록의 그 사람 카드로 연다(기존 화면 그대로).
export function wageCheckHref(row: Pick<WageCheckRow, 'id' | 'workerKind'>): string {
  return row.workerKind === 'gig' ? `/staff#staff-${row.id}` : `/staff?pay_staff=${row.id}#staff-pay`;
}

// ⑤ 월초 '정리할 일': 매달 1~7일(KST)만(결정 카드 기준).
// 숫자는 '지난달 것'만 정확히 세지 못한다(연차 대기는 전체, 퇴근 누락은 오래된 50건까지, 지급 대기는 이번 달 것도 섞임) — 그래서 제목·줄에 달을 박지 않는다.
export function isMonthStartWindow(today: string): boolean {
  const day = Number(today.slice(8, 10));
  return day >= 1 && day <= MONTH_START_LAST_DAY;
}

export function previousMonth(today: string): string {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7));
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

export const MONTH_START_LAST_DAY = 7;
export const MISSING_CHECKOUT_CAP = 50; // lib/db/missing-checkouts 가 오래된 순으로 50건까지만 준다

export type LastMonthLine = { key: 'missing' | 'leave' | 'pay'; label: string; count: number; countLabel: string; href: string };

// 0건인 줄은 빼고, 전부 0이면 빈 배열(카드 숨김). 기간 밖이면 빈 배열.
export function lastMonthLeftovers(input: {
  today: string;
  missingCheckouts: Pick<MissingCheckout, 'workDate'>[];
  pendingLeaveCount: number;
  pendingWageCount: number;
  pendingWageMonth: string | null;
  pendingWageTab: 'shift' | 'staff' | null;
  canViewPayroll: boolean;
}): LastMonthLine[] {
  if (!isMonthStartWindow(input.today)) return [];
  const month = previousMonth(input.today);
  // 이번 달 전(지난달까지)에 남은 퇴근 누락. 받은 목록이 50건 상한이면 '50건 이상'
  const missing = input.missingCheckouts.filter((row) => row.workDate.slice(0, 7) <= month).length;
  const missingCapped = input.missingCheckouts.length >= MISSING_CHECKOUT_CAP && missing >= MISSING_CHECKOUT_CAP;
  // 지급 대기는 지난달 이전부터 밀린 것이 있을 때만(이번 달에 새로 생긴 대기만 있으면 '지난달 남은 일'이 아니다)
  const wageFromLastMonth = input.canViewPayroll && input.pendingWageMonth !== null && input.pendingWageMonth <= month;
  const lines: Omit<LastMonthLine, 'countLabel'>[] = [
    { key: 'missing', label: '퇴근 기록 없는 근무', count: missing, href: '/timesheet#missing-checkout' },
    { key: 'leave', label: '승인 기다리는 연차·휴가', count: input.pendingLeaveCount, href: '/leave' },
    { key: 'pay', label: '지급 대기', count: wageFromLastMonth ? input.pendingWageCount : 0,
      href: `/payroll?month=${input.pendingWageMonth ?? month}${input.pendingWageTab ? `&tab=${input.pendingWageTab}` : ''}` },
  ];
  return lines.filter((line) => line.count > 0)
    .map((line) => ({ ...line, countLabel: line.key === 'missing' && missingCapped ? `${MISSING_CHECKOUT_CAP}건 이상` : `${line.count}건` }));
}
