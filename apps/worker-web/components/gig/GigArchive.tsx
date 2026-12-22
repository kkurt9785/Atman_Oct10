'use client';

import Link from 'next/link';
import { useState } from 'react';
import { archiveDate, archiveLabel, buildGigArchive, type ArchiveEntry, type ArchiveSite } from '@/lib/gig-archive';
import { payoutDateKST, won } from '@/lib/gig-pay';
import { PayoutDetail } from './PayoutDetail';

function SavedTerms({ site }: { site: ArchiveSite }) {
  const s = site.snapshot;
  if (!s) return null;
  const basis = s.payBasis === 'hourly' ? '시급' : s.payBasis === 'daily' ? '일급' : s.payBasis === 'monthly' ? '월급' : '';
  return <details className="border-t border-line text-[13px] leading-5 text-sub">
    <summary className="min-h-11 cursor-pointer py-3 font-bold text-ink">{site.name} · {payoutDateKST(s.acceptedAt ?? null, null)} 수락</summary>
    <p>{s.contractStart ?? '시작일 미정'} ~ {s.contractEnd ?? '종료일 미정'}</p>
    <p>{s.startTime && s.endTime ? `${s.startTime.slice(0, 5)}–${s.endTime.slice(0, 5)}${s.endTime <= s.startTime ? ' (다음 날)' : ''}` : '시간 미정'} · {s.breakMinutes == null ? '휴게 미정' : `휴게 ${s.breakMinutes}분`}</p>
    <p className="mb-3">{basis && s.payRate ? `${basis} ${won(s.payRate)}` : '급여 기준 미정'}</p>
  </details>;
}

export function GigArchive({ sites, entries, onConfirm }: {
  sites: ArchiveSite[]; entries: ArchiveEntry[]; onConfirm: (id: string, received: boolean) => Promise<string>;
}) {
  const [scope, setScope] = useState('');
  const [limit, setLimit] = useState(10);
  const { rows, regulars, owners } = buildGigArchive(sites, entries);
  const selected = owners.has(scope) ? scope : '';
  const visible = selected ? rows.filter(item => item.staffId === selected) : rows;
  const saved = sites.filter(site => site.snapshot && (!selected || site.staffId === selected));
  function choose(id: string) { setScope(id); setLimit(10); }
  return <section id="gig-archive" aria-labelledby="gig-archive-title" className="mt-3 scroll-mt-4 rounded-2xl bg-white p-5 shadow-sm [overflow-wrap:anywhere]">
    {regulars.length > 0 && <>
      <h2 className="text-[17px] font-extrabold text-ink">내 단골 사업장</h2>
      <p className="mt-1 text-[13px] leading-5 text-sub">연결 중이고 지급 완료 기록이 두 건 이상인 곳이에요.</p>
      <ul className="mb-4 mt-2 divide-y divide-line">{regulars.map(site => <li key={site.staffId} className="flex items-center gap-2">
        <button type="button" aria-pressed={selected === site.staffId} onClick={() => choose(selected === site.staffId ? '' : site.staffId)} className="min-h-11 min-w-0 flex-1 py-2 text-left text-sm font-bold text-ink aria-pressed:text-primary">{site.name} · 지급 {site.count}건</button>
        <Link href={`/gig/workroom?facility=${encodeURIComponent(site.facilityId!)}`} aria-label={`${site.name} 대화`} className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-sm font-bold text-primary">대화</Link>
      </li>)}</ul>
    </>}
    <h2 className="text-[18px] font-extrabold text-ink" id="gig-archive-title">지급 기록과 수락 조건</h2>
    <p className="mt-1 text-[13px] leading-5 text-sub">사업장이 남긴 지급 기록이에요. 실제 입금은 계좌에서 확인해 주세요.</p>
    {sites.length > 1 && <select value={selected} aria-label="지급 기록을 볼 사업장" onChange={e => choose(e.target.value)} className="mt-3 h-11 w-full rounded-xl border border-line bg-white px-2 text-sm font-bold">
      <option value="">모든 사업장 · {rows.length}건</option>
      {sites.map(site => <option key={site.staffId} value={site.staffId}>{site.name}{site.active ? '' : ' · 이전 기록'}</option>)}
    </select>}
    {visible.length === 0 && <p className="py-3 text-sm text-sub">아직 지급 기록이 없어요.</p>}
    <ol className="divide-y divide-line">{visible.slice(0, limit).map(item => <li key={item.id} className="pt-3">
      <p className="text-sm font-bold text-ink">{owners.get(item.staffId)?.name} · {archiveDate(item.statement) || '지급일 미정'}</p>
      <PayoutDetail statement={item.statement} confirm={{ status: item.confirmation, onConfirm: received => onConfirm(item.id, received) }}
        right={<span className="rounded-lg bg-bg px-2 py-1 text-[13px] font-bold text-sub">{archiveLabel(item)}</span>} />
    </li>)}</ol>
    {visible.length > limit && <button type="button" className="min-h-11 w-full text-sm font-bold text-primary" onClick={() => setLimit(n => n + 10)}>이전 지급 {Math.min(10, visible.length - limit)}건 더 보기</button>}
    <h3 className="mt-3 text-[15px] font-extrabold text-ink">초대 수락 기록</h3>
    <p className="mb-2 mt-1 text-[13px] leading-5 text-sub">초대 당시 저장된 기본 조건이에요. 근로계약서는 사업장에 따로 요청해 주세요.</p>
    {saved.length ? saved.map(site => <SavedTerms key={site.staffId} site={site} />) : <p className="text-[13px] text-sub">저장된 수락 조건이 없어요.</p>}
  </section>;
}
