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
import { repeatSlot } from '@/lib/repeat-slot';
import { compareShifts } from '@/lib/shift-discovery';
import { facilityName, hasStarted } from '@/lib/shift-display';
import { loadPublicFlags, type PublicFlags } from '@/lib/public-flags';
import { useSheetBackClose } from '@/lib/use-sheet-back';

// 홈에서 바로 지원 — 근무 찾기 메뉴를 거치지 않는다(2026-12-09, 근무 찾기·지원 3 → 2: 카드의 지원하기 1 + 시트의 지원하기 1).
// 목록은 근무 찾기(/shifts)와 같은 RPC·같은 거름(이미 지원한 공고·시작한 공고 제외)이고, 가까운 날짜 순 두 장 뒤에 최근 근무와 같은 시간의 공고를 최대 한 장 더 보여 준다.
// 공표 정보(직업안정법 §25)는 카드 배지와 지원 시트가 근무 찾기와 똑같이 보여 준다.
const PICKS = 2;
type State = 'loading' | 'ready' | 'fallback';

export function HomeShiftPicks({ onApplied }: { onApplied?: () => void }) {
  const [state, setState] = useState<State>('loading');
  const [workerRole, setWorkerRole] = useState<string | null>(null);
  const [open, setOpen] = useState<Shift[]>([]);
  const [repeatId, setRepeatId] = useState<string | null>(null);
  const total = open.length;
  const shifts = useMemo(() => open.filter((shift, i) => i < PICKS || shift.id === repeatId), [open, repeatId]);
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
        const [{ data: appData, error: applicationsError }, { data: rows, error: discoveryError }] = await Promise.all([
          supabase.from('shift_applications').select('shift_id').eq('worker_id', worker.id).in('status', ['applied', 'accepted']),
          supabase.rpc('get_nearby_open_shifts_secure', { p_lat: null, p_lng: null, p_pref_labels: null }),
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
        setOpen(open);
        setState('ready');
        // 첫 두 장은 먼저 그린다. 이력 조회 실패가 일반 지원을 막지 않게 한다.
        if (open.length <= PICKS) return;
        try {
          const { data, error } = await supabase.from('shift_applications')
            .select('shifts(facility_id,required_role,start_time,end_time,is_overnight,status)')
            .eq('worker_id', worker.id).eq('status', 'completed').not('checked_out_at', 'is', null)
            .order('checked_out_at', { ascending: false }).limit(1).maybeSingle();
          if (error || !alive) return;
          const last = Array.isArray(data?.shifts) ? data.shifts[0] : data?.shifts;
          if (!last || last.status === 'cancelled' || last.required_role !== worker.role) return;
          const extra = repeatSlot(open, PICKS, last);
          if (!extra) return;
          setRepeatId(extra.id);
        } catch { /* 이력은 선택 사항이다. */ }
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

  if (state === 'fallback') return <section className="mt-6 rounded-2xl bg-primary/5 p-5"><h2 className="text-lg font-extrabold">나에게 맞는 근무 찾기</h2><p className="mt-2 text-sm leading-6 text-sub">설정한 지역을 함께 보고, 가능한 날짜·거리·시급으로 골라보세요.</p><Link href="/shifts" className="mt-4 flex min-h-12 items-center justify-center rounded-xl bg-ink font-bold text-white">근무 찾기 →</Link></section>;

  const payNotice = shiftListPayNotice(shifts);

  return <section aria-label="나에게 맞는 근무" className="mt-3">
    {/* 머리 줄은 제목 높이만 차지한다 — '모두 보기'는 -my-2 로 누르는 칸 44px을 그대로 두고 위아래 여백에 겹친다 */}
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <h2 className="text-lg font-extrabold">나에게 맞는 근무</h2>
      {state === 'ready' && total > 0 && <Link href="/shifts" className="-my-2 flex min-h-11 items-center text-sm font-bold text-primary">{total > shifts.length ? `${total}건 모두 보기 →` : '근무 찾기 →'}</Link>}
    </div>
    {state === 'ready' && shifts.length > 0 && <p className="mb-3 text-xs leading-normal text-sub">{payNotice.header}</p>}
    {state === 'loading' && <p role="status" className="rounded-2xl bg-white p-5 text-sm text-sub">맞는 근무를 불러오고 있어요…</p>}
    {state === 'ready' && shifts.map(shift => <div key={shift.id}>
      {shift.id === repeatId && <p className="mb-2 text-sm font-bold text-primary">지난 근무와 사업장·직군·시간이 같아요</p>}
      <ShiftCard shift={shift} slotName={slotLabel(shift.start_time, workerRole)} onApply={() => setSelected(shift)} onFacility={() => setFacilityInfo({ id: shift.facility_id, name: facilityName(shift), shiftId: shift.id })} showRole={shift.id === repeatId} flags={flags.get(shift.facility_id)} showDeductionNotice={false} showPayBasis={!payNotice.sharedBasis} />
    </div>)}
    {/* 7일 요약은 첫 공고 카드 아래 — 375×667 첫 화면에서 첫 공고의 공고 상세 버튼이 시연 띠에 가리지 않게(T3-02b) */}
    {state === 'ready' && total > 0 && <div data-home-roster="1" className="mb-3 rounded-[20px] bg-[#102B56] p-4 text-white">
      <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-bold">
        <p>오늘부터 7일 · 첫 시작 시각</p>
        <p className="text-[13px] text-blue-100">{displayRoleLabel(workerRole)}</p>
      </div>
      <dl className="mt-3 grid grid-cols-3 divide-x divide-white/20">
        {homeRoster(open, workerRole).map(cell => <div key={cell.key} className="text-center">
          <dt className="text-[13px] text-blue-100">{cell.name}</dt>
          <dd className="text-[22px] font-extrabold tabular-nums">{cell.count}<span className="ml-0.5 text-xs">건</span></dd>
          {cell.first && <dd className="text-xs tabular-nums text-blue-100">{cell.first}</dd>}
        </div>)}
      </dl>
    </div>}
    {state === 'ready' && shifts.length === 0 && <div className="rounded-2xl bg-white p-5">
      <p className="font-bold">지금 맞는 근무가 없어요</p>
      <p className="mt-1 text-sm leading-6 text-sub">설정한 지역에 새 공고가 올라오면 여기에 보여요.</p>
      <Link href="/shifts" className="mt-2 flex min-h-11 items-center font-bold text-primary">근무 찾기에서 지역·날짜 바꿔 보기 →</Link>
    </div>}
    {selected && <ApplySheet shift={selected} slotName={slotLabel(selected.start_time, workerRole)} onClose={() => setSelected(null)} onSuccess={handleApplied} />}
    {facilityInfo && <FacilitySheet facilityId={facilityInfo.id} facilityName={facilityInfo.name} shiftId={facilityInfo.shiftId} onClose={() => setFacilityInfo(null)} />}
  </section>;
}
