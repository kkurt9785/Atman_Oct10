'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Shift } from '@/app/shifts/page';
import { supabase } from '@/lib/supabase';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { FacilitySheet } from '@/components/shifts/FacilitySheet';
import { ShiftCard } from '@/components/shifts/ShiftCard';
import { compareShifts } from '@/lib/shift-discovery';
import { facilityName, hasStarted } from '@/lib/shift-display';
import { loadPublicFlags, type PublicFlags } from '@/lib/public-flags';
import { useSheetBackClose } from '@/lib/use-sheet-back';

// 홈에서 바로 지원 — 근무 찾기 메뉴를 거치지 않는다(2026-12-09, 근무 찾기·지원 3 → 2: 카드의 지원하기 1 + 시트의 지원하기 1).
// 목록은 근무 찾기(/shifts)와 같은 RPC·같은 거름(이미 지원한 공고·시작한 공고 제외)이고, 가까운 날짜 순으로 두 장만 보여 준다.
// 공표 정보(직업안정법 §25)는 카드 배지와 지원 시트가 근무 찾기와 똑같이 보여 준다.
const PICKS = 2;
type State = 'loading' | 'ready' | 'fallback';

export function HomeShiftPicks({ onApplied }: { onApplied?: () => void }) {
  const [state, setState] = useState<State>('loading');
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [total, setTotal] = useState(0);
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
        const picks = open.slice(0, PICKS);
        setShifts(picks); setTotal(open.length); setState('ready');
        void loadPublicFlags(picks.map((shift) => shift.facility_id)).then((map) => { if (alive && map) setFlags(map); }, () => undefined);
      } catch { if (alive) setState('fallback'); }
    })();
    return () => { alive = false; };
  }, []);

  function handleApplied(shiftId: string) {
    setShifts((current) => current.filter((shift) => shift.id !== shiftId));
    setTotal((count) => Math.max(0, count - 1));
    setSelected(null);
    onApplied?.();
  }

  if (state === 'fallback') return <section className="mt-6 rounded-2xl bg-primary/5 p-5"><h2 className="text-lg font-extrabold">나에게 맞는 근무 찾기</h2><p className="mt-2 text-sm leading-6 text-sub">설정한 지역을 함께 보고, 가능한 날짜·거리·시급으로 골라보세요.</p><Link href="/shifts" className="mt-4 flex min-h-12 items-center justify-center rounded-xl bg-ink font-bold text-white">근무 찾기 →</Link></section>;

  return <section aria-label="나에게 맞는 근무" className="mt-6">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h2 className="text-lg font-extrabold">나에게 맞는 근무</h2>
      {state === 'ready' && total > 0 && <Link href="/shifts" className="flex min-h-11 items-center text-sm font-bold text-primary">{total > shifts.length ? `${total}건 모두 보기 →` : '근무 찾기 →'}</Link>}
    </div>
    {state === 'loading' && <p role="status" className="rounded-2xl bg-white p-5 text-sm text-sub">맞는 근무를 불러오고 있어요…</p>}
    {state === 'ready' && shifts.map((shift) => <ShiftCard key={shift.id} shift={shift} onApply={() => setSelected(shift)} onFacility={() => setFacilityInfo({ id: shift.facility_id, name: facilityName(shift), shiftId: shift.id })} flags={flags.get(shift.facility_id)} />)}
    {state === 'ready' && shifts.length === 0 && <div className="rounded-2xl bg-white p-5">
      <p className="font-bold">지금 맞는 근무가 없어요</p>
      <p className="mt-1 text-sm leading-6 text-sub">설정한 지역에 새 공고가 올라오면 여기에 보여요.</p>
      <Link href="/shifts" className="mt-2 flex min-h-11 items-center font-bold text-primary">근무 찾기에서 지역·날짜 바꿔 보기 →</Link>
    </div>}
    {selected && <ApplySheet shift={selected} onClose={() => setSelected(null)} onApplied={() => handleApplied(selected.id)} />}
    {facilityInfo && <FacilitySheet facilityId={facilityInfo.id} facilityName={facilityInfo.name} shiftId={facilityInfo.shiftId} onClose={() => setFacilityInfo(null)} />}
  </section>;
}
