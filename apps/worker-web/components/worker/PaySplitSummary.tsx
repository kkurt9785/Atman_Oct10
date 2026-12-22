import type { MyPayTotals } from '@/lib/my-pay';

// 지급 현황 맨 위 합계(2026-12-21, 구조 S3 · 독보적 03).
// 예전 '지급 완료' 한 칸에는 사업장이 보냈다고 알린 돈(paid)과 내가 계좌에서 확인한 돈(worker_confirmed)이 함께 들어 있어,
// 아직 계좌에 안 들어온 돈도 받은 돈처럼 읽혔다. 두 칸으로 나눈다 — '사업장 지급 통보'와 '내 입금 확인'.
// 한 건은 상태에 따라 한 칸에만 든다. 두 칸을 더하면 예전 '지급 완료'와 같다(같은 돈을 두 번 세지 않는다).
// 금액은 서버의 본인 상태별 합계(get_my_wage_payment_status_totals, 2판 01d-alt) 그대로 — 화면에 펼친 목록만 더하지 않는다.
// 잇닿은 계좌를 조회하지 않는다. '내 입금 확인'은 근무자가 직접 누른 기록이다.

// 릴리스5 통합: 깎기4 W2-04(금액 뒤에 '원'을 붙이는 표기 통일)와 맞춤
function won(value: number) { return `${Math.round(value).toLocaleString('ko-KR')}원`; }

export const PAY_SPLIT_LABEL = { upcoming: '지급 예정', sent: '사업장 지급 통보', checked: '내 입금 확인' } as const;

// 훅이 없는 그리기 함수다. 화면은 {paySplitSummary(totals)} 로 부른다 — 계정 전환 시험(worker-inflight)이 화면 글자 그대로
// 합계 칸을 읽어 남의 금액이 섞이지 않는지 본다(그 시험의 가짜 렌더러는 하위 컴포넌트를 펼치지 않는다).
export function paySplitSummary(totals: MyPayTotals | null) {
  const upcomingAmount = totals?.upcomingAmount ?? 0;
  const upcomingCount = totals?.upcomingCount ?? 0;
  const sentAmount = totals?.awaitingConfirmAmount ?? 0;
  const sentCount = totals?.awaitingConfirmCount ?? 0;
  const checkedAmount = totals?.confirmedAmount ?? 0;
  const checkedCount = totals?.confirmedCount ?? 0;
  // 부모(main)의 큰 글자 규칙이 section.grid 의 p 를 한 줄로 둔다 — 줄바꿈이 필요한 안내는 div 로 쓴다
  return <section aria-label="공고 근무 지급 합계" className="grid grid-cols-2 gap-3 px-5 -mt-1 py-5">
    <div className="[grid-column:1/-1] bg-white rounded-2xl p-4 shadow-card">
      <p className="text-[13px] text-sub">{PAY_SPLIT_LABEL.upcoming} · {upcomingCount}건</p>
      <p className="text-[20px] font-extrabold text-ink mt-1">{won(upcomingAmount)}</p>
    </div>
    <div className="bg-white rounded-2xl p-4 shadow-card">
      <p className="text-[13px] text-sub">{PAY_SPLIT_LABEL.sent}</p>
      <p className="text-[20px] font-extrabold text-ink mt-1">{won(sentAmount)}</p>
      <p className="text-[13px] text-sub mt-1">{sentCount}건 · 확인 전이에요</p>
    </div>
    <div className="bg-white rounded-2xl p-4 shadow-card">
      <p className="text-[13px] text-sub">{PAY_SPLIT_LABEL.checked}</p>
      <p className="text-[20px] font-extrabold text-success mt-1">{won(checkedAmount)}</p>
      <p className="text-[13px] text-sub mt-1">{checkedCount}건 · 내가 확인했어요</p>
    </div>
    {sentCount + checkedCount > 0 && <div className="[grid-column:1/-1] text-[13px] leading-5 text-sub">
      사업장이 지급했다고 알린 전체 금액은 두 칸을 더한 {won(sentAmount + checkedAmount)}이에요.{sentCount > 0 && ' 계좌에 들어왔으면 아래 내역에서 입금 확인을 눌러 주세요.'}
    </div>}
  </section>;
}
