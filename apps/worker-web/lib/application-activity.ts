type ApplicationActivity = {
  status: string;
  checked_in_at: string | null;
  checked_out_at: string | null;
  shift: { shift_date: string; start_time: string; end_time: string; is_overnight: boolean; status?: string };
};

// 근무 시작 시각(KST)이 지났는데 아직 '사업장 확인 중'인 지원 — 더는 진행될 수 없으니 마감으로 보여 준다
export function startsAtOf(app: ApplicationActivity) {
  return Date.parse(`${app.shift.shift_date}T${app.shift.start_time.slice(0, 5)}:00+09:00`);
}
export function isApplyClosed(app: ApplicationActivity) {
  return app.status === 'applied' && app.shift.status !== 'cancelled' && startsAtOf(app) <= Date.now();
}
function endsAtOf(app: ApplicationActivity) {
  const end = Date.parse(`${app.shift.shift_date}T${app.shift.end_time.slice(0, 5)}:00+09:00`);
  return app.shift.is_overnight || end <= startsAtOf(app) ? end + 24 * 60 * 60 * 1000 : end;
}
// 확정됐는데 출근 기록 없이 근무가 끝난 경우 — '출근 예정'으로 계속 남지 않게 따로 보여 준다
export const isEndedWithoutRecord = (app: ApplicationActivity) => app.status === 'accepted' && !app.checked_in_at && !app.checked_out_at && endsAtOf(app) <= Date.now();

// 출근한 확정 근무는 퇴근 기록으로 판단한다. 출근 전에는 예정 종료 시각까지만 표시한다.
export function isActive(app: ApplicationActivity) {
  if (app.status === 'invited' || app.status === 'applied') return !isApplyClosed(app);
  if (app.status !== 'accepted' || app.shift.status === 'cancelled' || app.checked_out_at) return false;
  return Boolean(app.checked_in_at) || endsAtOf(app) > Date.now();
}
