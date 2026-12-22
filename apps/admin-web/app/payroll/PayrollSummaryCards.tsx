import { Card } from '../../components/ui';
import { won } from '../../lib/format';

// 급여 첫 줄 합계(깎기 8 ①, 2026-12-22): 사장님이 지금 처리할 금액이 먼저 보이게 한다.
// 예전에는 '지급 예정 0원'(승인한 것만)이 크고 '검토 전 예상 N명 · 금액 별도'가 작아서, 이 달 급여가 0원인지
// 1,205만원인지 헷갈렸다. 검토할 직원이 있으면 그 금액을 맨 위 넓은 칸에 크게 두고, '검토 시작'으로 첫 카드에 바로 간다.
// 색은 기본색 A 규칙: '지급 완료' 합계는 초록(text-success), 금액은 먹색(통합 리허설 12/22 맞춤).
// 금액 계산은 page.tsx 가 하던 그대로(pending·previewAmount·completed) — 보여 주는 순서와 크기만 바꿨다.
export function PayrollSummaryCards({ pending, unsettledCount, previewCount, previewAmount, attendanceCheckCount, completed, collecting, reviewHref }: {
  pending: number; unsettledCount: number; previewCount: number; previewAmount: number; attendanceCheckCount: number; completed: number;
  /** 이번 달(집계 중) — 아직 승인할 수 없어 '검토할 급여' 대신 '이번 달 예상'이라고 부른다 */
  collecting: boolean;
  /** 승인할 수 있는 첫 직원 카드로 가는 주소. 승인 권한이 없거나 승인할 카드가 없으면 null */
  reviewHref: string | null;
}) {
  const pendingText = pending === 0 && unsettledCount > 0 ? '—' : won(pending);
  const notes = <>
    {unsettledCount > 0 && <p className="mt-1 text-[0.8125rem] font-bold text-amber-700">금액 미정 {unsettledCount}명 제외</p>}
    {attendanceCheckCount > 0 && <p className="mt-1 text-[0.8125rem] text-amber-700">근태 확인 필요 {attendanceCheckCount}명</p>}
  </>;
  if (previewCount === 0) return <div className="grid grid-cols-2 gap-3 mb-3">
    <Card>
      <p className="text-label text-sub">지급 예정</p>
      <p className="text-title font-extrabold mt-1 whitespace-nowrap">{pendingText}</p>
      {notes}
    </Card>
    <Card><p className="text-label text-sub">지급 완료</p><p className="text-title font-extrabold text-success mt-1">{won(completed)}</p></Card>
  </div>;
  return <div className="mb-3 space-y-3">
    <Card className="border border-primary/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-label font-bold text-primary">{collecting ? `이번 달 예상 · ${previewCount}명` : `검토할 급여 · ${previewCount}명`}</p>
          <p className="mt-1 text-display font-extrabold text-ink whitespace-nowrap">{won(previewAmount)}</p>
          <p className="mt-1 text-[0.8125rem] text-sub">{collecting ? '세전 예상액이에요. 다음 달에 검토하고 승인해요.' : '세전 예상액이에요. 승인하면 지급 예정으로 옮겨져요.'}</p>
          {notes}
        </div>
        {reviewHref && <a href={reviewHref} className="inline-flex min-h-11 shrink-0 items-center rounded-xl bg-primary px-4 text-label font-extrabold text-white">검토 시작 ↓</a>}
      </div>
    </Card>
    <div className="grid grid-cols-2 gap-3">
      <Card className="p-4"><p className="text-[0.8125rem] text-sub">지급 예정</p><p className="text-body font-extrabold mt-0.5 whitespace-nowrap">{pendingText}</p></Card>
      <Card className="p-4"><p className="text-[0.8125rem] text-sub">지급 완료</p><p className="text-body font-extrabold text-success mt-0.5">{won(completed)}</p></Card>
    </div>
  </div>;
}
