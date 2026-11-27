import Link from 'next/link';

type WorkTab = 'work' | 'people' | 'sites';
export function GigWorkTabs({ active }: { active: WorkTab }) {
  const item = (key: WorkTab, href: string, label: string) => <Link href={href} aria-current={active === key ? 'page' : undefined}
    className={`flex h-10 flex-1 items-center justify-center rounded-xl text-[0.875rem] font-extrabold ${active === key ? 'bg-white text-ink shadow-sm' : 'text-sub'}`}>{label}</Link>;
  return <nav aria-label="근무와 근무자" className="mt-3 flex gap-1 rounded-2xl bg-line/60 p-1">
    {item('work', '/gig-work', '근무')}
    {item('people', '/staff?view=contract&entry=gigworker', '근무자')}
    {item('sites', '/staff/sites', '현장별 근무자')}
  </nav>;
}
