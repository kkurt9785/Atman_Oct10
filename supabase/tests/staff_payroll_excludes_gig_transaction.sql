-- Isolated fixture for an EMPTY local database; existing tables cause an error.
-- Inject migrations at the marker lines with sed: the BASE marker gets 20261015010000 then 20261112160000,
-- the CLOSURE marker gets 20261014230000 (close_my_facility), each MIGRATION marker gets 20261221120000
-- (twice: re-running must change nothing). Pipe to psql with ON_ERROR_STOP=1.
-- Everything, including fixture DDL and roles, is rolled back. Does not use operational data.
-- Checks QA A-04: a gig worker cannot be approved through the staff monthly payroll, and a gig 'draft' row saved
-- before this patch is cancelled so the facility can close once the gig payout is done (review rejection 12-v1·v2).
BEGIN;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT md5('admin')::uuid $$;
CREATE FUNCTION public.can_manage_facility(uuid, text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.can_view_facility_payroll(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE TABLE public.facilities (id uuid PRIMARY KEY, name text, is_demo boolean NOT NULL DEFAULT false, admin_user_id uuid,
  deleted_at timestamptz, is_active boolean DEFAULT true, closed_at timestamptz, closed_reason text, updated_at timestamptz);
CREATE TABLE public.facility_admin_access (facility_id uuid, user_id uuid, access_role text, can_view_payroll boolean);
CREATE TABLE public.workers (id uuid PRIMARY KEY, auth_user_id uuid);
CREATE TABLE public.facility_staff (
  id uuid PRIMARY KEY, facility_id uuid, worker_id uuid, worker_kind text NOT NULL DEFAULT 'staff',
  pay_basis text, pay_rate integer, bank_name text, account_last4 text, contract_start date, contract_end date,
  name text, status text NOT NULL DEFAULT 'active', updated_at timestamptz
);
CREATE TABLE public.staff_attendances (id uuid PRIMARY KEY, staff_id uuid, facility_id uuid, work_date date, status text, check_in_at timestamptz, check_out_at timestamptz, break_minutes integer);
CREATE TABLE public.staff_wage_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid, staff_id uuid, period_month date,
  pay_basis text, pay_rate integer, worked_minutes integer, worked_days integer, gross_amount integer, net_amount integer,
  status text, approved_by uuid, approved_at timestamptz, exported_at timestamptz, paid_at timestamptz, updated_at timestamptz,
  UNIQUE (staff_id, period_month)
);
CREATE TABLE public.attendance_period_closures (facility_id uuid, period_month date, status text);
CREATE TABLE public.gig_payouts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid, staff_id uuid, period_start date, period_end date, status text, amount integer, net_amount integer, pay_at date,
  attendance_ids uuid[], covered_until timestamptz, paid_at timestamptz);
CREATE TABLE public.shifts (id uuid PRIMARY KEY, facility_id uuid, status text, shift_date date, end_time time, is_overnight boolean, cancelled_at timestamptz, updated_at timestamptz);
CREATE TABLE public.shift_applications (id uuid PRIMARY KEY, shift_id uuid, worker_id uuid, status text, cancelled_at timestamptz);
CREATE TABLE public.wage_payment_instructions (id uuid PRIMARY KEY, facility_id uuid, status text);
CREATE TABLE public.facility_staff_invites (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid, staff_id uuid, status text);
CREATE TABLE public.audit_logs (actor_type text, actor_id uuid, action text, entity_type text, entity_id uuid, before_data jsonb, after_data jsonb);
CREATE TABLE public.notification_outbox (worker_auth_user_id uuid, event_type text, dedupe_key text UNIQUE, title text, body text, data jsonb);
-- APPLY_BASE
-- APPLY_CLOSURE

CREATE FUNCTION pg_temp.uid(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(n::text)::uuid $$;
-- Rows saved BEFORE this patch (the migration must clean up only the gig draft).
-- Facility 200 (closing case): gig staff 6, October-only contract, completed 8h on 2026-10-06 and a saved staff-payroll draft 96,000.
-- Facility 300: regular staff 7 with a saved draft (must stay a draft and keep blocking closure).
-- Facility 400: gig staff 8 with a saved draft but the gig work is NOT paid yet (closure must still be blocked).
INSERT INTO public.facilities(id,name,admin_user_id) VALUES
  (pg_temp.uid(200),'닫는 사업장',md5('admin')::uuid),(pg_temp.uid(300),'일반 직원 대기',md5('admin')::uuid),(pg_temp.uid(400),'단기 미지급',md5('admin')::uuid);
INSERT INTO public.facility_staff(id,facility_id,worker_kind,pay_basis,pay_rate,bank_name,account_last4,contract_start,contract_end) VALUES
  (pg_temp.uid(6),pg_temp.uid(200),'gig','hourly',12000,'검증','1111','2026-10-01','2026-10-31'),
  (pg_temp.uid(7),pg_temp.uid(300),'staff','hourly',12000,'검증','2222',NULL,NULL),
  (pg_temp.uid(8),pg_temp.uid(400),'gig','hourly',12000,'검증','3333','2026-10-01','2026-10-31');
INSERT INTO public.staff_attendances VALUES
  (pg_temp.uid(16),pg_temp.uid(6),pg_temp.uid(200),'2026-10-06','completed','2026-10-06 09:00+09','2026-10-06 17:00+09',0),
  (pg_temp.uid(18),pg_temp.uid(8),pg_temp.uid(400),'2026-10-06','completed','2026-10-06 09:00+09','2026-10-06 17:00+09',0);
INSERT INTO public.staff_wage_payments(facility_id,staff_id,period_month,pay_basis,pay_rate,worked_minutes,worked_days,gross_amount,net_amount,status) VALUES
  (pg_temp.uid(200),pg_temp.uid(6),'2026-10-01','hourly',12000,480,1,96000,96000,'draft'),
  (pg_temp.uid(300),pg_temp.uid(7),'2026-10-01','hourly',12000,480,1,96000,96000,'draft'),
  (pg_temp.uid(400),pg_temp.uid(8),'2026-10-01','hourly',12000,480,1,96000,96000,'draft');

-- Facility 100, closed month 2026-10. Staff 1 = regular hourly 12,000. Staff 2 = gig with base hourly 12,000
-- (the gig contract rate 15,000 lives on the shift; staff payroll would have used 12,000 — A-04 reproduction).
INSERT INTO public.attendance_period_closures VALUES (pg_temp.uid(100),'2026-10-01','closed');
INSERT INTO public.facility_staff(id,facility_id,worker_kind,pay_basis,pay_rate,bank_name,account_last4) VALUES
  (pg_temp.uid(1),pg_temp.uid(100),'staff','hourly',12000,'검증','1234'),
  (pg_temp.uid(2),pg_temp.uid(100),'gig','hourly',12000,'검증','5678'),
  (pg_temp.uid(3),pg_temp.uid(100),'gig','hourly',12000,'검증','9012');
INSERT INTO public.staff_attendances VALUES
  (pg_temp.uid(11),pg_temp.uid(1),pg_temp.uid(100),'2026-10-05','completed','2026-10-05 09:00+09','2026-10-05 17:00+09',0),
  (pg_temp.uid(12),pg_temp.uid(2),pg_temp.uid(100),'2026-10-06','completed','2026-10-06 09:00+09','2026-10-06 17:00+09',0);
-- Staff 3 already had a monthly payment approved before this patch (history must stay processable).
INSERT INTO public.staff_wage_payments(facility_id,staff_id,period_month,pay_basis,pay_rate,worked_minutes,worked_days,gross_amount,net_amount,status)
VALUES (pg_temp.uid(100),pg_temp.uid(3),'2026-10-01','hourly',12000,480,1,96000,96000,'approved');

-- APPLY_MIGRATION
-- APPLY_MIGRATION

CREATE FUNCTION pg_temp.must_fail(sql text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql;
  EXCEPTION WHEN raise_exception THEN
    IF position(expected IN SQLERRM)=0 THEN RAISE EXCEPTION 'unexpected error: %', SQLERRM; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'expected failure did not happen: %', sql;
END;
$$;

-- 1) gig worker: staff monthly approval is refused, nothing is written.
SELECT pg_temp.must_fail($q$SELECT public.transition_staff_wage_payment(pg_temp.uid(100),pg_temp.uid(2),'2026-10-01','approve')$q$,'단기 근무 지급에서 정산');
-- 2) regular staff: approval unchanged (8h × 12,000 = 96,000).
SELECT public.transition_staff_wage_payment(pg_temp.uid(100),pg_temp.uid(1),'2026-10-01','approve');
-- 3) already-approved gig row: export / paid marks still work.
SELECT public.transition_staff_wage_payment(pg_temp.uid(100),pg_temp.uid(3),'2026-10-01','mark_exported');
SELECT public.transition_staff_wage_payment(pg_temp.uid(100),pg_temp.uid(3),'2026-10-01','mark_paid');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.staff_wage_payments WHERE staff_id=pg_temp.uid(2)) THEN RAISE EXCEPTION 'gig staff payment was written'; END IF;
  IF (SELECT gross_amount FROM public.staff_wage_payments WHERE staff_id=pg_temp.uid(1) AND status='approved') <> 96000 THEN RAISE EXCEPTION 'regular staff approval changed'; END IF;
  IF (SELECT status FROM public.staff_wage_payments WHERE staff_id=pg_temp.uid(3)) <> 'paid' THEN RAISE EXCEPTION 'approved gig history could not be completed'; END IF;
  -- Re-running the migration did not add the guard twice.
  IF (SELECT array_length(string_to_array(pg_get_functiondef('public.transition_staff_wage_payment(uuid,uuid,date,text,integer)'::regprocedure),'v_staff.worker_kind=''gig'''),1)-1) <> 1 THEN
    RAISE EXCEPTION 'guard is not present exactly once';
  END IF;
  -- The earlier bank-optional patch is still in effect (approval did not require a bank check text).
  IF position('지급 은행과 계좌 끝 4자리를 먼저 등록해 주세요' IN pg_get_functiondef('public.transition_staff_wage_payment(uuid,uuid,date,text,integer)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'bank-optional patch was undone';
  END IF;
END $$;
-- 4) Saved drafts: only the gig draft became 'cancelled' (one audit row even after two runs); others unchanged.
DO $$ BEGIN
  IF (SELECT status FROM public.staff_wage_payments WHERE staff_id=pg_temp.uid(6)) <> 'cancelled' THEN RAISE EXCEPTION 'saved gig draft was not cancelled'; END IF;
  IF (SELECT status FROM public.staff_wage_payments WHERE staff_id=pg_temp.uid(7)) <> 'draft' THEN RAISE EXCEPTION 'regular staff draft changed'; END IF;
  IF (SELECT gross_amount FROM public.staff_wage_payments WHERE staff_id=pg_temp.uid(6)) <> 96000 THEN RAISE EXCEPTION 'cancelled gig draft amount changed'; END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE action='staff_wage_payment.cancel_gig_draft') <> 2 THEN RAISE EXCEPTION 'expected exactly two cleanup audit rows (facility 200 and 400)'; END IF;
  IF (SELECT before_data->>'gross_amount' FROM public.audit_logs WHERE action='staff_wage_payment.cancel_gig_draft'
      AND after_data->>'staff_id'=pg_temp.uid(6)::text) <> '96000' THEN RAISE EXCEPTION 'cleanup audit lost the draft amount'; END IF;
END $$;
-- 5) Closing: gig work unpaid -> still blocked by the gig check; regular staff draft -> still blocked as pending payroll.
SELECT pg_temp.must_fail($q$SELECT public.close_my_facility(pg_temp.uid(400),'test')$q$,'지급 확인이 안 된 단기 근무');
SELECT pg_temp.must_fail($q$SELECT public.close_my_facility(pg_temp.uid(300),'test')$q$,'지급 대기가 남아 있어요');
-- 6) Gig payout paid (120,000 at the shift rate 15,000) for the same attendance -> facility 200 closes.
INSERT INTO public.gig_payouts(facility_id,staff_id,period_start,period_end,status,amount,net_amount,attendance_ids,paid_at)
VALUES (pg_temp.uid(200),pg_temp.uid(6),'2026-10-06','2026-10-06','paid',120000,120000,ARRAY[pg_temp.uid(16)],now());
DO $$ BEGIN
  IF (public.close_my_facility(pg_temp.uid(200),'test')->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'facility with paid gig work did not close'; END IF;
  IF (SELECT deleted_at FROM public.facilities WHERE id=pg_temp.uid(200)) IS NULL THEN RAISE EXCEPTION 'facility 200 not closed'; END IF;
END $$;
SELECT 'PASS: gig approval refused, regular staff unchanged, approved gig history completes, saved gig draft cancelled once, closure works after gig payout, idempotent re-run' AS result;
ROLLBACK;
