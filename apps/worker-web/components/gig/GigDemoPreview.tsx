'use client';

import { GigArchive } from './GigArchive';
import { demoGigPreview } from '@/lib/gig-demo-preview';
import { returnSummary } from '@/lib/gig-return';
import { useDemoSession } from '@/lib/demo-session';

// 초대 근무 시연에서 초대를 수락하기 전에도 '하루 근무 답장'과 '사업장별 지급 기록'을 보여 준다(2026-12-20 운영 시연 점검).
// 실제 조회(my_gig_return_shifts·지급 기록)는 시연 계정을 빼므로, 여기서는 화면에만 있는 예시를 읽기 전용으로 그린다.
// 버튼은 아무것도 저장하지 않는다. 시연 계정이 아니면 아무것도 그리지 않는다.
export function GigDemoPreview({ today }: { today?: string }) {
  const demo = useDemoSession();
  if (demo !== 'gig') return null;
  const { reply, sites, entries } = demoGigPreview(today);
  const { when, pay } = returnSummary(reply);
  return <section aria-label="시연 예시" className="mt-3 text-left">
    <p className="rounded-xl bg-primary/5 px-3 py-2 text-[12px] font-bold leading-5 text-primary">시연 예시 · 초대를 수락하면 이렇게 보여요. 이 예시는 저장되거나 사업장에 보내지지 않아요.</p>
    <article className="mt-3 rounded-2xl bg-white p-4 shadow-sm [overflow-wrap:anywhere]">
      <p className="text-[12px] font-bold text-primary">다시 함께하는 근무 · {reply.site}</p>
      <h3 className="mt-1 text-[18px] font-extrabold text-ink">{reply.title}</h3>
      <p className="mt-2 text-[14px] font-bold text-ink">{when}</p>
      <p className="mt-1 text-[14px] text-sub">{pay}</p>
      <p className="mt-3 text-[13px] leading-5 text-sub">이미 배정된 하루 근무예요. 수락하면 이 사업장과의 대화에 답장이 남아요.</p>
      <button type="button" disabled className="mt-2 min-h-11 w-full rounded-xl bg-primary px-3 text-[14px] font-bold text-white opacity-60">수락 답장 보내기 · 시연에서는 보내지 않아요</button>
    </article>
    <GigArchive sites={sites} entries={entries} onConfirm={async () => '시연 예시라 저장하지 않아요.'} />
  </section>;
}
