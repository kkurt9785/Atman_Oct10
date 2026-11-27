import Link from 'next/link';
import { GigWorkTabs } from '@/components/gig/GigWorkTabs';
import { getShop } from '@/lib/db/shop';
import { getSiteWorkerRosters } from '@/lib/db/site-gig-staff';
import { SiteWorkerRosters } from './SiteWorkerRosters';

export default async function SiteStaffPage() {
  const [sites, shop] = await Promise.all([getSiteWorkerRosters(), getShop()]);
  return <main className="mx-auto max-w-3xl px-4 pb-24">
    <header className="mt-3">
      <h1 className="text-display font-extrabold text-ink">현장별 근무자</h1>
      {shop?.mode === 'gig' ? <GigWorkTabs active="sites" /> :
        <Link href="/staff" className="inline-flex min-h-11 items-center font-bold text-primary">← 직원 관리</Link>}
    </header>
    <SiteWorkerRosters sites={sites} />
  </main>;
}
