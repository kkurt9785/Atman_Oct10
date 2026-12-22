-- 잇닿 7차(돈) 되돌림 — 마이그레이션 폴더 밖이라 `supabase db push` 가 적용하지 않는다. 실행은 사용자·배포 담당이 직접(psql 또는 SQL 편집기).
-- 대상 마이그레이션(7차 v2 번호): 20261223030000_money_core.sql · 20261223031000_staff_pay_history.sql · 20261223032000_staff_month_pay.sql
--   (5090 원래 번호 20261222231000·232000·233000. 본문은 5090 out/2판/돈/조각2-되돌림.sql·조각3c-되돌림.sql 를 그대로 옮겼다 — SQL 문 변경 없음)
-- 순서: ① 0절로 단계 확인 → ② (가)·(나)면 A(조각 3 몫) → B(조각 2 몫) 차례로 / (다)면 A-4절만, B 는 실행하지 않는다.
--        ③ 앱(admin·worker)도 6차 빌드(6231520)로 함께 되돌린다 — 새 앱은 새 RPC(gig_pay_preview·staff_month_pay_list 등)를 부른다.
-- 7차 v2 의 '근태 0일 월급 결근 공제'는 A-1 이 되살리는 1판(=6차) 승인 함수에도 그대로 있다(hospital_qa_1105 ⑫) — 되돌려도 운영 동작은 같다.
-- 되돌린 뒤 다시 올리려면 마이그레이션 기록을 지워야 db push 가 다시 적용한다:
--   supabase migration repair --status reverted 20261223030000 20261223031000 20261223032000 --linked
-- 시험: 5090 PG 사본(6차까지 + 7차 v2)에서 A→B 실행 뒤 6차 스냅숏 대비 '바뀜 0·삭제 0' 확인(20261222_잇닿_7차_v2-결과.md).

-- ═══════════════════════════════════════ A. 조각 3(3b·3c·3f 몫) ═══════════════════════════════════════
-- 돈 P0 조각 3 되돌림(설계_최종.md §6 되돌림 표 '3~5 (G안 세 단계)' 중 조각 3 몫) — 실행은 사용자·배포 담당(조각 3 작업자는 운영에 접속하지 않았다).
-- 표·칸·이력 줄은 지우지 않는다(자료 보존, 1판 코드는 새 칸을 읽지 않는다). 다시 올리면 3a·3b 는 멈춤 없이 같은 상태로 돌아온다(멱등) — 단 5절.
-- 1판 transition_staff_wage_payment 본문은 1판(3c8edd2) 로컬 복제 DB 의 pg_get_functiondef 그대로다(지문 acae1d3ce293ffc9b71cbfccb3256d56, 조각3-운영영향.sql A1).
-- 1판에서도 staff_wage_payments 는 authenticated 에 SELECT 만 있었다(20260723170000) — 3b 의 REVOKE 는 바뀐 것이 없어 다시 줄 권한이 없다.

-- ═════════════ 0. 어느 단계인지(읽기만) ═════════════
-- new_approvals > 0 또는 rpc_rate_rows > 0 이면 (다)다: 4절만 실행한다.
SELECT (SELECT count(*) FROM public.staff_wage_payments WHERE calc_token IS NOT NULL) AS new_approvals,
       (SELECT count(*) FROM private.staff_pay_rates WHERE source IN ('admin','correction')) AS rpc_rate_rows,
       (SELECT count(*) FROM private.staff_pay_rates WHERE source = 'legacy') AS legacy_rows_since_deploy;

-- ═════════════ (가) 전환 전 · (나) 전환 뒤 새 승인·이력 없음 — 1~3절 전체(앱도 조각 3 직전 빌드로 함께) ═════════════
BEGIN;
-- 1. 1판 승인 함수(5인자) 본문으로
CREATE OR REPLACE FUNCTION public.transition_staff_wage_payment(p_facility_id uuid, p_staff_id uuid, p_month date, p_action text, p_final_gross integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_staff public.facility_staff%ROWTYPE;
  v_payment public.staff_wage_payments%ROWTYPE;
  v_exists boolean; v_minutes integer; v_days integer; v_gross integer;
  v_end date; v_prorate boolean; v_expected text; v_status text;
BEGIN
  IF auth.uid() IS NULL
    OR public.can_manage_facility(p_facility_id,ARRAY['owner','super']) IS NOT TRUE
    OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 처리 권한이 없어요.';
  END IF;
  IF p_month IS NULL OR NOT isfinite(p_month) OR p_month<>date_trunc('month',p_month)::date
    OR p_action IS NULL OR p_action NOT IN ('approve','mark_exported','mark_paid') THEN
    RAISE EXCEPTION '급여기간과 처리 요청을 확인해 주세요.';
  END IF;
  -- Same lock order as period closure and attendance correction.
  PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:'||p_facility_id::text||':'||p_month::text,0));
  SELECT * INTO v_staff FROM public.facility_staff WHERE id=p_staff_id AND facility_id=p_facility_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;
  -- 단기(gig) 근무자는 직원 월 급여로 승인하지 않는다 — 단기 근무 지급에서만 정산(2026-12-21 A-04)
  IF p_action='approve' AND v_staff.worker_kind='gig' THEN
    RAISE EXCEPTION '단기 근무자는 직원 월 급여가 아니라 단기 근무 지급에서 정산해요.';
  END IF;
  SELECT * INTO v_payment FROM public.staff_wage_payments WHERE staff_id=p_staff_id AND period_month=p_month FOR UPDATE;
  v_exists := FOUND;
  v_expected := CASE p_action WHEN 'approve' THEN 'draft' WHEN 'mark_exported' THEN 'approved' ELSE 'exported' END;
  v_status := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'mark_exported' THEN 'exported' ELSE 'paid' END;
  IF (v_exists AND (v_payment.facility_id IS DISTINCT FROM p_facility_id OR v_payment.status IS DISTINCT FROM v_expected))
    OR (NOT v_exists AND p_action<>'approve') THEN
    RAISE EXCEPTION '현재 급여 상태에서는 처리할 수 없어요. 새로고침 후 확인해 주세요.';
  END IF;
  IF p_action='approve' THEN
    IF p_month>=date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')::date THEN
      RAISE EXCEPTION '급여 승인은 마감된 이전 달부터 가능해요.';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.attendance_period_closures WHERE facility_id=p_facility_id AND period_month=p_month AND status='closed') THEN
      RAISE EXCEPTION '근태 내역에서 해당 월을 먼저 마감해 주세요.';
    END IF;
    IF v_staff.pay_basis IS NULL OR v_staff.pay_basis NOT IN ('monthly','hourly','daily') OR coalesce(v_staff.pay_rate,0)<=0 THEN
      RAISE EXCEPTION '직원의 급여 기준을 먼저 설정해 주세요.';
    END IF;
    -- 지급 계좌(은행·끝 4자리)는 승인 조건이 아니다 — 이체는 사업장이 평소 방식으로 한다(2026-11-12 계좌 검토)
    v_end := (p_month+interval '1 month'-interval '1 day')::date;
    IF v_staff.contract_start>v_end OR v_staff.contract_end<p_month THEN
      RAISE EXCEPTION '이 직원의 계약기간과 급여기간이 겹치지 않아요.';
    END IF;
    IF EXISTS(SELECT 1 FROM public.gig_payouts WHERE staff_id=p_staff_id AND status<>'cancelled' AND period_start<=v_end AND period_end>=p_month) THEN
      RAISE EXCEPTION '이 기간에 단기근로 지급 기록이 있어요. 중복 지급 여부를 먼저 확인해 주세요.';
    END IF;
    PERFORM id FROM public.staff_attendances WHERE staff_id=p_staff_id AND facility_id=p_facility_id AND work_date BETWEEN p_month AND v_end ORDER BY id FOR UPDATE;
    IF EXISTS(SELECT 1 FROM public.staff_attendances WHERE staff_id=p_staff_id AND facility_id=p_facility_id AND work_date BETWEEN p_month AND v_end
      AND ((check_in_at IS NOT NULL AND check_out_at IS NULL) OR status IN ('working','checkout_pending')
        OR (status='completed' AND (check_in_at IS NULL OR check_out_at IS NULL OR NOT isfinite(check_in_at) OR NOT isfinite(check_out_at) OR check_out_at<check_in_at)))) THEN
      RAISE EXCEPTION '완료되지 않았거나 잘못된 근태를 먼저 확인해 주세요.';
    END IF;
    SELECT coalesce(sum(greatest(0,round(extract(epoch FROM (check_out_at-check_in_at))/60)::integer-greatest(0,coalesce(break_minutes,0)))),0),count(DISTINCT work_date)
    INTO v_minutes,v_days FROM public.staff_attendances
    WHERE staff_id=p_staff_id AND facility_id=p_facility_id AND work_date BETWEEN p_month AND v_end AND status='completed';
    v_prorate := v_staff.pay_basis='monthly' AND (coalesce(v_staff.contract_start>p_month,false) OR coalesce(v_staff.contract_end<v_end,false));
    IF v_prorate AND coalesce(p_final_gross,0)<=0 THEN
      RAISE EXCEPTION '중도 계약 월은 일할계산한 최종 세전액을 입력해 주세요.';
    END IF;
    v_gross := CASE WHEN v_prorate THEN p_final_gross WHEN v_staff.pay_basis='monthly' AND v_days=0 AND coalesce(p_final_gross,0)>0 AND p_final_gross<=v_staff.pay_rate THEN p_final_gross WHEN v_staff.pay_basis='monthly' THEN v_staff.pay_rate
      WHEN v_staff.pay_basis='daily' THEN v_days*v_staff.pay_rate ELSE round(v_minutes::numeric*v_staff.pay_rate/60)::integer END;
    IF v_gross<=0 THEN RAISE EXCEPTION '지급 승인할 근무·급여 금액이 없어요.'; END IF;
    INSERT INTO public.staff_wage_payments(facility_id,staff_id,period_month,pay_basis,pay_rate,worked_minutes,worked_days,gross_amount,net_amount,status,approved_by,approved_at,updated_at)
    VALUES(p_facility_id,p_staff_id,p_month,v_staff.pay_basis,v_staff.pay_rate,v_minutes,v_days,v_gross,v_gross,'approved',auth.uid(),now(),now())
    ON CONFLICT(staff_id,period_month) DO UPDATE SET pay_basis=EXCLUDED.pay_basis,pay_rate=EXCLUDED.pay_rate,
      worked_minutes=EXCLUDED.worked_minutes,worked_days=EXCLUDED.worked_days,gross_amount=EXCLUDED.gross_amount,net_amount=EXCLUDED.net_amount,
      status=EXCLUDED.status,approved_by=EXCLUDED.approved_by,approved_at=EXCLUDED.approved_at,updated_at=EXCLUDED.updated_at;
  ELSE
    -- Only status/timestamps change after approval; use the frozen wage snapshot.
    UPDATE public.staff_wage_payments SET status=v_status,updated_at=now(),
      exported_at=CASE WHEN p_action='mark_exported' THEN now() ELSE exported_at END,
      paid_at=CASE WHEN p_action='mark_paid' THEN now() ELSE paid_at END
    WHERE id=v_payment.id;
  END IF;
  INSERT INTO public.audit_logs(actor_type,actor_id,action,entity_type,entity_id,after_data)
  VALUES('admin',auth.uid(),'staff_wage_payment.'||p_action,'facility_staff',p_staff_id,jsonb_build_object('period_month',p_month,'status',v_status));
END;
$function$;
DROP FUNCTION IF EXISTS public.transition_staff_wage_payment(uuid, uuid, date, text, text, boolean, integer, text);

-- 2. 트리거 끄기(동기화·판 번호·확정 행 보호·이력 보호는 남겨도 1판 동작에 영향 없음 — 이력 표를 쓰는 곳이 없어짐)
DROP TRIGGER IF EXISTS trg_protect_frozen_staff_wage_payment ON public.staff_wage_payments;
DROP TRIGGER IF EXISTS trg_sync_staff_pay_rate_history ON public.facility_staff;
DROP TRIGGER IF EXISTS trg_bump_staff_pay_version ON public.facility_staff;

-- 3. 새 읽기·쓰기 경로 끄기(함수는 남기고 실행 권한만 거둔다)
REVOKE EXECUTE ON FUNCTION public.staff_month_pay_list(uuid, date) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.my_staff_month_pay(date) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.staff_pay_rate_history(uuid, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.staff_pay_today_list(uuid) FROM authenticated;   -- 7차 v3 직원 카드 오늘 단가(읽기)
REVOKE EXECUTE ON FUNCTION public.set_staff_pay_rate(uuid, uuid, text, integer, date, bigint, text, boolean, boolean, boolean, date) FROM authenticated;
COMMIT;

-- ═════════════ (다) 새 승인·이력 있음 — 4절만: 승인·단가 쓰기만 잠시 멈춤, 조회·출퇴근·이체 준비·지급 완료는 유지 ═════════════
-- 확정 행은 저장값 그대로이고(보호 트리거 유지), 이체 준비·지급 완료는 1판 서명(5인자)이 저장값으로 진행한다.
-- BEGIN;
-- REVOKE EXECUTE ON FUNCTION public.transition_staff_wage_payment(uuid, uuid, date, text, text, boolean, integer, text) FROM authenticated;
-- REVOKE EXECUTE ON FUNCTION public.set_staff_pay_rate(uuid, uuid, text, integer, date, bigint, text, boolean, boolean, boolean, date) FROM authenticated;
-- COMMIT;

-- ═════════════ 5. 다시 올리기 전(1~3절을 실행했던 경우) — 읽기만 ═════════════
-- 트리거가 꺼진 동안 1판 화면이 바꾼 단가는 이력에 없다. 3a 를 다시 올려도 기준 줄이 있는 직원은 이관하지 않으므로,
-- 아래가 0 행이 아니면 그 직원은 다시 올린 뒤 단가 화면(set_staff_pay_rate)에서 그 적용일로 저장해 이력을 잇는다.
SELECT s.id AS staff_id, s.pay_basis, s.pay_rate, r.pay_basis AS history_basis, r.pay_rate AS history_rate
FROM public.facility_staff s
CROSS JOIN LATERAL private.staff_pay_rate_on(s.id, (now() AT TIME ZONE 'Asia/Seoul')::date) r
WHERE s.worker_kind = 'staff' AND r.id IS NOT NULL
  AND (s.pay_basis IS DISTINCT FROM r.pay_basis OR s.pay_rate IS DISTINCT FROM r.pay_rate);

-- ═══════════════════════════════════════ B. 조각 2(money_core 몫) — A 다음에, (가)·(나) 단계에서만 ═══════════════════════════════════════
-- 돈 P0 조각 2 되돌림(설계_최종.md §6 되돌림 표의 조각 2 행) — 실행은 사용자·배포 담당. 앱도 조각 2 직전 빌드로 함께 되돌린다
-- (새 앱의 지급 보드는 public.gig_pay_preview 를 부르므로, 함수를 지우고 새 앱을 남기면 지급 보드가 '지급 금액을 계산하지 못했어요'로 멈춘다).
-- 아래 세 함수 본문은 1판(3c8edd2) 로컬 복제 DB 의 pg_get_functiondef 그대로다(지문은 조각2-운영영향.sql A1).
-- CREATE OR REPLACE 는 권한(ACL)을 그대로 두므로 GRANT 는 다시 하지 않는다. minimum_hourly_wage_for_period 는 1판대로 IMMUTABLE·INVOKER 로 돌아간다.
BEGIN;

-- 1판 minimum_hourly_wage_for_period
CREATE OR REPLACE FUNCTION public.minimum_hourly_wage_for_period(p_start date, p_end date)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE y integer; v_rate integer; v_min integer := 0;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start THEN
    RAISE EXCEPTION '근무 기간을 확인해 주세요';
  END IF;
  FOR y IN extract(year FROM p_start)::integer..extract(year FROM p_end)::integer LOOP
    v_rate := CASE y WHEN 2026 THEN 10320 WHEN 2027 THEN 10700 ELSE NULL END;
    IF v_rate IS NULL THEN RAISE EXCEPTION '%년 최저시급 기준이 등록되지 않아 저장할 수 없어요', y; END IF;
    v_min := greatest(v_min, v_rate);
  END LOOP;
  RETURN v_min;
END;
$function$;

-- 1판 guard_year_aware_minimum_wage
CREATE OR REPLACE FUNCTION public.guard_year_aware_minimum_wage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_start date; v_end date; v_rate numeric; v_min integer;
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'shifts' THEN
      IF NEW.status IN ('cancelled','completed') THEN RETURN NEW; END IF;
      v_start := NEW.shift_date;
      v_end := NEW.shift_date + CASE WHEN NEW.end_time <= NEW.start_time THEN 1 ELSE 0 END;
      v_rate := NEW.hourly_wage;
    WHEN 'gig_projects' THEN
      IF NEW.status IN ('cancelled','completed') OR NEW.pay_basis <> 'hourly' OR NEW.pay_rate IS NULL THEN RETURN NEW; END IF;
      v_start := NEW.starts_on;
      v_end := NEW.ends_on + CASE WHEN NEW.end_time <= NEW.start_time THEN 1 ELSE 0 END;
      v_rate := NEW.pay_rate;
    WHEN 'facility_staff' THEN
      IF NEW.pay_basis IS DISTINCT FROM 'hourly' OR NEW.pay_rate IS NULL OR NEW.status = 'ended' THEN RETURN NEW; END IF;
      v_start := greatest(v_today, NEW.contract_start);
      v_end := greatest(v_start, NEW.contract_end);
      v_rate := NEW.pay_rate;
    WHEN 'shift_templates' THEN
      v_start := v_today; v_end := v_today; v_rate := NEW.hourly_wage;
    WHEN 'staffing_requirements' THEN
      v_start := v_today; v_end := v_today; v_rate := NEW.replacement_hourly_wage;
    ELSE RAISE EXCEPTION 'Unsupported minimum wage guard table';
  END CASE;
  v_min := public.minimum_hourly_wage_for_period(v_start, v_end);
  IF v_rate IS NULL OR v_rate < v_min OR v_rate <> trunc(v_rate) THEN
    RAISE EXCEPTION '선택한 근무 기간의 시급은 %원 이상이어야 해요', v_min;
  END IF;
  RETURN NEW;
END;
$function$;

-- 1판 gig_recorded_pay_items
CREATE OR REPLACE FUNCTION public.gig_recorded_pay_items(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH work AS (
    SELECT work_date,pay_basis_snapshot basis,pay_rate_snapshot rate,
      greatest(0,round(extract(epoch FROM (date_trunc('milliseconds',check_out_at)-date_trunc('milliseconds',check_in_at)))/60)::integer
        -greatest(0,coalesce(break_minutes,0))) minutes
    FROM public.staff_attendances WHERE id=ANY(p_ids)
  ), grouped AS (
    SELECT basis,rate,sum(minutes)::integer minutes,count(DISTINCT work_date)::integer days
    FROM work GROUP BY basis,rate
  ), items AS (
    SELECT basis,rate,minutes,days,
      CASE WHEN basis='hourly' THEN round(minutes::numeric*rate/60)::integer ELSE days*rate END amount
    FROM grouped
  ) SELECT jsonb_build_object(
    'amount',coalesce(sum(amount),0),
    'items',coalesce(jsonb_agg(jsonb_build_object('payBasis',basis,'payRate',rate,
      'workedMinutes',minutes,'workedDays',days,'amount',amount) ORDER BY basis COLLATE "C",rate),'[]'::jsonb)
  ) FROM items;
$function$;

-- 조각 2 가 더한 것. 조각 3(직원 단가 이력·월 급여)이 이미 배포됐으면 private.paid_minutes·minimum_wage_reference 를 쓰므로 지우지 않는다.
DROP FUNCTION IF EXISTS public.gig_pay_preview(uuid, uuid[]);
-- DROP FUNCTION IF EXISTS private.minimum_wage_open_contract_end();
-- DROP FUNCTION IF EXISTS private.minimum_wage_reference(timestamptz, timestamptz);
-- DROP FUNCTION IF EXISTS private.paid_minutes(timestamptz, timestamptz, integer);
-- DROP FUNCTION IF EXISTS private.elapsed_minutes(timestamptz, timestamptz);
-- DROP TABLE IF EXISTS private.minimum_wage_rates;   -- 1판 함수는 이 표를 읽지 않는다. 남겨 두어도 된다

NOTIFY pgrst, 'reload schema';
COMMIT;
