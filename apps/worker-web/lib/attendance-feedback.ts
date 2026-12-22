// QR은 시간·배정·중복 기록 오류를 해결하지 못한다.
export function canOfferAttendanceQr(reason?: string, mode = 'gps_or_qr', qrFallback = true, noFix = false) {
  // ATT-C: 좌표 자체가 없을 때만 강화 인증·보완 해제 사업장에서도 QR로 대체한다.
  if (reason === 'LOCATION_CONSENT_REQUIRED' || (noFix && ['GPS_ERROR','QR_EXPIRED','QR_INVALID','HOSPITAL_MISMATCH'].includes(reason ?? ''))) return ['gps','gps_or_qr','gps_qr','qr'].includes(mode);
  if (['gps','gps_or_qr'].includes(mode) && !qrFallback) return false;
  if (mode === 'admin' || mode === 'network') return false;
  if (mode === 'gps_qr' && ['OUT_OF_RANGE', 'GPS_ERROR', 'GPS_ACCURACY_LOW'].includes(reason ?? '')) return false;
  return ['OUT_OF_RANGE', 'GPS_ERROR', 'GPS_ACCURACY_LOW', 'QR_EXPIRED', 'QR_INVALID', 'HOSPITAL_MISMATCH'].includes(reason ?? '');
}

// 권한을 한 번 막으면 브라우저가 다시 묻지 않는다 — 어디서 켜는지와, 못 켜도 되는 다른 길(QR·Wi-Fi)을 같이 알려 준다(2026-11-11 단기 근로 QA).
export function attendanceLocationHelp(mode: string, denied: boolean, gig = false) {
  const who = gig ? '사장님께' : '관리자에게';
  const place = gig ? '근무지' : '사업장';
  // 홈 화면에 추가한 앱과 아이폰에는 주소창 자물쇠가 없다 — 어디서나 통하는 '휴대폰 설정'으로 안내한다(2026-11-11 문구 QA).
  const how = '휴대폰 설정에서 이 앱(브라우저로 열었다면 크롬·사파리)의 위치 권한을 허용으로 바꿔 주세요.';
  if (mode === 'gps_qr') return denied ? `위치가 잡히면 강화 인증은 위치와 QR이 모두 필요해요. 위치가 안 잡히면 현장 QR을 찍어 주세요. 위치 권한을 켜려면 ${how} 어려우면 ${who} 근태 확인을 요청해 주세요.` : `위치를 확인하지 못했어요. 현장 QR을 찍어 보고, 어려우면 ${who} 확인을 요청해 주세요.`;
  return denied ? `위치를 쓸 수 없어요. 휴대폰 위치 권한이 꺼져 있으면 ${how} 등록된 ${place} Wi-Fi가 있으면 연결해 보세요.` : `위치를 확인하지 못했어요. 다시 눌러 보거나 등록된 ${place} Wi-Fi에 연결해 보세요.`;
}

// 서버(record_unified_attendance)가 주는 실패 문구는 병원·약국 말투다. 초대 근무(/gig)에서는 상대가 '사장님', 장소가 '근무지'다.
export function attendanceFailureText(message: string | undefined, gig: boolean) {
  const text = (message ?? '출퇴근 인증에 실패했어요.').replace('QR 코드가 만료되었습니다.', 'QR이 만료됐어요.')
    // 예전 서버 함수에 남은 말 — 화면 규칙(근무자·근무)에 맞춘다.
    .replaceAll('근로자', '근무자').replaceAll('시프트', '근무').replaceAll('워커 계정', '계정');
  if (!gig) return text;
  return text.replaceAll('관리자 화면', '사장님 화면').replaceAll('관리자에게', '사장님께').replaceAll('사업장에 ', '사장님께 ').replaceAll('사업장', '근무지');
}

export type GigAttendanceRecord = {
  staff_id: string; work_date: string; check_in_at: string | null; check_out_at: string | null;
  status?: string; break_minutes?: number; missing_checkout_at?: string | null;
  gig_assignment_id?: string | null; scheduled_start?: string | null; scheduled_end?: string | null;
  pay_basis_snapshot?: string | null; pay_rate_snapshot?: number | null; work_title_snapshot?: string | null;
};

// 지난 근무일의 조기 퇴근 승인 대기 — 사장님이 처리할 일이라 지금 기록으로 잡지 않는다(잡으면 '승인 대기'만 보여 오늘 '출근하기' 버튼이 사라진다).
// 오늘 날짜의 승인 대기는 지금 기록 그대로다. 화면은 이 값으로 오늘 카드에 한 줄만 알린다(2026-11-17 단기 근로 QA P0-3).
export function isPastPendingCheckout(row: GigAttendanceRecord, today: string) {
  return row.status === 'checkout_pending' && row.work_date < today;
}

export function currentGigAttendances(rows: GigAttendanceRecord[], today: string) {
  const result: Record<string, GigAttendanceRecord> = {};
  const ordered = [...rows].sort((a, b) => b.work_date.localeCompare(a.work_date));
  // 전날 시작한 야간 근무를 오늘 예정 행으로 가리지 않는다.
  // 미퇴근으로 표시된 지난 기록은 오늘 출근을 가리지 않는다(D5)
  for (const row of ordered) if (!result[row.staff_id] && row.check_in_at && !row.check_out_at && !row.missing_checkout_at && !isPastPendingCheckout(row, today)) result[row.staff_id] = row;
  for (const row of ordered) if (!result[row.staff_id] && row.work_date === today) result[row.staff_id] = row;
  return result;
}

// 출퇴근 버튼 첫 화면(누르기 전): 정책·위치 동의로 QR 안내를 먼저 보일지 정한다.
// noConsent = 위치 동의 꺼짐(정책 무관) · scan = QR 필수(qr·gps_qr) · optional = 간편 인증 + QR 보완 · null = 안내 없음
export type AttendanceStartEntry = 'scan' | 'noConsent' | 'optional' | null;
export function attendanceStartEntry(mode: string, qrFallback: unknown, location: boolean | null | undefined): AttendanceStartEntry {
  if (location === false) return 'noConsent';
  if (mode === 'qr' || mode === 'gps_qr') return 'scan';
  if (mode === 'gps_or_qr' && qrFallback === true) return 'optional';
  return null;
}
export function attendanceStartNotice(entry: AttendanceStartEntry) {
  return entry === 'noConsent' ? '위치 동의가 꺼져 있어요. 현장 동적 QR을 찍어 주세요.' : entry === 'optional' ? '현장 QR을 찍거나 아래 버튼으로 위치를 확인해 주세요.' : '현장 동적 QR을 먼저 찍어 주세요.';
}
// LOCOFF v2: 홈 '오늘 출퇴근' 카드(inlineQr)의 한 줄 두 버튼은 위치 동의 꺼짐(noConsent)에서만 쓴다.
// QR 우선(scan)·QR 선택(optional) 사업장은 운영(6차)과 같은 파란 안내 상자('현장 동적 QR을 먼저 찍어 주세요' 등)를 홈에서도 그대로 보인다.
export function homeInlineQrRow(entry: AttendanceStartEntry, inlineQr: boolean) {
  return inlineQr && entry === 'noConsent';
}
