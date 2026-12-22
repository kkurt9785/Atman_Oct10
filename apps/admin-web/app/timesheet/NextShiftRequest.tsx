import Link from 'next/link';

// 고리 3차 ③(2026-12-22 사용자 '전부 추천대로'): 근태의 '퇴근 완료' 줄에서 그 근무자에게 다음 근무를 바로 요청한다.
// 예전 길: 관리 → 인력 운영 → 함께한 근무자 → 다시 요청하기(4번). 지금: 이 단추 하나(결정 카드 4 → 1).
// 새 흐름을 만들지 않는다 — 함께한 근무자의 '다시 요청하기'와 같은 /shifts/new?workerId= 로 보낸다.
// 이 단추는 요청 화면을 열기만 한다: 날짜·시간·시급은 요청 화면에서 사업장이 고르고 보내며, 근무자가 수락해야 확정된다.
// 서류 만료·이력 확인이 안 되면 요청 화면이 지금처럼 '요청할 근무자를 확인할 수 없어요'를 보여 준다.
export function nextShiftRequestHref(workerId: string) {
  return `/shifts/new?workerId=${encodeURIComponent(workerId)}`;
}

export function NextShiftRequest({ workerId, name }: { workerId: string; name: string }) {
  return <Link href={nextShiftRequestHref(workerId)} aria-label={`${name}님에게 다음 근무 요청`}
    className="mt-3 flex min-h-11 w-full items-center justify-center rounded-xl border border-primary bg-white text-[0.875rem] font-extrabold text-primary active:bg-primary/5">
    다음 근무 요청 →
  </Link>;
}
