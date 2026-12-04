'use client';

import { useEffect, useState } from 'react';
import { estimateDays, estimateTemporary, TEMPORARY_BASE, TEMPORARY_EXTRA, TEMPORARY_MAX_DAYS } from '@/lib/pricing-proposal';
import type { EstimateRoster, EstimateSite } from '@/lib/estimate-roster';
import { won } from '@/lib/format';

type Lookup = { key: string; roster?: EstimateRoster; error?: string };

export function UsagePricing({ sites, currentSite, today }: { sites: EstimateSite[] | null; currentSite: string; today: string }) {
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [selected, setSelected] = useState<string[]>(sites?.some(site => site.id === currentSite) ? [currentSite] : []);
  const [manual, setManual] = useState(false);
  const [entered, setEntered] = useState('10');
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [retry, setRetry] = useState(0);
  const days = estimateDays(start, end);
  const params = new URLSearchParams({ start, end });
  selected.forEach(id => params.append('site', id));
  const key = !manual && days && days <= TEMPORARY_MAX_DAYS && selected.length ? params.toString() : '';

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/membership/estimate?' + key, { cache: 'no-store', signal: controller.signal });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body) throw new Error(body?.error || '근무표를 불러오지 못했어요.');
        if (!controller.signal.aborted) setLookup({ key, roster: body });
      } catch (error) {
        if (!controller.signal.aborted) setLookup({ key, error: error instanceof Error && error.message && error.message !== 'Failed to fetch' ? error.message : '근무표를 불러오지 못했어요.' });
      }
    }
    void load();
    return () => controller.abort();
  }, [key, retry]);

  const current = lookup?.key === key ? lookup : null;
  const roster = current?.roster;
  const people = manual ? Number(entered) : roster?.people;
  const estimate = people === undefined ? null : estimateTemporary(people, start, end);
  const inputClass = 'mt-1 block h-11 w-full min-w-0 rounded-xl border px-3 text-base';
  function result() {
    if (!days) return <p>시작일과 종료일을 확인해 주세요.</p>;
    if (days > TEMPORARY_MAX_DAYS) return <p>15일 이상은 이용 기간과 인원을 운영팀에 알려 주세요.</p>;
    if (!manual) {
      if (!sites) return <p role="alert">현장 목록을 불러오지 못했어요. <a href="/membership" className="font-bold text-primary">다시 불러오기</a></p>;
      if (!selected.length) return <p>견적에 포함할 현장을 선택해 주세요.</p>;
      if (current?.error) return <p role="alert">{current.error} <button type="button" className="min-h-11 font-bold text-primary" onClick={() => { setLookup(null); setRetry(value => value + 1); }}>다시 시도</button></p>;
      if (!roster) return <p>선택한 현장의 근무표를 확인하고 있어요…</p>;
      if (people === 0) return <p>배정 인원 0명 · 선택한 기간에 배정된 단기 근무자가 없어요.</p>;
    }
    if (!people || !Number.isInteger(people) || people < 0) return <p>예상 인원을 1명 이상 입력해 주세요.</p>;
    return <>
      {roster && !manual && <p className="break-words text-sm text-sub">{roster.counts.map(site => `${site.name} ${site.count}명`).join(' + ')}{roster.repeated > 0 && ` · 현장 간 중복 ${roster.repeated}건 제외`}</p>}
      <p className="mt-1 font-bold">{manual ? '입력한 인원' : '요금 계산 인원'} {people}명 · {days}일</p>
      {estimate?.quote ? <><p className="mt-1 text-2xl font-extrabold">{won(estimate.quote.total)} <span className="text-xs font-normal text-sub">부가세 포함</span></p>
        <p className="text-xs text-sub">공급가 {won(estimate.quote.net)} + 부가세 {won(estimate.quote.vat)}</p></> :
        <p className="mt-1 font-bold">{people > 50 ? '50명을 초과하면 별도 견적이에요.' : '31~50명이 8일 이상 이용하면 별도 견적이에요.'}</p>}
      {roster && !manual && roster.review.length > 0 && <details className="mt-2 text-sm"><summary className="cursor-pointer font-bold">계정 미연결 동명이인 확인 ({roster.review.length}건)</summary>
        <p className="mt-1 text-sub">같은 이름에 미연결 계정이 있어 각각 계산했어요.</p>
        <ul>{roster.review.map(item => <li key={item.name}>{item.name} · {item.sites.join(', ')}</li>)}</ul>
      </details>}
    </>;
  }
  return <section aria-labelledby="usage-pricing-title" className="mb-5 rounded-2xl border border-primary/20 bg-white p-4">
    <h2 id="usage-pricing-title" className="text-title font-extrabold">단기근무 예상 견적</h2>
    <p className="mt-1 text-sm text-sub">판매 전 검토 중인 금액이에요. 지금은 무료 베타라 청구하지 않고, 현장당 10명까지 기간 제한 없이 쓸 수 있어요.</p>
    <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="인원 계산 방식">
      {['근무표로 계산', '인원 직접 입력'].map((label, i) => <button type="button" key={label} aria-pressed={manual === Boolean(i)} onClick={() => setManual(Boolean(i))}
        className={`min-h-11 rounded-xl border text-sm font-bold ${manual === Boolean(i) ? 'border-primary bg-primary/5 text-primary' : 'border-line text-sub'}`}>{label}</button>)}
    </div>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-sm font-bold">시작일<input type="date" value={start} onChange={e => { const value = e.target.value; setStart(value); if (value > end) setEnd(value); }} className={inputClass}/></label>
      <label className="min-w-0 text-sm font-bold">종료일<input type="date" value={end} min={start} onChange={e => setEnd(e.target.value)} className={inputClass}/></label>
    </div>
    {manual ? <label className="mt-3 block text-sm font-bold">예상 인원<input type="number" min="1" step="1" value={entered} onChange={e => setEntered(e.target.value)} className={inputClass}/></label> :
      <fieldset className="mt-3"><legend className="text-sm font-bold">함께 계산할 현장</legend>
        {sites?.map(site => <label key={site.id} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(site.id)}
          onChange={e => { const checked = e.target.checked; setSelected(ids => checked ? [...ids, site.id] : ids.filter(id => id !== site.id)); }}/>{site.name}</label>)}
      </fieldset>}
    <div aria-live="polite" aria-atomic="true" className="mt-3 rounded-xl bg-bg p-4 text-sm">{result()}</div>
    <details className="mt-2 text-sm text-sub"><summary className="flex min-h-11 cursor-pointer items-center font-bold">인원과 요금 계산 기준</summary>
      <p>근무 시작일을 기준으로 세요. 근무에 배정되면 초대 수락 전에도 포함돼요. 배정 없이 초대만 보낸 사람은 제외해요. 같은 계정은 여러 날·여러 현장에서 일해도 한 번만 세요. 이용 기간에는 쉬는 날도 포함돼요.</p>
      <table className="mt-3 w-full text-right text-xs"><caption className="text-left">기간별 공급가 · 부가세 별도</caption>
        <thead><tr><th className="text-left">인원</th><th>하루</th><th>1주</th><th>2주</th></tr></thead>
        <tbody>{([['10명까지', TEMPORARY_BASE], ['추가 1명당', TEMPORARY_EXTRA]] as const).map(([label, rate]) =>
          <tr key={label} className="border-t border-line"><th className="py-2 text-left">{label}</th><td>{won(rate.day)}</td><td>{won(rate.week)}</td><td>{won(rate.twoWeeks)}</td></tr>)}</tbody>
      </table>
      <p className="mt-2">15일 이상, 50명 초과, 31~50명의 8일 이상 이용은 별도 견적이에요.</p>
    </details>
  </section>;
}
