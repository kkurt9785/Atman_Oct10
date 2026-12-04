'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { SiteWorkerRoster } from '@/lib/db/site-gig-staff';

export function SiteWorkerRosters({ sites }: { sites: SiteWorkerRoster[] }) {
  const [selected, setSelected] = useState('');
  const filter = sites.some(site => site.id === selected) ? selected : '';
  const visible = filter ? sites.filter(site => site.id === filter) : sites;

  if (!sites.length) return <div className="mt-5 rounded-2xl bg-white p-5">
    <p className="font-bold">관리할 현장이 없어요.</p>
    <Link href="/sites/new" className="mt-2 inline-flex min-h-11 items-center font-bold text-primary">＋ 단기 근무 현장 추가</Link>
  </div>;

  return <>
    <p className="mt-3 text-sm text-sub">각 현장에서 직접 등록하거나 초대한 단기 근무자 명단이에요.</p>
    <label className="mt-5 block text-sm font-bold text-sub">조회할 현장
      <select value={filter} onChange={event => setSelected(event.target.value)}
        className="mt-1 block min-h-12 w-full rounded-xl border border-line bg-white px-3 text-base font-bold text-ink">
        <option value="">전체 현장 ({sites.length}곳)</option>
        {sites.map(site => <option key={site.id} value={site.id}>{site.name}{site.address && ` · ${site.address}`}</option>)}
      </select>
    </label>
    <div className="mt-4 grid items-start gap-3 sm:grid-cols-2">
      {visible.map(site => {
        const anchor = site.workers?.length ? 'staff-list' : 'staff-register';
        const next = site.workers === null ? '/membership' : `/staff?view=gig&entry=gigworker#${anchor}`;
        const href = (next: string) => `/notifications/open?${new URLSearchParams({ facility: site.id, next, from: 'sites' })}`;
        return <section key={site.id} aria-labelledby={`site-${site.id}`} className="min-w-0 rounded-2xl bg-white p-4 shadow-sm">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id={`site-${site.id}`} className="break-words text-title font-bold">{site.name}</h2>
            {site.workers && <span className="shrink-0 text-sm font-bold text-primary">{site.workers.length}명</span>}
          </div>
          {site.address && <p className="mt-1 break-words text-xs text-sub">{site.address}</p>}
          {site.workers === null ? <p className="my-3 text-sm text-sub">무료 베타 이용 기간이 끝났어요.</p> :
            site.workers.length === 0 ? <p className="my-3 text-sm text-sub">아직 등록한 단기 근무자가 없어요.</p> :
              <ul className="mt-3 divide-y divide-line border-t border-line">{site.workers.map(worker =>
                <li key={worker.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="break-words text-sm font-bold">{worker.name}</span>
                  <span className="shrink-0 text-xs text-sub">{worker.linked ? '계정 연결' : '계정 미연결'}</span>
                </li>)}</ul>}
          <div className="flex flex-wrap gap-x-4"><Link href={href(next)} prefetch={false} className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-primary">
            {site.workers === null ? '이 현장 이용 현황' : site.workers.length ? '이 현장 근무자 관리' : '이 현장 근무자 등록'} →
          </Link>
          {!site.gig && <Link href={href('/staff?view=shift#shift-list')} prefetch={false} className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-primary">공고로 확정된 오늘 근무자 →</Link>}</div>
        </section>;
      })}
    </div>
  </>;
}
