import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
const mocks=vi.hoisted(()=>({client:vi.fn(),rpc:vi.fn(),context:vi.fn(),revalidate:vi.fn()}));
vi.mock('../../../admin-web/lib/supabase',()=>({adminClient:mocks.client,userClient:()=>({rpc:mocks.rpc})}));
vi.mock('../../../admin-web/lib/facility',()=>({getCurrentFacilityId:async()=>'facility'}));
vi.mock('../../../admin-web/lib/admin-auth',()=>({requireAdminContext:mocks.context}));
vi.mock('@/lib/admin-auth',()=>({requireAdminContext:mocks.context}));
vi.mock('@/lib/supabase',()=>({adminClient:mocks.client,userClient:()=>({rpc:mocks.rpc})}));
vi.mock('next/cache',()=>({revalidatePath:mocks.revalidate}));
vi.mock('../../../admin-web/node_modules/next/cache.js',()=>({revalidatePath:mocks.revalidate}));
import {getStaffWageMonth,getStaffWagePayments,getWagePayments} from '../../../admin-web/lib/db/payroll';
// Keep admin-local aliases under the admin tsconfig (checked by its build).
const actionModule='../../../admin-web/app/payroll/actions';
const {updateStaffPaymentStatus}=await import(actionModule);

const staff={id:'staff',name:'검증 직원',engagement_type:'regular',pay_basis:'hourly',pay_rate:12000,contract_start:null,contract_end:null,bank_name:'검증',account_last4:'1234'};
const attendance={staff_id:'staff',work_date:'2026-09-03',status:'completed',check_in_at:'2026-09-03T09:00:00+09:00',check_out_at:'2026-09-03T18:00:00+09:00',break_minutes:60};
// 가짜 Supabase 조회: readAllRows(id 커서 · 500건 페이지)와 limit 조회 둘 다 흉내 낸다. id 가 없는 픽스처 행엔 표 이름+순번 id 를 붙인다
function setData(data:Record<string,unknown[]>,failure='') {
  const tables=Object.fromEntries(Object.entries(data).map(([table,rows])=>[table,(rows as Record<string,unknown>[]).map((row,i)=>({id:`${table}-${String(i).padStart(6,'0')}`,...row}))]));
  mocks.client.mockReturnValue({from:(table:string)=>{
    const filters:Array<(row:Record<string,unknown>)=>boolean>=[];
    let byId=false; let cap=Infinity; let single=false;
    const q:any={
      select:()=>q, gte:()=>q, lte:()=>q,
      // eq 는 픽스처에 그 열이 있을 때만 거른다(status='completed' 등). facility_id 처럼 픽스처에 없는 열은 통과
      eq:(col:string,val:unknown)=>{filters.push(row=>!(col in row)||row[col]===val);return q;},
      // 급여 화면이 '완료 외' 기록을 세는 조회(neq status)
      neq:(col:string,val:unknown)=>{filters.push(row=>row[col]!==val);return q;},
      not:(col:string)=>{filters.push(row=>row[col]!=null);return q;},
      order:(col:string)=>{if(col==='id')byId=true;return q;},
      limit:(n:number)=>{cap=n;return q;},
      maybeSingle:()=>{single=true;return q;},
      gt:(col:string,val:string)=>{filters.push(row=>String(row[col])>val);return q;},
      then:(resolve:(value:unknown)=>unknown,reject?:(reason:unknown)=>unknown)=>{
        let rows=(tables[table]??[]).filter(row=>filters.every(f=>f(row)));
        if(byId)rows=[...rows].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        return Promise.resolve({data:single?(rows[0]??null):rows.slice(0,cap),error:failure===table?{message:'offline'}:null}).then(resolve,reject);
      },
    };
    return q;
  }});
}
beforeEach(()=>{vi.clearAllMocks();setData({facility_staff:[staff],staff_attendances:[attendance]});mocks.context.mockResolvedValue({canViewPayroll:true,facilityId:'facility',accessToken:'qa-token',user:{id:'admin'}});mocks.rpc.mockResolvedValue({error:null});});
describe('월 급여 집계 및 상태 전환 무결성',()=>{
  it('기록된 휴게만 차감하고 근무일은 중복 없이 센다',async()=>{
    setData({facility_staff:[staff],staff_attendances:[attendance,{...attendance,check_in_at:'2026-09-03T19:00:00+09:00',check_out_at:'2026-09-03T20:00:00+09:00',break_minutes:0}]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({workedMinutes:540,workedDays:1,grossAmount:108000});
  });
  it('근태 0일 월급 직원은 전액 유지 + 확인 필요, 사업장이 근태를 안 쓰면 표시하지 않는다(2026-11-05 결정 4b)',async()=>{
    const monthly={...staff,id:'monthly',name:'월급 직원',pay_basis:'monthly',pay_rate:3000000};
    setData({facility_staff:[staff,monthly],staff_attendances:[attendance]});
    const rows=await getStaffWagePayments('2026-09');
    expect(rows.find(r=>r.staffId==='monthly')).toMatchObject({workedDays:0,grossAmount:3000000,needsAttendanceCheck:true});
    expect(rows.find(r=>r.staffId==='staff')?.needsAttendanceCheck).toBe(false);
    setData({facility_staff:[monthly],staff_attendances:[]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({grossAmount:3000000,needsAttendanceCheck:false});
  });
  it('출근만 찍힌 기록(퇴근 누락)이 있으면 근태 기록 없음으로 띄우지 않는다(2026-12-08 QA1)',async()=>{
    const monthly={...staff,id:'monthly',name:'월급 직원',pay_basis:'monthly',pay_rate:3000000};
    setData({facility_staff:[staff,monthly],staff_attendances:[attendance,{...attendance,staff_id:'monthly',status:'working',check_out_at:null}]});
    const rows=await getStaffWagePayments('2026-09');
    expect(rows.find(r=>r.staffId==='monthly')).toMatchObject({workedDays:0,excludedRecords:0,needsAttendanceCheck:false});
  });
  it('이번 달(집계 중)은 지금 근무 중인 월급 직원에게 결근 확인을 띄우지 않는다(2026-12-08 QA1)',async()=>{
    const month=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
    const monthly={...staff,id:'monthly',name:'월급 직원',pay_basis:'monthly',pay_rate:3000000};
    const today={...attendance,work_date:`${month}-01`,check_in_at:`${month}-01T09:00:00+09:00`,check_out_at:`${month}-01T18:00:00+09:00`};
    setData({facility_staff:[staff,monthly],staff_attendances:[today]});
    const rows=await getStaffWagePayments(month);
    expect(rows.find(r=>r.staffId==='monthly')).toMatchObject({grossAmount:3000000,needsAttendanceCheck:false});
  });
  it('입사일을 비우고 그 달 뒤에 등록한 직원은 등록 전 달 급여에 넣지 않고, 뺀 수를 알려 준다(2026-12-04 관리자 검증 #3)',async()=>{
    const late={...staff,id:'late',name:'나중 등록',pay_basis:'monthly',pay_rate:2800001,created_at:'2026-10-05T01:00:00Z'};
    setData({facility_staff:[staff,late],staff_attendances:[attendance]});
    const result=await getStaffWageMonth('2026-09');
    expect(result.rows.map(r=>r.staffId)).toEqual(['staff']);
    expect(result.hiddenBeforeStart).toBe(1);
    // 등록한 달(10월)부터는 예전처럼 나온다
    expect((await getStaffWageMonth('2026-10')).rows.map(r=>r.staffId)).toContain('late');
  });
  it('등록 전 달이라도 그 달 근태 기록이나 저장된 지급이 있으면 그대로 보여 준다',async()=>{
    const late={...staff,id:'late',name:'나중 등록',pay_basis:'monthly',pay_rate:2800001,created_at:'2026-10-05T01:00:00Z'};
    setData({facility_staff:[late],staff_attendances:[{...attendance,staff_id:'late'}]});
    expect(await getStaffWageMonth('2026-09')).toMatchObject({rows:[{staffId:'late',workedDays:1,grossAmount:2800001}],hiddenBeforeStart:0});
    // 완료가 아닌 기록(출근만 찍힘)도 '그 달에 일했다'는 근거다
    setData({facility_staff:[late],staff_attendances:[{...attendance,staff_id:'late',status:'working',check_out_at:null}]});
    expect((await getStaffWageMonth('2026-09')).rows).toHaveLength(1);
    setData({facility_staff:[late],staff_attendances:[],staff_wage_payments:[{staff_id:'late',status:'paid',pay_basis:'monthly',pay_rate:2800001,worked_minutes:0,worked_days:0,gross_amount:2800001,net_amount:2800001}]});
    expect(await getStaffWageMonth('2026-09')).toMatchObject({rows:[{staffId:'late',status:'paid',saved:true}],hiddenBeforeStart:0});
  });
  it('입사일을 넣은 직원과 등록일을 모르는 직원은 예전 규칙 그대로다',async()=>{
    const withStart={...staff,id:'with-start',name:'입사일 있음',pay_basis:'monthly',pay_rate:3000000,contract_start:'2026-08-01',created_at:'2026-10-05T01:00:00Z'};
    const future={...staff,id:'future',name:'다음 달 입사',pay_basis:'monthly',pay_rate:3000000,contract_start:'2026-10-02',created_at:'2026-09-01T01:00:00Z'};
    const left={...staff,id:'left',name:'퇴사',pay_basis:'monthly',pay_rate:3000000,contract_end:'2026-08-31',created_at:'2026-10-05T01:00:00Z'};
    setData({facility_staff:[staff,withStart,future,left],staff_attendances:[attendance]});
    const result=await getStaffWageMonth('2026-09');
    expect(result.rows.map(r=>r.staffId).sort()).toEqual(['staff','with-start']);
    // 입사일이 뒤인 직원·퇴사한 직원은 '입사일을 넣어 주세요' 안내 대상이 아니다
    expect(result.hiddenBeforeStart).toBe(0);
    expect(result.rows.find(r=>r.staffId==='with-start')).toMatchObject({grossAmount:3000000});
  });
  it.each(['facility_staff','staff_attendances','staff_wage_payments'])('%s 조회 실패는 빈 급여가 아니다',async table=>{
    setData({facility_staff:[staff],staff_attendances:[attendance]},table);
    await expect(getStaffWagePayments('2026-09')).rejects.toThrow('계산을 중단');
  });
  it('한 달 근태가 1,000건을 넘어도 끝까지 읽어 계산한다(50명 × 20일 이상)',async()=>{
    const people=Array.from({length:60},(_,i)=>({...staff,id:`staff-${String(i).padStart(3,'0')}`,name:`직원 ${String(i).padStart(3,'0')}`}));
    const days=Array.from({length:20},(_,d)=>`2026-09-${String(d+1).padStart(2,'0')}`);
    const records=people.flatMap(p=>days.map(day=>({...attendance,staff_id:p.id,work_date:day,check_in_at:`${day}T09:00:00+09:00`,check_out_at:`${day}T18:00:00+09:00`})));
    expect(records).toHaveLength(1200);
    setData({facility_staff:people,staff_attendances:records});
    const rows=await getStaffWagePayments('2026-09');
    expect(rows).toHaveLength(60);
    expect(rows.every(row=>row.workedDays===20&&row.workedMinutes===20*480)).toBe(true);
    expect(rows[0].workerName).toBe('직원 000');
  });
  it('완료 근태에 시간 누락이 있으면 계산을 중단한다',async()=>{
    setData({facility_staff:[staff],staff_attendances:[{...attendance,check_out_at:null}]});
    await expect(getStaffWagePayments('2026-09')).rejects.toThrow('출퇴근');
  });
  it('지각 등 완료 외 기록은 급여에서 빼고 건수만 알려 준다(10/22 QA P1 #2)',async()=>{
    setData({facility_staff:[staff],staff_attendances:[attendance,{...attendance,work_date:'2026-09-04',status:'late'},{...attendance,work_date:'2026-09-05',status:'pending_approval',check_out_at:null}]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({workedMinutes:480,workedDays:1,excludedRecords:1,saved:false});
  });
  it('저장된 지급 행이 있으면 saved 로 표시한다(홈 지급 대기와 같은 기준)',async()=>{
    setData({facility_staff:[staff],staff_attendances:[attendance],staff_wage_payments:[{staff_id:'staff',status:'draft',pay_basis:'hourly',pay_rate:12000,worked_minutes:480,worked_days:1,gross_amount:96000,net_amount:96000}]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({saved:true,status:'draft',netAmount:96000});
  });
  it('현재 급여 설정을 지워도 승인 당시 기준·금액·상태를 보존한다',async()=>{
    setData({facility_staff:[{...staff,pay_basis:null,pay_rate:null}],staff_wage_payments:[{staff_id:'staff',status:'approved',pay_basis:'hourly',pay_rate:15000,worked_minutes:480,worked_days:1,gross_amount:120000,net_amount:120000}]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({payBasis:'hourly',payRate:15000,status:'approved',grossAmount:120000});
  });
  // 2026-12-20 QA A-04(승-01): 단기 근무자는 '단기 근무 지급'에서만 정산 — 직원 월 급여에 기본 단가로 한 번 더 잡히지 않게
  it('단기(gig) 근무자는 직원 월 급여에서 빠지고, 그 근태는 직원 판정·검사에도 쓰지 않는다(A-04)',async()=>{
    const gig={...staff,id:'gig',name:'단기 근무자',worker_kind:'gig',pay_rate:12000};
    const monthly={...staff,id:'monthly',name:'월급 직원',worker_kind:'staff',pay_basis:'monthly',pay_rate:3000000};
    const gigDone={...attendance,staff_id:'gig'};
    setData({facility_staff:[{...staff,worker_kind:'staff'},gig,monthly],staff_attendances:[gigDone]});
    const rows=await getStaffWagePayments('2026-09');
    expect(rows.map(r=>r.staffId).sort()).toEqual(['monthly','staff']);
    // 근태를 쓰는 건 gig 뿐이라 직원 쪽에서는 '근태 안 쓰는 사업장' — 월급 직원에게 결근 확인을 띄우지 않는다
    expect(rows.find(r=>r.staffId==='monthly')).toMatchObject({grossAmount:3000000,needsAttendanceCheck:false});
    // gig 의 잘못된 완료 근태가 직원 급여 계산 전체를 멈추지 않는다
    setData({facility_staff:[staff,gig],staff_attendances:[attendance,{...gigDone,check_out_at:null}]});
    expect((await getStaffWagePayments('2026-09')).map(r=>[r.staffId,r.grossAmount])).toEqual([['staff',96000]]);
    // 승인 전 임시 저장(draft)이 있어도 gig 는 다시 나오지 않는다
    setData({facility_staff:[gig],staff_attendances:[gigDone],staff_wage_payments:[{staff_id:'gig',status:'draft',pay_basis:'hourly',pay_rate:12000,worked_minutes:480,worked_days:1,gross_amount:96000,net_amount:96000}]});
    expect(await getStaffWageMonth('2026-09')).toMatchObject({rows:[],hiddenBeforeStart:0});
  });
  it.each(['approved','exported','paid'])('이미 %s 된 gig 의 월 급여 행은 기록·이체 처리용으로 그대로 보인다(A-04)',async status=>{
    const gig={...staff,id:'gig',name:'단기 근무자',worker_kind:'gig'};
    setData({facility_staff:[gig],staff_wage_payments:[{staff_id:'gig',status,pay_basis:'hourly',pay_rate:12000,worked_minutes:480,worked_days:1,gross_amount:96000,net_amount:96000}]});
    expect(await getStaffWagePayments('2026-09')).toMatchObject([{staffId:'gig',status,grossAmount:96000,saved:true}]);
  });
  it('직원 월 급여 승인 함수가 gig 승인을 막고 저장된 gig draft 를 정리하는 마이그레이션이 있다(여러 번 돌려도 같음, A-04)',()=>{
    const sql=readFileSync(new URL('../../../../supabase/migrations/20261221120000_staff_payroll_excludes_gig.sql',import.meta.url),'utf8');
    expect(sql).toContain("IF p_action='approve' AND v_staff.worker_kind='gig' THEN");
    expect(sql).toContain("position('v_staff.worker_kind=''gig''' IN v_def) > 0");
    expect(sql).toContain("RAISE EXCEPTION 'transition_staff_wage_payment: 끼울 자리");
    // 이미 저장된 gig draft 만 cancelled 로 정리하고 기록을 남긴다(사업장 종료·홈 대기에서 빠지게, 검증 반려 12-v1·v2)
    expect(sql).toMatch(/SET status = 'cancelled'[\s\S]*fs\.worker_kind = 'gig' AND p\.status = 'draft'/);
    expect(sql).toContain("'staff_wage_payment.cancel_gig_draft'");
  });
  it.each(['regular','fixed_term','temporary','daily'])('기존 %s 직원도 월급·일급 급여 대상에 포함한다',async engagement=>{
    setData({facility_staff:[{...staff,engagement_type:engagement,pay_basis:engagement==='daily'?'daily':'monthly',pay_rate:engagement==='daily'?100000:3000000}],staff_attendances:[attendance]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({engagementType:engagement,grossAmount:engagement==='daily'?100000:3000000});
  });
  it('공고 급여도 1,000건을 넘으면 끝까지 읽고, 조회 실패는 빈 합계로 처리하지 않는다',async()=>{
    setData({wage_payment_instructions:Array.from({length:1100},(_,i)=>({created_at:`2026-09-01T00:${String(i%60).padStart(2,'0')}:00Z`,gross_amount:1000,net_amount:1000,status:'approved',shifts:{shift_date:'2026-09-01'}}))});
    const result=await getWagePayments('2026-09');
    expect(result.error).toBeNull();
    expect(result.rows).toHaveLength(1100);
    setData({wage_payment_instructions:[{}]},'wage_payment_instructions');
    expect(await getWagePayments('2026-09')).toMatchObject({rows:[],error:expect.any(String)});
  });
  it('상태 전환은 현재 사용자 토큰의 단일 RPC로만 요청한다',async()=>{
    const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','mark_paid');
    await updateStaffPaymentStatus(form);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith('transition_staff_wage_payment',{p_facility_id:'facility',p_staff_id:'staff',p_month:'2026-09-01',p_action:'mark_paid',p_final_gross:null});
  });
  it('DB가 순서 위반을 거부하면 성공 처리하지 않는다',async()=>{
    mocks.rpc.mockResolvedValue({error:{message:'현재 급여 상태에서는 처리할 수 없어요.'}});
    const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','mark_paid');
    await expect(updateStaffPaymentStatus(form)).rejects.toThrow('현재 급여 상태');
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('급여 열람 권한이 없으면 DB 호출 전 거부한다',async()=>{
    mocks.context.mockResolvedValue({canViewPayroll:false});
    await expect(updateStaffPaymentStatus(new FormData())).rejects.toThrow('권한');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
// 2026-12-09 정산 13 → 4: 마감 전 달이면 지급 승인이 근태 마감을 겸하고, 승인된 건의 지급 완료는 이체 준비 → 지급 완료를 이어서 기록한다
describe('지급 승인이 근태 마감을 겸함 · 이체 준비 단계 없음',()=>{
  const approveForm=()=>{const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','approve');return form;};
  it('마감 전 달이면 마감을 먼저 부르고(자동 메모) 그다음 승인한다',async()=>{
    setData({facility_staff:[staff],staff_attendances:[attendance],attendance_period_closures:[]});
    await updateStaffPaymentStatus(approveForm());
    expect(mocks.rpc.mock.calls.map(call=>call[0])).toEqual(['set_attendance_period_state','transition_staff_wage_payment']);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1,'set_attendance_period_state',{p_facility_id:'facility',p_month:'2026-09-01',p_action:'close',p_reason:'급여 지급 승인과 함께 마감'});
    expect(mocks.rpc).toHaveBeenNthCalledWith(2,'transition_staff_wage_payment',expect.objectContaining({p_action:'approve'}));
  });
  it('이미 마감된 달은 다시 마감하지 않는다',async()=>{
    setData({facility_staff:[staff],staff_attendances:[attendance],attendance_period_closures:[{period_month:'2026-09-01',status:'closed'}]});
    await updateStaffPaymentStatus(approveForm());
    expect(mocks.rpc.mock.calls.map(call=>call[0])).toEqual(['transition_staff_wage_payment']);
  });
  it('마감이 거절되면(퇴근 누락 등) 승인하지 않고 그 안내를 그대로 보여 준다',async()=>{
    setData({facility_staff:[staff],staff_attendances:[attendance],attendance_period_closures:[]});
    mocks.rpc.mockImplementation(async(name:string)=>name==='set_attendance_period_state'?{error:{message:'퇴근 누락·승인 대기 기록 2건을 먼저 정리해 주세요.'}}:{error:null});
    await expect(updateStaffPaymentStatus(approveForm())).rejects.toThrow('퇴근 누락·승인 대기 기록 2건');
    expect(mocks.rpc.mock.calls.map(call=>call[0])).toEqual(['set_attendance_period_state']);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('승인된 급여의 지급 완료는 이체 준비 → 지급 완료 순서로 기록한다',async()=>{
    const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','mark_paid');form.set('from','approved');
    await updateStaffPaymentStatus(form);
    expect(mocks.rpc.mock.calls.map(call=>call[1].p_action)).toEqual(['mark_exported','mark_paid']);
    expect(mocks.rpc.mock.calls.every(call=>call[1].p_final_gross===null)).toBe(true);
  });
  it('지급 완료가 거절되면 이미 기록된 이체 준비를 보이도록 화면만 새로 읽고 실패로 알린다',async()=>{
    mocks.rpc.mockImplementation(async(_name:string,args:{p_action:string})=>args.p_action==='mark_paid'?{error:{message:'현재 급여 상태에서는 처리할 수 없어요.'}}:{error:null});
    const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','mark_paid');form.set('from','approved');
    await expect(updateStaffPaymentStatus(form)).rejects.toThrow('현재 급여 상태');
    expect(mocks.revalidate).toHaveBeenCalledWith('/payroll');
  });
  it('급여 화면에는 이체 준비 버튼이 없고, 승인·이체 준비 상태 모두 지급 완료(2단계 확인)로 간다',()=>{
    const page=readFileSync(new URL('../../../admin-web/app/payroll/page.tsx',import.meta.url),'utf8');
    expect(page).not.toContain('action="mark_exported"');
    expect(page.match(/\['approved','exported'\]\.includes\(row\.status\)&&<PayrollActionForm kind="(staff|marketplace)" action="mark_paid"/g)?.length).toBe(2);
    expect(page).toContain("approveClosesMonth?'근태 마감하고 지급 승인'");
  });
  it('홈 지급 대기는 지난달 직원 급여를 급여 화면과 같은 계산으로 센다',()=>{
    const ops=readFileSync(new URL('../../../admin-web/lib/db/operations.ts',import.meta.url),'utf8');
    expect(ops).toContain('await getStaffWageMonth(lastMonth)');
    expect(ops).toContain("['draft', 'approved', 'exported'].includes(row.status)");
  });
});

describe('지급 완료 2단계 확인',()=>{
  it('확인 전 버튼과 확정 버튼은 key 가 달라야 한다 — 같으면 한 번의 클릭이 곧바로 제출된다(2026-12-04 관리자 검증 #2)',()=>{
    const source=readFileSync(new URL('../../../admin-web/app/payroll/PayrollActionForm.tsx',import.meta.url),'utf8');
    expect(source).toMatch(/<button key="arm" type="button" onClick=\{\(\)=>setArmed\(true\)\}/);
    expect(source).toMatch(/<button key="submit" type="submit"/);
  });
});
