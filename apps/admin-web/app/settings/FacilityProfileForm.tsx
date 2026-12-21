'use client';

import { useTransition, useState } from 'react';
import { saveFacilityProfileResult, registerWorkplaceNetworkResult, clearWorkplaceNetworksResult, type FacilityProfile } from '@/lib/actions/facility';

function Toggle({ name, label, defaultChecked }: { name: string; label: string; defaultChecked: boolean }) {
  const [on, setOn] = useState(defaultChecked);
  return (
    <label className="flex items-center justify-between py-4 border-b border-line cursor-pointer">
      <span className="text-[0.9375rem] text-ink">{label}</span>
      <div className="relative">
        <input
          type="checkbox"
          name={name}
          checked={on}
          onChange={(e) => setOn(e.target.checked)}
          className="sr-only"
        />
        <div
          className={`w-12 h-7 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-line'}`}
        >
          <div className={`absolute top-1 w-5 h-5 bg-white rounded-full shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
        </div>
      </div>
    </label>
  );
}

// part: 설정 목록에서 '사업장 소개·규모' / '출퇴근 인증 규칙' 중 하나만 보여 준다. 저장은 한 폼이라 숨긴 칸도 그대로 함께 보낸다(값이 지워지지 않게).
export function FacilityProfileForm({ profile,facilityType,part }: { profile: FacilityProfile | null; facilityType:string; part?: 'profile'|'attendance' }) {
  const [isPending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [netPending, startNetTransition] = useTransition();
  const [allowedIps, setAllowedIps] = useState<string[]>(profile?.allowed_ips ?? []);
  const [netMessage, setNetMessage] = useState('');
  const [attendanceMode, setAttendanceMode] = useState(profile?.attendance_mode ?? 'gps_or_qr');

  function handleRegisterNetwork() {
    setNetMessage('');
    startNetTransition(async () => {
      const result = await registerWorkplaceNetworkResult().catch(() => null);
      if (!result?.ok) { setNetMessage(result?.error ?? '등록하지 못했어요. 잠시 후 다시 시도해 주세요.'); return; }
      setAllowedIps(result.data.allowed_ips);
      setNetMessage(`현재 네트워크(${result.data.ip})를 등록했어요 ✓`);
    });
  }

  function handleClearNetworks() {
    setNetMessage('');
    startNetTransition(async () => {
      const result = await clearWorkplaceNetworksResult().catch(() => null);
      if (!result?.ok) { setNetMessage(result?.error ?? '해제하지 못했어요. 잠시 후 다시 시도해 주세요.'); return; }
      setAllowedIps([]);
      setNetMessage('등록된 네트워크를 모두 해제했어요');
    });
  }
  const isPharmacy=facilityType==='pharmacy';
  // 단기 근무지에는 병상·진료과·전자차트가 없다
  const isGig=facilityType==='gigworker';
  const facilityWord=isPharmacy?'약국':facilityType==='care_hospital'?'요양병원':facilityType==='gigworker'?'현장':facilityType==='small_hospital'?'병원·의원':'병원';

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setSaved(false);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await saveFacilityProfileResult(formData).catch(() => null);
      if (!result?.ok) { setError(result?.error ?? '저장하지 못했어요. 잠시 후 다시 시도해 주세요.'); return; }
      setSaved(true);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="px-4 pb-8">
      {!part&&<div className="pt-8 pb-4 px-1">
        <h1 className="text-[1.5rem] font-extrabold text-ink">{facilityWord} 프로필</h1>
        <p className="text-[0.8125rem] text-sub mt-1">총원과 운영 기준을 입력하면 인력 공백을 먼저 보여드려요</p>
      </div>}
      <div className={part==='attendance'?'hidden':''}>

      {/* 기본 정보 */}
      <section className="bg-white rounded-2xl p-5 mb-4">
        <p className="text-[0.8125rem] font-bold text-sub mb-4">기본 정보</p>

        <div className="mb-4">
          <label className="block text-[0.8125rem] text-sub mb-1.5">상시 근로자 수</label>
          <input
            type="number"
            name="employee_count"
            defaultValue={profile?.employee_count ?? ''}
            placeholder={isPharmacy ? '예: 5' : '예: 18'}
            min={0}
            max={10000}
            className="w-full border border-line rounded-xl px-4 py-3 text-[0.9375rem] outline-none focus:border-primary"
          />
          <p className="mt-1.5 text-[0.6875rem] leading-5 text-tertiary">
            {/* 이 값으로 5인 이상(is_5plus)을 정한다 — 비우면 5인 미만으로 계산돼 가산이 빠진다(2026-12-20 QA A-02, 계산 규칙은 H10 결정 대기) */}
            5인 이상이면 공고 정산에 야간·연장·휴일 가산을 계산해요. 비워 두면 5인 미만으로 봐요.{isGig?'':' 등록 직원 수와 비교해 부족 인원과 요금제 한도도 계산해요.'}
          </p>
        </div>

        {!isPharmacy&&!isGig&&<><div className="mb-4">
          <label className="block text-[0.8125rem] text-sub mb-1.5">병상 수 <span className="text-tertiary">· 입원실이 없으면 비워 두세요</span></label>
          <input
            type="number"
            name="bed_count"
            defaultValue={profile?.bed_count ?? ''}
            placeholder="예: 120"
            min={1}
            className="w-full border border-line rounded-xl px-4 py-3 text-[0.9375rem] outline-none focus:border-primary"
          />
        </div>

        <div className="mb-4">
          <label className="block text-[0.8125rem] text-sub mb-1.5">주 진료과·부서</label>
          <input
            type="text"
            name="main_department"
            defaultValue={profile?.main_department ?? ''}
            placeholder="예: 치과, 내과, 재활병동"
            className="w-full border border-line rounded-xl px-4 py-3 text-[0.9375rem] outline-none focus:border-primary"
          />
        </div>

        <div>
          <label className="block text-[0.8125rem] text-sub mb-1.5">전자차트(EMR) 프로그램 <span className="text-tertiary">· 선택</span></label>
          <input
            type="text"
            name="emr_system"
            defaultValue={profile?.emr_system ?? ''}
            placeholder="예: 비트컴퓨터, 이지케어텍"
            className="w-full border border-line rounded-xl px-4 py-3 text-[0.9375rem] outline-none focus:border-primary"
          />
        </div></>}
        {isPharmacy&&<div className="grid grid-cols-2 gap-3">
          <label className="col-span-2 text-[0.8125rem] text-sub">약국 유형<select name="pharmacy_type" defaultValue={profile?.pharmacy_type??''} className="mt-1.5 h-12 w-full rounded-xl border border-line bg-white px-3"><option value="">선택해 주세요</option><option value="문전약국">문전약국</option><option value="동네약국">동네약국</option><option value="병원약국">병원약국</option><option value="24시간·야간약국">24시간·야간약국</option></select></label>
          <label className="col-span-2 text-[0.8125rem] text-sub">약국 전산 프로그램<input name="pharmacy_system" defaultValue={profile?.pharmacy_system??''} placeholder="예: 유팜, PM2000" className="mt-1.5 h-12 w-full rounded-xl border border-line px-4"/></label>
          <label className="text-[0.8125rem] text-sub">일평균 처방전 건수<input name="average_daily_prescriptions" type="number" min="0" max="10000" defaultValue={profile?.average_daily_prescriptions??''} placeholder="예: 120건" className="mt-1.5 h-12 w-full rounded-xl border border-line px-3"/></label>
          <label className="text-[0.8125rem] text-sub">인수인계 시간<input name="handover_minutes" type="number" min="0" max="240" step="10" defaultValue={profile?.handover_minutes??''} placeholder="예: 20분" className="mt-1.5 h-12 w-full rounded-xl border border-line px-3"/></label>
          <p className="col-span-2 rounded-xl bg-primary/5 px-3 py-2 text-[0.6875rem] leading-5 text-sub">최근 평일 기준 실제 일평균 건수를 입력해 주세요. 처방전 건수와 전산 프로그램은 대체약사가 업무 난이도를 판단하는 핵심 정보예요.</p>
        </div>}
      </section>

      {/* 편의시설 */}
      <section className="bg-white rounded-2xl px-5 mb-4">
        <p className="text-[0.8125rem] font-bold text-sub pt-5 pb-2">편의시설</p>
        <Toggle name="has_parking" label="🚗  주차 가능" defaultChecked={profile?.has_parking ?? false} />
        <Toggle name="has_meals"   label="🍱  식사 제공" defaultChecked={profile?.has_meals ?? false} />
        <Toggle name="has_uniform" label="👕  유니폼 제공" defaultChecked={profile?.has_uniform ?? false} />
        <div className="h-1" />
      </section>

      {/* 사업장 소개 */}
      <section className="bg-white rounded-2xl p-5 mb-6">
        <p className="text-[0.8125rem] font-bold text-sub mb-2">{facilityWord} 설명</p>
        <p className="text-[0.75rem] text-tertiary mb-3">근무자에게 보이는 한두 줄 설명이에요</p>
        <textarea
          name="intro"
          defaultValue={profile?.intro ?? ''}
          rows={4}
          placeholder={isPharmacy?'예: 인수인계를 충분히 제공하고 반복 근무를 우대해요.':'예: 직원 간 분위기가 좋고 새로 온 직원의 적응을 적극 도와요.'}
          className="w-full border border-line rounded-xl px-4 py-3 text-[0.9375rem] outline-none focus:border-primary resize-none"
        />
      </section>
      </div>

      <div className={part==='profile'?'hidden':''}>
      <section id="attendance-auth" className="scroll-mt-20 bg-white rounded-2xl p-5 mb-6">
        <p className="text-[0.8125rem] font-bold text-sub mb-1">출퇴근 인증</p>
        <p className="text-[0.75rem] text-tertiary mb-4">실내 GPS 오차를 고려해 {facilityWord} 환경에 맞게 선택하세요.</p>
        <input type="hidden" name="attendance_mode" value={attendanceMode}/>
        <fieldset className="mb-4 space-y-2"><legend className="mb-2 text-sm font-bold">인증 방식</legend>
          {([
            ['gps_or_qr','간편 인증','위치 또는 등록 네트워크로 확인하고, 어려우면 동적 QR로 보완해요.'],
            ['gps_qr','강화 인증','위치와 동적 QR이 모두 필요해요. 실내 GPS 수신 상태를 먼저 확인하세요.'],
            ['admin','관리자 처리','직원이 앱에서 직접 기록하지 않고 관리자가 근무를 확인해 기록해요.'],
          ] as const).map(([value,title,description])=><label key={value} className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${attendanceMode===value?'border-primary bg-primary/5':'border-line'}`}><input type="radio" name="attendance_preset" value={value} checked={attendanceMode===value} onChange={()=>setAttendanceMode(value)} className="mt-1 h-4 w-4 shrink-0"/><span><b className="block text-sm">{title}</b><span className="mt-1 block text-xs leading-5 text-sub">{description}</span></span></label>)}
        </fieldset>
        <details className="mb-4 rounded-xl border border-line p-3" open={['gps','qr','network'].includes(attendanceMode) ? true : undefined}><summary className="cursor-pointer text-sm font-bold">고급·기존 인증 방식</summary><p className="mt-2 text-xs text-sub">기존 설정은 자동으로 바꾸지 않아요. 아래에서 고르면 위 기본 방식 대신 적용돼요.</p><label className="mt-2 block text-xs">개별 방식<select aria-label="고급 인증 방식" value={['gps','qr','network'].includes(attendanceMode)?attendanceMode:''} onChange={e=>{if(e.target.value)setAttendanceMode(e.target.value as FacilityProfile['attendance_mode']);}} className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-base"><option value="" disabled>필요한 경우 선택</option><option value="gps">기존 GPS 우선 · QR/네트워크 보완</option><option value="qr">동적 QR만</option><option value="network">등록 네트워크만</option></select></label></details>
        <p className="mb-4 rounded-xl bg-blue-50 p-3 text-xs leading-5 text-sub">직원은 늘 같은 출퇴근 버튼을 눌러요. 어떤 방식으로 확인할지는 여기서 정한 대로 자동으로 적용돼요. QR은 사업장 관리자 화면에 표시되는 동적 QR을 사용해요.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-[0.75rem] text-sub">GPS 반경
            <select name="gps_radius_meters" defaultValue={profile?.gps_radius_meters??30} className="mt-1 w-full h-11 rounded-xl border border-line bg-white px-3">
              {[10,20,30,50,100,200].map(v=><option key={v} value={v}>{v}m{v>=100?' (대형 건물·실내)':''}</option>)}
            </select>
          </label>
          <label className="text-[0.75rem] text-sub">GPS 허용 오차(m)
            <input name="max_gps_accuracy_meters" type="number" min="10" max="500" defaultValue={profile?.max_gps_accuracy_meters??80} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/>
          </label>
        </div>
        {/* 시간 숫자 6칸은 기본값으로 충분한 경우가 많아 접어 둔다. 접혀 있어도 값은 함께 저장된다 */}
        <details className="mt-3 rounded-xl border border-line px-3 py-2">
          <summary className="cursor-pointer py-1 text-[0.8125rem] font-bold text-ink">세부 시간 설정 <span className="font-normal text-sub">· 출퇴근 가능 시간, 지각·조퇴 유예</span></summary>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <label className="text-[0.75rem] text-sub">출근 가능 · 예정 전(분)<input name="check_in_before_minutes" type="number" min="0" max="360" defaultValue={profile?.check_in_before_minutes??60} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/></label>
          <label className="text-[0.75rem] text-sub">출근 가능 · 예정 후(분)<input name="check_in_after_minutes" type="number" min="0" max="360" defaultValue={profile?.check_in_after_minutes??60} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/></label>
          <label className="text-[0.75rem] text-sub">퇴근 가능 · 예정 전(분)<input name="check_out_before_minutes" type="number" min="0" max="360" defaultValue={profile?.check_out_before_minutes??60} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/></label>
          <label className="text-[0.75rem] text-sub">퇴근 가능 · 예정 후(분)<input name="check_out_after_minutes" type="number" min="0" max="720" defaultValue={profile?.check_out_after_minutes??120} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/></label>
          <label className="text-[0.75rem] text-sub">지각 유예(분)<input name="late_grace_minutes" type="number" min="0" max="120" defaultValue={profile?.late_grace_minutes??20} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/></label>
          <label className="text-[0.75rem] text-sub">조퇴 유예(분)<input name="early_leave_grace_minutes" type="number" min="0" max="120" defaultValue={profile?.early_leave_grace_minutes??10} className="mt-1 w-full h-11 rounded-xl border border-line px-3"/></label>
        </div>
        <p className="mt-2 text-[0.75rem] leading-5 text-tertiary">예정 출근시각에서 <b className="text-ink">지각 유예</b>까지는 지각으로 기록하지 않아요. 기본 20분이고, 0분으로 두면 1분만 늦어도 지각으로 남아요.</p>
        <p className="mt-1 text-[0.75rem] leading-5 text-tertiary">예정 퇴근시각에서 <b className="text-ink">조퇴 유예</b> 안에 퇴근을 누르면 승인 없이 바로 퇴근이 확정돼요. 일이 예정보다 조금 일찍 끝나는 경우를 위한 값이라 기본 10분이에요. 유예를 넘겨 퇴근하면 지금처럼 관리자 승인 대기로 남고, <b className="text-ink">승인하지 않으면 그날 근무는 급여에 0분으로 잡혀요.</b> 0분으로 두면 1분만 일찍 눌러도 승인이 필요해요.</p>
        </details>
        {(attendanceMode==='gps'||attendanceMode==='gps_or_qr')
          ?<label className="mt-4 flex items-center gap-2 text-[0.8125rem] font-bold text-ink"><input name="qr_fallback_enabled" type="checkbox" defaultChecked={profile?.qr_fallback_enabled??true} className="h-4 w-4 accent-primary"/>위치 인증 실패 시 동적 QR 보완 허용</label>
          :(profile?.qr_fallback_enabled??true)&&<input type="hidden" name="qr_fallback_enabled" value="on"/>}

        <div className="mt-5 border-t border-line pt-4">
          <p className="text-[0.8125rem] font-bold text-ink">{facilityWord} 네트워크 인증</p>
          <p className="text-[0.75rem] text-tertiary mt-1 leading-5">{facilityWord} Wi-Fi에 연결한 뒤 등록하세요. Wi-Fi 이름이 아닌 공인 IP를 비교해요. 통신사·공유기·VPN 변경 또는 IPv4/IPv6 차이로 인증되지 않으면 다시 등록해 주세요. 간편 인증의 보완 수단 또는 고급 ‘등록 네트워크만’에서 사용하며, 강화 인증을 대신하지 않습니다.</p>
          {allowedIps.length > 0 && (
            <p className="mt-2 text-[0.75rem] text-sub">등록된 네트워크 {allowedIps.length}개: {allowedIps.join(', ')}</p>
          )}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={handleRegisterNetwork} disabled={netPending}
              className="h-11 flex-1 rounded-xl bg-ink text-white text-[0.8125rem] font-bold disabled:opacity-60">
              {netPending ? '확인 중...' : '지금 이 네트워크 등록'}
            </button>
            {allowedIps.length > 0 && (
              <button type="button" onClick={handleClearNetworks} disabled={netPending}
                className="h-11 px-4 rounded-xl border border-line text-[0.8125rem] text-sub disabled:opacity-60">
                모두 해제
              </button>
            )}
          </div>
          {netMessage && <p role="status" className="mt-2 text-[0.75rem] text-sub">{netMessage}</p>}
        </div>
      </section>
      </div>

      {error && <p role="alert" className="text-center text-[0.875rem] text-warn mb-4">{error}</p>}
      {saved && <p role="status" className="text-center text-[0.875rem] text-success mb-4">저장됐어요 ✓</p>}

      {/* 항목별로 나눠 화면이 짧아져서 버튼은 폼 끝에 둔다(하단 고정이면 시연 띠·하단 탭과 겹친다) */}
      <button
        type="submit"
        disabled={isPending}
        className="w-full h-14 bg-primary text-white text-[1.0625rem] font-bold rounded-xl shadow-lg disabled:opacity-60"
      >
        {isPending ? '저장 중...' : '저장하기'}
      </button>
    </form>
  );
}
