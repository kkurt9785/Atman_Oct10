'use client';
import { tone, toneOf } from '@/brand-palette';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { dateKST } from '@/lib/date';
import { AGENDA_STATUS, agendaAttendanceHref, agendaEndsAt, agendaTime, compactAgenda, isPendingKind, slotLabel, sortAgenda, splitAgendaByNearness, staffAgenda, type AgendaItem, type AgendaKind, type StaffPlan } from '@/lib/work-agenda';
import { isMissingColumnError } from '@/lib/staff-hours';
import { AttendanceActionButton, type AttendanceResult } from '@/components/attendance/AttendanceActionButton';

const STAFF_PLAN_FIELDS = 'id,contract_start,contract_end,work_weekdays,default_start_time,default_end_time,facilities!facility_id(name)';

export function WorkAgenda({ compact = false, revision = '' }: { compact?: boolean; revision?: string }) {
  const [items, setItems] = useState<AgendaItem[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const [view, setView] = useState('list'), [selected, setSelected] = useState('');
  const [month, setMonth] = useState(dateKST().slice(0, 7));
  const [staffCount, setStaffCount] = useState(0);
  // 홈에서 바로 출퇴근한 결과 한 줄(버튼이 출근 → 퇴근으로 바뀌거나 사라져도 남게)
  const [recorded, setRecorded] = useState<{ action: 'check_in' | 'check_out'; time: string; pending: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      setLoading(true); setError('');
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError || !user) throw new Error();
        const { data: worker, error: workerError } = await supabase.from('workers').select('id,role').eq('auth_user_id', user.id).maybeSingle();
        if (workerError) throw workerError;
        const today = dateKST();
        const from = compact ? today : `${month}-01`;
        const readStaff = (fields: string) => supabase.from('facility_staff').select(fields).eq('worker_id', worker?.id ?? '00000000-0000-0000-0000-000000000000').eq('worker_kind', 'staff').neq('status', 'ended');
        const [staff, applications] = await Promise.all([
          // 요일별 근무시간(weekday_hours) 컬럼이 아직 없는 DB면 그 컬럼만 빼고 다시 읽는다 — 일정은 기본 시간으로 보인다
          readStaff(`${STAFF_PLAN_FIELDS},weekday_hours`).then(result => isMissingColumnError(result.error) ? readStaff(STAFF_PLAN_FIELDS) : result),
          worker ? supabase.from('shift_applications').select('id,status,checked_in_at,checked_out_at,shifts(shift_date,start_time,end_time,status,required_role,estimated_total_pay,facilities!facility_id(name))').eq('worker_id', worker.id).in('status', ['invited', 'applied', 'accepted', 'completed']) : Promise.resolve({ data: [], error: null }),
        ]);
        if (staff.error || applications.error) throw new Error();
        const plans = (staff.data ?? []) as unknown as StaffPlan[];
        // 예정이 없는 요일도 실제 근무 중일 수 있다. 조회 실패 시 기존 계약 일정만 표시한다.
        const { data: attendance } = plans.length
          ? await supabase.from('staff_attendances').select('staff_id,work_date,check_in_at,check_out_at,status,missing_checkout_at')
            .in('staff_id', plans.map(row => row.id)).eq('work_date', today)
          : { data: [] };
        const days = compact ? 42 : new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
        const rows = staffAgenda(plans, from, days, worker?.role, attendance ?? []);
        for (const app of applications.data ?? []) {
          const shift = Array.isArray(app.shifts) ? app.shifts[0] : app.shifts;
          if (!shift || shift.status === 'cancelled') continue;
          const active = app.status === 'accepted' && Boolean(app.checked_in_at) && !app.checked_out_at;
          if (compact && !active && shift.shift_date < from) continue;
          const facility = Array.isArray(shift.facilities) ? shift.facilities[0] : shift.facilities;
          const finished = app.status === 'completed' || Boolean(app.checked_out_at);
          if (compact && finished) continue;
          if (['applied', 'invited'].includes(app.status) && Date.parse(`${shift.shift_date}T${shift.start_time}+09:00`) <= Date.now()) continue;
          // 확정됐는데 출근 기록 없이 끝난 근무는 '확정'으로 남기지 않는다(상세 카드의 '근무 기록 없음'과 같은 기준)
          const base = { id: app.id, date: shift.shift_date, start: shift.start_time, end: shift.end_time };
          const ended = agendaEndsAt({ ...base, facility: '', kind: 'confirmed', status: '', href: '' }) <= Date.now();
          const kind: AgendaKind = active ? 'active' : finished ? 'done' : app.status === 'accepted' ? (ended && !app.checked_in_at ? 'missed' : 'confirmed') : app.status === 'invited' ? 'invited' : 'pending';
          rows.push({ ...base, facility: facility?.name || '사업장', active, kind, status: AGENDA_STATUS[kind], slot: slotLabel(shift.start_time, worker?.role ?? (shift as { required_role?: string | null }).required_role), href: `/applications#application-${app.id}`, pay: typeof (shift as { estimated_total_pay?: unknown }).estimated_total_pay === 'number' ? (shift as { estimated_total_pay: number }).estimated_total_pay : null });
        }
        if (alive) { setItems(sortAgenda(compact ? rows.filter(row => row.active || agendaEndsAt(row) > Date.now()) : rows)); setStaffCount(staff.data?.length ?? 0); }
      } catch { if (alive) setError('근무 일정을 불러오지 못했어요.'); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [compact, month, retry, revision]);
  if (loading) return <p role="status" className="py-8 text-sm text-sub">내 근무를 확인하고 있어요…</p>;
  if (error) return <div role="alert" className="rounded-2xl bg-amber-50 p-4"><p>{error}</p><button onClick={() => setRetry(x => x + 1)} className="min-h-11 font-bold text-primary">다시 불러오기</button></div>;
  const today = dateKST();
  const activeItem = items.find(item => item.kind === 'active');
  const todayConfirmed = items.find(item => item.kind === 'confirmed' && item.date === today);
  // 출퇴근 버튼 문구는 상황대로 — 단기 근무만 있는 사람에게 '내 사업장'은 어색하다
  const ctaLabel = activeItem ? `퇴근하기 · ${activeItem.facility}` : todayConfirmed ? `출근하기 · ${todayConfirmed.facility}` : '출퇴근 · 내 사업장';
  const attendanceTarget = activeItem ?? todayConfirmed;
  const attendanceHref = agendaAttendanceHref(attendanceTarget);
  // 홈(compact)에서 오늘 확정된 공고 근무는 출근·퇴근 버튼을 바로 둔다 — '내 근무'로 가는 이동 없이(2026-12-09, 출근·퇴근 4 → 3).
  // 직원 근무(staff-…)는 QR·여러 사업장·휴가가 얽혀 지금처럼 출퇴근 화면으로 보낸다
  const shiftTarget = compact && attendanceTarget && !attendanceTarget.id.startsWith('staff-') ? attendanceTarget : null;
  const shiftAction: 'check_in' | 'check_out' = shiftTarget?.kind === 'active' ? 'check_out' : 'check_in';
  function recordShift(id: string, action: 'check_in' | 'check_out', response: AttendanceResult) {
    const at = (action === 'check_in' ? response.checkInAt : response.checkOutAt) ?? new Date().toISOString();
    setRecorded({ action, time: new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }), pending: response.status === 'pending' });
    setItems(current => current.map((item): AgendaItem => item.id !== id ? item : action === 'check_in'
      ? { ...item, kind: 'active', active: true, status: AGENDA_STATUS.active }
      : { ...item, kind: 'done', active: false, status: response.status === 'pending' ? '퇴근 승인 대기' : AGENDA_STATUS.done }));
  }
  // 두 앱 공통 표(Q10): 확인 중·수락 요청 = 호박, 확정 = 초록, 근무 중 = 파랑, 예정·완료 = 회색
  const chipClass: Record<AgendaKind, string> = { staff: toneOf('staff'), pending: toneOf('pending'), invited: tone.action, confirmed: toneOf('confirmed'), active: toneOf('active'), done: toneOf('done'), missed: toneOf('missed') };
  const isPast = (item: AgendaItem) => !item.active && agendaEndsAt(item) <= Date.now();
  const renderCard = (item: AgendaItem) => <Link key={item.id} href={item.href} className={`block rounded-2xl border border-line bg-white p-4 active:bg-primary/5 ${isPast(item) ? 'opacity-60' : ''}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 text-sm font-bold">{item.date === today ? '오늘 · ' : ''}{item.date}{item.slot && <span className="rounded-full bg-bg px-2 py-0.5 text-[13px] font-bold text-sub">{item.slot}</span>}</span>
      <span className={`rounded-full px-2 py-1 text-[13px] font-bold ${chipClass[item.kind]}`}>{item.kind === 'done' && item.status === AGENDA_STATUS.done && <span aria-hidden className="mr-1">✓</span>}{item.status}</span>
    </div>
    <p className="mt-2 text-xl font-extrabold">{agendaTime(item)}</p>
    <p className="mt-1 break-words text-sm text-sub">{item.facility}</p>
    <p className="mt-3 text-[13px] font-bold text-primary">{item.id.startsWith('staff-') ? '내 사업장 · 근태 확인' : item.kind === 'missed' ? '출근 기록 없음 · 상세 보기' : '근무 상세 · 지원 상태 확인'} →</p>
  </Link>;
  const visible = compact ? compactAgenda(items, shiftTarget?.id) : items.filter(item => item.date.startsWith(month) && (!selected || item.date === selected));
  // 전체 목록(날짜를 고르지 않았을 때)에서만: 가까운 7일은 카드, 그 뒤 직원 예정은 한 줄씩 접어 둔다 — 같은 카드 스무 장이 줄줄이 서지 않게
  const upcoming = compact || selected ? visible : visible.filter(item => !isPast(item));
  const { near, later } = compact || selected ? { near: upcoming, later: [] as AgendaItem[] } : splitAgendaByNearness(upcoming, today);
  const renderRow = (item: AgendaItem) => <Link key={item.id} href={item.href} className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 text-sm active:bg-primary/5"><span className="font-bold">{item.date.slice(5).replace('-', '/')} ({'일월화수목금토'[new Date(`${item.date}T00:00:00Z`).getUTCDay()]})</span><span className="min-w-0 truncate text-sub">{agendaTime(item)} · {item.facility}</span></Link>;
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  const offset = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  return <section aria-label="내 근무 일정" className={compact ? 'space-y-2' : 'space-y-3'}>
    {recorded && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-center text-[13px] font-extrabold text-emerald-700">{recorded.action === 'check_in' ? '출근' : '퇴근'}을 기록했어요 · {recorded.time}{recorded.pending ? ' · 사업장 승인 대기' : ''}</p>}
    {/* 홈 카드는 한 줄 머리 + 버튼만 — 인증 방식 안내는 버튼을 누른 뒤 결과 줄과 출퇴근 화면에서 본다(375×667 첫 화면 확보, T3-02b) */}
    {shiftTarget && <div role="group" aria-label="오늘 출퇴근" className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-2.5">
      {/* 홈(compact)은 긴 사업장 이름을 한 줄로 자르고(…) 시간은 늘 보인다 — 두 줄이 되면 첫 공고 상세 버튼이 시연 띠에 가린다(T3-02c). 전체 이름은 title·DOM 글자로 남아 화면 낭독기도 다 읽는다 */}
      {compact
        ? <p className="flex min-w-0 items-baseline gap-1 text-sm font-bold leading-snug" data-shift-head="1"><span className="min-w-0 truncate" title={shiftTarget.facility}>{shiftTarget.kind === 'active' ? '근무 중' : '오늘 근무'} · {shiftTarget.facility}</span><span className="shrink-0 font-normal text-sub">{agendaTime(shiftTarget)}</span></p>
        : <p className="break-words text-sm font-bold leading-snug">{shiftTarget.kind === 'active' ? '근무 중' : '오늘 근무'} · {shiftTarget.facility} <span className="font-normal text-sub">{agendaTime(shiftTarget)}</span></p>}
      {/* 오늘 이 근무의 세전 예상액 — 새로 계산하지 않고 공고에 저장된 값(공고 카드·내 근무와 같은 숫자)을 보여 준다(2026-12-22 깎기 8).
          근무 중일 때 '얼마를 벌고 있는지'가 홈을 다시 여는 이유가 된다. 공제·가산은 사업장 확인이라 '세전 예상'으로만 적는다 */}
      {shiftTarget.pay != null && shiftTarget.pay > 0 && <p data-shift-pay="1" className="mt-0.5 text-[13px] leading-snug text-sub">{shiftTarget.kind === 'active' ? '오늘 받을 돈' : '오늘 근무'} · 세전 예상 <b className="font-extrabold tabular-nums text-ink">{shiftTarget.pay.toLocaleString('ko-KR')}원</b></p>}
      <AttendanceActionButton key={`${shiftTarget.id}-${shiftAction}`} targetType="shift" targetId={shiftTarget.id} action={shiftAction} hideModeHint inlineQr onSuccess={(response) => recordShift(shiftTarget.id, shiftAction, response)} />
    </div>}
    {(shiftTarget ? staffCount > 0 : (staffCount > 0 || activeItem || todayConfirmed)) && <Link href={shiftTarget ? '/workplace' : attendanceHref} className="flex min-h-12 items-center justify-center rounded-xl bg-primary p-3 font-bold text-white">{shiftTarget ? '출퇴근 · 내 사업장' : ctaLabel}</Link>}
    {(!compact || visible.length > 0) && <div className="flex items-center justify-between"><h2 className="text-lg font-extrabold">{compact ? '다음 내 근무' : '날짜별 일정'}</h2>{compact ? <Link className="min-h-11 flex items-center text-sm font-bold text-primary" href="/applications">전체 보기 →</Link> : <div className="flex gap-1">{[['list', '목록'], ['calendar', '달력']].map(([key, label]) => <button key={key} onClick={() => { setView(key); setSelected(''); }} aria-pressed={view === key} className={`min-h-11 rounded-xl px-3 text-sm ${view === key ? 'bg-primary-light font-bold text-primary-dark ring-1 ring-inset ring-primary' : 'bg-white text-sub'}`}>{label}</button>)}</div>}</div>}
    {!compact && <label className="flex items-center justify-between gap-2 text-sm">조회 월<input aria-label="일정 조회 월" type="month" value={month} onChange={e => { if (e.target.value) { setMonth(e.target.value); setSelected(''); } }} className="min-h-11 min-w-0 rounded-xl border border-line p-2 text-base" /></label>}
    {!compact && view === 'calendar' && <div className="rounded-2xl bg-white p-3"><div className="grid grid-cols-7 text-center text-[13px]">{'일월화수목금토'.split('').map(day => <span key={day} className="py-2">{day}</span>)}{Array.from({ length: offset }, (_, i) => <span key={`blank-${i}`} />)}{Array.from({ length: days }, (_, i) => { const date = `${month}-${String(i + 1).padStart(2, '0')}`, count = items.filter(item => item.date === date).length; return <button key={date} aria-label={`${date} 근무 ${count}건`} aria-pressed={selected === date} onClick={() => setSelected(selected === date ? '' : date)} className={`min-h-14 rounded-xl py-2 ${selected === date ?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary' : date === dateKST() ? 'ring-1 ring-inset ring-line' : ''}`}><span className="block text-sm">{i + 1}</span><span className="block text-[13px]">{count ? `${count}건` : '·'}</span></button>; })}</div>{selected && <button className="min-h-11 text-sm font-bold text-primary" onClick={() => setSelected('')}>이 달 전체 보기</button>}</div>}
    {near.map(renderCard)}
    {/* 가까운 일정이 하나도 없으면(다른 달을 볼 때) 접힌 채로 빈 화면처럼 보이지 않게 펼쳐 둔다 */}
    {later.length > 0 && <details open={near.length === 0} className="rounded-2xl bg-white"><summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-bold text-sub">{near.length ? '이후' : '이 달'} 직원 근무 예정 {later.length}일</summary><div className="px-2 pb-3">{later.map(renderRow)}</div></details>}
    {!compact && !selected && visible.some(isPast) && <details className="rounded-2xl bg-white"><summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-bold text-sub">지난 일정 {visible.filter(isPast).length}건</summary><div className="space-y-3 px-3 pb-3">{visible.filter(isPast).map(renderCard)}</div></details>}
    {!compact && !visible.length && <div className="rounded-2xl bg-white p-5"><p className="font-bold">선택한 기간에 일정이 없어요</p>{staffCount > 0
      // 직원에게 빈 달은 '근무를 찾으라'가 아니라 '이 달엔 계약 일정이 없다'는 뜻이다
      ? <p className="mt-2 text-sm leading-6 text-sub">계약 기간·근무 요일에 해당하는 날이 없어요. 일정이 다르면 사업장에 알려 주세요.</p>
      : <Link href="/shifts" className="mt-2 flex min-h-11 items-center font-bold text-primary">가능한 날짜로 근무 찾기 →</Link>}</div>}
    {staffCount > 0 && <p className="text-[13px] leading-5 text-sub">직원 일정은 계약 기간·요일로 잡은 예정이에요. 휴가·변경 사항과 실제 출퇴근은 내 사업장에서 확인해 주세요.</p>}
    {compact && <PendingAgendaLink items={items} />}
  </section>;
}

export function PendingAgendaLink({ items }: { items: Pick<AgendaItem, 'kind' | 'href'>[] }) {
  const pending = items.filter(item => isPendingKind(item.kind));
  if (!pending.length) return null;
  const invited = pending.filter(item => item.kind === 'invited').length;
  const waiting = pending.length - invited;
  const href = pending.length === 1 && invited === 1 ? pending[0].href : '/applications';
  const label = [
    waiting && `${AGENDA_STATUS.pending} ${waiting}건`,
    invited && `${AGENDA_STATUS.invited} ${invited}건`,
  ].filter(Boolean).join(' · ');
  return <Link href={href} className="flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-amber-50 px-4 py-2.5 text-sm font-bold">
    {label}<span className="shrink-0">확인 →</span>
  </Link>;
}
