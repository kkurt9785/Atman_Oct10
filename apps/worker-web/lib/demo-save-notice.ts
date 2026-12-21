// 시연 계정은 면허 번호·활동 지역·면허 사진을 저장하지 못한다(DB 가 막는다 — 20261223020000_demo_license_guard_anon_revoke_bank_log).
// 화면은 누르기 전에 안내하고, 그래도 서버가 막으면 같은 안내로 바꿔 영어·SQL 글자가 보이지 않게 한다.
// 네트워크 없이 이미 가진 세션(useDemoSession·isDemoEmail)만 본다.
export const DEMO_SAVE_NOTICE = '시연 계정에서는 저장되지 않아요. 내 계정으로 가입하면 저장돼요.';

type ErrorLike = { message?: unknown; code?: unknown; statusCode?: unknown; status?: unknown } | string | null | undefined;

const messageOf = (error: ErrorLike) => typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : '';

// 서버의 시연 막기 오류인지 — DB 함수는 '시연 계정에서는 … 바꿀 수 없어요' 로 막고,
// 저장소(license-photos)는 정책에 걸려 'row-level security'·403 으로 막는다(이건 시연 계정일 때만 시연 막기로 본다).
export function isDemoGuardError(error: ErrorLike, demo = false): boolean {
  const message = messageOf(error);
  if (/시연 계정(에서는|으로는)|시연에서는/.test(message)) return true;
  if (!demo || !error) return false;
  const code = typeof error === 'string' ? '' : String(error.code ?? error.statusCode ?? error.status ?? '');
  return /row-level security|permission denied|unauthorized|forbidden/i.test(message) || code === '42501' || code === '403';
}

// 저장 오류를 화면 문구로 — 시연 막기면 안내 한 줄, 아니면 지금처럼 앞의 'xxx: ' 를 뗀 서버 문구(없으면 기본 문구)
export function saveErrorMessage(error: ErrorLike, fallback: string, demo = false): string {
  if (isDemoGuardError(error, demo)) return DEMO_SAVE_NOTICE;
  return messageOf(error).replace(/^.*?: /, '') || fallback;
}
