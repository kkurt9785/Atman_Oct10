'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { Shift } from '@/app/shifts/page';
import { supabase } from '@/lib/supabase';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { FacilitySheet } from '@/components/shifts/FacilitySheet';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { homeRoster } from '@/lib/home-roster';
import { displayRoleLabel } from '@/lib/roles';
import { shiftListPayNotice } from '@/lib/shift-pay-basis';
import { slotLabel } from '@/lib/work-agenda';
import { compareShifts } from '@/lib/shift-discovery';
import { facilityName, hasStarted } from '@/lib/shift-display';
import { loadPublicFlags, type PublicFlags } from '@/lib/public-flags';
import { useSheetBackClose } from '@/lib/use-sheet-back';

// 홈에서 바로 지원 — 근무 찾기 메뉴를 거치지 않는다(2026-12-09, 근무 찾기·지원 3 → 2: 카드의 지원하기 1 + 시트의 지원하기 1).
// 목록은 근무 찾기(/shifts)와 같은 RPC·같은 거름(이미 지원한 공고·시작한 공고 제외)이고, 가까운 날짜 순 두 장이다.
// 2026-12-22 깎기 8: 제목을 '나에게 맞는 근무' → '내 조건 공고'로, 기준(내가 고른 직군·지역·날짜순)을 제목 아래 한 줄로 드러낸다.
// 예전 '지난 근무와 같은 시간 공고 한 장 더'(이력으로 카드를 고름)는 뺐다 — 근무자가 정한 조건 밖의 기준이라 '추천'으로 읽힐 수 있다(v8 검토 ⑤-2).
// 공표 정보(직업안정법 §25)는 카드 배지와 지원 시트가 근무 찾기와 똑같이 보여 준다.
const PICKS = 2;
type State = 'loading' | 'ready' | 'fallback';

export function HomeShiftPicks({ onApplied }: { onApplied?: () => void }) {
  const [state, setState] = useState<State>('loading');
  const [workerRole, setWorkerRole] = useState<string | null>(null);
  const [open, setOpen] = useState<Shift[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const total = open.length;
  const shifts = useMemo(() => open.slice(0, PICKS), [open]);
  const [flags, setFlags] = useState<Map<string, PublicFlags>>(new Map());
  const [selected, setSelected] = useState<Shift | null>(null);
  const [facilityInfo, setFacilityInfo] = useState<{ id: string; name: string; shiftId: string } | null>(null);
  useSheetBackClose(Boolean(selected || facilityInfo), () => { setSelected(null); setFacilityInfo(null); });

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error();
        const { data: worker, error: workerError } = await supabase.from('workers').select('id, role, verification_status').eq('auth_user_id', user.id).maybeSingle();
        if (workerError) throw workerError;
        // 근무 찾기와 같은 문 — 간호사·조무사·약사는 바로, 그 밖의 직군은 승인(약국 사무·전산은 이력서) 뒤에 공고가 보인다.
        // 아직 못 보는 사람에게는 예전 '근무 찾기 →' 카드를 그대로 둔다(근무 찾기 화면이 다음 할 일을 안내한다)
        const progressiveRole = worker?.role === 'rn' || worker?.role === 'na' || worker?.role === 'pharmacist';
        if (!worker || (!progressiveRole && worker.verification_status !== 'approved')) { if (alive) setState('fallback'); return; }
        const [{ data: appData, error: applicationsError }, { data: rows, error: discoveryError }, prefs] = await Promise.all([
          supabase.from('shift_applications').select('shift_id').eq('worker_id', worker.id).in('status', ['applied', 'accepted']),
          supabase.rpc('get_nearby_open_shifts_secure', { p_lat: null, p_lng: null, p_pref_labels: null }),
          // 제목 아래 '내 조건' 줄에 쓸 지역 이름 — 근무 찾기 화면과 같은 행을 읽기만 한다. 못 읽어도 목록은 그대로 그린다
          readAreaLabels(user.id),
        ]);
        if (applicationsError || discoveryError) throw new Error();
        const applied = new Set((appData ?? []).map((row: { shift_id: string }) => row.shift_id));
        const open = ((rows ?? []) as Record<string, unknown>[])
          .map((row) => ({
            ...row,
            facilities: { name: row.facility_name as string, address_text: row.address_text as string | null },
            distance_km: typeof row.distance_m === 'number' ? row.distance_m / 1000 : null,
          }) as unknown as Shift)
          .filter((shift) => !applied.has(shift.id) && !hasStarted(shift))
          .sort((a, b) => compareShifts(a, b, 'date'));
        if (!alive) return;
        setWorkerRole(worker.role);
        setAreas(prefs);
        setOpen(open);
        setState('ready');
      } catch { if (alive) setState('fallback'); }
    })();
    return () => { alive = false; };
  }, []);

  // 지원 뒤 앞으로 당겨진 카드에도 같은 공표 배지를 붙인다.
  useEffect(() => {
    if (!shifts.length) return;
    let alive = true;
    void loadPublicFlags(shifts.map(shift => shift.facility_id)).then(map => {
      if (alive && map) setFlags(map);
    }, () => undefined);
    return () => { alive = false; };
  }, [shifts]);

  function handleApplied(shiftId: string) {
    setOpen(current => current.filter(shift => shift.id !== shiftId));
    onApplied?.();
  }

  if (state === 'fallback') return <section className="mt-6 rounded-2xl bg-primary/5 p-5"><h2 className="text-lg font-extrabold">내 조건 공고 보기</h2><p className="mt-2 text-sm leading-6 text-sub">설정한 지역을 함께 보고, 가능한 날짜·거리·시급으로 골라보세요.</p><Link href="/shifts" className="mt-4 flex min-h-12 items-center justify-center rounded-xl bg-ink font-bold text-white">근무 찾기 →</Link></section>;

  const payNotice = shiftListPayNotice(shifts);

  // 내 조건 한 줄: 직군 · 지역(둘째부터는 'N곳') · 날짜순. 누르면 지역 설정 — 조건을 근무자가 직접 정한다는 것을 보이게
  const condition = [displayRoleLabel(workerRole), areas.length ? (areas.length > 1 ? `${areas[0]} 외 ${areas.length - 1}곳` : areas[0]) : '', '날짜순'].filter(Boolean).join(' · ');

  return <section aria-label="내 조건 공고" className="mt-3">
    {/* 머리 줄은 제목 높이만 차지한다 — '모두 보기'는 -my-2 로 누르는 칸 44px을 그대로 두고 위아래 여백에 겹친다 */}
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <h2 className="text-lg font-extrabold">내 조건 공고</h2>
      {state === 'ready' && total > 0 && <Link href="/shifts" className="-my-2 flex min-h-11 items-center text-sm font-bold text-primary">{total > shifts.length ? `${total}건 모두 보기 →` : '근무 찾기 →'}</Link>}
    </div>
    {state === 'ready' && <p className="mb-3 text-xs leading-normal text-sub"><Link href="/settings/location" aria-label={`내 조건 ${condition} · 지역 바꾸기`} className="font-bold text-ink underline decoration-line underline-offset-2">{condition}</Link>{shifts.length > 0 && <> · {payNotice.header}</>}</p>}
    {state === 'loading' && <p role="status" className="rounded-2xl bg-white p-5 text-sm text-sub">내 조건 공고를 불러오고 있어요…</p>}
    {state === 'ready' && shifts.map(shift => <div key={shift.id}>
      <ShiftCard shift={shift} slotName={slotLabel(shift.start_time, workerRole)} onApply={() => setSelected(shift)} onFacility={() => setFacilityInfo({ id: shift.facility_id, name: facilityName(shift), shiftId: shift.id })} showRole={false} flags={flags.get(shift.facility_id)} showDeductionNotice={false} showPayBasis={!payNotice.sharedBasis} />
    </div>)}
    {/* 7일 요약은 첫 공고 카드 아래 — 375×667 첫 화면에서 첫 공고의 공고 상세 버튼이 시연 띠에 가리지 않게(T3-02b) */}
    {state === 'ready' && total > 0 && <div data-home-roster="1" className="mb-3 rounded-[20px] bg-deep p-4 text-white">
      <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-bold">
        <p>오늘부터 7일 · 첫 시작 시각</p>
        <p className="text-[13px] text-peach">{displayRoleLabel(workerRole)}</p>
      </div>
      <dl className="mt-3 grid grid-cols-3 divide-x divide-white/20">
        {homeRoster(open, workerRole).map(cell => <div key={cell.key} className="text-center">
          <dt className="text-[13px] text-white/75">{cell.name}</dt>
          <dd className="text-[22px] font-extrabold tabular-nums">{cell.count}<span className="ml-0.5 text-xs">건</span></dd>
          {cell.first && <dd className="text-xs tabular-nums text-white/75">{cell.first}</dd>}
        </div>)}
      </dl>
    </div>}
    {state === 'ready' && shifts.length === 0 && <div className="rounded-2xl bg-white p-5">
      <p className="font-bold">지금 내 조건에 맞는 공고가 없어요</p>
      <p className="mt-1 text-sm leading-6 text-sub">설정한 지역에 새 공고가 올라오면 여기에 보여요.</p>
      <Link href="/shifts" className="mt-2 flex min-h-11 items-center font-bold text-primary">근무 찾기에서 지역·날짜 바꿔 보기 →</Link>
    </div>}
    {selected && <ApplySheet shift={selected} slotName={slotLabel(selected.start_time, workerRole)} onClose={() => setSelected(null)} onSuccess={handleApplied} />}
    {facilityInfo && <FacilitySheet facilityId={facilityInfo.id} facilityName={facilityInfo.name} shiftId={facilityInfo.shiftId} onClose={() => setFacilityInfo(null)} />}
  </section>;
}

// '내 조건' 줄의 지역 이름(worker_location_prefs.locations 의 label). 읽기 실패·빈 값은 빈 목록 — 공고 목록을 막지 않는다
async function readAreaLabels(userId: string): Promise<string[]> {
  try {
    const { data } = await supabase.from('worker_location_prefs').select('locations').eq('worker_id', userId).maybeSingle();
    const locations = (data as { locations?: unknown } | null)?.locations;
    return Array.isArray(locations) ? locations.map(item => (item as { label?: unknown })?.label).filter((label): label is string => typeof label === 'string' && label.length > 0) : [];
  } catch { return []; }
}
