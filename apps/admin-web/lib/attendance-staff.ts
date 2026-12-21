import type { ClinicStaff } from './db/clinic-workforce';

// 오늘 근태(/timesheet) 화면이 실제로 쓰는 직원 칸만 (GAP #2, 2026-12-21).
// 서버 컴포넌트가 'use client' 컴포넌트에 넘긴 값은 통째로 브라우저로 간다 — 급여 기준·계좌·연락처·초대 토큰은 넘기지 않는다.
// 화면(AttendanceDashboard)에서 새 칸이 필요하면 여기에 이름을 더한다(타입이 Pick 이라 빠뜨리면 tsc 가 알려 준다).
export const ATTENDANCE_STAFF_KEYS = [
  'id', 'workerId', 'name', 'role', 'department', 'engagementType', 'workerKind',
  'scheduledToday', 'defaultStart', 'defaultEnd', 'attendanceStatus',
  'checkInAt', 'checkOutAt', 'checkoutRequestedAt', 'workDate',
  'checkInMethod', 'checkOutMethod', 'checkInDistanceM', 'checkOutDistanceM',
  'lateMinutes', 'earlyLeaveMinutes',
  // 출퇴근 확인 신호(4차 판 ATT review_reasons) — 오늘 근태 화면의 '확인 필요' 카드가 쓴다
  'reviews',
] as const satisfies ReadonlyArray<keyof ClinicStaff>;

export type AttendanceStaff = Pick<ClinicStaff, typeof ATTENDANCE_STAFF_KEYS[number]>;

export function toAttendanceStaff(staff: ClinicStaff): AttendanceStaff {
  const out: Partial<AttendanceStaff> = {};
  for (const key of ATTENDANCE_STAFF_KEYS) (out as Record<string, unknown>)[key] = staff[key];
  return out as AttendanceStaff;
}
