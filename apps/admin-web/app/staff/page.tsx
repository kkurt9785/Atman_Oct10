import { toneOf } from '@/brand-palette';
import Link from 'next/link';
import { Card, SectionTitle } from '@/components/ui';
import { userClient, adminClient } from '@/lib/supabase';
import { StaffRateForm } from '../payroll/PayrollActionForm';
import { WonInput } from '../../components/WonInput';
import { getAdminContext, type AdminContext } from '@/lib/admin-auth';
import { getStaff } from '@/lib/db/staff';
import { getClinicStaff } from '@/lib/db/clinic-workforce';
import { getPendingWorkers } from '@/lib/db/workers';
import { WorkerApprovalCard } from './WorkerApprovalCard';
import { WorkforceActionForm } from '@/components/WorkforceActionForm';
import { CopyInviteButton } from './CopyInviteButton';
import { StaffRegistrationPanel } from './StaffRegistrationPanel';
import { StaffRegistrationForm } from './StaffRegistrationForm';
import { UnlinkWorkerButton } from './UnlinkWorkerButton';
import { ConvertWorkerForm } from './ConvertWorkerForm';
import { getShop } from '@/lib/db/shop';
import { workerShellPathsForKind } from '@/lib/facility-mode';
import { formatShortDate, won } from '@/lib/format';
import { OpenOnHash } from '@/components/OpenOnHash';
import { StaffCapacitySummary } from '@/components/StaffCapacitySummary';
import { StaffEditForm, StaffRetireForm } from './StaffEditForm';
import { STAFF_ROLE_LABEL as ROLE } from '@/lib/constants';
import { todayKST } from '@/lib/date';
import { BetaGuide } from '@/components/BetaGuide';
import { GigWorkTabs } from '@/components/gig/GigWorkTabs';
import { isGuidePeriod } from '@/lib/db/guide';
import { WEEKDAY_LABELS } from '@/lib/staff-schedule';
import { StaffBankFields } from './StaffBankFields';

const TYPE: Record<string,string> = { regular:'상시 직원', fixed_term:'기간제', temporary:'임시 계약', daily:'단기 근무' };
const SOURCE: Record<string,string> = { direct:'직접 등록', atman:'잇닿 채용', imported:'가져오기' };
const PAY:Record<string,string>={monthly:'월급',hourly:'시급',daily:'일급'};

type HistoryRow={
  id:string;pay_basis:string;pay_rate:number;is_initial:boolean;initial_confirmed:boolean;
  effective_from:string|null;entered_from:string|null;voided_at:string|null;void_reason:string|null;reason:string|null;
};
const field="mt-1 h-11 w-full min-w-0 rounded-xl border border-line bg-white px-2 text-label font-normal text-ink";

// 직원 카드 요약 한 줄의 오늘 단가(7차 v3 W1). facility_staff.pay_rate 는 저장할 때만 바뀌어 미래 적용일·기간 정정 끝이 지나면 옛 값이라,
// 이력 화면의 '오늘 적용 단가'와 같은 줄을 한 번에 읽는다. 실패하면 null — 카드는 저장된 값으로 보인다(6차와 같음).
async function staffPayToday(context:AdminContext):Promise<Map<string,{basis:string;rate:number}>|null>{
  const sb=userClient(context.accessToken);
  if(!sb)return null;
  const {data,error}=await sb.rpc('staff_pay_today_list',{p_facility_id:context.facilityId});
  if(error||!Array.isArray(data))return null;
  const map=new Map<string,{basis:string;rate:number}>();
  for(const row of data){
    if(typeof row?.staff_id!=='string'||!PAY[row.pay_basis]||!Number.isSafeInteger(row.pay_rate)||row.pay_rate<=0)return null;
    map.set(row.staff_id,{basis:row.pay_basis,rate:row.pay_rate});
  }
  return map;
}

// 한 번에 선택한 직원 한 명의 이력만 읽는다. 퇴사자는 현재 명단에서 빠지므로 급여 화면에서도 이 주소를 연다.
async function rateEditor(context:AdminContext,id:string,month:string|undefined,today:string){
  const sb=userClient(context.accessToken),admin=adminClient();
  if(!sb||!admin)throw new Error('직원 조회 실패');
  const [{data,error},{data:staff,error:staffError}]=await Promise.all([
    sb.rpc('staff_pay_rate_history',{p_facility_id:context.facilityId,p_staff_id:id}),
    admin.from('facility_staff').select('name,status').eq('facility_id',context.facilityId).eq('id',id).eq('worker_kind','staff').maybeSingle(),
  ]);
  if(error||staffError||!staff||data?.staff_id!==id||!Number.isSafeInteger(data.pay_version)||data.pay_version<0||!Array.isArray(data.rows))throw new Error('급여 이력 조회 실패');
  const rows:HistoryRow[]=data.rows;
  const hasInitial=rows.some(r=>r.is_initial&&!r.voided_at);
  const selected=month&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&month<=today.slice(0,7)?month:null;
  const bounded=Boolean(selected&&selected<today.slice(0,7)&&hasInitial);
  const start=selected?`${selected}-01`:'';
  const end=new Date((start||today)+'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()+1,0);
  const lastDay=end.toISOString().slice(0,10);
  const from=start&&data.contract_start&&data.contract_start>start?data.contract_start:start;
  const until=data.contract_end&&data.contract_end<lastDay?data.contract_end:lastDay;
  const rate=data.today_rate;
  const max=data.contract_end&&data.contract_end<today?data.contract_end:today;
  const correctionOnly=bounded&&staff.status==='ended';
  return <section id="staff-pay" className="mb-4 scroll-mt-20 rounded-2xl bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-title font-bold">{staff.name}{staff.status==='ended'?' (퇴사)':''} · 급여 기준</h2>
      {selected&&<Link href={`/payroll?month=${selected}&tab=staff`} className="inline-flex min-h-11 items-center text-label font-bold text-primary">{selected} 급여 다시 보기</Link>}
    </div>
    <p className="mt-2 text-label text-sub">계약 기간 {data.contract_start??'시작일 미등록'} ~ {data.contract_end??'종료일 없음'}</p>
    {rate&&staff.status!=='ended'&&<p className="mt-1 text-label font-bold">오늘 적용 단가 · {PAY[rate.pay_basis]} {won(rate.pay_rate)}</p>}
    {rows.length>0?<table className="mt-3 w-full table-fixed text-left text-[0.8125rem]">
      <caption className="mb-1 text-left font-bold">단가 이력</caption>
      <thead><tr><th scope="col">적용일</th><th scope="col">세전 단가</th><th scope="col">상태·사유</th></tr></thead>
      <tbody>{rows.map(r=><tr key={r.id} className="border-t border-line align-top">
        <td className="py-2">{r.is_initial?'처음부터':r.effective_from}{r.is_initial&&r.entered_from&&<p>입력한 적용일 {r.entered_from}</p>}</td>
        <td className="py-2">{PAY[r.pay_basis]} {won(r.pay_rate)}</td>
        <td className="break-words py-2">{r.voided_at?'무효':r.is_initial&&!r.initial_confirmed?'확인 필요':'유효'} {r.void_reason??r.reason}</td>
      </tr>)}</tbody>
    </table>:<p className="mt-3 text-label">첫 단가는 입력한 날짜보다 앞선 근무에도 적용돼요. 미확정 근무가 있으면 저장 전에 날짜와 건수를 보여 드려요.</p>}
    <StaffRateForm key={`${id}-${selected??''}`} version={data.pay_version}>
      <input type="hidden" name="staff_id" value={id}/>
      <input type="hidden" name="pay_version" value={data.pay_version}/>
      <label className="min-w-0 text-label font-bold">계산 방식
        <select name="pay_basis" required defaultValue={bounded?'':rate?.pay_basis??'hourly'} className={field}>
          <option value="">방식 선택</option><option value="hourly">시급</option><option value="monthly">월급</option><option value="daily">일급</option>
        </select>
      </label>
      <label className="min-w-0 text-label font-bold">세전 단가(원)
        <WonInput name="pay_rate" min={1} required defaultValue={bounded?'':rate?.pay_rate??''} placeholder="예: 2,500,000" className={field}/>
      </label>
      <label className="min-w-0 text-label font-bold">적용일
        <input type="date" name="effective_from" required={correctionOnly} defaultValue={from} min={data.contract_start??undefined} max={max} className={field}/>
      </label>
      <label className="min-w-0 text-label font-bold">정정 끝 날짜
        <input type="date" name="until" required={correctionOnly} defaultValue={bounded?until:''} min={data.contract_start??undefined} max={max} className={field}/>
      </label>
      <p className="col-span-2 text-[0.8125rem] leading-5 text-sub">{correctionOnly?'퇴사자의 지난 급여는 두 날짜를 모두 넣어 이 기간만 정정해 주세요.':'적용일을 비우면 한국 시간 오늘부터 적용돼요. 이 기간만 정정하려면 두 날짜를 모두 넣어 주세요.'} 다른 적용일이 끼어 있으면 기간을 나눠 주세요. 확정된 달은 그대로예요.</p>
      {hasInitial&&!correctionOnly&&<label className="col-span-2 flex min-h-11 items-center gap-2 text-label"><input type="checkbox" name="from_start"/> 처음부터 적용한 기준 단가 변경(두 날짜를 비워 주세요)</label>}
      <label className="col-span-2 text-label font-bold">변경 사유(지난 근무 단가를 낮출 때 필수)
        <input name="reason" className={field}/>
      </label>
      <label className="col-span-2 flex min-h-11 items-center gap-2 text-label"><input type="checkbox" name="confirm_decrease"/> 지난 근무 단가가 내려가는 것을 확인했어요.</label>
    </StaffRateForm>
  </section>;
}

type StaffView='all'|'regular'|'contract'|'shift'|'gig';

export default async function StaffPage({searchParams}:{searchParams:Promise<{view?:string;entry?:string;pay_staff?:string;month?:string}>}) {
  const params=await searchParams;
  const requested=params.view;
  const isGigworkerEntry=params.entry==='gigworker';
  const view:StaffView=['regular','contract','shift','gig'].includes(requested??'')?requested as StaffView:'all';
  const context = await getAdminContext();
  // 영업(sales) 계정은 인력 운영·운영 관리 화면과 같이 직원 화면도 열지 않는다(SEC2 #2)
  if (!context || context.accessRole === 'sales') {
    return <main className="px-4"><Card className="mt-8 py-10 text-center"><p className="text-body font-bold">직원 관리 권한이 필요해요</p><p className="text-label text-sub mt-2">사업장 소유자 또는 운영 담당자에게 요청해 주세요.</p></Card></main>;
  }
  const [clinicStaff, shiftStaff, shop] = await Promise.all([getClinicStaff(), getStaff(), getShop()]);
  // 면허 심사는 실제 운영 계정만 — 시연 사업장은 공용 super 계정이라 섹션 자체를 숨긴다
  const canReviewWorkers = context?.accessRole === 'super' && !shop?.isDemo;
  const pending = canReviewWorkers ? await getPendingWorkers() : [];
  const gigworkerMode=shop?.mode==='gig';
  // 초대 링크는 워커 앱의 해당 셸(/gig/join 또는 /workplace/join)로 열린다
  const contractCount = clinicStaff.filter((s)=>['fixed_term','temporary','daily'].includes(s.engagementType)).length;
  const regularCount=clinicStaff.filter((s)=>s.engagementType==='regular').length;
  const visibleStaff=view==='gig'?clinicStaff.filter((s)=>s.workerKind==='gig')
    :view==='regular'?clinicStaff.filter((s)=>s.engagementType==='regular')
    :view==='contract'?clinicStaff.filter((s)=>['fixed_term','temporary','daily'].includes(s.engagementType))
    :view==='shift'?[]:clinicStaff;
  const shiftWorkerIds = new Set(shiftStaff.map(person => person.id));
  const allPeople = new Set([...shiftWorkerIds].map(id => `worker:${id}`));
  for (const person of clinicStaff) allPeople.add(person.workerId ? `worker:${person.workerId}` : `staff:${person.id}`);
  const today=todayKST();
  const canEditPay=context?.canViewPayroll&&['owner','operator','super'].includes(context.accessRole);
  const editor=canEditPay&&context&&params.pay_staff
    ?await rateEditor(context,params.pay_staff,params.month,today).catch(()=>
      <section id="staff-pay" role="alert" className="my-3 rounded-xl bg-amber-50 p-3 text-label">급여 이력을 확인하지 못했어요. 화면을 다시 불러와 주세요.</section>)
    :null;
  const todayRates=canEditPay&&context?await staffPayToday(context).catch(()=>null):null;
  // 직원(staff)은 이력의 오늘 줄, 단기(gig)·조회 실패는 저장된 값(6차와 같음)
  const payText=(s:(typeof clinicStaff)[number])=>{
    const today=s.workerKind!=='gig'?todayRates?.get(s.id):undefined;
    const basis=today?.basis??s.payBasis,rate=today?.rate??s.payRate;
    return basis&&rate?`${PAY[basis]} ${rate.toLocaleString('ko-KR')}원`:null;
  };
  // 요일별로 시간이 다른 직원은 '토 09:00~13:00' 처럼 한 줄로 보여 준다
  const customHoursText=(s:(typeof clinicStaff)[number])=>Object.entries(s.weekdayHours).filter(([day])=>s.workWeekdays.includes(Number(day))).map(([day,hours])=>`${WEEKDAY_LABELS[Number(day)-1]} ${hours.start}~${hours.end}`).join(' · ');
  const workerOrigin=process.env.NEXT_PUBLIC_WORKER_WEB_URL
    ?? (process.env.NODE_ENV==='production'?'https://itdot.co.kr':'http://localhost:3003');

  return <main className="px-4 pb-28">
    <OpenOnHash />
    {editor}
    <div className="mt-3 mb-4 px-1">
      <div className="flex items-center gap-3">
        <Link href="/" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-white text-[1.3125rem] text-ink shadow-sm active:bg-bg" aria-label="홈으로 돌아가기">←</Link>
        <div><p className="text-label font-bold text-primary">{gigworkerMode||view==='gig'?shop?.name:'우리 직원 · 계약 인력'}</p><h1 className="text-display font-extrabold text-ink">{gigworkerMode?'근무자 관리':'직원 관리'}</h1></div>
      </div>
      {gigworkerMode&&<p className="text-label text-sub mt-1">근무 일정만 등록하고 링크나 QR로 초대해요. 서로 전화번호를 몰라도 돼요.</p>}
      {gigworkerMode&&<GigWorkTabs active="people" />}
      {!gigworkerMode&&(isGigworkerEntry||view==='gig'||view==='contract'||clinicStaff.some(s=>s.workerKind==='gig'))&&<Link href="/staff/sites" className="inline-flex min-h-11 items-center font-bold text-primary">현장별 근무자 보기 →</Link>}
      {!gigworkerMode&&contractCount>0&&<Link href="/staff/contracts" className="ml-4 inline-flex min-h-11 items-center font-bold text-primary">계약 만료 확인 →</Link>}
    </div>

    {!gigworkerMode&&!isGigworkerEntry&&await isGuidePeriod()&&<BetaGuide id="admin-staff" title="직원 등록은 이렇게 해요" steps={[
      { text: '[＋ 직원 등록]을 눌러 이름·직군·고용 형태를 입력해요. 기간이 정해져 있으면 시작일과 종료일도 넣어요.', done: clinicStaff.length > 0 },
      { text: '등록한 직원 카드에서 [초대 보내기]를 눌러 카톡으로 보내거나, [현장 QR]을 띄워 직원 폰으로 찍게 해요.', done: clinicStaff.some((s) => Boolean(s.workerId)) },
      { text: '직원이 링크를 열어 카카오로 로그인하고 수락하면 카드에 "✓ 이어짐"이 떠요.', done: clinicStaff.some((s) => Boolean(s.workerId)) },
    ]} />}

    {gigworkerMode&&<div className="grid grid-cols-3 gap-2">
      {(gigworkerMode?[['오늘 근무',`${clinicStaff.filter(s=>s.scheduledToday&&s.workerId).length}명`],['초대 대기',`${clinicStaff.filter(s=>!s.workerId&&s.inviteToken).length}명`],['계정 연결',`${clinicStaff.filter(s=>s.workerId).length}명`]]:[['관리 직원',`${clinicStaff.length}명`],['계약·단기',`${contractCount}명`],['오늘 확정 인력',`${shiftStaff.length}명`]]).map(([label,value])=>
        <Card key={label} className="p-3 shadow-sm"><p className="text-[0.8125rem] text-sub">{label}</p><p className="text-title font-extrabold mt-1">{value}</p></Card>
      )}
    </div>}

    {!gigworkerMode&&<nav aria-label="직원 유형" className="grid grid-cols-4 gap-1 rounded-2xl bg-white p-1.5 shadow-sm">
      {([['all','전체',allPeople.size],['regular','상시',regularCount],['contract','계약·임시',contractCount],['shift','오늘 단기',shiftWorkerIds.size]] as const).map(([key,label,count])=><Link key={key} href={`/staff?view=${key}`} aria-current={view===key?'page':undefined} className={`flex min-h-11 flex-col items-center justify-center rounded-xl text-[0.8125rem] font-bold ${view===key?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary':'text-sub'}`}><span>{label}</span><span className={`mt-0.5 text-[0.8125rem] ${view===key?'text-primary-dark':'text-tertiary'}`}>{count}명</span></Link>)}
    </nav>}

    <div className={`${gigworkerMode?'grid-cols-1':'grid-cols-2'} grid gap-2 mt-3`}>
      {/* 직원 화면의 주 동작은 등록 — 오늘 근태는 하단 '근태' 탭과 겹친다. 단기 사업장은 오늘 근태 바로가기를 둔다 */}
      {gigworkerMode
        ?<Link href="/timesheet" className="min-h-tap rounded-xl bg-primary text-white flex items-center justify-center text-body font-bold">오늘 근태 보기</Link>
        :<a href="#staff-register" className="min-h-tap rounded-xl bg-primary text-white flex items-center justify-center text-body font-bold">＋ 직원 등록</a>}
      {!gigworkerMode&&<Link href="/leave" className="min-h-tap rounded-xl bg-white border border-line flex items-center justify-center text-body font-bold">연차 관리</Link>}
      {!gigworkerMode&&clinicStaff.some((s)=>s.workerKind==='gig')&&<Link href="/gig-pay" className="col-span-2 min-h-tap rounded-xl bg-ink flex items-center justify-center text-body font-bold text-white">단기·긱 근무자 지급 관리 →</Link>}
    </div>

    {context&&<StaffCapacitySummary facilityId={context.facilityId}/>}
    {(gigworkerMode||isGigworkerEntry)&&<p className="mt-3 text-sm text-sub">근태가 기록된 계약의 단가는 보존돼요. 단가 변경은 기존 근무를 정산한 뒤 새 계약으로 등록해 주세요.</p>}
    <StaffRegistrationPanel key={`${context.facilityId}-${isGigworkerEntry}`}
      gigworkerMode={gigworkerMode} isGigworkerEntry={isGigworkerEntry} hasStaff={visibleStaff.length>0}>
      {(gigworkerMode||isGigworkerEntry)&&<p className="px-5 text-[0.8125rem] leading-5 text-sub">날짜·시간을 정한 뒤 링크를 보내거나 현장에서 QR을 보여 주세요. 본인이 링크를 열어 수락하면 계정·대화방이 연결돼요.</p>}
      <StaffRegistrationForm facilityType={shop?.facilityType} initialEngagementType={isGigworkerEntry?'temporary':undefined} workerOrigin={workerOrigin} workerKind={gigworkerMode||isGigworkerEntry?'gig':'staff'} canViewPayroll={context.canViewPayroll}/>
    </StaffRegistrationPanel>

    {view!=='shift'&&<section id="staff-list" className="scroll-mt-20"><SectionTitle>{view==='gig'?'등록한 단기 근무자':gigworkerMode?'등록한 근무자':view==='regular'?'상시 직원':view==='contract'?'계약·임시 직원':'관리 중인 직원'}</SectionTitle>
    {visibleStaff.length===0 ? <Card className="py-9 text-center"><p className="font-bold">{gigworkerMode?'아직 등록한 근무자가 없어요':'해당 유형의 직원이 없어요'}</p><p className="text-label text-sub mt-1">{gigworkerMode?'위에서 이름과 일정을 넣고 초대 링크를 보내 주세요.':'위 등록 메뉴에서 직원을 추가할 수 있어요.'}</p></Card> :
      <Card className="divide-y divide-line p-0">{visibleStaff.map((s)=><div key={s.id} id={`staff-${s.id}`} className="scroll-mt-20 px-5 py-4 target:bg-primary/5">
        <div className="flex items-start justify-between gap-3"><div><div className="flex gap-2 items-center"><p className="font-bold">{s.name}</p><span className="shrink-0 whitespace-nowrap text-[0.8125rem] rounded bg-bg px-1.5 py-0.5 text-sub">{SOURCE[s.source]}</span></div><p className="text-label text-sub mt-1">{gigworkerMode?(s.department??'단기 근무'):`${ROLE[s.role]??s.role} · ${s.department??'부서 미지정'}`}</p><p className="text-[0.8125rem] text-sub mt-0.5">{TYPE[s.engagementType]}{s.contractStart?` · ${formatShortDate(s.contractStart)}`:''}{s.contractEnd&&s.contractEnd!==s.contractStart?`~${formatShortDate(s.contractEnd)}`:''} · {(gigworkerMode?s.defaultStart:s.baseStart).slice(0,5)}~{(gigworkerMode?s.defaultEnd:s.baseEnd).slice(0,5)}{gigworkerMode&&s.payBasis&&s.payRate?` · ${PAY[s.payBasis]} ${s.payRate.toLocaleString('ko-KR')}원`:''}</p>{!gigworkerMode&&customHoursText(s)&&<p className="text-[0.8125rem] text-sub mt-0.5">요일별 시간 · {customHoursText(s)}</p>}</div>
        <span className={`shrink-0 whitespace-nowrap text-[0.8125rem] font-bold px-2 py-1 rounded-full ${s.status==='active'?'bg-success-light text-success':s.status==='leave'?toneOf('leave'):'bg-bg text-sub'}`}>{s.status==='active'?'재직':s.status==='leave'?'휴가':'종료'}</span></div>
        <div className="mt-2">{s.workerId?<div className="flex items-start justify-between gap-3"><div><p className="text-[0.8125rem] font-bold text-success">✓ 계정·대화방 연결됨</p>{s.accountName&&s.accountName!==s.name&&<p className="mt-0.5 text-[0.8125rem] font-bold text-warn">수락한 계정 이름: {s.accountName} · 본인이 맞는지 확인해 주세요</p>}</div><div className="flex shrink-0 flex-col items-end gap-1"><Link href={gigworkerMode?`/workroom?staff=${s.id}`:'/workroom'} className="-my-3 inline-flex min-h-11 items-center whitespace-nowrap text-[0.8125rem] font-bold text-primary">{gigworkerMode?'1:1 대화 열기':'대화방 열기'} →</Link>{!s.phone?.startsWith('DEMO-')&&<UnlinkWorkerButton staffId={s.id} name={s.name} accountName={s.accountName} inviteUrlBase={`${workerOrigin}${workerShellPathsForKind(s.workerKind).join}`}/>}</div></div>:s.phone?.startsWith('DEMO-')?<p className="text-[0.8125rem] text-sub">시연 직원</p>:s.inviteToken?<div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[0.8125rem] text-warn">수락 대기 · {s.inviteExpiresAt?`${formatShortDate(new Date(Date.parse(s.inviteExpiresAt)+9*3600e3).toISOString())}까지 열려요`:'7일 이내'}</p><div className="flex items-center gap-3"><CopyInviteButton url={`${workerOrigin}${workerShellPathsForKind(s.workerKind).join}?token=${s.inviteToken}`}/><WorkforceActionForm kind="create_invite" values={{staff_id:s.id}} successMessage="이전 링크를 끄고 새 초대를 만들었어요."><button className="inline-flex min-h-11 items-center px-1 text-[0.8125rem] font-bold text-sub">재발급</button></WorkforceActionForm></div></div>:<WorkforceActionForm kind="create_invite" values={{staff_id:s.id}} successMessage="일회용 초대를 만들었어요."><button className="inline-flex min-h-11 items-center text-[0.8125rem] font-bold text-primary">일회용 초대 만들기</button></WorkforceActionForm>}</div>
        {!gigworkerMode&&s.payrollHidden&&<p className="mt-3 rounded-xl bg-bg px-3 py-3 text-[0.8125rem] font-bold text-sub">급여 기준 · 급여 열람 권한이 없어요</p>}
        {/* 현재 단가 요약 한 줄은 급여 열람 권한이 있으면 늘 보인다. 바꾸기(이력 화면)·계좌는 owner·operator·super 만 — 그 밖의 권한 계정은 읽기 전용(7차 v2) */}
        {!gigworkerMode&&!s.payrollHidden&&!canEditPay&&<p className="mt-3 flex min-h-11 items-center justify-between gap-2 rounded-xl bg-bg px-3 text-[0.8125rem] font-bold">
          <span>급여 기준 · {payText(s)??'설정 필요'}</span><span className="text-sub">조회만 가능</span>
        </p>}
        {canEditPay&&!gigworkerMode&&!s.payrollHidden&&<div className="mt-3 rounded-xl bg-bg px-3">
          {s.workerKind!=='gig'?<Link href={`/staff?view=${view}&pay_staff=${s.id}#staff-pay`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 py-1 text-[0.8125rem] font-bold">
            <span>급여 기준 · {payText(s)??'설정 필요'}</span><span className="shrink-0 text-primary">적용일·이력·기간 정정 ›</span>
          </Link>
          // 단기(gig) 근무자: 6차처럼 카드에서 넣기·바꾸기(이력 없음, 판 번호가 같을 때만 저장). 근태가 기록된 계약은 DB 가 변경을 막는다(7차 v3)
          :<details><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-[0.8125rem] font-bold"><span>급여 기준 · {payText(s)??'설정 필요'}</span><span className="shrink-0 text-primary">급여 기준 {payText(s)?'바꾸기':'넣기'} ›</span></summary>
            <WorkforceActionForm kind="set_staff_pay" values={{staff_id:s.id,gig_rate:'staff_card',pay_version:String(s.payVersion??'')}} className="grid grid-cols-2 gap-2 pb-3" successMessage="급여 기준을 저장했어요.">
              <label className="text-[0.8125rem] font-bold text-sub">계산 방식<select name="pay_basis" required defaultValue={s.payBasis??''} className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-[0.8125rem] font-normal text-ink"><option value="" disabled>선택해 주세요</option><option value="hourly">시급</option><option value="monthly">월급</option><option value="daily">일급</option></select></label>
              <label className="text-[0.8125rem] font-bold text-sub">세전 금액(원)<input name="pay_rate" type="number" min="1" max="2147483647" step="1" required defaultValue={s.payRate??undefined} className="mt-1 h-11 w-full rounded-xl border border-line bg-white px-3 text-[0.8125rem] font-normal text-ink"/></label>
              <p className="col-span-2 text-[0.8125rem] leading-4 text-sub">근태가 기록된 단기 계약의 단가는 바꿀 수 없어요. 정산한 뒤 새 단가의 계약을 등록해 주세요.</p>
              <button className="col-span-2 h-11 rounded-xl bg-ink text-[0.8125rem] font-bold text-white">급여 기준 저장</button>
            </WorkforceActionForm>
          </details>}
          <details><summary className="flex min-h-11 cursor-pointer list-none items-center text-[0.8125rem] font-bold">지급 계좌 확인{s.workerId?'':'·변경'}</summary>
            <WorkforceActionForm kind="set_staff_bank" values={{staff_id:s.id}} className="grid grid-cols-2 gap-2 pb-3" successMessage="지급 계좌를 저장했어요.">
              <StaffBankFields linked={Boolean(s.workerId)} source={s.bankSource} bankName={s.bankName} accountLast4={s.accountLast4} notShared={s.bankNotShared}/>
              {!s.workerId&&<button className="col-span-2 h-11 rounded-xl bg-ink text-label font-bold text-white">계좌만 저장</button>}
            </WorkforceActionForm>
          </details>
        </div>}
        {!gigworkerMode&&s.workerKind!=='gig'&&<details className="mt-2 rounded-xl bg-bg group"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-[0.8125rem] font-bold"><span>정보 수정</span><span className="text-sub">연락처{s.engagementType==='regular'&&'·입사일'}·근무시간·요일 ›</span></summary><StaffEditForm staff={{id:s.id,name:s.name,role:s.role,department:s.department,phone:s.phone,engagementType:s.engagementType,baseStart:s.baseStart,baseEnd:s.baseEnd,workWeekdays:s.workWeekdays,weekdayHours:s.weekdayHours,hireDate:s.hireDate,defaultBreakMinutes:s.defaultBreakMinutes}} facilityType={shop?.facilityType} today={today}/></details>}
        {!gigworkerMode&&s.workerKind!=='gig'&&!s.phone?.startsWith('DEMO-')&&<details className="mt-2 rounded-xl bg-bg group"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-[0.8125rem] font-bold text-sub"><span>퇴사 처리</span><span>›</span></summary><StaffRetireForm staffId={s.id} name={s.name} today={today}/></details>}
        {gigworkerMode&&<details className="mt-3 rounded-xl bg-bg group"><summary className="flex cursor-pointer list-none items-center justify-between px-3 py-3 text-[0.8125rem] font-bold text-sub"><span>근무 종료·교체</span><span>›</span></summary><div className="px-3 pb-3"><p className="text-[0.8125rem] leading-5 text-sub">종료하면 대화방 참여가 끝나고 무료 베타의 한 자리가 비어요. 기존 근태와 미지급 정산 기록은 그대로 남아요.</p><WorkforceActionForm kind="end_staff" values={{staff_id:s.id}} successMessage="근무를 종료했어요. 새 근무자를 등록할 수 있어요."><button className="mt-2 h-11 w-full rounded-xl border border-red-200 bg-white text-[0.8125rem] font-extrabold text-red-600">이 근무자 종료하기</button></WorkforceActionForm></div></details>}
      </div>)}</Card>}</section>}

    {!gigworkerMode&&(view==='all'||view==='shift')&&<section id="shift-list" className="scroll-mt-20"><SectionTitle>오늘 확정된 단기근무</SectionTitle>{shiftStaff.length===0?<Card className="py-8 text-center text-label text-sub">오늘 확정된 단기근무가 없어요.</Card>:<Card className="divide-y divide-line p-0">{shiftStaff.map((s)=>{const managed=clinicStaff.some((staff)=>staff.workerId===s.id); return <div key={s.shiftId} className="px-5 py-4"><div className="flex justify-between"><div><p className="font-bold">{s.name}</p><p className="text-label text-sub">{s.job}</p></div><span className="text-label font-bold text-primary">{s.todayStatus}</span></div>{managed?<p className="text-[0.8125rem] text-success font-bold mt-2">직원 관리에 연결됨</p>:clinicStaff.some((staff)=>!staff.workerId&&staff.source==='atman'&&Boolean(s.phone)&&staff.phone===s.phone)?<p className="text-[0.8125rem] text-warn font-bold mt-2">직원 전환 초대 수락 대기 · 위 직원 목록에서 링크 보내기</p>:<ConvertWorkerForm workerId={s.id} workerOrigin={workerOrigin}/>}</div>})}</Card>}</section>}

    {canReviewWorkers&&!gigworkerMode&&<><SectionTitle>플랫폼 면허 심사</SectionTitle>{pending.length===0?<Card className="py-7 text-center text-label text-sub">승인 대기 근무자가 없어요.</Card>:<Card className="divide-y divide-line p-0">{pending.map((w)=><WorkerApprovalCard key={w.id} worker={w}/>)}</Card>}</>}
  </main>;
}
