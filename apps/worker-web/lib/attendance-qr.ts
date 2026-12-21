// 관리자 앱의 DynamicQrPanel이 만든 출퇴근 링크만 읽는다.
// 스캔한 주소로 이동하지 않고 원래 선택한 근무와 함께 서버에서 다시 검증한다.
export function parseAttendanceQr(raw: string, origin: string) {
  try {
    const url = new URL(raw);
    const token = url.searchParams.get('attendanceToken');
    const facility = url.searchParams.get('facility');
    if (url.origin !== origin || !['/gig', '/workplace'].includes(url.pathname)
      || !token || !facility || url.username || url.password) return null;
    return { token, facility };
  } catch { return null; }
}

// QR 선택 시 이미 허용된 간편 인증과, 위치 측정 결과도 필요한 강화 인증을 구분한다.
export async function attendanceLocationPlan(
  mode: string, qrFallback: boolean, hasQr: boolean, wifiOnly: boolean,
  readConsent: () => Promise<{location: boolean}>,
) {
  if (!['gps','gps_or_qr','gps_qr'].includes(mode)) return 'skip';
  if (mode !== 'gps_qr' && (wifiOnly || (hasQr && qrFallback))) return 'skip';
  const consent = await readConsent().catch(() => null);
  if (!consent) return 'unavailable';
  if (consent.location) return 'measure';
  return hasQr ? 'skip' : 'offerQr';
}
