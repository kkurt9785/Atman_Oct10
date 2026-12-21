// 지급 목록을 못 읽었을 때 지급 관리 화면 안에 보이는 안내. 금액·지급 기록 버튼은 그리지 않는다(깎기2 7번).
export function PayoutLoadError({ retryHref, homeLabel }: { retryHref: string; homeLabel: string }) {
  return <section role="alert" className="mt-3 rounded-2xl bg-white p-6 text-center shadow-card">
    <p className="text-body font-bold text-ink">지급 내역을 불러오지 못했어요</p>
    <p className="mt-2 text-label leading-5 text-sub">잠시 뒤 다시 불러와 주세요. 금액과 지급 기록 버튼은 내역을 불러온 뒤에 보여요.</p>
    <div className="mt-5 flex flex-col gap-2">
      <a href={retryHref} className="flex min-h-11 items-center justify-center rounded-xl bg-primary px-6 text-label font-bold text-white">다시 불러오기</a>
      <a href="/" className="flex min-h-11 items-center justify-center text-sm font-bold text-primary underline">{homeLabel}</a>
    </div>
  </section>;
}
