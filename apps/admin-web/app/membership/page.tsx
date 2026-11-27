import { isGigworkerFacility } from '@/lib/facility-mode';
import { SegmentTabs } from '@/components/SegmentTabs';
import { won, formatDate } from '@/lib/format';
const SUB_STATUS: Record<string,string> = { pending:'개시 대기', active:'이용 중', past_due:'결제 지연' };
import { adminClient } from '@/lib/supabase';
import ServiceInvoicePayButton from './CreditChargePanel';
import { PlanCards } from './PlanCards';
import { getAdminContext } from '@/lib/admin-auth';
import { redirect } from 'next/navigation';
import { todayKST } from '@/lib/date';
import { ManageBackLink } from '@/components/ManageBackLink';
import { JobPostingAddonButton } from './JobPostingAddonButton';
import { PlanContact } from './PlanContact';
import { StaffCapacitySummary } from '@/components/StaffCapacitySummary';
import { getEstimateSites } from '@/lib/db/temporary-estimate';
import { UsagePricing } from './UsagePricing';
import { getGigBetaStatus, type GigBetaStatus } from '@/lib/billing-gates';

type Plan={code:string;name:string;monthly_fee:number;included_facilities:number;included_admin_seats:number;included_active_workers:number;included_attendance_slots:number;included_job_posting_slots:number;features:Record<string,unknown>};

type Invoice={id:string;invoice_number:string;period_start:string;period_end:string;total_amount:number;status:string;due_date:string|null};

async function getBilling(facilityId:string) {
  const sb=adminClient();
  if(!sb) return {plans:[] as Plan[],invoices:[] as Invoice[],subscription:null as any,usage:[] as any[],error:'서버 연결 정보를 확인하지 못했어요.',isGigworker:false};
  const [plans,subscription,invoices,usage,facility,expiredTrial]=await Promise.all([
    sb.from('service_plans').select('*').eq('is_active',true).order('sort_order'),
    sb.from('facility_subscriptions').select('status,current_period_end,plan_code,trial_started_at,trial_ends_at,trial_converted_at,service_plans(name,monthly_fee)').eq('facility_id',facilityId).in('status',['pending','active','past_due']).or(`trial_ends_at.is.null,trial_ends_at.gte.${todayKST()}`).order('updated_at',{ascending:false}).limit(1).maybeSingle(),
    sb.from('service_invoices').select('id,invoice_number,period_start,period_end,total_amount,status,due_date').eq('facility_id',facilityId).order('created_at',{ascending:false}).limit(12),
    sb.from('service_usage_events').select('usage_type,quantity,metadata').eq('facility_id',facilityId).gte('occurred_at',new Date(new Date().getFullYear(),new Date().getMonth(),1).toISOString()),
    sb.from('facilities').select('facility_type,registration_source').eq('id',facilityId).maybeSingle(),
    sb.from('facility_subscriptions').select('status,current_period_end,plan_code,trial_started_at,trial_ends_at,trial_converted_at,service_plans(name,monthly_fee)').eq('facility_id',facilityId).eq('status','expired').order('updated_at',{ascending:false}).limit(1).maybeSingle(),
  ]);
  const failed = [plans, subscription, invoices, usage,facility,expiredTrial].find((result) => result.error);
  if (failed?.error) {
    return {plans:[] as Plan[],invoices:[] as Invoice[],subscription:null as any,usage:[] as any[],error:'요금제와 청구 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',isGigworker:false};
  }
  const isPharmacy=facility.data?.facility_type==='pharmacy';
  const isCareHospital=facility.data?.facility_type==='care_hospital';
  const isGigworker=isGigworkerFacility(facility.data);
  // 최초 등록 업종에 맞는 가격표만 노출한다.
  const availablePlans = ((plans.data??[]) as Plan[]).filter(plan=>
    isGigworker ? plan.code==='gigworker_trial'
      : isPharmacy ? ['free','pharmacy','pharmacy_plus'].includes(plan.code)
      : isCareHospital ? ['free','basic','pro','enterprise'].includes(plan.code)
      : !['pharmacy','pharmacy_plus','gigworker_trial'].includes(plan.code));
  const free = availablePlans.find((plan)=>plan.code==='free');
  const effectiveSubscription = subscription.data ?? (isGigworker ? expiredTrial.data : null) ?? (free ? {
    status:'active', current_period_end:null, plan_code:'free', trial_started_at:null,
    trial_ends_at:null, trial_converted_at:null,
    service_plans:{name:free.name, monthly_fee:free.monthly_fee},
  } : null);
  const currentPlanCode = effectiveSubscription?.plan_code;
  const currentPlanUsage = (usage.data??[]).filter((row:any)=>row.metadata?.plan_code===currentPlanCode);
  return {plans:availablePlans,subscription:effectiveSubscription,invoices:(invoices.data??[]) as Invoice[],usage:currentPlanUsage,error:null,isGigworker};
}

const USAGE:Record<string,string>={active_worker:'이번 달 반복초대 대상',attendance_slot:'근태관리',job_posting_slot:'공고 게시',license_verification:'면허 검증',notification_usage:'알림',api_usage:'API',job_boost:'공고 상단 노출'};
const INVOICE:Record<string,string>={draft:'작성 중',issued:'결제 대기',paying:'결제 확인 중',paid:'결제 완료',overdue:'미납',void:'취소'};


export default async function MembershipPage({searchParams}:{searchParams:Promise<{tab?:string}>}){
  const context = await getAdminContext();
  if (!context) redirect('/setup/claim-facility');
  const {plans,subscription,invoices,usage,error,isGigworker}=await getBilling(context.facilityId);
  const canPay = context.accessRole === 'owner' || context.accessRole === 'super';
  const usageMap=usage.reduce((m:any,r:any)=>{m[r.usage_type]=(m[r.usage_type]??0)+r.quantity;return m;},{});
  const isExpiredTrial = !isGigworker && subscription?.status === 'expired' && subscription?.plan_code === 'gigworker_trial';
  const isTrial = !isGigworker && !isExpiredTrial && Boolean(subscription?.trial_ends_at && !subscription?.trial_converted_at);
  const unpaidInvoices = invoices.filter((invoice)=>['issued','paying','overdue'].includes(invoice.status)).length;
  const requested = (await searchParams).tab;
  const tab = requested==='usage'||(requested==='invoices'&&!isGigworker) ? requested : 'plans';
  const trialDaysLeft = isTrial ? Math.max(1, Math.ceil((Date.parse(`${subscription.trial_ends_at}T23:59:59+09:00`)-Date.now())/86_400_000)) : 0;
  // 단기·행사 무료 베타: 10명 · 한 달(features.beta_days). 끝나면 근무 만들기·초대는 잠기고 기록은 보관.
  const betaSb = isGigworker ? adminClient() : null;
  const beta: GigBetaStatus | null = betaSb ? await getGigBetaStatus(betaSb, context.facilityId).catch(() => null) : null;
  const betaLimit = Number(plans.find((plan:any)=>plan.code==='gigworker_trial')?.included_attendance_slots ?? 10);
  const estimateSites = isGigworker && tab === 'plans' ? await getEstimateSites(context.user.id).catch(() => null) : [];
  const md = (day: string | null) => day ? `${Number(day.slice(5,7))}/${Number(day.slice(8,10))}` : '';
  return <main className="px-4 pb-28">
    <ManageBackLink href="/settings" label="사업장 설정" />
    <div className="mt-3 mb-5 px-1"><p className="text-label font-bold text-primary">{isGigworker?'단기·행사 근태 무료 베타':'임금과 완전히 분리된 요금'}</p><h1 className="text-display font-extrabold text-ink">{isGigworker?'이용 현황':'요금제·청구'}</h1><p className="text-label text-sub mt-2 leading-5">{isGigworker?`무료 베타는 한 달 동안 현장별 관리 대상 ${betaLimit}명까지 써 볼 수 있어요. 초대 대기·앱 미연결·미래 계약도 포함돼요. 한 달이 지나면 근무 만들기와 초대는 잠기고, 근무지와 출퇴근 기록은 그대로 보관돼요.`:'잇닿 이용료는 사업장 규모(공고·인력풀·관리자) 기준이에요. 근무자 임금이나 채용 성공액과는 관계없어요.'}</p></div>
    {error ? <div className="bg-white rounded-2xl p-8 text-center border border-red-200"><p role="alert" className="text-body font-bold text-red-600">청구 정보를 불러오지 못했어요</p><p className="text-label text-sub mt-2">{error}</p><a href="/membership" className="inline-flex mt-4 px-4 h-10 items-center rounded-xl bg-ink text-white text-label font-bold">다시 불러오기</a></div> : <>
    <div className="bg-primary rounded-2xl p-5 text-white mb-5"><p className="text-[0.75rem] text-white/70">{isGigworker?(beta?.locked?'무료 베타 종료 · 기록 보관 중':'무료 베타 이용 중'):isExpiredTrial?'체험 종료 · 데이터 보관 중':isTrial?'무료 체험 중':'현재 구독'}</p><div className="mt-1 flex items-end justify-between gap-3"><p className="text-[1.375rem] font-extrabold">{subscription?.service_plans?.name??'Free'}</p><p className="shrink-0 text-[0.875rem] font-extrabold">{Number(subscription?.service_plans?.monthly_fee??0)>0?`${won(Number(subscription.service_plans.monthly_fee))}/월`:'무료'}</p></div><p className="text-[0.75rem] text-white/70 mt-2">{isGigworker?(beta?.locked?'근무 만들기·초대는 잠겼어요 · 이미 한 근무의 지급 기록은 계속할 수 있어요':`관리 대상 ${betaLimit}명 · ${beta?.lastDay?`${md(beta.lastDay)}까지 무료 · ${beta.daysLeft}일 남음`:'한 달 무료'} · 기록은 계속 보관`):isExpiredTrial?'근무지·초대한 근무자·출퇴근 기록은 그대로 보관돼요. 다시 시작할 때 이어서 이용할 수 있어요.':isTrial?`${formatDate(subscription.trial_ends_at)}까지 · ${trialDaysLeft}일 남음 · 이후 데이터는 보관돼요`:subscription?.current_period_end?`${formatDate(subscription.current_period_end)}까지 · ${SUB_STATUS[subscription.status]??'이용 중'} · 부가세 별도`:'공고 월 1건까지 무료'}</p></div>
    {!canPay&&<div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-5"><p className="text-body font-bold text-ink">조회 전용 권한</p><p className="text-label text-sub mt-1">청구서 결제는 사업장 소유자 또는 결제 승인 담당자에게 요청해 주세요.</p></div>}
    <SegmentTabs basePath="/membership" active={tab} tabs={isGigworker
      ? [{key:'plans',label:'이용 현황'},{key:'usage',label:'사용량'}]
      : [{key:'plans',label:'요금제'},{key:'usage',label:'사용량'},{key:'invoices',label:'청구서',count:unpaidInvoices,warn:true}]}/>
    {tab==='plans'&&<>
    {isGigworker && <><UsagePricing sites={estimateSites} currentSite={context.facilityId} today={todayKST()}/><h2 className="mb-3 px-1 text-title font-extrabold">현재 적용되는 요금·이용 조건</h2></>}
    <PlanCards plans={plans} currentPlanCode={subscription?.plan_code}/>
    <StaffCapacitySummary facilityId={context.facilityId}/>
    {canPay&&<PlanContact plans={plans} facilityId={context.facilityId} gig={isGigworker}/>}
    {!isGigworker && canPay && subscription?.plan_code && subscription.plan_code !== 'free' && <section className="mb-7 rounded-2xl border border-primary/20 bg-white p-4 shadow-card">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div><p className="text-body font-extrabold text-ink">이번 달 공고가 더 필요한가요?</p><p className="mt-1 text-[0.8125rem] leading-5 text-sub">요금제를 바로 바꾸지 않고 필요한 만큼 1건씩 추가할 수 있어요.</p></div>
        <span className="shrink-0 rounded-full bg-primary/10 px-2 py-1 text-[0.6875rem] font-bold text-primary">당월 사용</span>
      </div>
      <JobPostingAddonButton />
      <p className="mt-2 text-[0.6875rem] leading-4 text-tertiary">VAT 포함 · 결제한 달에만 사용 · 추가 4건 이상이면 상위 요금제가 더 유리할 수 있어요.</p>
    </section>}
    {!isGigworker&&<div className="mb-7 bg-primary/5 border border-primary/15 rounded-2xl p-4">
      <p className="text-label font-bold text-primary">💡 임금은 사업장이 직접 지급 · 채용 수수료 0원</p>
      <p className="text-[0.8125rem] text-sub leading-5 mt-1">잇닿은 근무 횟수나 임금에 비례한 수수료 대신 정액 이용료를 받아요. 사업장은 지급할 임금과 서비스 비용을 명확하게 구분할 수 있어요.</p>
    </div>}
    </>}
    {tab==='usage'&&<>
    <h2 className="text-title font-extrabold px-1 mb-3">이번 달 사용량</h2>
    <div className="bg-white rounded-2xl shadow-card p-4 mb-7">{Object.keys(usageMap).length===0?<p className="text-label text-sub py-4 text-center">이번 달 기록된 초과 사용량이 없어요.</p>:Object.entries(usageMap).map(([key,value])=><div key={key} className="flex justify-between py-2 border-b border-line last:border-0 text-label"><span className="text-sub">{USAGE[key]??'기타 사용량'}</span><b>{String(value)}건</b></div>)}</div>
    </>}
    {tab==='invoices'&&!isGigworker&&<><h2 id="invoices" className="text-title font-extrabold px-1 mb-3 scroll-mt-4">청구서</h2>
    {invoices.length===0?<div className="bg-white rounded-2xl p-8 text-center text-label text-sub">발행된 서비스 청구서가 없어요.</div>:<div className="space-y-3">{invoices.map(invoice=><article key={invoice.id} className="bg-white rounded-2xl p-4 shadow-card"><div className="flex justify-between gap-3"><div><p className="text-body font-bold">{invoice.invoice_number}</p><p className="text-[0.8125rem] text-sub mt-1">{formatDate(invoice.period_start)} – {formatDate(invoice.period_end)}</p></div><div className="text-right"><p className="font-extrabold">{won(invoice.total_amount)}</p><p className="text-[0.8125rem] text-sub mt-1">{INVOICE[invoice.status]??'확인 중'}</p></div></div>{canPay&&['issued','overdue'].includes(invoice.status)&&<div className="mt-3"><ServiceInvoicePayButton invoiceId={invoice.id} amount={invoice.total_amount}/></div>}</article>)}</div>}
    <div className="mt-6 bg-blue-50 border border-blue-100 rounded-2xl p-4"><p className="text-label font-bold text-ink">별도 부가서비스</p><p className="text-[0.8125rem] text-sub leading-5 mt-1">공고 상단 노출, SMS·푸시 초과 사용, 추가 관리자·반복초대 대상, API·ERP 연동은 청구서에 항목별로 표시돼요. 기본 자격 확인에는 별도 비용이 없어요.</p></div></>}
    </>}
  </main>;
}
