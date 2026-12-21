import type { GigPayoutStaff } from './db/gig-payouts';

// 깎기2 9번(12/21): 지급 보드 근무자 카드마다 되풀이되던 근태 확인 주의문을 위에 한 번만 두고, 카드에는 건수 꼬리표 한 줄만 단다.
// 조건(시급만 예정 초과·휴게 없음, 짧은 근무는 모든 기준, 1일 안내는 저장 기준 일급 건수)과 건수는 예전 카드 문구와 같다. 금액은 바꾸지 않는다.
type Row = Pick<GigPayoutStaff, 'payBasis' | 'unpaidOverScheduleRows' | 'unpaidNoBreakRows' | 'unpaidShortRows' | 'unpaidShortDailyRows'>;
export type WorkCheckKind = 'over' | 'noBreak' | 'short';

// 반려 1회(검증-C-v1, 12/21): 경고가 여러 종류면 꼬리표가 2~3줄(36·56·76px)로 늘었다 → 꼬리표 이름을 짧게(긴 근무·휴게 없음·30분 미만, '건'·'1일로 계산' 설명은 위 안내로)
// 하고 꼬리표 자체를 근태 내역 링크로 만들어, 세 종류 + 일급이 함께 있어도 375px 화면에서 한 줄(건수 두 자리까지)에 든다. 위 안내 항목은 같은 이름으로 시작한다.
export function workChecks(row: Row): Array<{ kind: WorkCheckKind; label: string }> {
  const out: Array<{ kind: WorkCheckKind; label: string }> = [];
  if (row.payBasis === 'hourly' && row.unpaidOverScheduleRows > 0) out.push({ kind: 'over', label: `긴 근무 ${row.unpaidOverScheduleRows}` });
  if (row.payBasis === 'hourly' && row.unpaidNoBreakRows > 0) out.push({ kind: 'noBreak', label: `휴게 없음 ${row.unpaidNoBreakRows}` });
  if (row.unpaidShortRows > 0) out.push({ kind: 'short', label: `30분 미만 ${row.unpaidShortRows}${row.unpaidShortDailyRows > 0 ? `(일급 ${row.unpaidShortDailyRows})` : ''}` });
  return out;
}

/** 위 안내 한 번 — 보이는 카드에 있는 종류만, 정해진 순서로. 각 항목은 카드 꼬리표와 같은 이름으로 시작한다. */
export const WORK_CHECK_NOTES: Record<WorkCheckKind, string> = {
  over: '긴 근무: 예정보다 30분 넘게 긴 근무예요. 금액은 실제 출퇴근 시각으로 계산해요. 더 일한 게 아니라면 시각을 고쳐 주세요.',
  noBreak: '휴게 없음: 4시간 이상인데 휴게 기록이 없는 근무예요. 쉬는 시간이 있었다면 휴게를 넣어 주세요. 넣지 않으면 그 시간도 지급액에 들어가요.',
  short: '30분 미만: 출근~퇴근이 30분이 안 되는 근무예요. 잘못 찍힌 기록이면 지급 전에 확인해 주세요.',
};
/** 1일 안내(A-11) — 보이는 카드에 저장 기준 일급인 짧은 근무가 있을 때만 붙인다(직원의 지금 단가 종류로 정하지 않는다). */
export const WORK_CHECK_DAILY_NOTE = '괄호 안 일급 건수는 일급으로 계산하는 근무라 짧아도 1일로 계산해요.';

export function workCheckNotes(rows: Row[]): string[] {
  const kinds = new Set(rows.flatMap(row => workChecks(row).map(check => check.kind)));
  const daily = rows.some(row => row.unpaidShortRows > 0 && row.unpaidShortDailyRows > 0);
  return (['over', 'noBreak', 'short'] as const).filter(kind => kinds.has(kind)).map(kind => kind === 'short' && daily ? `${WORK_CHECK_NOTES.short} ${WORK_CHECK_DAILY_NOTE}` : WORK_CHECK_NOTES[kind]);
}
