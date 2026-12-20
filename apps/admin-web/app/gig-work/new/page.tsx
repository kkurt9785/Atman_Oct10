import { getAdminContext } from '@/lib/admin-auth';
import Link from 'next/link';
import { getGigProject, recentGigTemplates } from '@/lib/db/gig-projects';
import { nextGigDraft } from '@/lib/gig-return';
import { todayKST } from '@/lib/date';
import { redirect } from 'next/navigation';
import { getShop } from '@/lib/db/shop';
import { ManageBackLink } from '@/components/ManageBackLink';
import { GigProjectForm } from '@/components/gig/GigProjectForm';

// 근무 건 만들기. 만들면 상세로 넘어가 사람을 넣는다.
export default async function NewGigProjectPage({ searchParams }: { searchParams: Promise<{ repeat?: string }> }) {
  const shop = await getShop();
  if (!shop) redirect('/setup/claim-facility');
  const { repeat } = await searchParams;
  const context = repeat ? await getAdminContext() : null;
  const source = shop.mode === 'gig' && context?.canViewPayroll && context.accessRole !== 'sales' &&
    typeof repeat === 'string' && /^[a-f0-9-]{36}$/i.test(repeat) ? await getGigProject(repeat) : null;
  const draft = source && nextGigDraft(source, todayKST());
  const templates = shop.mode === 'gig' && !repeat ? await recentGigTemplates() : [];
  return <main className="px-4 pb-28">
    <ManageBackLink href={shop.mode === 'gig' ? '/gig-work' : '/staff?view=contract'} label={shop.mode === 'gig' ? '근무' : '직원 관리'} />
    <div className="mt-3 mb-5 px-1"><p className="text-label font-bold text-primary">{shop.name}</p><h1 className="text-display font-extrabold text-ink">새 근무 만들기</h1><p className="mt-1 text-label leading-5 text-sub">행사나 반복 근무를 먼저 만들고, 다음 화면에서 여러 명을 한 번에 넣어요. 시급은 이 근무 공통이에요.</p></div>
    {templates.length > 0 && <details className="mb-3 rounded-xl bg-white px-4">
      <summary className="cursor-pointer py-3 text-sm font-bold text-primary">최근 근무 조건 가져오기</summary>
      {templates.map(item => <Link key={item.id} prefetch={false} href={`/gig-work/new?repeat=${item.id}`}
        className="flex min-h-11 items-center justify-between gap-3 border-t border-line py-2 text-sm text-ink">
        <span className="break-all">{item.title}</span><span className="shrink-0 text-xs text-sub">{item.startsOn} 시작</span>
      </Link>)}
    </details>}
    {repeat && <p role="status" className="mb-3 rounded-xl bg-white p-3 text-sm leading-6 text-ink">{draft
      ? '같은 요일로 기간을 옮겼어요. 날짜와 시급을 확인해 주세요. 근무자와 메모는 가져오지 않았어요.'
      : '이 근무의 조건을 가져올 수 없어요. 새로 입력해 주세요.'}</p>}
    <div className="rounded-2xl bg-white p-5 shadow-card"><GigProjectForm key={draft ? source?.id : 'blank'} mode="create" draft={draft ?? undefined} /></div>
  </main>;
}
