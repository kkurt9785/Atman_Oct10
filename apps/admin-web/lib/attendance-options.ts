import type { FacilityProfile } from './actions/facility';

export type AttendanceMode = FacilityProfile['attendance_mode'];
export const recommendedModes = [
  { mode: 'gps_or_qr', title: '동적 QR + GPS 보조', context: '태블릿이 있어요',
    text: '실내에서도 QR로 찍기 쉽지만 태블릿에 QR을 띄워 둬야 해요.' },
  { mode: 'gps', title: 'GPS 위주', context: '태블릿이 없어요',
    text: '휴대폰만 있으면 되지만 실내에서는 위치 오차가 커질 수 있어요.' },
] as const;

export function attendanceLabel(mode: AttendanceMode, fallback: boolean) {
  if (mode === 'gps_or_qr' && !fallback) return '위치 또는 등록 네트워크';
  return {
    gps_or_qr: '동적 QR + GPS 보조', gps: 'GPS 위주', gps_qr: '강화 인증 · 위치 + QR',
    qr: '동적 QR만', network: '등록 네트워크만', admin: '관리자 처리',
  }[mode];
}
