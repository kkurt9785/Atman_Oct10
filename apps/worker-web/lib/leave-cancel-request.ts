// 근무자 휴가 목록의 상태 글자와 '취소 요청' 버튼 규칙.
// 대기 중 신청은 근무자가 바로 취소(cancel_staff_leave_request), 승인된 휴가는 '취소 요청'만(request_staff_leave_cancel) —
// 실제 취소는 관리자가 사유를 골라 한다(DB 20261223130000). 관리자 앱 lib/leave-cancel.ts 의 사유 이름과 같게 둔다.

export type LeaveCancelRow = {
  status: string;
  cancel_request_status?: string | null;
  cancel_reason_code?: string | null;
  cancel_reason?: string | null;
};

export const LEAVE_CANCEL_REASON_LABEL: Record<string, string> = {
  worker_request: '근무자 요청·동의',
  worked: '그날 실제로 근무함',
  business: '사업장 사정(시기 변경)',
};

export const LEAVE_CANCEL_NOTE_MAX = 200;

/** 승인된 휴가이고 보낸 요청이 대기 중이 아니면 취소 요청을 보낼 수 있다(시작 전·후 모두) */
export function canRequestLeaveCancel(row: LeaveCancelRow): boolean {
  return row.status === 'approved' && row.cancel_request_status !== 'pending';
}

export function leaveStatusText(row: LeaveCancelRow): { label: string; tone: 'success' | 'danger' | 'muted' | 'waiting' } {
  if (row.status === 'approved') return row.cancel_request_status === 'pending' ? { label: '취소 요청 중', tone: 'waiting' } : { label: '승인', tone: 'success' };
  if (row.status === 'rejected') return { label: '반려', tone: 'danger' };
  if (row.status === 'cancelled') return { label: '취소됨', tone: 'muted' };
  return { label: '대기', tone: 'waiting' };
}

/** 상태 아래 한 줄 설명. 없으면 null */
export function leaveCancelNote(row: LeaveCancelRow): string | null {
  if (row.status === 'cancelled' && row.cancel_reason_code) {
    const reason = LEAVE_CANCEL_REASON_LABEL[row.cancel_reason_code] ?? '관리자 취소';
    return `관리자가 취소했어요 · ${reason}${row.cancel_reason ? ` — ${row.cancel_reason}` : ''}`;
  }
  if (row.status === 'approved' && row.cancel_request_status === 'pending') return '취소 요청을 보냈어요. 관리자가 확인하면 알려 드려요.';
  if (row.status === 'approved' && row.cancel_request_status === 'declined') return '취소 요청이 반려됐어요. 휴가는 그대로예요.';
  return null;
}

/** 취소 요청을 받는 승인 휴가 범위: 앞으로 있을 휴가 + 끝난 지 30일 안의 휴가 → 끝날이 이 날짜 이상 */
export const LEAVE_CANCEL_LOOKBACK_DAYS = 30;
export function leaveCancelWindowStart(today: string): string {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - LEAVE_CANCEL_LOOKBACK_DAYS);
  return day.toISOString().slice(0, 10);
}

/** 최근 신청 몇 건 + 취소 요청 범위의 승인 휴가를 한 목록으로(중복 없이). 최근 신청 순서를 먼저, 나머지는 시작일 순 */
export function mergeLeaveLists<T extends { id: string; start_date: string }>(recent: T[], approved: T[]): T[] {
  const seen = new Set(recent.map((row) => row.id));
  const extra = approved.filter((row) => !seen.has(row.id)).sort((a, b) => a.start_date.localeCompare(b.start_date));
  return [...recent, ...extra];
}
