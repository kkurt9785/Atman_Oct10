import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state=vi.hoisted(()=>({tables:{} as Record<string,Record<string,unknown>[]>}));
vi.mock('../../../admin-web/lib/admin-auth',()=>({getFacilityAccessInfo:async()=>({canViewPayroll:false})}));
vi.mock('../../../admin-web/lib/supabase',()=>({adminClient:()=>({from:query})}));
vi.mock('../../../admin-web/lib/db/read-all-rows',()=>({readAllRows:async(factory:()=>Promise<unknown>)=>factory()}));

function query(table:string){
  let columns='';
  let single=false;
  const filters:Array<(row:Record<string,unknown>)=>boolean>=[];
  const q:any=new Proxy({}, {get:(_,key)=>{
    if(key==='then')return(resolve:(value:unknown)=>void)=>{
      const rows=(state.tables[table]??[]).filter(row=>filters.every(test=>test(row))).map(row=>Object.fromEntries(columns.split(',').map(column=>[column,row[column]])));
      return Promise.resolve({data:single?rows[0]??null:rows,error:null}).then(resolve);
    };
    return(column:string,value:unknown)=>{
      if(key==='select')columns=column;
      if(key==='eq')filters.push(row=>row[column]===value);
      if(key==='neq')filters.push(row=>row[column]!==value);
      if(key==='maybeSingle')single=true;
      return q;
    };
  }});
  return q;
}

const {getSiteSummary}=await import('../../../admin-web/lib/db/site-summary');
const person=(values:Record<string,unknown>={})=>({id:'staff',facility_id:'site',worker_id:'worker',worker_kind:'staff',status:'active',contract_start:'2026-11-01',contract_end:null,work_weekdays:[1,2,3,4,5],default_start_time:'09:00:00',default_end_time:'18:00:00',...values});
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-20T16:00:00+09:00'));
  state.tables={facility_staff:[person()],staff_attendances:[],gig_assignments:[],staff_leave_requests:[],facility_attendance_settings:[{facility_id:'site',late_grace_minutes:20}]};
});
afterEach(()=>vi.useRealTimers());

describe('현장별 미출근 집계',()=>{
  it('금요일 근무가 18시에 시작하면 기본 9시를 기준으로 미출근 처리하지 않는다',async()=>{
    state.tables.facility_staff=[person({weekday_hours:{'5':{start:'18:00',end:'21:00'}}})];
    expect((await getSiteSummary('admin','site')).missing).toBe(0);
  });
  it('요일별 출근 시각과 유예시간이 지나면 미출근으로 센다',async()=>{
    state.tables.facility_staff=[person({weekday_hours:{'5':{start:'15:00',end:'21:00'}}})];
    expect((await getSiteSummary('admin','site')).missing).toBe(1);
  });
  it('앱 미연결 의료 직원은 관리자 직접 근태 대상이므로 집계에 남긴다',async()=>{
    state.tables.facility_staff=[person({worker_id:null})];
    expect((await getSiteSummary('admin','site')).missing).toBe(1);
  });
  it.each([null,'worker'])('단기 초대 수락 여부(%s)에 따라 미출근을 구분한다',async(workerId)=>{
    state.tables.facility_staff=[person({worker_kind:'gig',worker_id:workerId})];
    state.tables.gig_assignments=[{id:'assignment',facility_id:'site',staff_id:'staff',source:'admin',start_time:'09:00:00',work_weekdays:[5]}];
    expect((await getSiteSummary('admin','site')).missing).toBe(workerId?1:0);
  });
  it('이미 출근한 직원과 승인된 휴가자는 미출근에서 뺀다',async()=>{
    state.tables.facility_staff=[person(),person({id:'leave-staff'})];
    state.tables.staff_attendances=[{id:'att',facility_id:'site',staff_id:'staff',work_date:'2026-11-20',status:'working',check_in_at:'2026-11-20T00:00:00Z',check_out_at:null}];
    state.tables.staff_leave_requests=[{id:'leave',facility_id:'site',staff_id:'leave-staff',status:'approved'}];
    expect(await getSiteSummary('admin','site')).toMatchObject({missing:0,working:1});
  });
});
