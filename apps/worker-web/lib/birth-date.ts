// 가입 약관 화면의 생년월일 한 칸(2026-12-09). 연·월·일 세 칸이던 것을 숫자 8자리 한 칸으로 줄였다.
// 화면에는 1990.01.01 로 보여 주고, 서버(complete_worker_onboarding)에는 1990-01-01 로 보낸다.

/** 입력값에서 숫자만 8자리까지 남긴다 — 1990-01-01, 1990.01.01 을 붙여 넣어도 같은 값이 된다 */
export function birthDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 8);
}

/** 입력 중 표시: 1990 → 1990.0 → 1990.01.01 */
export function formatBirthInput(digits: string): string {
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}.${digits.slice(4)}`;
  return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
}

/** 숫자 8자리 → YYYY-MM-DD. 없는 날짜이거나 만 18~100세가 아니면 null (서버도 같은 범위를 다시 검사한다) */
export function toBirthDate(digits: string, today: Date = new Date()): string | null {
  if (!/^\d{8}$/.test(digits)) return null;
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  const value = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  let age = today.getUTCFullYear() - date.getUTCFullYear();
  const beforeBirthday = (today.getUTCMonth() + 1 < month)
    || (today.getUTCMonth() + 1 === month && today.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age >= 18 && age <= 100 ? value : null;
}

/** 저장값 YYYY-MM-DD → 화면 표시 YYYY.MM.DD. 가입 마지막 화면도 약관 화면과 같은 1990.01.01 로 보인다(2026-12-22 깎기 8) */
export function displayBirthDate(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.replaceAll('-', '.') : value;
}
