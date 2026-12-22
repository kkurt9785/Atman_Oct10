'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createShiftAction } from '@/lib/actions/shifts';
import { calcEstimatedShiftPay, shiftHourlyWageError } from '@/lib/pay';
import { won } from '@/lib/format';
import type { RepeatInvite } from '@/lib/db/repeat-invite';
import { todayKST } from '@/lib/date';

type Role = 'rn' | 'na' | 'dental_hygienist' | 'pharmacist' | 'pharmacy_staff' | 'any';

const ALL_ROLES: { value: Role; label: string }[] = [
  { value: 'rn', label: '간호사 (RN)' },
  { value: 'na', label: '간호조무사 (NA)' },
  { value: 'dental_hygienist', label: '치과위생사' },
  { value: 'pharmacist', label: '약사' },
  { value: 'pharmacy_staff', label: '약국 전산·사무직' },
  { value: 'any', label: '자격 무관' },
];

const PHARMACY_TASKS: Record<'pharmacist'|'pharmacy_staff', string[]> = {
  pharmacist: ['처방 조제', '처방 검토', '복약지도', '의약품 판매·최종 확인', '재고·마약류 관리'],
  pharmacy_staff: ['처방전 전산 입력 보조', '서류·거래명세표 정리', '재고 정리', '매대 관리', '고객·전화 안내'],
};

type RecentShift={required_role:Role;start_time:string;end_time:string;hourly_wage:number;description:string;department:string|null;notes:string|null};

export default function NewShiftForm({ facilityType, recentShift, copiedShift=false, invitedWorker=null }: { invitedWorker?: RepeatInvite|null; facilityType: string; recentShift?: RecentShift|null; copiedShift?:boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const isPharmacy = facilityType === 'pharmacy';
  // 병원·요양병원에는 약국 전산·사무직 공고가 없다 — 선택지를 줄여 고르기 쉽게
  const facilityRoles = isPharmacy ? ALL_ROLES.filter(({value})=>value==='pharmacist'||value==='pharmacy_staff') : ALL_ROLES.filter(({value})=>value!=='pharmacy_staff');
  // 한 분에게 다시 요청할 때는 해당 근무자의 직군과 허용된 '자격 무관'만 보여 준다(서버 직군 불일치 방지)
  const invitedRoles = invitedWorker ? facilityRoles.filter(({value})=>value===invitedWorker.role||value==='any') : facilityRoles;
  const roles = invitedRoles.length > 0 ? invitedRoles : facilityRoles;
  const initialRecent = recentShift && !invitedWorker ? recentShift : null;
  const initialRole = roles.find(item => item.value === (invitedWorker?.role ?? initialRecent?.required_role))?.value ?? (isPharmacy ? 'pharmacist' : 'rn');
  const [role, setRole] = useState<Role>(initialRole);
  const [shiftDate, setShiftDate] = useState('');
  const [startTime, setStartTime] = useState(() => initialRecent ? initialRecent.start_time.slice(0, 5) : '');
  const [endTime, setEndTime] = useState(() => initialRecent ? initialRecent.end_time.slice(0, 5) : '');
  // 대체약사 시세(3~4만원대)와 병원 직군 시세가 크게 달라 직군별 기본값 분리
  const defaultWage=(r:Role)=>r==='pharmacist'?35000:r==='pharmacy_staff'?12000:15000;
  const [hourlyWage, setHourlyWage] = useState(()=>initialRecent ? initialRecent.hourly_wage : defaultWage(initialRole));
  const [description, setDescription] = useState(() => initialRecent ? initialRecent.description : '');
  const [department, setDepartment] = useState(() => initialRecent ? (initialRecent.department ?? '') : '');
  const [notes, setNotes] = useState(() => initialRecent ? (initialRecent.notes ?? '') : '');
  const previous = invitedWorker?.role === role ? invitedWorker.previous : null;
  const [selectedTasks,setSelectedTasks]=useState<string[]>([]);
  const loadingRecent=useRef(Boolean(initialRecent));
  // 지난 공고 조건으로 채웠는지 — 처음 열 때 자동으로 채우고(2026-12-09, 공고 6 → 4), '처음부터 새로 쓰기'로 되돌린다
  const [prefilled,setPrefilled]=useState(Boolean(initialRecent));

  function applyRecentShift(){
    if(!recentShift)return;
    // 직군이 실제로 바뀔 때만 '불러오는 중' 표시 — 같은 직군이면 직군 효과가 돌지 않아 표시가 남고, 다음에 직군을 바꿀 때 기본값이 한 번 빠졌다
    if(recentShift.required_role!==role&&roles.some(item=>item.value===recentShift.required_role)){loadingRecent.current=true;setRole(recentShift.required_role);}
    setStartTime(recentShift.start_time.slice(0,5));setEndTime(recentShift.end_time.slice(0,5));
    setHourlyWage(recentShift.hourly_wage);setDescription(recentShift.description);
    setDepartment(recentShift.department??'');setNotes(recentShift.notes??'');
    setPrefilled(true);
  }

  function startBlank(){
    const first=isPharmacy?'pharmacist':'rn';
    // 업무·부서는 여기서 직접 비운다 — 직군 효과는 약국 직군일 때만 이 칸을 비운다(미리보기에서 업무 설명이 남던 것, 2026-12-09)
    setPrefilled(false);setSelectedTasks([]);setStartTime('');setEndTime('');setNotes('');setDescription('');setDepartment('');
    if(role!==first)setRole(first);else setHourlyWage(defaultWage(first));
  }

  function toggleTask(task:string){
    setSelectedTasks(current=>{
      const next=current.includes(task)?current.filter(item=>item!==task):[...current,task];
      setDescription(next.join(', '));
      return next;
    });
  }

  useEffect(()=>{
    if(loadingRecent.current){loadingRecent.current=false;return;}
    if(role==='pharmacist'||role==='pharmacy_staff'){
      setSelectedTasks([]);
      setDescription('');
      setDepartment(role==='pharmacist'?'조제실':'전산·접수');
    }
    setHourlyWage(defaultWage(role));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[role]);

  // 사업장 전환(FacilitySwitcher → router.refresh)으로 prop이 바뀌면 stale 직군 교정
  // (약국인데 role='rn'이 남아 제출되는 경로 차단)
  useEffect(()=>{
    if(isPharmacy&&role!=='pharmacist'&&role!=='pharmacy_staff')setRole('pharmacist');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[isPharmacy]);

  // 지난 공고 조건으로 진입 즉시 채운다 — 날짜만 새로 고르면 된다. 고른 과거 공고(copiedShift)도 같다.
  // 특정 근무자에게 보내는 반복근무 요청(?workerId=)은 채우지 않는다(그 화면은 따로 안내한다)
  useEffect(()=>{if(recentShift&&!new URLSearchParams(window.location.search).get('workerId'))applyRecentShift();},[copiedShift]);

  // 시급을 지운 채(빈 칸) 날짜만 고른 상태에서 최저시급 오류가 먼저 빨갛게 뜨지 않게 — 값이 있을 때만 검사한다(빈 칸은 제출 때 안내)
  const wageError = shiftDate && hourlyWage > 0 ? shiftHourlyWageError(hourlyWage, shiftDate, startTime, endTime) : null;
  const estimatedPay = calcEstimatedShiftPay(startTime, endTime, hourlyWage, shiftDate) ?? 0;
  const isOvernight = startTime && endTime
    ? endTime <= startTime
    : false;
  const showRecentFirst = Boolean(recentShift && !invitedWorker && prefilled);
  const roleLabel = roles.find(item => item.value === role)?.label ?? ALL_ROLES.find(item => item.value === role)?.label ?? role;
  const compactDescription = description.replace(/\s+/g, ' ').trim();
  const shortDescription = compactDescription.length > 32
    ? `${compactDescription.slice(0, 32)}…`
    : compactDescription;
  const recentSummary = [
    roleLabel,
    startTime && endTime ? `${startTime}~${endTime}${isOvernight ? ' (익일)' : ''}` : '',
    hourlyWage > 0 ? `시급 ${won(hourlyWage)}` : '',
    shortDescription,
  ].filter(Boolean).join(' · ');
  const actionLabel = invitedWorker ? '반복근무 요청 보내기' : '공고 올리기';
  const submitDisabled = isPending || estimatedPay === 0 || !description.trim() || !!wageError;
  const submitLabel = isPending
    ? '등록 중...'
    : estimatedPay === 0
      ? (!shiftDate ? `날짜를 고르면 ${actionLabel}` : `시간·시급 입력 후 ${actionLabel}`)
      : !description.trim()
        ? `업무 설명 입력 후 ${actionLabel}`
        : actionLabel;

  function handleStartTimeChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    setStartTime(val);
    // 종료 시각이 비어있으면 +8h 자동 제안
    if (val && !endTime) {
      const [h, m] = val.split(':').map(Number);
      const endH = (h + 8) % 24;
      setEndTime(`${String(endH).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    // 클라이언트 검증
    if (!shiftDate) { setError('날짜를 선택해 주세요.'); return; }
    if (!startTime || !endTime) { setError('시작·종료 시간을 입력해 주세요.'); return; }
    if (!description.trim()) { setError('업무 설명을 입력해 주세요.'); return; }
    if (!(hourlyWage > 0)) { setError('시급을 입력해 주세요.'); return; }
    if (wageError) { setError(wageError); return; }

    const formData = new FormData(e.currentTarget);
    formData.set('required_role', role);
    if (invitedWorker) {
      formData.set('invited_worker_id', invitedWorker.id);
      formData.set('invite_facility_id', invitedWorker.facilityId);
    }

    startTransition(async () => {
      try {
        const result = await createShiftAction(formData);
        if (result && result.ok === false) setError(result.message);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (!msg.includes('NEXT_REDIRECT') && !msg.includes('digest')) {
          setError(msg || '등록 중 오류가 발생했어요. 다시 시도해 주세요.');
        }
      }
    });
  }

  const roleSection = (
        <section className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-label font-bold text-sub mb-3">필요 자격 *</p>
          <div className="grid grid-cols-2 gap-2">
            {roles.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => setRole(value)}
                className={`min-h-12 px-2 py-3 rounded-xl text-[0.8125rem] font-bold transition-colors ${
                  role === value
                    ? 'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary'
                    : 'bg-bg text-sub'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {role === 'pharmacy_staff' && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[0.75rem] leading-5 text-amber-800">
              전산 입력 보조·서류·재고·매대·고객 안내만 등록할 수 있어요. 조제·판매·복약지도는 약사 공고로 등록해 주세요.
            </p>
          )}
          {(role==='pharmacist'||role==='pharmacy_staff')&&(
            <div className="mt-4">
              <p className="text-[0.75rem] font-bold text-sub">주요 업무를 선택해 주세요</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {PHARMACY_TASKS[role].map(task=><button key={task} type="button" onClick={()=>toggleTask(task)}
                  className={`rounded-full border px-3 py-2 text-[0.75rem] font-bold ${selectedTasks.includes(task)?'border-primary bg-primary-light text-primary-dark':'border-line bg-white text-sub'}`}>{task}</button>)}
              </div>
              {selectedTasks.length>0&&<p className="mt-3 text-[0.6875rem] font-medium text-primary">선택한 업무가 아래 설명에 자동 반영됐어요.</p>}
            </div>
          )}
        </section>
  );

  const scheduleSection = (
        <section className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-label font-bold text-sub mb-3">일정 *</p>
          <div className="flex flex-col gap-3">
            <div>
              <label className="text-label text-sub block mb-1">날짜</label>
              <input
                type="date"
                name="shift_date"
                required
                min={todayKST()}
                value={shiftDate}
                onChange={(e) => setShiftDate(e.target.value)}
                className="w-full bg-bg rounded-xl px-4 py-3.5 text-body text-ink focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="text-label text-sub block mb-1">시작</label>
              <input
                type="time"
                name="start_time"
                required
                value={startTime}
                onChange={handleStartTimeChange}
                className="w-full bg-bg rounded-xl px-4 py-3.5 text-body text-ink focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="text-label text-sub block mb-1">
                종료{isOvernight && <span className="ml-1 text-warn"> · 익일</span>}
              </label>
              <input
                type="time"
                name="end_time"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full bg-bg rounded-xl px-4 py-3.5 text-body text-ink focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>
        </section>
  );

  return (
    <main className="px-4 pb-16">
      {/* 헤더 */}
      <div className="flex items-center gap-3 mt-2 mb-4 px-1">
        <button
          type="button"
          onClick={() => router.back()}
          className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-2xl text-sub leading-none active:bg-bg"
          aria-label="뒤로"
        >
          ←
        </button>
        <h1 className="text-title font-extrabold text-ink">{invitedWorker ? '한 분에게 근무 요청' : '새 공고'}</h1>
      </div>

      {/* data-post-then-request: 올린 뒤 바로 '함께한 근무자에게 요청' 화면으로 가는 판(2026-12-09) — 측정(admin-measure T4)이 알아보는 표시 */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-5" data-post-then-request="1">
        {recentShift&&!invitedWorker&&(prefilled
          ?<div role="status" className="flex min-h-14 items-start justify-between gap-3 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3"><span className="min-w-0 flex-1"><b className="block text-[0.8125rem] leading-snug text-primary">{copiedShift?'고른 공고 조건으로 채웠어요':'지난 공고 조건으로 채웠어요'}</b>{recentSummary&&<span className="mt-1 line-clamp-2 text-[0.75rem] font-medium leading-snug text-ink">{recentSummary}</span>}<span className="mt-0.5 block text-[0.6875rem] text-sub">날짜를 고르고 바꿀 조건은 아래에서 고쳐요.</span></span><button type="button" onClick={startBlank} className="min-h-11 shrink-0 px-1 text-[0.75rem] font-bold text-sub underline">처음부터 새로 쓰기</button></div>
          :<button type="button" onClick={applyRecentShift} className="flex min-h-14 items-center justify-between rounded-2xl border border-primary/20 bg-primary/5 px-4 text-left active:bg-primary/10"><span><b className="block text-[0.8125rem] text-primary">지난 공고 조건으로 다시 채우기</b><span className="mt-0.5 block text-[0.6875rem] text-sub">시간·시급·업무를 채우고 날짜만 새로 선택해요</span></span><span className="text-primary">›</span></button>)}
        {invitedWorker && (
          <section className="bg-primary/10 border border-primary/20 rounded-2xl p-5">
            <p className="text-label font-bold text-primary">함께한 근무자에게 다시 요청해요</p>
            <p className="text-title font-extrabold text-ink mt-1">{invitedWorker.name} 님에게만 전송</p>
            <p className="text-label text-sub mt-2 leading-5">공개 공고에 노출되지 않으며, 근무자가 요청을 확인하고 지원하면 사업장이 최종 확정해요.</p>
          </section>
        )}
        {showRecentFirst ? scheduleSection : roleSection}

        {previous && !startTime && !endTime && (
          <button type="button" className="rounded-2xl border border-primary/20 bg-white p-4 text-left" onClick={() => {
            setStartTime(previous.start);
            setEndTime(previous.end);
            setHourlyWage(previous.wage);
          }}>
            <span className="block text-label font-bold text-primary">지난 근무 시간과 시급을 쓸게요</span>
            <span className="mt-1 block text-label">{previous.date} · {previous.start}~{previous.end}{previous.end < previous.start ? ' (익일)' : ''} · 시급 {won(previous.wage)}</span>
            <span className="mt-1 block text-xs text-sub">아래 시간과 시급을 바꿔요. 날짜와 업무는 새로 적어 주세요.</span>
          </button>
        )}
        {showRecentFirst ? roleSection : scheduleSection}

        {/* 임금 */}
        <section className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-label font-bold text-sub mb-3">임금 *</p>
          <div>
            <label className="text-label text-sub block mb-1">시급</label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-body text-sub">₩</span>
              <input
                type="number"
                name="hourly_wage"
                required
                step={1}
                value={hourlyWage || ''}
                placeholder={String(defaultWage(role))}
                onChange={(e) => setHourlyWage(parseInt(e.target.value, 10) || 0)}
                className="w-full bg-bg rounded-xl pl-8 pr-4 py-3.5 text-body text-ink focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            {wageError && (
              <p className="text-label text-warn mt-1">{wageError}</p>
            )}
            {role==='pharmacist' && (
              <p className="text-label text-sub mt-1">대체약사 시세는 보통 시급 30,000~40,000원이에요</p>
            )}
          </div>

          {estimatedPay > 0 && (
            <div className="mt-4 pt-4 border-t border-line">
              <div className="flex items-center justify-between">
                <p className="text-body text-sub">예상 총 지급액</p>
                <p className="text-money font-extrabold text-primary">{won(estimatedPay)}</p>
              </div>

              <p className="text-label text-sub mt-2">이 금액은 사업장이 근무자에게 직접 지급해요. 잇닿 이용료와는 관계없어요.</p>
            </div>
          )}
        </section>

        {/* 상세 정보 */}
        <section className="bg-white rounded-2xl p-5 shadow-sm">
          <p className="text-label font-bold text-sub mb-3">상세 정보</p>
          <div className="flex flex-col gap-3">
            <div>
              <label className="text-label text-sub block mb-1">업무 설명 *</label>
              <textarea
                name="description"
                required
                rows={3}
                placeholder={role === 'pharmacist' ? '예: 토요일 대체약사, 처방 조제·복약지도'
                  : role === 'pharmacy_staff' ? '예: 처방전 전산 입력 보조, 서류·재고·매대 정리'
                  : role === 'dental_hygienist' ? '예: 스케일링·진료 보조, 기구 소독·준비'
                  : '예: 3층 일반병동 야간 간호 지원, 투약 및 활력징후 측정'}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full bg-bg rounded-xl px-4 py-3.5 text-body text-ink placeholder:text-sub resize-none focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="text-label text-sub block mb-1">부서 <span className="font-normal">(선택)</span></label>
              <input
                type="text"
                name="department"
                placeholder={role === 'pharmacist' || role === 'pharmacy_staff' ? '예: 조제실, 전산·접수, 재고관리' : role === 'dental_hygienist' ? '예: 진료실, 데스크, 소독실' : '예: 일반병동, 중환자실, 응급실'}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full bg-bg rounded-xl px-4 py-3.5 text-body text-ink placeholder:text-sub focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            <div>
              <label className="text-label text-sub block mb-1">기타 안내 <span className="font-normal">(선택)</span></label>
              <textarea
                name="notes"
                rows={2}
                placeholder="예: 식사 제공, 주차 가능, 복장 규정"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full bg-bg rounded-xl px-4 py-3.5 text-body text-ink placeholder:text-sub resize-none focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>
        </section>

        {error && (
          <div className="bg-danger-light rounded-xl px-4 py-3">
            <p className="text-body text-warn font-bold">{error}</p>
          </div>
        )}

        {/* 제출 버튼 — 하단 탭·시연 띠 위에 겹치지 않도록 폼 하단 일반 흐름에 둔다 */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={submitDisabled}
            className="flex items-center justify-center min-h-12 rounded-xl bg-primary px-4 text-body font-bold text-white w-full disabled:opacity-50 active:opacity-90 transition-opacity"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </main>
  );
}
