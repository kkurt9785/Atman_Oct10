'use client';

import { WonInput } from '../../components/WonInput';
import { isGigworkerFacility, workerShellPathsForKind } from '@/lib/facility-mode';
import { useState } from 'react';
import { WorkforceActionForm } from '@/components/WorkforceActionForm';
import { ContractRangePicker } from '@/components/ContractRangePicker';
import { CopyInviteButton } from './CopyInviteButton';
import { STAFF_ROLE_LABEL } from '@/lib/constants';

const inputClass='mt-2 w-full h-12 rounded-xl border border-line bg-white px-3 text-body text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/10';
type CreatedStaff={staffId:string;name:string;inviteToken?:string|null};

export function StaffRegistrationForm({facilityType='clinic',initialEngagementType,workerOrigin,workerKind='staff',canViewPayroll}:{facilityType?:string;initialEngagementType?:string;workerOrigin?:string;workerKind?:'staff'|'gig';canViewPayroll:boolean}){
  const [engagementType,setEngagementType]=useState(initialEngagementType??'');
  const [created,setCreated]=useState<CreatedStaff|null>(null);
  const [scheduleMode,setScheduleMode]=useState<'single'|'range'|'repeat'>('single');
  const [singleDate,setSingleDate]=useState('');
  const [inviteUrl,setInviteUrl]=useState('');
  const needsContract=engagementType&&engagementType!=='regular';
  const isPharmacy=facilityType==='pharmacy';
  const isGigworker=isGigworkerFacility({facility_type:facilityType});
  // 긱 근무자 등록은 사업장 종류와 무관하게 간단 폼: 이름·일정·시급 → 초대 링크. 직종·부서·계약 폼은 직원용이다.
  const useGigForm=isGigworker||workerKind==='gig';

  if(useGigForm){
    return <WorkforceActionForm kind="add_staff" successMessage="근무자와 초대 정보를 만들었어요." onSuccess={(raw)=>{
      const result=(raw??{}) as CreatedStaff;
      setInviteUrl(result.inviteToken&&workerOrigin?`${workerOrigin}/gig/join?token=${result.inviteToken}`:'');
    }} className="px-5 pb-6">
      <input type="hidden" name="role" value="other"/>
      <input type="hidden" name="worker_kind" value="gig"/>
      <input type="hidden" name="engagement_type" value={scheduleMode==='repeat'?'temporary':'daily'}/><input type="hidden" name="schedule_mode" value={scheduleMode}/>
      <section className="grid grid-cols-2 gap-x-3 gap-y-4 border-t border-line pt-5">
        <h3 className="col-span-2 text-[0.8125rem] font-extrabold text-ink">누가 근무하나요?</h3>
        <label className="col-span-2 text-label font-medium text-sub">이름<input name="name" required maxLength={80} className={inputClass} placeholder="예: 김지영"/></label>
        <label className="col-span-2 text-label font-medium text-sub">휴대전화 <span className="font-normal text-tertiary">· 선택, 서로 공개되지 않아요</span><input name="phone" inputMode="tel" className={inputClass} placeholder="몰라도 바로 초대할 수 있어요"/></label>
        <label className="col-span-2 text-label font-medium text-sub">근무 내용 <span className="font-normal text-tertiary">· 선택</span><input name="department" className={inputClass} placeholder="예: 행사 안내, 포장, 매장 보조"/></label>
      </section>

      <section className="mt-7 rounded-2xl bg-bg p-4">
        <h3 className="text-[0.8125rem] font-extrabold text-ink">언제 근무하나요?</h3>
        <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="근무 일정 방식">
          <button type="button" onClick={()=>setScheduleMode('single')} aria-pressed={scheduleMode==='single'} className={`h-11 rounded-xl text-[0.8125rem] font-extrabold ${scheduleMode==='single'?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'border border-line bg-white text-sub'}`}>하루 근무</button>
          <button type="button" onClick={()=>setScheduleMode('range')} aria-pressed={scheduleMode==='range'} className={`h-11 rounded-xl text-[0.8125rem] font-extrabold ${scheduleMode==='range'?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'border border-line bg-white text-sub'}`}>연속 며칠</button>
          <button type="button" onClick={()=>setScheduleMode('repeat')} aria-pressed={scheduleMode==='repeat'} className={`h-11 rounded-xl text-[0.8125rem] font-extrabold ${scheduleMode==='repeat'?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'border border-line bg-white text-sub'}`}>요일 반복</button>
        </div>
        {scheduleMode==='single'?<div className="mt-4">
          <label className="text-label font-medium text-sub">근무 날짜<input type="date" required value={singleDate} onChange={(event)=>setSingleDate(event.target.value)} className={inputClass}/></label>
          <input type="hidden" name="contract_start" value={singleDate}/><input type="hidden" name="contract_end" value={singleDate}/>
          <p className="mt-2 text-[0.6875rem] leading-4 text-sub">선택한 날짜의 요일이 자동 적용돼요.</p>
        </div>:<>
          <ContractRangePicker label="근무 기간"/>
          {scheduleMode==='range'&&<p className="mt-2 text-sm leading-5 text-sub">선택한 기간의 모든 날에 근무해요. 예: 19~21일은 주말을 포함한 3일 근무예요.</p>}
          {scheduleMode==='repeat'&&<fieldset className="mt-4"><legend className="mb-3 text-label font-medium text-sub">반복 요일</legend><div className="grid grid-cols-7 gap-1.5">{[['1','월'],['2','화'],['3','수'],['4','목'],['5','금'],['6','토'],['7','일']].map(([value,label])=><label key={value} className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-line bg-white text-[0.75rem] font-bold has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:text-primary"><input name="work_weekdays" type="checkbox" value={value} defaultChecked={Number(value)<=5} className="sr-only"/>{label}</label>)}</div></fieldset>}
        </>}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="text-label font-medium text-sub">출근시간<input name="default_start_time" type="time" defaultValue="09:00" required className={inputClass}/></label>
          <label className="text-label font-medium text-sub">퇴근시간<input name="default_end_time" type="time" defaultValue="18:00" required className={inputClass}/></label>
        </div>
        <label className="mt-4 block text-label font-medium text-sub">휴게시간<select name="default_break_minutes" defaultValue="60" className={inputClass}><option value="0">없음</option><option value="30">30분</option><option value="60">1시간</option><option value="90">1시간 30분</option></select></label>
      </section>

      {canViewPayroll&&<details className="mt-5 rounded-2xl border border-line bg-white p-4">
        <summary className="cursor-pointer text-[0.8125rem] font-extrabold text-sub">급여 기준도 함께 기록하기 · 선택</summary>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <label className="text-label font-medium text-sub">계산 방식<select name="pay_basis" className={inputClass} defaultValue=""><option value="">선택 안 함</option><option value="hourly">시급</option><option value="daily">일급</option></select></label>
          <label className="text-label font-medium text-sub">금액<WonInput name="pay_rate" min={0} className={inputClass} placeholder="예: 15,000"/></label>
        </div>
      </details>}

      {inviteUrl&&<section className="mt-5 rounded-2xl border border-success/30 bg-success/5 p-4">
        <p className="text-[0.875rem] font-extrabold text-ink">등록 완료 · 근무자의 직접 수락이 필요해요</p>
        <p className="mt-1 text-[0.8125rem] leading-5 text-sub">전화번호 입력 여부와 관계없이 링크나 QR을 연 근무자가 카카오 로그인 후 수락해야 사업장·대화방에 연결돼요.</p><div className="mt-3"><CopyInviteButton url={inviteUrl} primary/></div>
      </section>}
      <button className="mt-6 h-12 w-full rounded-xl bg-ink text-white font-bold disabled:opacity-40">근무자 등록하고 일회용 초대 만들기</button>
      {isGigworker&&<p className="mt-2 text-center text-[0.6875rem] leading-4 text-sub">무료 베타는 현장별 관리 대상 10명까지 기간 제한 없이 무료예요. 초대 대기·미래 계약도 포함되며 종료 처리한 계약과 종료일이 지난 계약은 제외해요.</p>}
    </WorkforceActionForm>;
  }

  if(created){
    const url=created.inviteToken&&workerOrigin
      ? `${workerOrigin}${workerShellPathsForKind('staff').join}?token=${created.inviteToken}`
      : null;
    return <section className="px-5 pb-6">
      <p role="status" className="mb-3 text-label font-bold text-ink">{created.name}님을 등록했어요. 초대 링크를 직접 보내 주세요.</p>
      {url&&<CopyInviteButton url={url} primary/>}
      <a className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-bg text-label font-bold text-primary"
        href={`/staff?view=all#staff-${created.staffId}`}>직원 카드에서 이어서 채우기 →</a>
      <button type="button" className="mt-2 min-h-11 w-full text-label font-bold text-sub" onClick={()=>setCreated(null)}>한 명 더 등록하기</button>
    </section>;
  }

  const roles=isPharmacy
    ? ['pharmacist','pharmacy_staff','admin','other']
    : ['rn','na','dental_hygienist','pharmacist','care_worker','coordinator','admin','other'];
  return <WorkforceActionForm kind="add_staff" className="px-5 pb-6" onSuccess={(raw)=>{
    setEngagementType('');
    setCreated(raw as CreatedStaff);
  }}>
    <input type="hidden" name="worker_kind" value="staff"/>
    <section className="grid gap-3 border-t border-line pt-4">
      <label className="text-label font-medium text-sub">이름
        <input name="name" required maxLength={40} className={inputClass} placeholder="예: 김지영"/>
      </label>
      <label className="text-label font-medium text-sub">직군
        <select name="role" required defaultValue="" className={inputClass}>
          <option value="" disabled>직군을 골라 주세요</option>
          {roles.map(role=><option key={role} value={role}>{STAFF_ROLE_LABEL[role]}</option>)}
        </select>
      </label>
      <label className="text-label font-medium text-sub">고용 형태
        <select name="engagement_type" required value={engagementType} onChange={event=>setEngagementType(event.target.value)} className={inputClass}>
          <option value="" disabled>고용 형태를 골라 주세요</option>
          <option value="regular">상시 직원 · 종료일 없음</option>
          <option value="fixed_term">기간제 계약</option>
          <option value="temporary">임시 계약</option>
          <option value="daily">단기 근무</option>
        </select>
      </label>
    </section>
    {needsContract&&<ContractRangePicker/>}
    <p className="mt-3 text-[0.8125rem] leading-5 text-sub">기본 근무는 월~금 09:00~18:00, 휴게 1시간이에요. 등록한 뒤 초대 링크를 직접 보내 주세요.</p>
    <button className="mt-3 h-12 w-full rounded-xl bg-ink text-white font-bold disabled:opacity-40">직원 등록하기</button>
    <section className="mt-4 rounded-xl bg-bg p-3 text-[0.8125rem] leading-5 text-sub">
      <h3 className="font-bold text-ink">나중에 채우기</h3>
      <p>직원 카드의 [정보 수정]에서 휴대전화{!needsContract&&'·입사일'}·{isPharmacy?'담당 업무':'부서'}와 근무시간을 입력해요.</p>
      <p className="mt-1">{canViewPayroll?'급여와 계좌는 [급여 기준 넣기]에서 채워 주세요.':'급여와 계좌는 급여 관리 권한이 있는 분이 입력할 수 있어요.'}</p>
    </section>
  </WorkforceActionForm>;
}
