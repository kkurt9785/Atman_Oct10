// DB의 허용된 사유만 번역한다. 예상 밖의 값이나 상세 로그는 브라우저로 넘기지 않는다.
const labels = {
  NETWORK_IP_CHANGED: '사업장 와이파이 주소가 지난번과 달라요.',
  SHARED_DEVICE: '같은 기기로 다른 계정이 출퇴근했어요.',
  GPS_ACCURACY_ODD: '위치 정확도가 여러 번 비정상으로 측정됐어요.',
  IMPOSSIBLE_TRAVEL: '짧은 시간에 멀리 떨어진 곳에서 기록됐어요.',
};

export function attendanceReviews(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Object.entries(labels).filter(([code]) => value.includes(code)).map(([, label]) => label);
}

export function needsAttendanceReview(row: { status: string; lateMinutes: number; earlyLeaveMinutes: number; reviews?: string[] }) {
  return ['late','absent','checkout_pending'].includes(row.status) || row.lateMinutes > 0 || row.earlyLeaveMinutes > 0 || Boolean(row.reviews?.length);
}
