// 공고(단기 근무) 예상 지급액 — 사장님 앱·근무자 앱·시연 시드가 같은 식을 쓴다.
// 휴게: 근무 구간 8시간 30분 이상 60분, 4시간 이상 30분 — 근로기준법 §54 법정 최소(8시간 미만 근로는 30분이면 충족, 법제처 15-0847).
// 8:00 구간에 60분을 빼면 실근로 7:30을 7:00으로 계산하게 된다(2026-11-05 결정). 야간 가산은 포함하지 않는다. DB estimated_shift_pay·정산과 같은 경계.
// 원 단위 반올림은 (분×시급)/60 순서 — DB 트리거 round(minutes*rate/60)와 같은 값이 나온다.
// (minutes/60)*rate 는 130분×12,345원처럼 .5 경계에서 1원 어긋나 지급 기록이 거부된다.

export function parseClockToMinutes(time: string | null | undefined): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function calcBreakMinutes(workedMinutes: number): number {
  if (workedMinutes >= 510) return 60;
  if (workedMinutes >= 240) return 30;
  return 0;
}

/** 시작~종료(자정 넘김 허용)에서 휴게를 뺀 인정 분. 형식이 틀리면 null */
export function calcShiftMinutes(startTime: string, endTime: string): number | null {
  const start = parseClockToMinutes(startTime);
  const end = parseClockToMinutes(endTime);
  if (start == null || end == null) return null;
  let total = end - start;
  if (total <= 0) total += 24 * 60;
  return total - calcBreakMinutes(total);
}

export function roundPay(minutes: number, hourlyWage: number): number {
  return Math.round((minutes * hourlyWage) / 60);
}

export function estimatedShiftPay(startTime: string, endTime: string, hourlyWage: number): number | null {
  const minutes = calcShiftMinutes(startTime, endTime);
  if (minutes == null || !Number.isFinite(hourlyWage) || hourlyWage <= 0) return null;
  return roundPay(minutes, hourlyWage);
}

/** 근무 구간(자정 넘김 허용)이 밤 10시~아침 6시에 걸치는지 — 예상 지급액에 없는 야간 가산 안내를 띄울지 정한다.
 *  정산(calculate_shift_wage_secure)은 5인 이상 사업장이면 22~06시 분에 50%를 더한다. 예상액은 사업장 규모를 모르니 더하지 않는다(2026-12-08 QA2). */
export function overlapsNightPremium(startTime: string, endTime: string): boolean {
  const start = parseClockToMinutes(startTime);
  const end = parseClockToMinutes(endTime);
  if (start == null || end == null) return false;
  let total = end - start;
  if (total <= 0) total += 24 * 60;
  for (let minute = start; minute < start + total; minute += 1) {
    const clock = minute % (24 * 60);
    if (clock >= 22 * 60 || clock < 6 * 60) return true;
  }
  return false;
}
