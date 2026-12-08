'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useSheetBackClose } from '@/lib/use-sheet-back';
import { supabase } from '@/lib/supabase';
import { ApplySheet } from '@/components/shifts/ApplySheet';
import { FacilitySheet } from '@/components/shifts/FacilitySheet';
import { compareShifts, type ShiftSort } from '@/lib/shift-discovery';
import { slotLabel } from '@/lib/work-agenda';
import { WeekRoster } from '@/components/roster/WeekRoster';
import { PHARMACY_SLOT_NAME, addCount, slotOf, upcomingWeek, type RosterCells, type RosterSlot } from '@/lib/roster';
import { dateKST } from '@/lib/date';
import { estimatedShiftPay, overlapsNightPremium } from '@/lib/shared/gig-pay/shift-pay';
import { areaLabel, dateLabel, distanceKm, facilityName, mobilityLabel, timeLabel, hasStarted } from '@/lib/shift-display';
import { SHIFT_ROLE_LABEL, type ShiftRole } from '@/lib/roles';
import { PublicFlagBadges } from '@/components/shifts/PublicFlags';
import { loadPublicFlags, type PublicFlags } from '@/lib/public-flags';

export type Shift = {
  id: string;
  facility_id: string;
  shift_date: string;
  start_time: string;
  end_time: string;
  is_overnight: boolean;
  required_role: ShiftRole;
  hourly_wage: number;
  estimated_total_pay: number;
  description: string;
  department: string | null;
  notes: string | null;
  facilities?: { name: string; address_text?: string | null; facility_type?: string | null } | Array<{ name: string; address_text?: string | null; facility_type?: string | null }> | null;
  distance_km?: number | null;
  distance_m?: number | null;
  distance_meters?: number | null;
};

type DateFilter = 'today' | 'week' | 'all' | 'custom';
type TimeFilter = 'all' | 'day' | 'evening' | 'night';

const DATE_FILTERS: Array<{ value: DateFilter; label: string }> = [
  { value: 'today', label: '오늘' },
  { value: 'week', label: '앞으로 7일' },
  { value: 'all', label: '전체 날짜' },
  { value: 'custom', label: '날짜 선택' },
];

const TIME_FILTERS: Array<{ value: TimeFilter; label: string }> = [
  { value: 'all', label: '전체 시간' },
  { value: 'day', label: '오전/주간' },
  { value: 'evening', label: '오후' },
  { value: 'night', label: '야간' },
];

function timeBucket(shift: Shift) {
  const hour = parseInt(shift.start_time.slice(0, 2), 10);
  if (hour >= 22 || hour < 6) return { key: 'night', label: '야간' };
  if (hour >= 14) return { key: 'evening', label: '오후' };
  return { key: 'day', label: '오전/주간' };
}

function matchesDate(shift: Shift, filter: DateFilter) {
  const today = dateKST();
  if (filter === 'today') return shift.shift_date === today;
  if (filter === 'week') return shift.shift_date >= today && shift.shift_date <= dateKST(6);
  return true;
}

function matchesTime(shift: Shift, filter: TimeFilter) {
  if (filter === 'all') return true;
  return timeBucket(shift).key === filter;
}

function ChipRow<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex gap-2 overflow-x-auto scrollbar-hide">
      {options.map((option) => (
        <button
          key={option.value}
          type="button" aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`min-h-11 whitespace-nowrap px-3.5 py-2 rounded-full text-[13px] font-bold ${
            value === option.value ? 'bg-primary text-white' : 'bg-white text-sub border border-line'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function groupShifts(shifts: Shift[]) {
  const groups = new Map<string, { title: string; shifts: Shift[] }>();
  for (const shift of shifts) {
    const key = shift.shift_date;
    const title = dateLabel(shift.shift_date);
    const current = groups.get(key) ?? { title, shifts: [] };
    current.shifts.push(shift);
    groups.set(key, current);
  }
  return Array.from(groups.values());
}

function ShiftCard({ shift, onApply, onFacility, showRole = false, flags }: { shift: Shift; onApply: () => void; onFacility: () => void; showRole?: boolean; flags?: PublicFlags | null }) {
  const pay = shift.estimated_total_pay.toLocaleString('ko-KR');
  const area = areaLabel(shift);
  const facility = Array.isArray(shift.facilities) ? shift.facilities[0] : shift.facilities;
  const isPharmacy = facility?.facility_type === 'pharmacy'
    || shift.required_role === 'pharmacist'
    || shift.required_role === 'pharmacy_staff';

  return (
    <div className="bg-white rounded-card shadow-card p-4 mb-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[13px] font-bold text-primary">{dateLabel(shift.shift_date)}</span>
        {/* 로그인하면 목록이 이미 내 직군 공고만 — 직군 배지는 둘러보기이거나 직군을 가리지 않는 공고에만 */}
        {(showRole || shift.required_role === 'any') && (
          <span className="text-[12px] font-bold text-primary bg-primary-light px-2.5 py-1 rounded-full">
            {SHIFT_ROLE_LABEL[shift.required_role]}
          </span>
        )}
      </div>

      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[16px] font-extrabold text-ink truncate">{facilityName(shift)}</p>
        <button
          onClick={(e) => { e.stopPropagation(); onFacility(); }}
          className="shrink-0 ml-2 -my-3 -mr-2 min-h-11 px-2 text-[12px] font-semibold text-primary"
        >
          정보 ›
        </button>
      </div>

      <p className="text-[20px] font-extrabold text-ink leading-tight">{timeLabel(shift)}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">{slotLabel(shift.start_time, shift.required_role)}</span>
        {area&&<span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-bold text-sub">📍 {area}</span>}
        {distanceKm(shift) != null && <span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-bold text-sub">{mobilityLabel(shift)}</span>}
        {shift.department&&<span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-bold text-sub">{shift.department}</span>}
        {/* 직업안정법 §25 공표 정보 — 사업장 시트를 거치지 않고 바로 지원할 수 있어 카드에도 보인다(전문은 지원 시트) */}
        <PublicFlagBadges flags={flags} />
      </div>

      {/* 시급 / 예상 지급액 + 지원 버튼 */}
      <div className="flex items-center justify-between mt-3 pt-3 border-t border-line">
        <div>
          <p className="text-[11px] text-tertiary">예상 지급액 · 시급 {shift.hourly_wage.toLocaleString('ko-KR')}원{overlapsNightPremium(shift.start_time, shift.end_time) ? ' · 야간 가산 별도' : ''}</p>
          <p className="text-[20px] font-extrabold text-ink">₩{pay}</p>
        </div>
        <button
          onClick={onApply}
          className="h-12 whitespace-nowrap px-5 bg-primary text-white text-[15px] font-bold rounded-btn shadow-btn active:opacity-80"
        >
          지원하기
        </button>
      </div>

    </div>
  );
}

export default function ShiftsPage() {
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [flagMap, setFlagMap] = useState<Map<string, PublicFlags>>(new Map());
  const [loading, setLoading] = useState(true);
  const [reviewPending, setReviewPending] = useState(false);
  const [selected, setSelected] = useState<Shift | null>(null);
  const [applied, setApplied] = useState<Set<string>>(new Set());
  // 공고 카드 공표 배지 — 목록이 바뀔 때 사업장 묶음으로 한 번 읽는다(실패하면 배지만 빠지고 지원 시트가 다시 확인)
  useEffect(() => { let active = true; void loadPublicFlags(shifts.map((s) => s.facility_id)).then((map) => { if (active && map) setFlagMap(map); }, () => undefined); return () => { active = false; }; }, [shifts]);
  const [facilityInfo, setFacilityInfo] = useState<{ id: string; name: string; shiftId?: string | null } | null>(null);
  useSheetBackClose(Boolean(selected || facilityInfo), () => { setSelected(null); setFacilityInfo(null); });
  const [isGuest, setIsGuest] = useState(false);
  // 앞으로 7일 D·E·N 근무표 — 칸을 누르면 그 날·그 시간대 공고만. 간호사가 매일 보는 근무표 문법을 근무 찾기 입구로 쓴다
  const [rosterPick, setRosterPick] = useState<{ date: string; slot: RosterSlot } | null>(null);
  const [workerRole, setWorkerRole] = useState<string | null>(null);
  const week = useMemo(() => upcomingWeek(), []);
  const rosterCells = useMemo(() => {
    const cells: RosterCells = {};
    for (const shift of shifts) if (shift.shift_date >= week[0].date && shift.shift_date <= week[6].date) addCount(cells, shift.shift_date, shift.start_time);
    return cells;
  }, [shifts, week]);
  function pickCell(date: string, slot: RosterSlot) {
    if (!(rosterCells[`${date}|${slot}`]?.count)) return;
    const same = rosterPick?.date === date && rosterPick.slot === slot;
    setRosterPick(same ? null : { date, slot });
    setDateFilter('all'); setTimeFilter('all'); setVisibleLimit(10);
  }
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(10);
  const [sort,setSort]=useState<ShiftSort>('date');
  const [selectedArea,setSelectedArea]=useState('all');
  const [areaLabels,setAreaLabels]=useState<string[]>([]);
  const [fromDate,setFromDate]=useState(dateKST()),[toDate,setToDate]=useState(dateKST(6));
  const [loadError,setLoadError]=useState(''),[retry,setRetry]=useState(0);

  useEffect(() => {
    let active=true;
    async function load() {
      setLoading(true);setLoadError('');
      try {
      const highlightedShiftId = selectedArea==='all'?new URLSearchParams(window.location.search).get('highlight'):null;
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if(!active)return;
      if(authError&&authError.name!=='AuthSessionMissingError')throw new Error('로그인 상태를 확인하지 못했어요. 다시 시도해 주세요.');
      let appliedShiftIds = new Set<string>();

      if (!user) {
        setIsGuest(true);
        // 비로그인 둘러보기는 공개 RPC(list_public_shifts)만 쓴다 — 데모 사업장·연락처·좌표 제외.
        // shifts 테이블 직접 조회는 데모 공고까지 그대로 노출됐다.
        const { data: publicRows, error } = await supabase.rpc('list_public_shifts', { p_limit: 100 });
        if(!active)return;
        if (error) throw new Error('공고를 불러오지 못했어요. 다시 시도해 주세요.');
        const rows = ((publicRows ?? []) as Array<Record<string, unknown>>).map((row) => {
          const start = String(row.start_time ?? ''); const end = String(row.end_time ?? '');
          const isOvernight = end !== '' && start !== '' && end <= start;
          const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
          const minutes = start && end ? (toMin(end) - toMin(start) + (isOvernight ? 1440 : 0)) : 0;
          const wage = Number(row.hourly_wage ?? 0);
          return {
            id: String(row.id), facility_id: '', shift_date: String(row.shift_date), start_time: start, end_time: end,
            is_overnight: isOvernight, required_role: row.required_role, hourly_wage: wage,
            estimated_total_pay: Number(row.estimated_total_pay ?? estimatedShiftPay(start, end, wage) ?? Math.round((minutes / 60) * wage)),
            description: String(row.description ?? ''), department: (row.department as string | null) ?? null, notes: null,
            facilities: { name: String(row.facility_name ?? ''), address_text: (row.region as string | null) ?? null, facility_type: (row.facility_type as string | null) ?? null },
          } as unknown as Shift;
        });
        setShifts(rows.filter((shift) => !hasStarted(shift)));
        if (highlightedShiftId) {
          const highlighted = rows.find((shift) => shift.id === highlightedShiftId);
          if (highlighted) {
            setDateFilter('all');
            setTimeFilter('all');
            setSelected(highlighted);
          }
        }
        setLoading(false);
        return;
      }

      const { data: worker, error: workerError } = await supabase
        .from('workers')
        .select('id, role, verification_status')
        .eq('auth_user_id', user.id)
        .maybeSingle();
      if(!active)return;
      setWorkerRole((worker?.role as string | undefined) ?? null);
      if(workerError)throw new Error('프로필을 확인하지 못했어요. 다시 시도해 주세요.');
      setIsGuest(false);
      // 자격 확인은 채용 확정 전에 사업장이 직접 수행한다(잇닿은 심사기관이 아님).
      // 약국 사무·전산직은 이력서 제출 후 자동 승인되므로 기존 경로를 그대로 둔다.
      const progressiveRole = worker?.role === 'rn' || worker?.role === 'na' || worker?.role === 'pharmacist';
      if (!worker || (!progressiveRole && worker.verification_status !== 'approved')) {
        setShifts([]);
        // pharmacy_staff는 심사가 아니라 프로필(이력서) 완성이 열쇠 — 화면에서 CTA로 안내
        setReviewPending(Boolean(worker));
        setLoading(false);
        return;
      }
      setReviewPending(false);

      const [{ data: appData, error: applicationsError }, { data: secureRows, error: discoveryError }, { data: preferences, error: preferencesError }] = await Promise.all([
        supabase.from('shift_applications').select('shift_id').eq('worker_id', worker.id).in('status', ['applied', 'accepted']),
        supabase.rpc('get_nearby_open_shifts_secure', { p_lat: null, p_lng: null, p_pref_labels: selectedArea==='all'?null:[selectedArea] }),
        supabase.from('worker_location_prefs').select('locations').eq('worker_id',user.id).maybeSingle(),
      ]);
      if(!active)return;
      if(applicationsError||discoveryError||preferencesError)throw new Error('근무 조건과 공고를 불러오지 못했어요. 다시 시도해 주세요.');
      setAreaLabels([...new Set(((preferences?.locations??[]) as {label:string}[]).map(area=>area.label).filter(Boolean))]);
      appliedShiftIds = new Set((appData ?? []).map((row: { shift_id: string }) => row.shift_id));
      setApplied(appliedShiftIds);
      const mapped = ((secureRows ?? []) as Record<string, unknown>[]).map((row) => ({
        ...row,
        facilities: { name: row.facility_name as string, address_text: row.address_text as string | null },
        distance_km: typeof row.distance_m === 'number' ? row.distance_m / 1000 : null,
      })) as unknown as Shift[];
      let visibleShifts = mapped.filter((shift) => !appliedShiftIds.has(shift.id) && !hasStarted(shift));

      if (highlightedShiftId && !appliedShiftIds.has(highlightedShiftId)) {
        let highlighted = visibleShifts.find((shift) => shift.id === highlightedShiftId);
        if (!highlighted) {
          const { data: directShift } = await supabase
            .from('shifts')
            .select('id, facility_id, shift_date, start_time, end_time, is_overnight, required_role, hourly_wage, estimated_total_pay, description, department, notes, facilities ( name, address_text, facility_type )')
            .eq('id', highlightedShiftId)
            .eq('status', 'open')
            .eq('audience', 'public')
            .gte('shift_date', dateKST())
            .maybeSingle();
          if(!active)return;
          highlighted = directShift && !hasStarted(directShift as unknown as Shift) ? directShift as unknown as Shift : undefined;
          if (highlighted) visibleShifts = [highlighted, ...visibleShifts];
        }
        if (highlighted) {
          setDateFilter('all');
          setTimeFilter('all');
          setSelected(highlighted);
        }
      }

      setShifts(visibleShifts);
      } catch(caught) { if(active)setLoadError(caught instanceof Error?caught.message:'연결을 확인하고 다시 시도해 주세요.'); }
      finally { if(active)setLoading(false); }
    }
    void load();
    return()=>{active=false;};
  }, [selectedArea,retry]);

  function handleApplied(shiftId: string) {
    setShifts((prev) => prev.filter((s) => s.id !== shiftId));
    setApplied((prev) => new Set(prev).add(shiftId));
    setSelected(null);
  }

  function handleDateFilter(value: DateFilter) {
    setDateFilter(value);
    setRosterPick(null);
    setVisibleLimit(10);
  }

  function handleTimeFilter(value: TimeFilter) {
    setTimeFilter(value);
    setRosterPick(null);
    setVisibleLimit(10);
  }

  const invalidDates=dateFilter==='custom'&&(!fromDate||!toDate||toDate<fromDate);
  const filtered = shifts
    .filter(shift => matchesDate(shift,dateFilter)&&matchesTime(shift,timeFilter)
      &&(dateFilter!=='custom'||(!invalidDates&&shift.shift_date>=fromDate&&shift.shift_date<=toDate))
      &&(!rosterPick||(shift.shift_date===rosterPick.date&&slotOf(shift.start_time)===rosterPick.slot)))
    .sort((a,b)=>compareShifts(a,b,sort));
  const visible = filtered.slice(0,visibleLimit);
  const grouped = groupShifts(visible);
  const visibleCount = visible.length;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-[15px] text-sub">근무 불러오는 중...</p>
      </div>
    );
  }

  return (
    <div className="px-4 pb-10">
      {/* 헤더 */}
      <div className="pt-14 pb-6 flex items-end justify-between gap-3">
        <div>
        <p className="text-[14px] text-sub mb-1">내 조건에 맞는 근무</p>
        <h1 className="text-[28px] font-extrabold text-ink leading-tight">
          근무 {filtered.length}건
        </h1>
        {isGuest && (
          <>
            <p className="text-[13px] text-sub mt-2">
              둘러보기는 바로 할 수 있어요. 지원할 때 1분이면 가입돼요.
            </p>
            <a href="https://itdot.co.kr/intro" className="mt-1 inline-block text-[12px] font-bold text-primary">
              병원·약국 관리자이신가요? 사업장 안내 보기 →
            </a>
          </>
        )}
        </div>
        {!isGuest&&<Link href="/map" className="h-11 px-4 rounded-xl bg-primary/10 text-primary flex items-center text-[13px] font-bold whitespace-nowrap">🗺 지도 보기</Link>}
      </div>

      {!isGuest&&<div className="mb-4 rounded-xl bg-bg p-3">
        <div className="flex items-center justify-between gap-2"><p className="text-sm font-bold text-ink">활동 지역</p><Link href="/settings/location" className="inline-flex min-h-11 items-center text-sm font-bold text-primary">지역 설정</Link></div>
        {areaLabels.length>0?<ChipRow options={[{value:'all',label:areaLabels.length>1?'두 지역 함께':'설정한 지역'},...areaLabels.map(label=>({value:label,label}))]} value={selectedArea} onChange={value=>{setSelectedArea(value);setVisibleLimit(10);}}/>:<p className="text-sm text-sub">원하는 근무 지역을 설정해 보세요.</p>}
      </div>}
      {shifts.length>0&&<div className="mb-4">
        <div className="mb-2 flex items-center justify-between px-1"><p className="text-sm font-bold text-ink">앞으로 7일 근무표</p><p className="text-[11px] text-sub">{rosterPick?'같은 칸을 다시 누르면 전체로':'칸을 누르면 그 시간대만 봐요'}</p></div>
        <WeekRoster week={week} cells={rosterCells} selected={rosterPick} onSelect={pickCell} slotNames={workerRole==='pharmacist'||workerRole==='pharmacy_staff'?PHARMACY_SLOT_NAME:undefined} />
      </div>}
      <div className="flex flex-col gap-2 mb-5">
        <ChipRow options={DATE_FILTERS} value={dateFilter} onChange={handleDateFilter} />
        {dateFilter==='custom'&&<div className="grid grid-cols-2 gap-2 rounded-xl bg-bg p-3">
          <label className="min-w-0 text-sm font-bold text-sub">가능한 시작일<input aria-label="가능한 시작일" type="date" min={dateKST()} value={fromDate} onChange={e=>{setFromDate(e.target.value);setVisibleLimit(10);}} className="mt-1 h-12 min-w-0 w-full rounded-xl border border-line bg-white px-2 text-base"/></label>
          <label className="min-w-0 text-sm font-bold text-sub">가능한 종료일<input aria-label="가능한 종료일" type="date" min={fromDate||dateKST()} value={toDate} onChange={e=>{setToDate(e.target.value);setVisibleLimit(10);}} className="mt-1 h-12 min-w-0 w-full rounded-xl border border-line bg-white px-2 text-base"/></label>
          {invalidDates&&<p role="alert" className="col-span-2 text-sm text-red-600">시작일과 종료일을 확인해 주세요.</p>}
        </div>}
        <ChipRow options={TIME_FILTERS} value={timeFilter} onChange={handleTimeFilter} />
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-sub">{sort==='distance'?'선택한 지역 중심과의 직선거리 기준':sort==='wage'?'시간당 금액이 높은 순서':'근무 날짜·시작 시간이 빠른 순서'}</p><label className="text-sm font-bold text-sub">정렬 <select aria-label="공고 정렬" value={sort} onChange={e=>{setSort(e.target.value as ShiftSort);setVisibleLimit(10);}} className="min-h-11 rounded-xl border border-line bg-white px-2 text-base"><option value="date">날짜·시간순</option>{!isGuest&&<option value="distance">가까운 순</option>}<option value="wage">높은 시급순</option></select></label></div>
      {loadError?<section role="alert" className="rounded-xl bg-red-50 p-5 text-center"><p className="text-sm font-bold text-red-600">{loadError}</p><button type="button" onClick={()=>setRetry(value=>value+1)} className="mt-3 min-h-12 rounded-xl bg-primary px-5 font-bold text-white">다시 불러오기</button></section>:invalidDates?null:filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 gap-3">
          <span className="text-5xl">🔍</span>
          <p className="text-[17px] font-bold text-ink">{reviewPending ? '프로필을 완성하면 공고가 열려요' : '조건에 맞는 근무가 없어요'}</p>
          {reviewPending && (
            <>
              <p className="text-[13px] text-sub text-center leading-5">이력서와 경력 정보를 등록하면<br />바로 지원 가능한 공고가 이 화면에 표시돼요.</p>
              <Link href="/settings/profile" className="mt-1 rounded-btn bg-primary px-5 py-2.5 text-[14px] font-bold text-white">프로필 완성하러 가기</Link>
            </>
          )}
          <p className="text-[14px] text-sub text-center">
            필터를 넓히면 더 많은 공고를 볼 수 있어요
          </p>
          <button
            onClick={() => {
              setDateFilter('all');
              setTimeFilter('all');
              setSelectedArea('all');
              setVisibleLimit(10);
            }}
            className="text-[14px] font-bold text-primary"
          >
            전체 근무 보기
          </button>
        </div>
      ) : (
        <>
          <section aria-label="근무 공고">
            <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-bold">{sort==='date'?'날짜별 근무':sort==='distance'?'가까운 근무':'시급이 높은 근무'}</h2><span className="text-xs text-sub">{visibleCount}/{filtered.length}건 표시</span></div>
            {sort==='date'?grouped.map(group=><div key={group.title} className="mb-5"><h3 className="mb-2 px-1 text-sm font-bold text-sub">{group.title}</h3>{group.shifts.map(s=><ShiftCard key={s.id} shift={s} onApply={()=>setSelected(s)} onFacility={()=>setFacilityInfo({id:s.facility_id,name:facilityName(s),shiftId:s.id})} showRole={isGuest} flags={flagMap.get(s.facility_id)}/>)}</div>):visible.map(s=><ShiftCard key={s.id} shift={s} onApply={()=>setSelected(s)} onFacility={()=>setFacilityInfo({id:s.facility_id,name:facilityName(s),shiftId:s.id})} showRole={isGuest} flags={flagMap.get(s.facility_id)}/>)}
            {visibleLimit<filtered.length&&<button type="button" onClick={()=>setVisibleLimit(value=>value+10)} className="h-12 w-full rounded-xl border border-line bg-white text-base font-bold">10건 더 보기</button>}
          </section>
        </>
      )}

      {selected && (
        <ApplySheet
          shift={selected}
          onClose={() => setSelected(null)}
          onApplied={() => handleApplied(selected.id)}
        />
      )}

      {facilityInfo && (
        <FacilitySheet
          facilityId={facilityInfo.id}
          facilityName={facilityInfo.name}
          shiftId={facilityInfo.shiftId ?? null}
          onClose={() => setFacilityInfo(null)}
        />
      )}
    </div>
  );
}
