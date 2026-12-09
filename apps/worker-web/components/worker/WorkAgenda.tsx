'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { dateKST } from '@/lib/date';
import { AGENDA_STATUS, agendaEndsAt, agendaTime, isPendingKind, slotLabel, sortAgenda, splitAgendaByNearness, staffAgenda, type AgendaItem, type AgendaKind, type StaffPlan } from '@/lib/work-agenda';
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
        const from = compact ? dateKST() : `${month}-01`;
        const readStaff = (fields: string) => supabase.from('facility_staff').select(fields).eq('worker_id', worker?.id ?? '00000000-0000-0000-0000-000000000000').eq('worker_kind', 'staff').neq('status', 'ended');
        const [staff, applications] = await Promise.all([
          // 요일별 근무시간(weekday_hours) 컬럼이 아직 없는 DB면 그 컬럼만 빼고 다시 읽는다 — 일정은 기본 시간으로 보인다
          readStaff(`${STAFF_PLAN_FIELDS},weekday_hours`).then(result => isMissingColumnError(result.error) ? readStaff(STAFF_PLAN_FIELDS) : result),
          worker ? supabase.from('shift_applications').select('id,status,checked_in_at,checked_out_at,shifts(shift_date,start_time,end_time,status,required_role,facilities!facility_id(name))').eq('worker_id', worker.id).in('status', ['invited', 'applied', 'accepted', 'completed']) : Promise.resolve({ data: [], error: null }),
        ]);
        if (staff.error || applications.error) throw new Error();
        const rows = staffAgenda((staff.data ?? []) as unknown as StaffPlan[], from, compact ? 42 : new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(), worker?.role as string | undefined);
        // 오늘 직원 근무는 실제 출퇴근을 반영한다 — 홈은 '계약 기준 예정', 출퇴근 화면은 '근무 중 · 지각'으로 갈렸다(2026-12-08 QA2). 못 읽으면 예정 그대로
        const today = dateKST();
        const staffIds = ((staff.data ?? []) as unknown as Array<{ id: string }>).map(row => row.id);
        if (staffIds.length) {
          const { data: todayAttendance } = await supabase.from('staff_attendances').select('staff_id,check_in_at,check_out_at,status').in('staff_id', staffIds).eq('work_date', today);
          for (const att of (todayAttendance ?? []) as Array<{ staff_id: string; check_in_at: string | null; check_out_at: string | null; status: string | null }>) {
            const item = rows.find(row => row.id === `staff-${att.staff_id}-${today}`);
            if (!item || !att.check_in_at) continue;
            const kind: AgendaKind = att.check_out_at ? 'done' : 'active';
            Object.assign(item, { kind, status: att.status === 'checkout_pending' ? '퇴근 승인 대기' : AGENDA_STATUS[kind], active: kind === 'active' });
          }
        }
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
          rows.push({ ...base, facility: facility?.name || '사업장', active, kind, status: AGENDA_STATUS[kind], slot: slotLabel(shift.start_time, (shift as { required_role?: string | null }).required_role), href: `/applications#application-${app.id}` });
        }
        if (alive) { setItems(sortAgenda(compact ? rows.filter(row => row.active || agendaEndsAt(row) > Date.now()) : rows)); setStaffCount(staff.data?.length ?? 0); }
      } catch { if (alive) setError('근무 일정을 불러오지 못했어요.'); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [compact, month, retry, revision]);
  if (loading) return <p role="status" className="py-8 text-sm text-sub">내 근무를 확인하고 있어요…</p>;
  if (error) return <div role="alert" className="rounded-2xl bg-amber-50 p-4"><p>{error}</p><button onClick={() => setRetry(x => x + 1)} className="min-h-11 font-bold text-primary">다시 불러오기</button></div>;
  const pending = items.filter(item => isPendingKind(item.kind));
  const confirmed = items.filter(item => !isPendingKind(item.kind));
  const today = dateKST();
  const activeItem = items.find(item => item.kind === 'active');
  const todayConfirmed = items.find(item => item.kind === 'confirmed' && item.date === today);
  // 출퇴근 버튼 문구는 상황대로 — 단기 근무만 있는 사람에게 '내 사업장'은 어색하다
  const ctaLabel = activeItem ? `퇴근하기 · ${activeItem.facility}` : todayConfirmed ? `출근하기 · ${todayConfirmed.facility}` : '출퇴근 · 내 사업장';
  const attendanceTarget=activeItem??todayConfirmed;
  const attendanceHref=attendanceTarget?`/workplace?applicationId=${encodeURIComponent(attendanceTarget.id)}`:'/workplace';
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
  const chipClass: Record<AgendaKind, string> = { staff: 'bg-bg text-sub', pending: 'bg-amber-50 text-amber-700', invited: 'bg-amber-50 text-amber-700', confirmed: 'bg-primary/10 text-primary', active: 'bg-emerald-50 text-emerald-700', done: 'bg-bg text-sub', missed: 'bg-amber-50 text-amber-800' };
  const isPast = (item: AgendaItem) => !item.active && agendaEndsAt(item) <= Date.now();
  const renderCard = (item: AgendaItem) => <Link key={item.id} href={item.href} className={`block rounded-2xl border border-line bg-white p-4 active:bg-primary/5 ${isPast(item) ? 'opacity-60' : ''}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-1.5 text-sm font-bold">{item.date === today ? '오늘 · ' : ''}{item.date}{item.slot && <span className="rounded-full bg-bg px-2 py-0.5 text-[11px] font-bold text-sub">{item.slot}</span>}</span>
      <span className={`rounded-full px-2 py-1 text-xs font-bold ${chipClass[item.kind]}`}>{item.status}</span>
    </div>
    <p className="mt-2 text-xl font-extrabold">{agendaTime(item)}</p>
    <p className="mt-1 break-words text-sm text-sub">{item.facility}</p>
    <p className="mt-3 text-xs font-bold text-primary">{item.kind === 'staff' ? '내 사업장 · 근태 확인' : item.kind === 'missed' ? '출근 기록 없이 끝났어요 · 사업장에 알리기' : '근무 상세 · 지원 상태 확인'} →</p>
  </Link>;
  const visible = compact ? confirmed.slice(0, 1) : items.filter(item => item.date.startsWith(month) && (!selected || item.date === selected));
  // 전체 목록(날짜를 고르지 않았을 때)에서만: 가까운 7일은 카드, 그 뒤 직원 예정은 한 줄씩 접어 둔다 — 같은 카드 스무 장이 줄줄이 서지 않게
  const upcoming = compact || selected ? visible : visible.filter(item => !isPast(item));
  const { near, later } = compact || selected ? { near: upcoming, later: [] as AgendaItem[] } : splitAgendaByNearness(upcoming, today);
  const renderRow = (item: AgendaItem) => <Link key={item.id} href={item.href} className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 text-sm active:bg-primary/5"><span className="font-bold">{item.date.slice(5).replace('-', '/')} ({'일월화수목금토'[new Date(`${item.date}T00:00:00Z`).getUTCDay()]})</span><span className="min-w-0 truncate text-sub">{agendaTime(item)} · {item.facility}</span></Link>;
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  const offset = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  return <section aria-label="내 근무 일정" className="space-y-3">
    {recorded && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-center text-[13px] font-extrabold text-emerald-700">{recorded.action === 'check_in' ? '출근' : '퇴근'}을 기록했어요 · {recorded.time}{recorded.pending ? ' · 사업장 승인 대기' : ''}</p>}
    {shiftTarget && <div role="group" aria-label="오늘 출퇴근" className="rounded-2xl border border-primary/20 bg-primary/5 p-4">
      <p className="break-words text-sm font-bold">{shiftTarget.kind === 'active' ? '근무 중' : '오늘 근무'} · {shiftTarget.facility}</p>
      <p className="mt-1 text-xs leading-5 text-sub">{agendaTime(shiftTarget)} · {shiftTarget.kind === 'active' ? '일이 끝나면 여기서 퇴근을 눌러요.' : '도착하면 여기서 바로 출근을 눌러요.'}</p>
      <AttendanceActionButton key={`${shiftTarget.id}-${shiftAction}`} targetType="shift" targetId={shiftTarget.id} action={shiftAction} onSuccess={(response) => recordShift(shiftTarget.id, shiftAction, response)} />
    </div>}
    {(shiftTarget ? staffCount > 0 : (staffCount > 0 || activeItem || todayConfirmed)) && <Link href={shiftTarget ? '/workplace' : attendanceHref} className="flex min-h-12 items-center justify-center rounded-xl bg-primary p-3 font-bold text-white">{shiftTarget ? '출퇴근 · 내 사업장' : ctaLabel}</Link>}
    <div className="flex items-center justify-between"><h2 className="text-lg font-extrabold">{compact ? '다음 내 근무' : '날짜별 일정'}</h2>{compact ? <Link className="min-h-11 flex items-center text-sm font-bold text-primary" href="/applications">전체 보기 →</Link> : <div className="flex gap-1">{[['list', '목록'], ['calendar', '달력']].map(([key, label]) => <button key={key} onClick={() => { setView(key); setSelected(''); }} aria-pressed={view === key} className={`min-h-11 rounded-xl px-3 text-sm ${view === key ? 'bg-ink text-white' : 'bg-white'}`}>{label}</button>)}</div>}</div>
    {!compact && <label className="flex items-center justify-between gap-2 text-sm">조회 월<input aria-label="일정 조회 월" type="month" value={month} onChange={e => { if (e.target.value) { setMonth(e.target.value); setSelected(''); } }} className="min-h-11 min-w-0 rounded-xl border border-line p-2 text-base" /></label>}
    {!compact && view === 'calendar' && <div className="rounded-2xl bg-white p-3"><div className="grid grid-cols-7 text-center text-xs">{'일월화수목금토'.split('').map(day => <span key={day} className="py-2">{day}</span>)}{Array.from({ length: offset }, (_, i) => <span key={`blank-${i}`} />)}{Array.from({ length: days }, (_, i) => { const date = `${month}-${String(i + 1).padStart(2, '0')}`, count = items.filter(item => item.date === date).length; return <button key={date} aria-label={`${date} 근무 ${count}건`} aria-pressed={selected === date} onClick={() => setSelected(selected === date ? '' : date)} className={`min-h-14 rounded-xl py-2 ${selected === date ? 'bg-primary text-white' : date === dateKST() ? 'bg-primary/10' : ''}`}><span className="block text-sm">{i + 1}</span><span className="block text-[10px]">{count ? `${count}건` : '·'}</span></button>; })}</div>{selected && <button className="min-h-11 text-sm font-bold text-primary" onClick={() => setSelected('')}>이 달 전체 보기</button>}</div>}
    {near.map(renderCard)}
    {/* 가까운 일정이 하나도 없으면(다른 달을 볼 때) 접힌 채로 빈 화면처럼 보이지 않게 펼쳐 둔다 */}
    {later.length > 0 && <details open={near.length === 0} className="rounded-2xl bg-white"><summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-bold text-sub">{near.length ? '이후' : '이 달'} 직원 근무 예정 {later.length}일</summary><div className="px-2 pb-3">{later.map(renderRow)}</div></details>}
    {!compact && !selected && visible.some(isPast) && <details className="rounded-2xl bg-white"><summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-bold text-sub">지난 일정 {visible.filter(isPast).length}건</summary><div className="space-y-3 px-3 pb-3">{visible.filter(isPast).map(renderCard)}</div></details>}
    {/* 홈(compact)은 바로 아래 '근무 찾기' 카드가 같은 곳으로 간다 — 같은 버튼을 두 번 두지 않는다 */}
    {!visible.length && <div className="rounded-2xl bg-white p-5"><p className="font-bold">{compact ? '예정된 근무가 없어요' : '선택한 기간에 일정이 없어요'}</p>{!compact && (staffCount > 0
      // 직원에게 빈 달은 '근무를 찾으라'가 아니라 '이 달엔 계약 일정이 없다'는 뜻이다
      ? <p className="mt-2 text-sm leading-6 text-sub">계약 기간·근무 요일에 해당하는 날이 없어요. 일정이 다르면 사업장에 알려 주세요.</p>
      : <Link href="/shifts" className="mt-2 flex min-h-11 items-center font-bold text-primary">가능한 날짜로 근무 찾기 →</Link>)}</div>}
    {staffCount > 0 && <p className="text-xs leading-5 text-sub">직원 일정은 계약 기간·요일로 잡은 예정이에요. 휴가·변경 사항과 실제 출퇴근은 내 사업장에서 확인해 주세요.</p>}
    {compact && pending.length > 0 && <Link href="/applications" className="flex min-h-14 items-center justify-between rounded-2xl bg-amber-50 p-4 text-sm font-bold">지원 대기·수락 요청 {pending.length}건 <span>확인 →</span></Link>}
  </section>;
}
