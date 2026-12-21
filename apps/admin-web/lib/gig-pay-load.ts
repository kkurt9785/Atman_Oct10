import { unstable_rethrow } from 'next/navigation';

export type PayoutBoardLoad<T> = { ok: true; rows: T[] } | { ok: false };

// 깎기2 7번(12/21): 지급 목록 조회가 실패해도 화면 전체를 전역 오류 화면(app/error.tsx)으로 보내지 않는다.
// 실패하면 금액·기록 버튼 없이 '불러오지 못했어요' 안내만 그리도록 결과를 나눠 돌려준다.
// 로그인 이동(redirect)·notFound 같은 Next 제어 흐름은 그대로 다시 던진다.
export async function loadPayoutBoard<T>(load: () => Promise<T[]>): Promise<PayoutBoardLoad<T>> {
  try {
    return { ok: true, rows: await load() };
  } catch (error) {
    unstable_rethrow(error);
    // 오류 원문·객체는 남기지 않는다(외부 서비스 상세·식별자가 섞일 수 있음, SEC #1) — 분류만 남긴다.
    console.error('[gig-pay] 지급 목록 조회 실패', payoutLoadErrorKind(error));
    return { ok: false };
  }
}

/** 서버 기록용 오류 분류 — 문구·객체 내용은 담지 않는다. */
export function payoutLoadErrorKind(error: unknown): string {
  if (error instanceof Error) return /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Error';
  return error === null ? 'null' : typeof error;
}

/** 실패 화면의 '다시 불러오기' 주소 — 보던 근무자·검색·정산 기간·쪽을 그대로 둔다. */
export function payoutRetryHref(params: Record<string, string | string[] | undefined>): string {
  const keep = new URLSearchParams();
  for (const key of ['staff', 'q', 'until', 'page']) {
    const value = params[key];
    if (typeof value === 'string' && value) keep.set(key, value);
  }
  const search = keep.toString();
  return search ? `/gig-pay?${search}` : '/gig-pay';
}
