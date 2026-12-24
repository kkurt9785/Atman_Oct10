import { redirect } from 'next/navigation';
import { Card } from '@/components/ui';
import { getShop } from '@/lib/db/shop';
import { getStaffWageMonth, getWagePayments, isAttendanceMonthClosed } from '@/lib/db/payroll';
import { holidayNotInFrozenText, holidayPayLine, legacyLeaveLine, leaveNotInFrozenText, leavePayLine, segmentText, UNPAID_LEAVE_NOTICE, unpaidLeaveLine } from '@/lib/payroll-export';
import { hours, won, formatDate } from '@/lib/format';
import { getAdminContext } from '@/lib/admin-auth';
import Link from 'next/link';
import { PayrollActionForm } from './PayrollActionForm';
import { ManageBackLink } from '@/components/ManageBackLink';
import { facilityTypeLabel } from '@/lib/facility-label';
import { OperationsFlow } from '@/components/OperationsFlow';
import { SegmentTabs } from '@/components/SegmentTabs';
import { moneyStepIcon, moneyStepMark, statusTone, tone } from '@/brand-palette';
import { PayrollSummaryCards } from './PayrollSummaryCards';

const STATUS: Record<string,string> = { collecting:'집계 중',draft:'검토 전',approved:'지급 승인',exported:'이체 준비',paid:'지급 완료',worker_confirmed:'입금 확인',disputed:'확인 요청',cancelled:'취소' };
const ENGAGEMENT:Record<string,string>={regular:'상시 직원',fixed_term:'기간제',temporary:'임시 계약',daily:'단기 근무'};

function moveMonth(month:string,delta:number){const date=new Date(`${month}-01T00:00:00Z`);date.setUTCMonth(date.getUTCMonth()+delta);return date.toISOString().slice(0,7);}

export default async function PayrollPage({searchParams}:{searchParams:Promise<{month?:string;tab?:string}>}) {
  const params=await searchParams;
  const currentMonth=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
  const selectedMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(params.month??'')&&params.month!<=currentMonth?params.month!:currentMonth;
  const [shop, context] = await Promise.all([getShop(), getAdminContext()]);
  if (!shop) redirect('/setup/claim-facility');
  const canManage = context?.accessRole === 'owner' || context?.accessRole === 'super';
  const facilityWord=facilityTypeLabel(shop.facilityType);
  if (!context?.canViewPayroll) return <main className="px-4">
    <ManageBackLink href="/more" label="관리" />
    <div className="mt-3 mb-5 px-1"><p className="text-label font-bold text-primary">{facilityWord} 직접 지급</p><h1 className="text-display font-extrabold text-ink">급여 지급관리</h1></div>
    <Card className="py-10 text-center"><p className="text-[1.75rem]">🔒</p><p className="mt-2 font-bold">급여 열람 권한이 없어요</p><p className="mt-2 text-label text-sub leading-5">급여 정보는 {facilityWord} 소유자와<br/>허용된 관리자만 볼 수 있어요.<br/>필요하면 설정 → 관리자 권한에서 허용을 요청해 주세요.</p><Link href="/" className="mt-5 inline-flex h-11 items-center rounded-xl bg-ink px-5 text-label font-bold text-white">홈으로</Link></Card>
  </main>;
  const [paymentResult, staffResult, monthClosed] = await Promise.all([
    getWagePayments(selectedMonth),
    getStaffWageMonth(selectedMonth).then(result=>({...result,error:null as string|null})).catch(()=>({rows:[],hiddenBeforeStart:0,error:'직원 급여 자료 전체를 확인하지 못했어요. 잠시 후 다시 불러와 주세요.'})),
    isAttendanceMonthClosed(selectedMonth).catch(()=>false),
  ]);
  // 마감 전 지난달이면 지급 승인이 근태 마감을 겸한다 — 버튼과 안내에 그대로 적는다
  const approveClosesMonth=selectedMonth<currentMonth&&!monthClosed;
  const {rows,error}=paymentResult;
  const staffRows=staffResult.rows;
  // 입사일 없이 이 달 뒤에 등록한 직원은 목록에서 뺀다 — 왜 안 보이는지와 되돌리는 길(입사일 넣기)을 한 줄로 알린다(2026-12-09)
  const hiddenBeforeStart=staffResult.hiddenBeforeStart;
  if(error||staffResult.error) return <main className="px-4"><ManageBackLink href="/more" label="관리"/><Card className="mt-4 py-8 text-center">
    <h1 className="font-bold">급여 정보를 확인하지 못했어요</h1><p role="alert" className="mt-2 text-label text-sub">{staffResult.error??error}</p>
    <p className="mt-2 text-label text-sub">누락된 자료가 있어 합계와 처리 버튼을 표시하지 않아요.</p>
    <a href={`/payroll?month=${selectedMonth}`} className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-primary px-4 text-white">다시 불러오기</a>
  </Card></main>;
  // 금액이 없는 달은 예상 합계에서도 제외한다. 확정분만 원장 지급액을 쓴다.
  const unsettled=staffRows.filter(r=>r.grossAmount===null);
  const pending=rows.filter(r=>['draft','approved','exported','disputed'].includes(r.status)).reduce((sum,r)=>sum+r.netAmount,0)
    +staffRows.filter(r=>r.stored&&['approved','exported'].includes(r.status)).reduce((sum,r)=>sum+r.stored!.net_amount,0);
  const previewRows=staffRows.filter(r=>r.status==='draft'&&r.grossAmount!==null);
  const previewAmount=previewRows.reduce((sum,r)=>sum+r.grossAmount!,0);
  const attendanceCheckRows=previewRows.filter(r=>r.needsAttendanceCheck);
  // '검토 시작' 이 가는 곳 — 지금 승인 버튼이 보이는 첫 직원 카드(아래 승인 버튼 조건과 같다)
  const firstReviewRow=canManage&&selectedMonth<currentMonth?staffRows.find(r=>r.canApprove&&r.status==='draft'):undefined;
  const monthWithoutAttendance=selectedMonth<currentMonth&&staffRows.some(r=>!r.stored&&r.segments.some(s=>s.pay_basis==='monthly'))&&!staffRows.some(r=>r.workedDays>0);
  const staffTodo = staffRows.filter(r=>['draft','approved','exported','config_required'].includes(r.status)).length;
  const shiftTodo = rows.filter(r=>['draft','approved','exported','disputed'].includes(r.status)).length;
  const tab = params.tab==='shift'||params.tab==='staff' ? params.tab : (staffRows.length===0&&rows.length>0)||(staffTodo===0&&shiftTodo>0) ? 'shift' : 'staff';
  const completed = rows.filter(r => ['paid','worker_confirmed'].includes(r.status)).reduce((s,r)=>s+r.netAmount,0)+staffRows.filter(r=>r.stored?.status==='paid').reduce((sum,row)=>sum+row.stored!.net_amount,0);
  return <main className="px-4">
    <ManageBackLink href="/more" label="관리" />
    <div className="mt-3 mb-5 px-1"><p className="text-label font-bold text-primary">{facilityWord} 직접 지급</p><h1 className="text-display font-extrabold text-ink">급여 지급관리</h1><p className="text-label text-sub mt-2">근무 기록을 승인하고 {facilityWord} 계좌에서 근무자에게 직접 지급해 주세요. 잇닿은 임금을 보관하지 않아요.</p><div className="mt-3 flex gap-2"><Link href={`/attendance-summary?month=${selectedMonth}`} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-primary/30 bg-white text-primary text-label font-bold">월 근태 요약</Link><a href={`/api/payroll/export?month=${selectedMonth}`} className="inline-flex h-11 flex-1 items-center justify-center rounded-xl border border-primary/30 bg-white text-primary text-label font-bold">급여 CSV</a></div></div>
    {rows.length>0&&<div className="mb-3"><OperationsFlow active="payroll"/></div>}
    <PayrollSummaryCards pending={pending} unsettledCount={unsettled.length} previewCount={previewRows.length} previewAmount={previewAmount}
      attendanceCheckCount={attendanceCheckRows.length} completed={completed} collecting={selectedMonth===currentMonth}
      reviewHref={firstReviewRow?`/payroll?month=${selectedMonth}&tab=staff#pay-review`:null}/>
    <details className="mb-4 rounded-2xl bg-white px-4 py-1 shadow-sm"><summary className="flex h-11 cursor-pointer list-none items-center justify-between text-label font-bold text-ink">지급 흐름·공제·CSV 안내<span aria-hidden className="text-sub">›</span></summary><div className="pb-3"><p className="text-label text-sub mt-2 leading-5">근무 완료 → 금액 검토 → 지급 승인(마감 전 달이면 근태 마감을 겸함) → {facilityWord} 지급 완료 → 근무자 입금 확인</p><p className="text-[0.8125rem] text-sub mt-2">3.3% 공제는 자동으로 적용하지 않아요. 고용·세무 분류를 확인한 뒤 사업장이 결정해요.</p><p className="text-[0.8125rem] text-sub mt-2 leading-5">CSV는 검토·회계 전달용이며 계좌번호는 끝 4자리만 담겨요. 실제 계좌 이체는 사업장이 직접 실행하고, 지급완료 표시는 실제 이체 확인 후 처리해 주세요. 모든 상태 변경은 감사 기록에 남아요.</p></div></details>
    <SegmentTabs basePath="/payroll" active={tab} params={{month:params.month}} tabs={[{key:'staff',label:'직원 급여',count:staffTodo,warn:true},{key:'shift',label:'공고 지원 인력',count:shiftTodo,warn:true}]}/>
    
    {!canManage&&<Card className="bg-amber-50 border border-amber-200 mb-4"><p className="text-body font-bold text-ink">조회 전용 권한</p><p className="text-label text-sub mt-1">지급 승인과 완료 처리는 사업장 소유자 또는 급여 승인 담당자에게 요청해 주세요.</p></Card>}
    <div className="mb-3 mt-2 flex items-end justify-between px-1"><div><p className="text-[0.8125rem] font-bold text-primary">{tab==='staff'?`${facilityWord} 등록 직원`:'공고 지원 인력 · 공고 시급 자동 연동'}</p><h2 className="text-title font-extrabold">{selectedMonth.replace('-','년 ')}월 급여</h2></div><div className="flex items-center gap-1 rounded-xl bg-white p-1 shadow-sm"><Link href={`/payroll?month=${moveMonth(selectedMonth,-1)}&tab=${tab}`} className="flex h-11 w-11 items-center justify-center rounded-lg text-lg" aria-label="이전 달">‹</Link><span className="min-w-20 text-center text-[0.8125rem] font-bold">{selectedMonth.replace('-','년 ')}월</span>{selectedMonth<currentMonth?<Link href={`/payroll?month=${moveMonth(selectedMonth,1)}&tab=${tab}`} className="flex h-11 w-11 items-center justify-center rounded-lg text-lg" aria-label="다음 달">›</Link>:<span className="flex h-11 w-11 items-center justify-center text-line" aria-hidden>›</span>}</div></div>
    {tab==='staff'&&<>
    <p className="mb-3 rounded-xl bg-white px-3 py-2.5 text-[0.8125rem] leading-5 text-sub shadow-sm"><b className="text-ink">예상액은 세전이에요.</b> 확정된 달은 저장된 지급액도 함께 보여 드려요. 실제 입금액은 세무 대리인 자료로 확인해 주세요.{staffRows.some(r=>r.segments.some(s=>s.pay_basis!=='monthly'))&&<> <b className="text-ink">시급·일급 금액은 근무시간(일수)×단가와 승인된 유급휴가{staffRows.some(r=>r.holiday.minutes>0)?', 쉰 공휴일 유급분이에요.':'예요.'}</b> 유급휴가{staffRows.some(r=>r.holiday.minutes>0)?'와 공휴일은':' 금액은'} 그날 계약 근무시간 × 그날 단가예요. 주휴·연장·야간·휴일 가산은 이 금액에 들어 있지 않아요. 해당하면 따로 계산해 지급해 주세요.</>}</p>
    {selectedMonth===currentMonth&&<Card className="mb-3 border border-blue-100 bg-blue-50"><p className="text-label font-bold text-ink">이번 달은 집계 중이에요</p><p className="mt-1 text-[0.8125rem] text-sub">금액은 중간 예상치이며 다음 달부터 근태 마감과 지급 승인을 한 번에 할 수 있어요.</p></Card>}
    {canManage&&approveClosesMonth&&staffRows.some(r=>r.canApprove)&&<p className="mb-3 rounded-xl border border-blue-100 bg-blue-50 px-3 py-2.5 text-[0.8125rem] leading-5 text-sub"><b className="text-ink">지급 승인을 누르면 {Number(selectedMonth.slice(5,7))}월 근태가 함께 마감돼요.</b> 마감 뒤 근태를 고치려면 <a href={`/attendance-history?month=${selectedMonth}`} className="font-bold text-primary">근태 내역</a>에서 마감을 풀어야 해요. 퇴근 누락·승인 대기 기록이 있으면 승인 전에 안내가 떠요.</p>}
    {monthWithoutAttendance&&<Card className="mb-3 border border-amber-200 bg-amber-50"><p className="text-label font-bold text-ink">이 달 근태 기록이 없어요</p><p className="mt-1 text-[0.8125rem] text-sub">월급은 계약 금액 그대로 계산했어요. 결근이 있었다면 지급 승인 전에 금액을 고쳐 주세요.</p></Card>}
    {staffRows.length===0?(hiddenBeforeStart>0
      ?<Card className="py-8 text-center"><p className="font-bold">이 달에 급여를 볼 직원이 없어요</p><p className="mt-2 text-label leading-5 text-sub">직원 {hiddenBeforeStart}명은 이 달 뒤에 등록했어요.<br/>이 달에도 일했다면 직원관리에서 입사일을 넣어 주세요.</p><a href="/staff" className="mt-2 inline-block text-label font-bold text-primary">직원관리 열기 →</a></Card>
      :<Card className="py-8 text-center"><p className="font-bold">등록된 직원이 없어요</p><a href="/staff" className="mt-2 inline-block text-label font-bold text-primary">직원 등록하기 →</a></Card>):<div className="space-y-3">{staffRows.map(row=><Card key={row.staffId} id={row===firstReviewRow?'pay-review':undefined} className={row===firstReviewRow?'scroll-mt-20':''}>
      <div className="flex justify-between gap-3">
        <div><b className="text-body">{row.workerName}</b> <span className="text-[0.8125rem] font-bold text-sub">{ENGAGEMENT[row.engagementType]??'등록 직원'}</span></div>
        <span className={`h-fit rounded-full px-2.5 py-1 text-[0.8125rem] font-bold ${row.status==='config_required'?tone.warning:tone[statusTone[row.status]??'neutral']}`}>{row.status!=='config_required'&&moneyStepIcon[row.status]&&<span aria-hidden className={moneyStepMark(moneyStepIcon[row.status])}>{moneyStepIcon[row.status]}</span>}{row.status==='config_required'?'설정 필요':STATUS[row.status]??row.status}</span>
      </div>
      <div className="mt-4 space-y-2 rounded-xl bg-bg p-3 text-label">
        <div className="flex justify-between"><span className="text-sub">완료 근태</span><b>{row.workedDays}일 · {hours(row.workedMinutes)}</b></div>
        {row.stored?.legacy?<p>기존 확정 기록</p>:row.segments.map((segment,i)=><p key={i} className="text-[0.8125rem] leading-5">{segmentText(segment)}</p>)}
        {leavePayLine(row.leave,shop.is5Plus)&&<p className="text-[0.8125rem] leading-5">{leavePayLine(row.leave,shop.is5Plus)}</p>}
        {holidayPayLine(row.holiday,Boolean(row.stored))&&<p className="text-[0.8125rem] leading-5">{holidayPayLine(row.holiday,Boolean(row.stored))}</p>}
        {legacyLeaveLine(row.leave,shop.is5Plus)&&<p className="text-[0.8125rem] leading-5">{legacyLeaveLine(row.leave,shop.is5Plus)}</p>}
        {unpaidLeaveLine(row.leave)&&<p className="text-[0.8125rem] leading-5">{unpaidLeaveLine(row.leave)}<span className="block text-sub">{UNPAID_LEAVE_NOTICE}</span></p>}
        <div className="flex justify-between border-t border-line pt-2"><span>{row.stored?'세전 확정액':'세전 예상액'}</span><b className="text-ink">{row.grossAmount===null?(row.status==='config_required'?'미정 · 급여 기준 필요':row.needsProration?'미정 · 최종 세전액 입력':'미정'):won(row.grossAmount)}</b></div>
        {row.stored&&<div className="flex justify-between"><span>확정 지급액</span><b>{won(row.stored.net_amount)}</b></div>}
        {row.stored?.deduction_amount?<p>결근 공제 {won(row.stored.deduction_amount)}</p>:null}
        {row.stored?.manual_reason&&<p className="break-words">{row.stored.deduction_amount?'공제':'최종액'} 사유 · {row.stored.manual_reason}</p>}
      </div>
      {leaveNotInFrozenText(row.leave.notInFrozen,shop.is5Plus)&&<p className="mt-2 rounded-xl bg-amber-50 p-3 text-label">{leaveNotInFrozenText(row.leave.notInFrozen,shop.is5Plus)}</p>}
      {holidayNotInFrozenText(row.holiday.notInFrozen)&&<p className="mt-2 rounded-xl bg-amber-50 p-3 text-label">{holidayNotInFrozenText(row.holiday.notInFrozen)}</p>}
      {row.afterFreezeDiff!==null&&<p className="mt-2 rounded-xl bg-amber-50 p-3 text-label">확정 뒤 차액 {row.afterFreezeDiff>0?'+':''}{won(row.afterFreezeDiff)} · 별도 정정 대상이에요. 확정액은 그대로예요.</p>}
      {row.warnings.length>0&&<ul className="mt-2 space-y-1 rounded-xl bg-amber-50 p-3 text-[0.8125rem] font-bold leading-5 text-amber-800">
        {row.warnings.map((message,i)=><li key={i}>{message}</li>)}
      </ul>}
      {row.editRate&&<Link href={`/staff?pay_staff=${row.staffId}&month=${selectedMonth}#staff-pay`} className="mt-2 inline-flex min-h-11 items-center text-label font-bold text-primary">급여 기준·이력 확인 및 기간 정정 →</Link>}
      {/* 6차 문구 그대로(7차 v3.1): 출퇴근 시각이 찍혔지만 완료가 아닌 근태만 센다 — 결근·휴가처럼 시각 없는 기록은 넣지 않는다 */}
      {row.excludedRecords>0&&<p className="mt-2 rounded-lg bg-bg p-3 text-[0.8125rem] text-sub">완료 전 기록 {row.excludedRecords}건(지각·퇴근 승인 대기)은 급여에 아직 안 들어가요. 근태 내역에서 그 기록의 ‘기록 수정’으로 시간을 확인해 저장하면 반영돼요. <a href={`/attendance-history?month=${selectedMonth}&type=staff&status=issue`} className="font-bold text-primary">확인할 기록 보기 →</a></p>}
      {row.needsAttendanceCheck&&<p className="mt-2 rounded-lg bg-amber-50 p-3 text-[0.8125rem] font-bold text-amber-700">근태 기록 없음 · 확인 필요 — 기록만 빠졌으면 금액 그대로, 결근이 있었으면 승인할 때 공제한 금액을 넣어 주세요.</p>}
        {/* 지급 계좌: 연결 직원은 근무자 앱 계좌, 아니면 사업장 확인용 입력. 없어도 승인은 된다 — 이체는 사업장이 평소 쓰는 방식으로(11/12 계좌 검토) */}
        {row.accountReady?<p className="mt-2 rounded-lg bg-bg px-3 py-2 text-[0.8125rem] text-sub">지급 계좌 · <b className="text-ink">{row.bankName} ****{row.accountLast4}</b> <span className="text-[0.8125rem]">({row.bankSource==='worker'?'근무자 등록':'사업장 확인용'})</span></p>
          :<p className="mt-2 rounded-lg bg-amber-50 p-3 text-[0.8125rem] leading-5 text-amber-800">{row.workerLinked?'근무자 앱에 아직 지급 계좌가 없어요. 근무자에게 [내 정보 › 지급 계좌]에서 등록해 달라고 해 주세요.':'지급 계좌 정보가 없어요. 이체할 계좌를 확인한 뒤 지급해 주세요.'} 승인은 그대로 할 수 있어요.</p>}
      {canManage&&row.canApprove&&row.status==='draft'&&selectedMonth<currentMonth&&
        <PayrollActionForm key={row.calcToken} kind="staff" action="approve"
          values={{staff_id:row.staffId,period_month:row.periodMonth,calc_token:row.calcToken}}
          needsAmount={row.needsProration} deductionMax={row.needsProration?undefined:row.deductionMax??undefined} label={approveClosesMonth?'근태 마감하고 지급 승인':'근태·금액 검토 후 지급 승인'}
          className="h-11 w-full rounded-xl bg-primary text-label font-extrabold text-white"/>}
        {/* '이체 준비 완료 표시' 단계는 뺐다 — 승인 다음은 바로 지급 완료(2단계 확인). 서버가 이체 준비 → 지급 완료를 이어서 기록한다(2026-12-09) */}
        {canManage&&['approved','exported'].includes(row.status)&&<PayrollActionForm kind="staff" action="mark_paid" values={{staff_id:row.staffId,period_month:row.periodMonth,from:row.status}} label={`${facilityWord} 지급 완료 표시`} className="h-11 w-full rounded-xl bg-success text-label font-extrabold text-white"/>}
    </Card>)}</div>}
    {staffRows.length>0&&hiddenBeforeStart>0&&<p className="mt-3 rounded-xl bg-white px-3 py-2.5 text-[0.8125rem] leading-5 text-sub shadow-sm">이 달 뒤에 등록한 직원 {hiddenBeforeStart}명은 이 목록에서 뺐어요. 이 달에도 일했다면 <a href="/staff" className="font-bold text-primary">직원관리</a>에서 입사일을 넣어 주세요.</p>}
    </>}
    {tab==='shift'&&<>
    {error ? <Card className="py-8 text-center border border-red-200"><p role="alert" className="font-bold text-red-600">급여 정보를 불러오지 못했어요</p><p className="text-label text-sub mt-2">{error}</p><a href="/payroll" className="inline-flex mt-4 px-4 h-11 items-center rounded-xl bg-ink text-white text-label font-bold">다시 불러오기</a></Card>
    : rows.length===0 ? <Card className="py-10 text-center"><p className="font-bold">지급 요청이 없어요</p><p className="text-label text-sub mt-1">퇴근 처리 후 자동으로 만들어져요.</p></Card>
    : <div className="space-y-3">{rows.map(row => <Card key={row.id} className={row.status==='disputed'?'border border-red-200':''}>
      <div className="flex justify-between gap-3"><div><p className="text-body font-extrabold">{row.workerName}</p><p className="text-label text-sub mt-1">{formatDate(row.shiftDate)} 근무</p></div><span className={`h-fit rounded-full px-2.5 py-1 text-[0.8125rem] font-bold ${tone[statusTone[row.status] ?? 'neutral']}`}>{moneyStepIcon[row.status]&&<span aria-hidden className={moneyStepMark(moneyStepIcon[row.status])}>{moneyStepIcon[row.status]}</span>}{STATUS[row.status] ?? '처리 중'}</span></div>
      <div className="mt-4 rounded-xl bg-bg p-3 space-y-2 text-label"><div className="flex justify-between"><span className="text-sub">세전 예상액</span><b>{won(row.grossAmount)}</b></div><div className="flex justify-between"><span className="text-sub">공제 상태</span><b>{row.deductionStatus==='unconfirmed'?'미확정 · 사업장 확인 필요':'사업장 확인'}</b></div><div className="flex justify-between border-t border-line pt-2"><span>지급 예정액</span><b className="text-ink">{won(row.netAmount)}</b></div>{row.dueDate&&<div className="flex justify-between"><span className="text-sub">지급 예정일</span><b>{row.dueDate}</b></div>}</div>
      {row.bankName&&row.accountLast4&&<p className="mt-2 rounded-lg bg-blue-50 p-3 text-[0.8125rem] font-bold text-blue-700">근무자 등록 지급계좌 · {row.bankName} ****{row.accountLast4}</p>}
      {/* 계좌 없이 퇴근한 근무도 지급 요청은 만든다(D8) — 근무자가 계좌를 등록하면 자동으로 채워진다 */}
      {!(row.bankName&&row.accountLast4)&&['draft','disputed'].includes(row.status)&&<p className="mt-2 rounded-lg bg-amber-50 p-3 text-[0.8125rem] font-bold text-amber-700">지급 계좌 대기 · 근무자가 앱에서 계좌를 등록하면 자동으로 채워져요. 그 전에는 승인할 수 없어요.</p>}
      {row.disputeReason&&<p className="mt-3 rounded-lg bg-red-50 p-3 text-label text-red-600">근무자 확인 요청: {row.disputeReason}</p>}
      {/* 공고 단기 근무는 퇴근 뒤 그달에도 바로 승인한다 — 상시 직원 월 근태 마감과 무관(돈 P0 ①, 2026-12-22) */}
      {canManage&&row.status==='draft'&&<PayrollActionForm kind="marketplace" action="approve" values={{id:row.id}} label="금액 검토 후 지급 승인" className="w-full h-11 rounded-xl bg-primary text-white text-label font-extrabold"/>}
      {canManage&&['approved','exported'].includes(row.status)&&<PayrollActionForm kind="marketplace" action="mark_paid" values={{id:row.id,from:row.status}} label={`${facilityWord} 지급 완료 표시`} className="w-full h-11 rounded-xl bg-success text-white text-label font-extrabold"/>}
    </Card>)}</div>}

    </>}
  </main>;
}
