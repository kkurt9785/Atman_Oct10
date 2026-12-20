// 관리자 근태 실시간 알림(AttendanceRealtime)이 받은 attendance_auth_logs 행에서 알림 문구에 쓰는 열만 고른다.
// 좌표(latitude·longitude)는 DB 열 권한으로 실려 오지 않지만(20261221130000), 혹시 실려 와도
// 화면 상태로 들고 있지 않는다(2026-12-20 QA E-03, H8 ①).
export type AttendanceRealtimeLog = {
  action: 'check_in' | 'check_out';
  result: 'SUCCESS' | 'FAIL';
  staff_id: string | null;
  application_id: string | null;
  failure_reason: string | null;
};

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

export function pickAttendanceRealtimeLog(raw: Record<string, unknown> | null | undefined): AttendanceRealtimeLog {
  const row = raw ?? {};
  return {
    action: row.action === 'check_out' ? 'check_out' : 'check_in',
    result: row.result === 'SUCCESS' ? 'SUCCESS' : 'FAIL',
    staff_id: text(row.staff_id),
    application_id: text(row.application_id),
    failure_reason: text(row.failure_reason),
  };
}
