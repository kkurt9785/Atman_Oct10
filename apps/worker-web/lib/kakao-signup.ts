import type { KakaoPrefill } from './kakao-prefill';

// 가입 중인 탭에서만 한 번 넘긴다. URL·브라우저 저장소에 가입 정보를 남기지 않는다.
let pending: { userId: string; prefill: KakaoPrefill; keys: string[]; expires: number } | undefined;

export function rememberKakaoSignup(userId: string, prefill: KakaoPrefill, keys: string[]) {
  pending = { userId, prefill, keys, expires: Date.now() + 60_000 };
}

export function takeKakaoSignup(userId: string) {
  const entry = pending;
  pending = undefined;
  return entry?.userId === userId && entry.expires > Date.now() ? entry : undefined;
}
