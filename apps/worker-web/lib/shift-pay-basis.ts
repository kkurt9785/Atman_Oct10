import { calcBreakMinutes, estimatedShiftPay, parseClockToMinutes } from './shared/gig-pay/shift-pay';

export const DEDUCTION_NOTICE = '공제 후 금액은 사업장이 확인해요.';

type PayBasisShift = { start_time: string; end_time: string; hourly_wage: number; estimated_total_pay: number };

// 예상 지급액이 몇 시간 기준인지 — 무급 휴게를 빼서 8시간 공고가 7시간분으로 보이는 이유를 한 줄로 푼다(2026-11-05 QA).
// 금액이 공유 식에서 나온 경우에만 붙인다(시드처럼 식 밖 금액에 맞지 않는 설명을 달지 않게). 휴게 규칙은 calcBreakMinutes 를 그대로 쓴다.
export function payBasisLabel(shift: PayBasisShift) {
  const start = parseClockToMinutes(shift.start_time), end = parseClockToMinutes(shift.end_time);
  if (start == null || end == null || estimatedShiftPay(shift.start_time, shift.end_time, shift.hourly_wage) !== shift.estimated_total_pay) return null;
  const total = end - start > 0 ? end - start : end - start + 24 * 60;
  const breakMinutes = calcBreakMinutes(total), paid = total - breakMinutes;
  const length = [Math.floor(paid / 60) ? `${Math.floor(paid / 60)}시간` : '', paid % 60 ? `${paid % 60}분` : ''].filter(Boolean).join(' ');
  return breakMinutes ? `휴게 ${breakMinutes}분을 빼고 ${length} 기준이에요` : `휴게 없이 ${length} 기준이에요`;
}

// 목록의 공고 2건 이상이 모두 같은 휴게·유급 기준이면 목록 위에 한 번만 올린다. 공고마다 다르면 null 을 돌려 카드별 줄을 남긴다.
export function sharedPayBasis(shifts: readonly PayBasisShift[]): string | null {
  if (shifts.length < 2) return null;
  const first = payBasisLabel(shifts[0]);
  if (!first) return null;
  return shifts.every((shift) => payBasisLabel(shift) === first) ? first : null;
}

export function shiftListPayNotice(shifts: readonly PayBasisShift[]) {
  const sharedBasis = sharedPayBasis(shifts);
  return {
    sharedBasis,
    header: sharedBasis ? `${sharedBasis} · ${DEDUCTION_NOTICE}` : DEDUCTION_NOTICE,
  };
}
