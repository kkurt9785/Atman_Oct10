// 입사일(contract_start)이 빈 상시 직원의 '급여 시작일' — 등록일(KST 날짜)로 본다.
// 입사일을 비우고 오늘 등록한 직원이 지난달·지지난달 급여에 월급 전액으로 잡혔다(2026-12-04 관리자 검증 #3).
// 일할계산·연차 기준에는 쓰지 않는다(그건 사업장이 넣은 입사일만). 등록일도 모르면 null = 제한 없음(예전과 같음).
import { todayKST } from './date';

export function effectiveStaffStart(contractStart: string | null | undefined, createdAt: string | null | undefined): string | null {
  if (contractStart) return contractStart;
  const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  return Number.isFinite(createdMs) ? todayKST(new Date(createdMs)) : null;
}

/**
 * 이 직원을 그 달 급여 목록에 넣을지.
 * - 입사일이 있으면 입사일 기준(예전과 같음).
 * - 입사일이 비면 등록일 기준. 다만 그 달에 근태 기록이 있으면 넣는다(등록 전 달 기록을 뒤늦게 넣은 경우, 매일 다시 만드는 시연 직원).
 * - 저장된 지급 행이 있으면 호출하는 쪽에서 무조건 넣는다.
 */
export function staffInPayrollMonth(
  staff: { contract_start?: string | null; contract_end?: string | null; created_at?: string | null },
  periodMonth: string, endDate: string, hasRecordsInMonth: boolean,
): boolean {
  if (staff.contract_end && staff.contract_end < periodMonth) return false;
  if (staff.contract_start) return staff.contract_start <= endDate;
  const start = effectiveStaffStart(null, staff.created_at);
  return !start || start <= endDate || hasRecordsInMonth;
}
