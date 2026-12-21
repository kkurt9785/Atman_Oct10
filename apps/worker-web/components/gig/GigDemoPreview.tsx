'use client';

import { GigArchive } from './GigArchive';
import { demoGigPreview } from '@/lib/gig-demo-preview';
import { returnSummary } from '@/lib/gig-return';
import { useDemoSession } from '@/lib/demo-session';

// 초대 근무 시연에서 초대를 수락하기 전에도 탭 역할에 맞는 예시를 보여 준다.
// 오늘 탭(today)은 하루 근무 카드만, 근태·지급 탭(settlement)은 사업장별 지급·수락 기록만 기본 접힘으로 둔다.
// 버튼은 아무것도 저장하지 않는다. 시연 계정이 아니면 아무것도 그리지 않는다.
export function GigDemoPreview({ today, tab = 'today' }: { today?: string; tab?: 'today' | 'settlement' }) {
  const demo = useDemoSession();
  if (demo !== 'gig') return null;
  const { reply, sites, entries } = demoGigPreview(today);
  const { when, pay } = returnSummary(reply);
  const summaryTitle = tab === 'settlement' ? '수락 후 지급·수락 기록 예시 보기' : '수락 후 오늘 근무 예시 보기';
  return <details aria-label="시연 예시" className="group mt-3 rounded-2xl bg-white p-4 text-left shadow-sm">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-[14px] font-extrabold text-ink [&::-webkit-details-marker]:hidden">
      <span>{summaryTitle}</span>
      <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-extrabold text-primary">시연 예시 ▾</span>
    </summary>
    <div className="mt-3 hidden group-open:block">
      <p className="rounded-xl bg-primary/5 px-3 py-2 text-[12px] font-bold leading-normal text-primary">시연 예시 · 초대를 수락하면 이렇게 보여요. 이 예시는 저장되거나 사업장에 보내지지 않아요.</p>
      {tab === 'today' ? (
        <article className="mt-3 rounded-2xl border border-line bg-white p-4 [overflow-wrap:anywhere]">
          <p className="text-[12px] font-bold text-primary">다시 함께하는 근무 · {reply.site}</p>
          <h3 className="mt-1 text-[18px] font-extrabold text-ink">{reply.title}</h3>
          <p className="mt-2 text-[14px] font-bold text-ink">{when}</p>
          <p className="mt-1 text-[14px] text-sub">{pay}</p>
          <p className="mt-3 text-[13px] leading-normal text-sub">이미 배정된 하루 근무예요. 수락하면 이 사업장과의 대화에 답장이 남아요.</p>
          <button type="button" disabled className="mt-2 min-h-11 w-full rounded-xl bg-primary px-3 text-[14px] font-bold text-white opacity-60">수락 답장 보내기 · 시연에서는 보내지 않아요</button>
        </article>
      ) : (
        <GigArchive sites={sites} entries={entries} onConfirm={async () => '시연 예시라 저장하지 않아요.'} />
      )}
    </div>
  </details>;
}
