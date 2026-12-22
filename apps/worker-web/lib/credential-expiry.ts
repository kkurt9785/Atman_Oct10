// 근무자 홈 '내 서류 끝나는 날'(고리 3차 ④, 2026-12-22).
// 사업장 '함께한 근무자'의 '30일 내 만료'(admin-web lib/workforce-credentials.ts summarizeCredentials)와 같은 기준을 본인 서류에 쓴다.
//  - 읽는 서류: 확인을 마친 것(approved)과 만료 처리된 것(expired)만 — 사업장 화면과 같다.
//  - 같은 종류는 하나로 본다: 유효한 새 서류가 있으면 지난 서류는 덮인다. 둘 다 유효(또는 둘 다 아님)면 더 늦게 끝나는 것.
//  - 남은 날 = 끝나는 날 − 오늘(KST 날짜끼리 뺌). 0~30일이면 '곧 끝남'. 이미 지난 서류는 이 카드에서 다루지 않는다.
export type MyCredential = { credential_type: string; expires_at: string | null; verification_status: string };
export type ExpiringCredential = { type: string; label: string; expiresAt: string; days: number };

export const EXPIRY_WINDOW_DAYS = 30;

const LABEL: Record<string, string> = {
  nursing_license: '간호사 면허증',
  na_certificate: '간호조무사 자격증',
  pharmacist_license: '약사 면허증',
  health_check: '건강진단서(보건증)',
  cpr_cert: 'CPR·BLS 수료증',
  tuberculosis_test: '결핵 검사 결과',
  vaccination: '예방접종 증명서',
  id_card: '신분증',
};

const isValid = (row: MyCredential, today: string) => row.verification_status === 'approved' && (!row.expires_at || row.expires_at >= today);

export function daysUntil(date: string, today: string): number {
  return Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

export function findExpiringCredentials(rows: MyCredential[], today: string): ExpiringCredential[] {
  const byType = new Map<string, MyCredential>();
  for (const row of rows) {
    if (row.verification_status !== 'approved' && row.verification_status !== 'expired') continue;
    const previous = byType.get(row.credential_type);
    if (!previous || (isValid(row, today) && !isValid(previous, today)) || (isValid(row, today) === isValid(previous, today) && (row.expires_at ?? '9999-12-31') > (previous.expires_at ?? '9999-12-31'))) {
      byType.set(row.credential_type, row);
    }
  }
  return [...byType.values()]
    .filter((row): row is MyCredential & { expires_at: string } => isValid(row, today) && Boolean(row.expires_at))
    .map(row => ({ type: row.credential_type, label: LABEL[row.credential_type] ?? '서류', expiresAt: row.expires_at, days: daysUntil(row.expires_at, today) }))
    .filter(item => item.days >= 0 && item.days <= EXPIRY_WINDOW_DAYS)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
}

// 받침에 따라 '이/가'
function subjectParticle(word: string): string {
  // '건강진단서(보건증)' 처럼 괄호가 붙으면 괄호 앞 낱말에 맞춘다
  const last = word.replace(/\([^)]*\)\s*$/, '').replace(/[^가-힣]+$/, '').slice(-1);
  const code = last ? last.charCodeAt(0) - 0xac00 : -1;
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? '이' : '가';
}

// '간호조무사 자격증이 12월 31일에 끝나요' — 날짜는 YYYY-MM-DD 글자에서 바로 읽어 기기 시간대와 상관없다.
export function expiringCredentialText(item: ExpiringCredential): string {
  const [, month, day] = item.expiresAt.split('-').map(Number);
  const when = item.days === 0 ? `오늘(${month}월 ${day}일)` : `${month}월 ${day}일에`;
  return `${item.label}${subjectParticle(item.label)} ${when} 끝나요`;
}
