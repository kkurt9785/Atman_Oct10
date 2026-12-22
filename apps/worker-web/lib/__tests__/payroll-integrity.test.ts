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
import {PAYROLL_EXPORT_HEADER,staffExportRow} from '../../../admin-web/lib/payroll-export';
// Keep admin-local aliases under the admin tsconfig (checked by its build).
const actionModule='../../../admin-web/app/payroll/actions';
const {updateStaffPaymentStatus}=await import(actionModule);

const staff={id:'staff',name:'검증 직원',engagement_type:'regular',pay_basis:'hourly',pay_rate:12000,contract_start:null,contract_end:null,bank_name:'검증',account_last4:'1234'};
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
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.context.mockResolvedValue({canViewPayroll:true,facilityId:'facility',accessToken:'qa-token',user:{id:'admin'}});
  mocks.rpc.mockImplementation(async (_:string,a:any)=>({data:{status:({mark_paid:'paid',mark_exported:'exported',approve:'approved'} as Record<string,string>)[a.p_action]},error:null}));
});
const quote={state:'draft',approvable:true,blockers:[],gross:96000,minutes:480,days:1,segments:[{pay_basis:'hourly',pay_rate:12000,amount:96000,minutes:480,days:1}],lines:[{kind:'counted'}],calc_token:'quote',stored:null,
 below_minimum:[],shortfall_total:0,unknown_year:false,excluded_count:0,outside_contract:[],after_freeze_diff:null};
const monthly={...quote,gross:3000000,minutes:0,days:0,lines:[],segments:[{pay_basis:'monthly',pay_rate:3000000,amount:3000000,minutes:0,days:0}]};
function entry(id:string,pay:Record<string,unknown>=quote,other:Record<string,unknown>={}){
 return {staff_id:id,name:id,worker_kind:'staff',contract_start:null,contract_end:null,pay,...other};
}
function setup(rows:ReturnType<typeof entry>[],opts:{month?:string;profiles?:unknown[];failure?:string;count?:number;attendances?:unknown[]}={}){
 setData({facility_staff:opts.profiles??rows.map(r=>({...staff,id:r.staff_id})),staff_attendances:opts.attendances??[]},opts.failure);
 mocks.rpc.mockResolvedValue({data:{facility_id:'facility',month:(opts.month??'2026-09')+'-01',count:opts.count??rows.length,rows},error:null});
}
function frozen(status:string,gross=96000,net=gross){
 return {...quote,state:'frozen',approvable:false,gross,segments:[],stored:{status,legacy:true,gross_amount:gross,net_amount:net}};
}
describe('월 급여 RPC 결과와 상태 전환 무결성',()=>{
  it('실제 휴게와 중복 출근을 반영한 DB 값이 단일 RPC에서 온다',async()=>{
    setup([entry('staff',{...quote,minutes:540,gross:108000,segments:[{pay_basis:'hourly',pay_rate:12000,amount:108000,minutes:540,days:1}]})]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({workedMinutes:540,workedDays:1,grossAmount:108000});
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('staff_month_pay_list',{p_facility_id:'facility',p_month:'2026-09-01'});
  });
  it.each([true,false])('월급, 해당 사업장 근태 사용 %s',async active=>{
    setup([entry('monthly',monthly),...(active?[entry('staff')]:[])]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({workedDays:0,grossAmount:3000000,needsAttendanceCheck:active});
  });
  it('열린 근태는 결근 대신 승인 차단 안내',async()=>{
    setup([entry('monthly',{...monthly,approvable:false,lines:[{kind:'open'}],blockers:[{code:'open_attendance',detail:{count:1}}]}),entry('staff')]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({needsAttendanceCheck:false,canApprove:false,warnings:[expect.stringContaining('퇴근 누락')]});
  });
  it('집계 중인 달은 근태 누락 안내 없음',async()=>{
    const month=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
    setup([entry('monthly',monthly),entry('staff')],{month});
    expect((await getStaffWagePayments(month))[0]).toMatchObject({needsAttendanceCheck:false,status:'collecting'});
  });
  const late={...staff,id:'late',created_at:'2026-10-05T01:00:00Z'};
  it('입사일 없는 뒤 등록 직원은 등록 전 달에서만 뺀다',async()=>{
    setup([entry('late',monthly)],{profiles:[late]});
    expect(await getStaffWageMonth('2026-09')).toMatchObject({rows:[],hiddenBeforeStart:1});
    setup([entry('late',monthly)],{profiles:[late],month:'2026-10'});
    expect((await getStaffWagePayments('2026-10'))[0].staffId).toBe('late');
  });
  it.each([quote,{...monthly,lines:[{kind:'open'}]},frozen('paid')])('등록 전 달도 기록이 있으면 유지 %#',async pay=>{
    setup([entry('late',pay)],{profiles:[late]});
    expect((await getStaffWagePayments('2026-09'))[0].staffId).toBe('late');
  });
  it('명시한 계약일 우선',async()=>{
    setup([entry('late',monthly,{contract_start:'2026-08-01'})],{profiles:[late]});
    expect((await getStaffWagePayments('2026-09'))[0].grossAmount).toBe(3000000);
  });
  it.each(['profile','missing','duplicate','count','rpc','invalid','other-month'])('부분 결과 거절 %s',async fail=>{
    setup(fail==='duplicate'?[entry('a'),entry('a')]:[entry('a',fail==='invalid'?{...quote,gross:undefined}:quote)],{
      failure:fail==='profile'?'facility_staff':'',profiles:fail==='missing'?[]:undefined,count:fail==='count'?2:undefined,month:fail==='other-month'?'2026-10':undefined});
    if(fail==='rpc')mocks.rpc.mockResolvedValue({data:null,error:{message:'offline'}});
    await expect(getStaffWagePayments('2026-09')).rejects.toThrow();
  });
  it('1,001명, 한 번의 급여 RPC와 모든 프로필 페이지',async()=>{
    setup(Array.from({length:1001},(_,i)=>entry(String(i).padStart(4,'0'),{...quote,days:20,minutes:9600,gross:1920000,segments:[{pay_basis:'hourly',pay_rate:12000,amount:1920000,minutes:9600,days:20}]})));
    const result=await getStaffWagePayments('2026-09');
    expect(result).toHaveLength(1001);expect(result.at(-1)?.workedMinutes).toBe(9600);expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('미완료 건수와 승인 전 금액',async()=>{
    setup([entry('staff',{...quote,excluded_count:1})],{attendances:[{staff_id:'staff',status:'late',check_in_at:'2026-09-02T00:10:00Z',check_out_at:'2026-09-02T09:00:00Z'}]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({workedMinutes:480,excludedRecords:1,saved:false,grossAmount:96000,netAmount:null});
  });
  it('기존 계약 단가가 달라도 확정 원장의 세전·지급액 보존',async()=>{
    setup([entry('staff',frozen('approved',120000,112000))]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({status:'approved',grossAmount:120000,netAmount:112000,canApprove:false});
  });
  it('단기 프로필·초안만으로 월 급여를 추가하지 않는다',async()=>{
    setup([entry('staff')],{profiles:[staff,{...staff,id:'gig',worker_kind:'gig'}]});
    expect((await getStaffWagePayments('2026-09')).map(r=>r.staffId)).toEqual(['staff']);
    setup([entry('gig',quote,{worker_kind:'gig'})]);
    await expect(getStaffWagePayments('2026-09')).rejects.toThrow();
  });
  it.each(['approved','exported','paid'])('이미 %s 된 gig 기록은 보존한다',async status=>{
    setup([entry('gig',frozen(status),{worker_kind:'gig'})]);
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
    setup([entry('staff',engagement==='daily'?{...quote,gross:100000,segments:[{pay_basis:'daily',pay_rate:100000,amount:100000,minutes:480,days:1}]}:monthly)],{profiles:[{...staff,engagement_type:engagement}]});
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
    expect(mocks.rpc).toHaveBeenCalledWith('transition_staff_wage_payment',{p_facility_id:'facility',p_staff_id:'staff',p_month:'2026-09-01',p_action:'mark_paid',p_final_gross:null,p_calc_token:null,p_auto_close:false,p_manual_reason:null});
  });
  it('DB가 순서 위반을 거부하면 성공 처리하지 않는다',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'현재 급여 상태에서는 처리할 수 없어요.'}});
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
  const approveForm=()=>{const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','approve');form.set('calc_token','snapshot');return form;};
  it('미마감이어도 토큰과 자동 마감을 한 번에 요청한다',async()=>{
    await updateStaffPaymentStatus(approveForm());
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('transition_staff_wage_payment',expect.objectContaining({p_action:'approve',p_calc_token:'snapshot',p_auto_close:true}));
    expect(mocks.client).not.toHaveBeenCalled();
  });
  it('구판 승인 폼은 RPC 전 거절한다',async()=>{
    const form=approveForm();form.delete('calc_token');
    await expect(updateStaffPaymentStatus(form)).rejects.toThrow(/새로/);expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('마감·승인 실패 문구를 전달하고 재시도하지 않는다',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'퇴근 누락·승인 대기 기록 2건을 먼저 정리해 주세요.'}});
    await expect(updateStaffPaymentStatus(approveForm())).rejects.toThrow('퇴근 누락·승인 대기 기록 2건');
    expect(mocks.rpc.mock.calls.map(call=>call[0])).toEqual(['transition_staff_wage_payment']);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it('승인된 급여의 지급 완료는 이체 준비 → 지급 완료 순서로 기록한다',async()=>{
    const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','mark_paid');form.set('from','approved');
    await updateStaffPaymentStatus(form);
    expect(mocks.rpc.mock.calls.map(call=>call[1].p_action)).toEqual(['mark_exported','mark_paid']);
    expect(mocks.rpc.mock.calls.every(call=>call[1].p_final_gross===null)).toBe(true);
  });
  it('지급 완료가 거절되면 이미 기록된 이체 준비를 보이도록 화면만 새로 읽고 실패로 알린다',async()=>{
    mocks.rpc.mockImplementation(async(_name:string,args:{p_action:string})=>args.p_action==='mark_paid'?{error:{code:'P0001',message:'현재 급여 상태에서는 처리할 수 없어요.'}}:{data:{status:'exported'},error:null});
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

describe('조각 45r-c 반려 사유(v1·v2) 회귀 방지 — 관리자·CSV',()=>{
  const checkCol=PAYROLL_EXPORT_HEADER.indexOf('확인 사항');

  it.each([
    ['구간 한 줄 누락(216,000원에 96,000원 식 1줄)',{...quote,gross:216000,minutes:960,days:2,segments:[{pay_basis:'hourly',pay_rate:12000,amount:96000,minutes:480,days:1}]}],
    ['빈 구간(216,000원에 구간 0줄)',{...quote,gross:216000,minutes:960,days:2,segments:[]}],
    ['구간 분 합계 불일치(960분 vs 480분)',{...quote,gross:96000,minutes:960,days:2,segments:[{pay_basis:'hourly',pay_rate:12000,amount:96000,minutes:480,days:2}]}],
    ['0원 초과휴게 달의 구간 누락(days=1 vs 구간 0줄)',{...quote,gross:0,minutes:0,days:1,segments:[]}],
    ['자동 금액이 있는데 구간 amount가 null',{...quote,gross:96000,minutes:480,days:1,segments:[{pay_basis:'hourly',pay_rate:12000,amount:null,minutes:480,days:1}]}],
    ['단가 0원 구간',{...quote,segments:[{pay_basis:'hourly',pay_rate:0,amount:96000,minutes:480,days:1}]}],
    ['수동 사유 없는 자동 확정(frozen) 행의 구간 누락',{...quote,state:'frozen',approvable:false,gross:216000,minutes:960,days:2,segments:[{pay_basis:'hourly',pay_rate:12000,amount:96000,minutes:480,days:1}],stored:{status:'approved',legacy:false,manual:false,manual_reason:null,gross_amount:216000,net_amount:216000,worked_minutes:960,worked_days:2}}],
  ] as const)('§2-3 불완전 응답(%s)은 화면·CSV·승인 양식 전에 전체 오류로 거절한다',async (_label,badPay)=>{
    setup([entry('staff',badPay as unknown as Record<string,unknown>)]);
    await expect(getStaffWageMonth('2026-09')).rejects.toThrow();
  });

  it('§2-3 수동 확정(manual_reason 보유)과 옛 원장(legacy=true) 확정 행은 정상 허용한다',async()=>{
    const manualFrozen={...quote,state:'frozen',approvable:false,gross:1520000,minutes:960,days:2,
      segments:[{pay_basis:'monthly',pay_rate:3000000,amount:null,minutes:480,days:1},{pay_basis:'hourly',pay_rate:15000,amount:null,minutes:480,days:1}],
      stored:{status:'approved',legacy:false,manual:true,manual_reason:'월중 방식 변경 합의',gross_amount:1520000,net_amount:1520000,worked_minutes:960,worked_days:2}};
    setup([entry('manual',manualFrozen),entry('legacy',frozen('paid',3000000,2710000))]);
    const rows=await getStaffWagePayments('2026-09');
    expect(rows.map(r=>[r.staffId,r.grossAmount,r.canApprove])).toEqual([['manual',1520000,false],['legacy',3000000,false]]);
  });

  it('§2-6 U-W20: 초과 휴게(break_exceeds)는 관리자 경고와 CSV 확인 사항에 건수·날짜를 모두 표시하고, 0원 달은 canApprove=false로 승인 양식을 막는다',async()=>{
    const zeroOverbreak={...quote,gross:0,minutes:0,days:1,approvable:true,blockers:[],
      lines:[{kind:'counted',work_date:'2026-09-10',break_exceeds:true}],
      segments:[{pay_basis:'hourly',pay_rate:12000,first_work_date:'2026-09-10',last_work_date:'2026-09-10',amount:0,minutes:0,days:1}]};
    const mixedOverbreak={...quote,gross:96000,minutes:480,days:2,approvable:true,blockers:[],
      lines:[{kind:'counted',work_date:'2026-09-10',break_exceeds:true},{kind:'counted',work_date:'2026-09-11',break_exceeds:false}],
      segments:[{pay_basis:'hourly',pay_rate:12000,first_work_date:'2026-09-10',last_work_date:'2026-09-11',amount:96000,minutes:480,days:2}]};
    setup([entry('zero',zeroOverbreak),entry('mixed',mixedOverbreak)]);
    const [zeroRow,mixedRow]=await getStaffWagePayments('2026-09');
    expect(zeroRow.canApprove).toBe(false);
    expect(zeroRow.warnings.join(' ')).toMatch(/휴게.*1건.*2026-09-10/);
    expect(String(staffExportRow(zeroRow,undefined)[checkCol])).toMatch(/휴게.*1건.*2026-09-10/);
    expect(mixedRow.canApprove).toBe(true);
    expect(mixedRow.warnings.join(' ')).toMatch(/휴게.*1건.*2026-09-10/);
    expect(String(staffExportRow(mixedRow,undefined)[checkCol])).toMatch(/휴게.*1건.*2026-09-10/);
  });

  it('§2-5 U-P10: 확정 뒤 차액(after_freeze_diff)은 양수(+24,000원)·음수(-8,000원) 부호를 구분해 표시한다',async()=>{
    const pos={...frozen('approved',96000,96000),after_freeze_diff:{amount:24000}};
    const neg={...frozen('approved',96000,96000),after_freeze_diff:{amount:-8000}};
    setup([entry('pos',pos),entry('neg',neg)]);
    const [posRow,negRow]=await getStaffWagePayments('2026-09');
    expect(posRow.afterFreezeDiff).toBe(24000);
    expect(negRow.afterFreezeDiff).toBe(-8000);
    expect(String(staffExportRow(posRow,undefined)[checkCol])).toContain('+24,000원');
    expect(String(staffExportRow(negRow,undefined)[checkCol])).toContain('-8,000원');
  });
});

// 7차 v2: 근태 0일 월급 직원의 결근 공제 입력 되살림(hospital_qa_1105 ⑫, 11/05 결정 4b).
// 월급 그대로가 기본, 결근이 있었으면 승인할 때 월급 이하의 최종액을 넣는다. 상한·0원 거절과 이력 기록은 DB(staff_pay_transaction.sql)가 본다.
describe('7차 v2 · 근태 0일 월급 결근 공제',()=>{
  const checkCol=PAYROLL_EXPORT_HEADER.indexOf('확인 사항');
  const approveForm=(extra:Record<string,string>={})=>{const form=new FormData();form.set('staff_id','staff');form.set('period_month','2026-09-01');form.set('action','approve');form.set('calc_token','snapshot');for(const [k,v] of Object.entries(extra))form.set(k,v);return form;};
  it('근태 0일 월급 달은 공제 입력 상한(=월급)을 준다 — 근태를 쓰는 사업장의 지난달만',async()=>{
    setup([entry('monthly',monthly),entry('staff')]);
    const [m,h]=await getStaffWagePayments('2026-09');
    expect(m).toMatchObject({needsAttendanceCheck:true,canApprove:true,deductionMax:3000000,needsProration:false});
    expect(h.deductionMax).toBeNull();
  });
  it('근태를 안 쓰는 사업장·이번 달·수동 최종액 달·근무가 있는 월급 달은 공제 입력이 없다',async()=>{
    setup([entry('monthly',monthly)]);
    expect((await getStaffWagePayments('2026-09'))[0].deductionMax).toBeNull();
    const month=new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
    setup([entry('monthly',monthly),entry('staff')],{month});
    expect((await getStaffWagePayments(month))[0].deductionMax).toBeNull();
    const partial={...monthly,gross:null,approvable:false,blockers:[{code:'needs_final_gross',detail:{reason:'partial_month'}}],segments:[{pay_basis:'monthly',pay_rate:3000000,amount:null,minutes:0,days:0}]};
    setup([entry('monthly',partial),entry('staff')]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({needsProration:true,deductionMax:null});
    const worked={...monthly,minutes:480,days:1,lines:[{kind:'counted'}],segments:[{pay_basis:'monthly',pay_rate:3000000,amount:3000000,minutes:480,days:1}]};
    setup([entry('monthly',worked),entry('staff')]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({needsAttendanceCheck:false,deductionMax:null});
  });
  // 7차 v3(Gemini 교차 검증 1): 결근·휴가 기록(kind 'excluded')만 있는 월급 달은 완료 근무 0일이라 DB 가 공제를 받는다(staff_pay D8).
  // v2 는 lines 가 비었을 때만 칸을 열어 이 직원들의 공제 칸이 사라졌다. 6차처럼 칸을 연다. 지각 출근(퇴근 전)은 열린 근태라 막는다.
  const excludedLines=(statuses:string[])=>statuses.map((status,i)=>({kind:'excluded',status,work_date:`2026-09-0${i+1}`,counted:false}));
  it.each([
    ['결근 전부',['absent','absent']],
    ['휴가 전부',['leave','leave','leave']],
    ['결근+휴가',['absent','leave']],
  ])('%s인 근태 0일 월급 달은 공제 칸(상한 월급)과 확인 안내가 그대로 있다',async(_,statuses)=>{
    setup([entry('monthly',{...monthly,lines:excludedLines(statuses),excluded_count:statuses.length}),entry('staff')]);
    // 시각 없는 결근·휴가는 '완료 전 기록'으로 세지 않는다(6차와 같음, 7차 v3.1)
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({needsAttendanceCheck:true,canApprove:true,deductionMax:3000000,excludedRecords:0,workedDays:0});
  });
  // 7차 v3.1(검증 남은 지적 2·3): '완료 전 기록'은 6차처럼 퇴근 시각까지 찍힌 완료 전 근태만 센다.
  // 그런 기록만 있는 근태 0일 월급 직원은 '근태 기록 없음·공제 칸' 대신 '근태 확인 필요'(완료 전 기록) 안내만 둔다.
  const at=(staff_id:string,status:string,day:number,times:boolean,out=times)=>({staff_id,status,work_date:`2026-09-0${day}`,
    check_in_at:times?`2026-09-0${day}T00:10:00Z`:null,check_out_at:out?`2026-09-0${day}T09:00:00Z`:null});
  it('완료 전 기록 수는 퇴근 시각이 찍힌 완료 전 근태만 센다(결근·휴가·예정·완료·퇴근 전은 빼고, 다른 직원 기록도 빼고)',async()=>{
    setup([entry('staff',{...quote,excluded_count:4})],{attendances:[
      at('staff','late',1,true),at('staff','absent',2,true),at('staff','absent',3,false),at('staff','leave',4,false),
      at('staff','scheduled',5,false),at('staff','completed',6,true),at('other','late',7,true),
    ]});
    expect((await getStaffWagePayments('2026-09'))[0].excludedRecords).toBe(2);
  });
  it.each([
    ['지각+퇴근 시각',[['late',true]]],
    ['시각 넣은 결근',[['absent',true]]],
    ['시각 넣은 결근+시각 없는 휴가',[['absent',true],['leave',false]]],
  ] as const)('%s만 있는 근태 0일 월급 달은 공제 칸 없이 근태 확인 필요로 보인다',async(_,records)=>{
    const lines=records.map(([status],i)=>({kind:'excluded',status,work_date:`2026-09-0${i+1}`,counted:false}));
    setup([entry('monthly',{...monthly,lines,excluded_count:records.length}),entry('staff')],{attendances:records.map(([status,times],i)=>at('monthly',status,i+1,times))});
    const row=(await getStaffWagePayments('2026-09'))[0];
    expect(row).toMatchObject({needsAttendanceCheck:false,deductionMax:null,canApprove:true,workedDays:0,
      excludedRecords:records.filter(([,times])=>times).length});
  });
  it('완료 전 기록 안내는 6차 문구 그대로다',()=>{
    const page=readFileSync(new URL('../../../admin-web/app/payroll/page.tsx',import.meta.url),'utf8');
    expect(page).toContain('완료 전 기록 {row.excludedRecords}건(지각·퇴근 승인 대기)은 급여에 아직 안 들어가요. 근태 내역에서 그 기록의 ‘기록 수정’으로 시간을 확인해 저장하면 반영돼요.');
    expect(page).toContain('className="font-bold text-primary">확인할 기록 보기 →</a>');
  });
  it('퇴근 시각 없는 지각(열린 근태)은 완료 전 기록으로 세지 않는다',async()=>{
    setup([entry('monthly',{...monthly,approvable:false,lines:[{kind:'open',status:'late',work_date:'2026-09-01',counted:false}],blockers:[{code:'open_attendance',detail:{count:1}}]}),entry('staff')],
      {attendances:[at('monthly','late',1,true,false)]});
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({excludedRecords:0,needsAttendanceCheck:false,deductionMax:null});
  });
  it('지각 출근만 있고 퇴근 전(열린 근태)이면 공제 칸·확인 안내 없이 승인을 막는다',async()=>{
    setup([entry('monthly',{...monthly,approvable:false,lines:[{kind:'open',status:'late',work_date:'2026-09-01',counted:false}],blockers:[{code:'open_attendance',detail:{count:1}}]}),entry('staff')]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({needsAttendanceCheck:false,canApprove:false,deductionMax:null,warnings:[expect.stringContaining('퇴근 누락')]});
  });
  it('결근 기록이 있어도 근무가 하루라도 있으면 공제 칸이 없다',async()=>{
    const worked={...monthly,minutes:480,days:1,excluded_count:1,lines:[{kind:'counted'},...excludedLines(['absent'])],segments:[{pay_basis:'monthly',pay_rate:3000000,amount:3000000,minutes:480,days:1}]};
    setup([entry('monthly',worked),entry('staff')]);
    expect((await getStaffWagePayments('2026-09'))[0]).toMatchObject({needsAttendanceCheck:false,deductionMax:null});
  });
  it('공제 승인은 사유 없이도 최종액을 보낸다(사유는 선택)',async()=>{
    await updateStaffPaymentStatus(approveForm({amount_mode:'deduction',final_gross_amount:'2800000'}));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('transition_staff_wage_payment',expect.objectContaining({p_action:'approve',p_final_gross:2800000,p_manual_reason:null,p_calc_token:'snapshot'}));
  });
  it('공제 사유를 넣으면 그대로 보낸다',async()=>{
    await updateStaffPaymentStatus(approveForm({amount_mode:'deduction',final_gross_amount:'2800000',manual_reason:'결근 2일'}));
    expect(mocks.rpc).toHaveBeenCalledWith('transition_staff_wage_payment',expect.objectContaining({p_final_gross:2800000,p_manual_reason:'결근 2일'}));
  });
  it.each([['0'],['-1'],['12.5'],['abc']])('공제 최종액 %s 은 RPC 전에 거절한다',async value=>{
    await expect(updateStaffPaymentStatus(approveForm({amount_mode:'deduction',final_gross_amount:value}))).rejects.toThrow('최종 세전액');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('수동 최종액 달(공제 아님)은 여전히 사유 5자 이상이 필요하다',async()=>{
    await expect(updateStaffPaymentStatus(approveForm({final_gross_amount:'1500000',manual_reason:'짧음'}))).rejects.toThrow('5자');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('DB 상한 거절(월급 초과) 문구를 그대로 보여 준다',async()=>{
    mocks.rpc.mockResolvedValue({error:{code:'P0001',message:'공제한 최종액은 1원 이상, 월급 3,000,000원 이하로 넣어 주세요.'}});
    await expect(updateStaffPaymentStatus(approveForm({amount_mode:'deduction',final_gross_amount:'3000001'}))).rejects.toThrow('월급 3,000,000원 이하');
  });
  it('공제로 확정한 달(구간 금액 공란·공제액·사유)은 정상 확정 행으로 읽고, 화면·CSV에 공제액과 사유를 보인다',async()=>{
    const deducted={...monthly,state:'frozen',approvable:false,gross:2800000,blockers:[],
      segments:[{pay_basis:'monthly',pay_rate:3000000,first_work_date:null,last_work_date:null,amount:null,minutes:0,days:0}],
      stored:{status:'approved',legacy:false,manual:true,manual_reason:'결근 2일',deduction_amount:200000,gross_amount:2800000,net_amount:2800000,worked_minutes:0,worked_days:0}};
    setup([entry('monthly',deducted),entry('staff')]);
    const [row]=await getStaffWagePayments('2026-09');
    expect(row).toMatchObject({grossAmount:2800000,canApprove:false,deductionMax:null,afterFreezeDiff:null});
    const check=String(staffExportRow(row,undefined)[checkCol]);
    expect(check).toContain('결근 공제 200,000원');
    expect(check).toContain('공제 사유 · 결근 2일');
  });
  it('화면: 원래 안내 문구와 공제 입력 칸(월급 이하·기본값 월급·사유 선택)',()=>{
    const page=readFileSync(new URL('../../../admin-web/app/payroll/page.tsx',import.meta.url),'utf8');
    expect(page).toContain('근태 기록 없음 · 확인 필요 — 기록만 빠졌으면 금액 그대로, 결근이 있었으면 승인할 때 공제한 금액을 넣어 주세요.');
    expect(page).toContain('월급은 계약 금액 그대로 계산했어요. 결근이 있었다면 지급 승인 전에 금액을 고쳐 주세요.');
    expect(page).toContain('deductionMax={row.needsProration?undefined:row.deductionMax??undefined}');
    // V2 낮은 지적 ①: 금액 없는 행(설정 필요·최종 세전액 필요)의 세전 예상액 칸이 빈칸이 아니라 '미정'
    expect(page).toContain("row.grossAmount===null?(row.status==='config_required'?'미정 · 급여 기준 필요':row.needsProration?'미정 · 최종 세전액 입력':'미정')");
    const form=readFileSync(new URL('../../../admin-web/app/payroll/PayrollActionForm.tsx',import.meta.url),'utf8');
    expect(form).toContain('<input type="hidden" name="amount_mode" value="deduction"/>');
    // 깎기 8 ②: 금액 칸은 쉼표·원 표시 WonInput(보이는 칸은 글자, 이름 붙은 숨은 칸이 숫자만 보냄) — 최소 1·필수·상한·기본값 월급은 그대로
    expect(form).toMatch(/<WonInput name="final_gross_amount" min=\{1\} required max=\{deductionMax\} defaultValue=\{deductionMax\}/);
    expect(form).toMatch(/공제 사유\(공제할 때만 · 선택\)\s*<input name="manual_reason" maxLength=\{200\}/);
  });
});
