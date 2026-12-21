// H10 — 사업장 설정 폼의 입력 파싱만 한다. 5인 판정 함수는 두지 않는다:
// 판정은 DB 생성 열 facilities.is_5plus(빈칸 = 5인 이상, 20261222230000_h10_headcount) 한 곳이고, 앱은 그 값만 쓴다.
// 서버 검사도 DB(public.save_facility_settings)가 다시 한다. 여기 검사는 RPC 전에 같은 문구를 먼저 보여 주는 용도다.
export const EMPLOYEE_COUNT_MAX = 10000;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

export const EMPLOYEE_COUNT_REQUIRED_MESSAGE = '상시 근로자 수를 입력해 주세요. 5인 이상인지에 따라 야간·연장·휴일 가산이 달라져요.';
export const EMPLOYEE_COUNT_INVALID_MESSAGE = '상시 근로자 수는 0~10,000 사이의 숫자로 입력해 주세요.';
export const STALE_FORM_MESSAGE = '설정 화면이 예전 화면이에요. 새로 고침한 뒤 다시 저장해 주세요.';
export const PROFILE_STALE_MESSAGE = '다른 화면에서 사업장 정보가 바뀌었어요. 다시 열어 주세요.';
export const FACILITY_MISMATCH_MESSAGE = '다른 사업장을 연 화면이에요. 지금 고른 사업장으로 새로 고침한 뒤 다시 저장해 주세요. 저장하지 않았어요.';

/** '상시 근로자 수' 칸 — 사업장 정보를 저장할 때는 언제나 필수다. 빈칸으로 저장(기존 값 지우기)하는 길은 없다. */
export function parseEmployeeCount(raw: unknown): Parsed<number> {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { ok: false, error: EMPLOYEE_COUNT_REQUIRED_MESSAGE };
  if (!/^\d{1,5}$/.test(text)) return { ok: false, error: EMPLOYEE_COUNT_INVALID_MESSAGE };
  const value = Number(text);
  if (value > EMPLOYEE_COUNT_MAX) return { ok: false, error: EMPLOYEE_COUNT_INVALID_MESSAGE };
  return { ok: true, value };
}

/**
 * 설정 폼의 저장 구분. 'attendance'(출퇴근 인증 규칙)는 출퇴근 설정만, 'profile'(소개·규모)은 사업장 표만,
 * 'all'(한 화면에 둘 다 있는 폼이 명시적으로 보낸 값)은 둘 다 쓴다. 값이 없거나 모르는 값이면 null — 저장하지 않는다.
 * 1판 화면은 save_part 없이 숨은 칸의 옛 값(상시 근로자 수·소개)까지 보냈다. 그런 요청은 쓰기 전에 거절하고 새로 고침을 안내한다.
 */
export type FacilitySavePart = 'profile' | 'attendance' | 'all';
export function parseSavePart(raw: unknown): FacilitySavePart | null {
  return raw === 'profile' || raw === 'attendance' || raw === 'all' ? raw : null;
}

/**
 * 화면을 연 때의 소개 판 번호(facilities.profile_revision). 소개를 저장할 때 DB 판과 다르면 다른 화면이 그사이
 * 저장한 것이다 — DB 가 덮지 않고 거절한다(값 비교가 아니라 판 비교라 4→5→4 원복 뒤의 옛 화면도 막는다).
 * 소개를 쓰는 저장에서는 필수다. 없거나 형식이 틀리면 예전 화면으로 보고 저장하지 않는다.
 */
export function parseProfileRevision(raw: unknown): Parsed<number> {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,15}$/.test(text)) return { ok: false, error: STALE_FORM_MESSAGE };
  return { ok: true, value: Number(text) };
}

/**
 * 화면을 연 사업장(숨은 칸 expected_facility_id)이 지금 저장 대상 사업장(선택 쿠키로 정해지는 관리자 문맥)과 같은지.
 * 판 번호는 사업장마다 0 에서 시작하므로 판 번호만으로는 'A 를 연 화면'과 'B 의 같은 판'을 가르지 못한다 —
 * 두 사업장을 관리하는 사람이 A 화면을 연 채 B 로 바꾸고 A 화면을 저장하면, A 의 인원(4명)이 B(5명)를 덮었다(조각 1 v1 반려 근거 1).
 * 그래서 판 번호와 함께 사업장도 확인한다. 없으면 예전 화면, 다르면 다른 사업장 화면으로 보고 저장하지 않는다.
 */
export function checkFormFacility(raw: unknown, currentFacilityId: string): Parsed<string> {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { ok: false, error: STALE_FORM_MESSAGE };
  if (text !== currentFacilityId) return { ok: false, error: FACILITY_MISMATCH_MESSAGE };
  return { ok: true, value: text };
}
