// Isolated database execution. Never reads environment files or connects to production.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.argv[2] ?? '@electric-sql/pglite');
const root=new URL('../',import.meta.url).pathname;
const read=name=>readFileSync(root+name,'utf8');
const db=new PGlite();
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
let passed=0;
const check=(value,label)=>{assert.ok(value,label);passed++;console.log('PASS',label);};
const fails=async(sql,args,pattern)=>{await assert.rejects(db.query(sql,args),pattern);passed++;};
const bootstrap=read('scripts/qa-attendance-rules-pglite.mjs').split('await db.exec(`')[1].split('`);')[0];
await db.exec(bootstrap);
await db.exec(`
CREATE TABLE auth.users(id uuid PRIMARY KEY);
ALTER TABLE public.facility_staff ADD COLUMN worker_kind text DEFAULT 'gig',ADD COLUMN pay_basis text DEFAULT 'hourly',
  ADD COLUMN pay_rate integer DEFAULT 12000,ADD COLUMN weekday_hours jsonb DEFAULT '{}',ADD COLUMN work_weekdays smallint[] DEFAULT '{1,2,3,4,5,6,7}',
  ADD COLUMN contract_start date,ADD COLUMN contract_end date,ADD COLUMN name text DEFAULT '근무자',
  ADD COLUMN created_at timestamptz DEFAULT '2019-01-01',ADD COLUMN updated_at timestamptz DEFAULT '2019-01-01';
ALTER TABLE public.staff_attendances ADD COLUMN break_minutes integer DEFAULT 0,ADD COLUMN corrected_by uuid,ADD COLUMN correction_reason text,
  ADD COLUMN approved_by uuid,ADD COLUMN approved_at timestamptz;
CREATE TABLE public.gig_projects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),facility_id uuid,title text DEFAULT '행사',
  starts_on date DEFAULT '2020-11-01',ends_on date DEFAULT '2020-11-30',work_weekdays smallint[] DEFAULT '{1,2,3,4,5,6,7}',
  start_time time DEFAULT '09:00',end_time time DEFAULT '18:00',break_minutes integer DEFAULT 0,pay_basis text DEFAULT 'hourly',status text DEFAULT 'active',pay_rate integer,
  created_at timestamptz DEFAULT '2019-01-01',updated_at timestamptz DEFAULT '2019-01-01');
CREATE TABLE public.gig_assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),facility_id uuid,staff_id uuid,project_id uuid,
  title text DEFAULT '행사',starts_on date DEFAULT '2020-11-01',ends_on date DEFAULT '2020-11-30',work_weekdays smallint[] DEFAULT '{1,2,3,4,5,6,7}',
  start_time time DEFAULT '09:00',end_time time DEFAULT '18:00',break_minutes integer DEFAULT 0,pay_basis text DEFAULT 'hourly',pay_rate integer DEFAULT 14000,
  source text DEFAULT 'admin',status text DEFAULT 'active',created_at timestamptz DEFAULT '2019-01-01',updated_at timestamptz DEFAULT '2019-01-01');
CREATE TABLE public.gig_payouts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),facility_id uuid,staff_id uuid,
  period_start date,period_end date,covered_until timestamptz,worked_minutes integer,worked_days integer,
  pay_basis text,pay_rate integer,amount integer,withholding_rate numeric DEFAULT 0,withholding_amount integer DEFAULT 0,net_amount integer,
  status text DEFAULT 'paid',paid_at timestamptz,pay_at date,updated_at timestamptz,
  worker_confirm_status text,worker_confirmed_at timestamptz,worker_confirm_note text);
CREATE TABLE public.attendance_period_closures(facility_id uuid,period_month date,status text);
CREATE TABLE public.staff_attendance_change_logs(id uuid DEFAULT gen_random_uuid(),facility_id uuid,attendance_id uuid,changed_by uuid,
  action text,reason text,before_data jsonb,after_data jsonb);
CREATE FUNCTION public.can_manage_facility(uuid,text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.admin',true)='on' $$;
CREATE FUNCTION public.can_view_facility_payroll(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.admin',true)='on' $$;
CREATE FUNCTION public.attendance_client_ip() RETURNS text LANGUAGE sql AS $$ SELECT NULL::text $$;
`);
const base=read('supabase/migrations/20260916160000_early_leave_grace.sql').match(/CREATE OR REPLACE FUNCTION public\.record_unified_attendance[\s\S]*?\$function\$\s*;/)[0];
await db.exec(base);
await db.exec(read('supabase/migrations/20261113100000_attendance_missing_checkout_and_gps_rules.sql'));
if(process.argv[3]) await db.exec(readFileSync(process.argv[3],'utf8'));
await db.exec(read('supabase/migrations/20261014180000_gig_payout_attendance_ledger.sql'));
const projectMigration=read('supabase/migrations/20260929120000_gig_projects.sql');
for(const name of ['sync_gig_project_assignments','fill_gig_assignment_from_project']){
  await db.exec(projectMigration.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$\\$;`))[0]);
}
await db.exec(`CREATE TRIGGER sync_project AFTER UPDATE ON public.gig_projects FOR EACH ROW EXECUTE FUNCTION public.sync_gig_project_assignments();
CREATE TRIGGER fill_project BEFORE INSERT OR UPDATE ON public.gig_assignments FOR EACH ROW EXECUTE FUNCTION public.fill_gig_assignment_from_project();`);
// Reproduce the existing trigger that used to guess the newest matching assignment.
await db.exec(`ALTER TABLE public.staff_attendances ADD COLUMN gig_assignment_id uuid;
CREATE FUNCTION public.attach_gig_assignment_to_attendance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.gig_assignment_id IS NULL THEN SELECT id INTO NEW.gig_assignment_id FROM public.gig_assignments
  WHERE staff_id=NEW.staff_id AND NEW.work_date BETWEEN starts_on AND ends_on ORDER BY created_at DESC LIMIT 1;
END IF;RETURN NEW;END;$$;
CREATE TRIGGER trg_attach_gig_assignment_to_attendance BEFORE INSERT OR UPDATE OF staff_id,work_date ON public.staff_attendances
FOR EACH ROW EXECUTE FUNCTION public.attach_gig_assignment_to_attendance();`);
const fac=(await one(`INSERT INTO public.facilities(name,location) VALUES('현장','127,37.5') RETURNING id`)).id;
const uid=(await one('SELECT gen_random_uuid() id')).id;
const worker=(await one(`INSERT INTO public.workers(auth_user_id) VALUES($1) RETURNING id`,[uid])).id;
await db.query(`INSERT INTO public.facility_attendance_settings(facility_id) VALUES($1)`,[fac]);
await db.exec(`SET test.uid='${uid}';SET test.admin='on'`);
const staff=async(start='09:00',end='18:00')=>(await one(`INSERT INTO public.facility_staff(facility_id,worker_id,default_start_time,default_end_time) VALUES($1,$2,$3,$4) RETURNING id`,[fac,worker,start,end])).id;
const assign=async(s,start='09:00',end='18:00',rate=14000)=>{
  const p=(await one(`INSERT INTO public.gig_projects(facility_id,pay_rate,start_time,end_time) VALUES($1,$2,$3,$4) RETURNING id`,[fac,rate,start,end])).id;
  return (await one(`INSERT INTO public.gig_assignments(facility_id,staff_id,project_id,start_time,end_time,pay_rate) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[fac,s,p,start,end,rate])).id;
};
const oldAttendance=async(s,day='2020-11-10')=>(await one(`INSERT INTO public.staff_attendances(facility_id,staff_id,work_date,scheduled_start,scheduled_end,
  check_in_at,check_out_at,status) VALUES($1,$2,$3,'09:00','18:00',($3::date+'09:00'::time) AT TIME ZONE 'Asia/Seoul',
  ($3::date+'18:00'::time) AT TIME ZONE 'Asia/Seoul','completed') RETURNING id`,[fac,s,day])).id;
const historical=await staff();const historicalAssignment=await assign(historical);const historicalRow=await oldAttendance(historical);
const changed=await staff();const changedAssignment=await assign(changed);const changedRow=await oldAttendance(changed);
await db.query(`UPDATE public.gig_assignments SET updated_at=now() WHERE id=$1`,[changedAssignment]);
const ambiguous=await staff();await assign(ambiguous);await assign(ambiguous);const ambiguousRow=await oldAttendance(ambiguous);
const partlyEdited=await staff();await assign(partlyEdited);const partlyEditedAssignment=await assign(partlyEdited);
const partlyEditedRow=await oldAttendance(partlyEdited);await db.query(`UPDATE public.gig_assignments SET updated_at=now() WHERE id=$1`,[partlyEditedAssignment]);
const alreadyPaid=await staff();await assign(alreadyPaid);const paidRow=await oldAttendance(alreadyPaid);
// Seed a legacy ledger before the guard is installed (fixture only).
await db.exec('ALTER TABLE public.gig_payouts DISABLE TRIGGER trg_guard_gig_payout_attendances');
const ledger=(await one(`INSERT INTO public.gig_payouts(facility_id,staff_id,period_start,period_end,worked_minutes,worked_days,pay_basis,pay_rate,amount,net_amount,status)
  VALUES($1,$2,'2020-11-10','2020-11-10',540,1,'hourly',12000,108000,108000,'paid') RETURNING id`,[fac,alreadyPaid])).id;
const oldScheduled=(await one(`INSERT INTO public.gig_payouts(facility_id,staff_id,period_start,period_end,worked_minutes,worked_days,pay_basis,pay_rate,amount,net_amount,status)
  VALUES($1,$2,'2020-11-09','2020-11-09',540,1,'hourly',12000,108000,108000,'scheduled') RETURNING id`,[fac,alreadyPaid])).id;
await db.exec('ALTER TABLE public.gig_payouts ENABLE TRIGGER trg_guard_gig_payout_attendances');
const legacyBefore=await one(`SELECT to_jsonb(p) d FROM public.gig_payouts p WHERE id=$1`,[ledger]);

await db.exec(read('supabase/migrations/20261117150000_gig_work_attendance_terms.sql'));
await db.exec(read('supabase/migrations/20261117151000_gig_recorded_rate_payouts.sql'));
check((await one('SELECT pay_rate_snapshot FROM public.staff_attendances WHERE id=$1',[historicalRow])).pay_rate_snapshot===14000,'unique unchanged historical assignment is linked at 14,000');
check((await one('SELECT pay_terms_source FROM public.staff_attendances WHERE id=$1',[changedRow])).pay_terms_source==='review','later-edited historical assignment requires review');
check((await one('SELECT pay_terms_source FROM public.staff_attendances WHERE id=$1',[ambiguousRow])).pay_terms_source==='review','ambiguous historical assignment requires review');
check((await one('SELECT pay_terms_source FROM public.staff_attendances WHERE id=$1',[partlyEditedRow])).pay_terms_source==='review','an edited second candidate still makes historical work ambiguous');
check((await one('SELECT pay_rate_snapshot FROM public.staff_attendances WHERE id=$1',[paidRow])).pay_rate_snapshot===null,'paid historical attendance is untouched');
const legacyAfter=await one(`SELECT to_jsonb(p)-'calculation_items' d FROM public.gig_payouts p WHERE id=$1`,[ledger]);
assert.deepEqual(legacyAfter,legacyBefore);passed++;
await fails(`UPDATE public.gig_payouts SET status='paid' WHERE id=$1`,[oldScheduled],/이전 지급 예정/);
check((await one(`SELECT status FROM public.gig_payouts WHERE id=$1`,[oldScheduled])).status==='scheduled','legacy scheduled amounts are preserved and require cancellation before re-recording');

// Replace only the clock in the test copy, after all real migration patches were applied.
const signature='public.record_unified_attendance_v2(text,uuid,text,double precision,double precision,double precision,text,uuid,date,integer,text)';
const def=(await one(`SELECT pg_get_functiondef($1::regprocedure) d`,[signature])).d;
check(def.includes('RATE_LIMITED')&&def.includes('LEAST(COALESCE(v_accuracy,0)'),'GPS and rate limiting remain in the actual patched core');
await db.exec(def.replace('v_now timestamptz := clock_timestamp();',`v_now timestamptz := current_setting('test.now')::timestamptz;`));
const at=async(s,action,time,assignment=null,day=null,legacy=false)=>{
  await db.exec(`SET test.now='${time}+09'`);await db.exec('DELETE FROM public.attendance_auth_logs');
  return (await one(legacy?`SELECT public.record_unified_attendance('staff',$1,$2,37.5,127,20,NULL) r`
    :`SELECT public.record_unified_attendance_v2('staff',$1,$2,37.5,127,20,NULL,$3,$4) r`,legacy?[s,action]:[s,action,assignment,day])).r;
};
const overnight=await staff('22:00','02:00');
check((await at(overnight,'check_in','2020-11-10 21:50',null,null,true)).ok,'old RPC clients can still check in');
check((await at(overnight,'check_in','2020-11-10 21:50',null,null,true)).reason==='DUPLICATE_ATTENDANCE','double check-in remains rejected');
check((await at(overnight,'check_out','2020-11-11 02:10',null,null,true)).ok,'22–02 checkout at next-day 02:10 succeeds through old API');
const midnight=await staff('18:00','23:30');await at(midnight,'check_in','2020-11-10 17:50');
check((await at(midnight,'check_out','2020-11-11 00:10')).ok,'18–23:30 checkout at next-day 00:10 succeeds');
const boundary=await staff('22:00','02:00');await at(boundary,'check_in','2020-11-10 21:50');
check((await at(boundary,'check_out','2020-11-11 04:01')).reason==='TIME_NOT_ALLOWED','checkout window still rejects after 04:00');
const frozen=await staff('09:00','18:00');const frozenAssignment=await assign(frozen,'22:00','02:00',14000);
check((await at(frozen,'check_in','2020-11-10 21:50',frozenAssignment,'2020-11-10')).ok,'assignment schedule overrides staff defaults');
const snapshot=await one(`SELECT * FROM public.staff_attendances WHERE staff_id=$1`,[frozen]);
check(snapshot.pay_rate_snapshot===14000&&snapshot.gig_assignment_id===frozenAssignment,'check-in records the project rate and assignment');
await db.query(`UPDATE public.gig_projects SET start_time='20:00',end_time='00:00',pay_rate=20000 WHERE id=(SELECT project_id FROM public.gig_assignments WHERE id=$1)`,[frozenAssignment]);
check((await at(frozen,'check_out','2020-11-11 02:10',frozenAssignment)).ok,'checkout keeps its recorded end time after schedule edits');
check((await one('SELECT pay_rate_snapshot FROM public.staff_attendances WHERE id=$1',[snapshot.id])).pay_rate_snapshot===14000,'later rate changes do not rewrite worked rates');
await fails(`UPDATE public.staff_attendances SET pay_rate_snapshot=1 WHERE id=$1`,[snapshot.id],/급여 기준/);
await fails(`UPDATE public.staff_attendances SET pay_terms_source='review' WHERE id=$1`,[snapshot.id],/급여 기준/);
const fallback=await staff();const noRateAssignment=await assign(fallback,'09:00','18:00',null);
check((await at(fallback,'check_in','2020-11-10 09:00',noRateAssignment)).ok,'project without rate uses staff fallback');
check((await one('SELECT pay_rate_snapshot FROM public.staff_attendances WHERE staff_id=$1',[fallback])).pay_rate_snapshot===12000,'fallback rate is frozen at 12,000');
const pending=await staff();await db.query(`INSERT INTO public.staff_attendances(facility_id,staff_id,work_date,scheduled_start,scheduled_end,check_in_at,checkout_requested_at,status)
  VALUES($1,$2,'2020-11-09','09:00','18:00','2020-11-09 09:00+09','2020-11-09 15:00+09','checkout_pending')`,[fac,pending]);
check((await at(pending,'check_in','2020-11-10 09:00')).ok,'yesterday pending checkout does not block today check-in');
const other=await staff();const otherAssignment=await assign(other);
await assert.rejects(at(fallback,'check_in','2020-11-11 09:00',otherAssignment),/배정/);passed++;
const stale=await staff();const staleAssignment=await assign(stale,'09:00','18:00',20000);
await db.exec("SET test.now='2020-11-10 09:00+09';DELETE FROM public.attendance_auth_logs");
await fails(`SELECT public.record_unified_attendance_v2('staff',$1,'check_in',37.5,127,20,NULL,$2,'2020-11-10',14000,'hourly')`,[stale,staleAssignment],/급여 기준이 바뀌/);
check((await one('SELECT count(*)::int n FROM public.staff_attendances WHERE staff_id=$1',[stale])).n===0,'a stale displayed rate rolls back attendance entirely');
check((await one('SELECT count(*)::int n FROM public.attendance_auth_logs WHERE staff_id=$1',[stale])).n===0,'a stale-rate refusal does not leave a success event');
const unpriced=await staff();await db.query('UPDATE public.facility_staff SET pay_rate=NULL WHERE id=$1',[unpriced]);
await at(unpriced,'check_in','2020-11-10 09:00');
const unpricedRow=(await one('SELECT id FROM public.staff_attendances WHERE staff_id=$1',[unpriced])).id;
await db.query(`SELECT public.confirm_gig_attendance_terms($1,$2,'hourly',12000,NULL,'당시 약속한 시급 확인')`,[fac,unpricedRow]);
check((await one('SELECT pay_rate_snapshot FROM public.staff_attendances WHERE id=$1',[unpricedRow])).pay_rate_snapshot===12000,'an unpriced new attendance can be confirmed with an audit trail');
const deniedGps=await staff();await db.exec("SET test.now='2020-11-10 09:00+09';DELETE FROM public.attendance_auth_logs");
check((await one(`SELECT public.record_unified_attendance_v2('staff',$1,'check_in',38,127,20,NULL) r`,[deniedGps])).r.reason==='OUT_OF_RANGE','assignment selection does not bypass GPS verification');
check((await one('SELECT count(*)::int n FROM public.staff_attendances WHERE staff_id=$1',[deniedGps])).n===0,'GPS denial creates no work record');
check((await one(`SELECT public.record_unified_attendance_v2(NULL,$1,NULL,37.5,127,20,NULL) r`,[deniedGps])).r.reason==='INVALID_STATE','NULL action/type cannot bypass input validation');
const otherUid=(await one('SELECT gen_random_uuid() id')).id;await db.query('INSERT INTO public.workers(auth_user_id) VALUES($1)',[otherUid]);
await db.exec(`SET test.uid='${otherUid}'`);
check((await one(`SELECT public.record_unified_attendance_v2('staff',$1,'check_in',37.5,127,20,NULL) r`,[deniedGps])).r.reason==='NOT_ASSIGNED','another worker cannot clock this assignment');
await db.exec(`SET test.uid='${uid}'`);
const roundingStaff=await staff();
const roundingRow=(await one(`INSERT INTO public.staff_attendances(facility_id,staff_id,work_date,scheduled_start,scheduled_end,check_in_at,check_out_at,status)
 VALUES($1,$2,'2020-11-10','09:00','18:00','2020-11-10 09:00:00.000999+09','2020-11-10 09:00:30.000998+09','completed') RETURNING id`,[fac,roundingStaff])).id;
check((await one(`SELECT public.gig_recorded_pay_items(ARRAY[$1::uuid]) c`,[roundingRow])).c.amount===200,'microsecond timestamps use the same millisecond rounding as JS');

// Verify the full DB payout guard, including mixed rates and immutable line items.
const mixed=await staff();const mixedAssignment=await assign(mixed,'09:00','17:00',14000);
await at(mixed,'check_in','2020-11-10 09:00',mixedAssignment);await at(mixed,'check_out','2020-11-10 17:00',mixedAssignment);
await db.query(`UPDATE public.gig_projects SET pay_rate=12000,end_time='13:00' WHERE id=(SELECT project_id FROM public.gig_assignments WHERE id=$1)`,[mixedAssignment]);
await at(mixed,'check_in','2020-11-11 09:00',mixedAssignment);await at(mixed,'check_out','2020-11-11 13:00',mixedAssignment);
const ids=(await db.query(`SELECT id FROM public.staff_attendances WHERE staff_id=$1 ORDER BY work_date`,[mixed])).rows.map(row=>row.id);
const calc=(await one('SELECT public.gig_recorded_pay_items($1) c',[ids])).c;
check(calc.amount===160000&&calc.items.length===2,'8h × 14,000 + 4h × 12,000 = 160,000');
const insertPayout=async(s,attendanceIds,amount=160000)=>(await one(`INSERT INTO public.gig_payouts(facility_id,staff_id,period_start,period_end,
  worked_minutes,worked_days,pay_basis,pay_rate,amount,net_amount,covered_until,attendance_ids,status)
  VALUES($1,$2,'2020-11-10','2020-11-11',720,2,'hourly',12000,$3,$3,'2020-11-11 13:00+09',$4,'scheduled') RETURNING *`,[fac,s,amount,attendanceIds]));
await assert.rejects(insertPayout(mixed,ids,144000),/급여|금액/);passed++;
const payout=await insertPayout(mixed,ids);
assert.deepEqual(payout.calculation_items,calc.items);passed++;
await fails('UPDATE public.gig_payouts SET calculation_items=\'[]\' WHERE id=$1',[payout.id],/변경/);
await assert.rejects(insertPayout(mixed,ids),/이미 포함/);passed++;
await db.query(`UPDATE public.gig_payouts SET status='cancelled' WHERE id=$1`,[payout.id]);
check((await insertPayout(mixed,ids)).amount===160000,'cancellation releases only the covered records for re-payment');
await db.exec("SET test.admin='off'");
await fails(`SELECT public.confirm_gig_attendance_terms($1,$2,'hourly',14000,$3,'근무 조건 확인 완료')`,[fac,changedRow,changedAssignment],/권한/);
await db.exec("SET test.admin='on'");
await db.query(`SELECT public.confirm_gig_attendance_terms($1,$2,'hourly',14000,$3,'근무 조건 확인 완료')`,[fac,changedRow,changedAssignment]);
check((await one('SELECT pay_terms_source FROM public.staff_attendances WHERE id=$1',[changedRow])).pay_terms_source==='confirmed','manager confirms unresolved terms explicitly');
check((await one('SELECT count(*)::int n FROM public.staff_attendance_change_logs WHERE attendance_id=$1',[changedRow])).n===1,'confirmation and audit log are saved atomically');
await fails(`SELECT public.confirm_gig_attendance_terms($1,$2,'hourly',14000,NULL,'과거 지급 기준 확인')`,[fac,paidRow],/지급/);
check(!(await one(`SELECT has_function_privilege('anon',$1,'EXECUTE') allowed`,[signature])).allowed,'anonymous users cannot execute the new clock RPC');
console.log(`\n${passed} database checks passed; production writes: 0`);
await db.close();
