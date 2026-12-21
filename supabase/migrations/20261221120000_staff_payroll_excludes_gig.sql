-- 2026-12-21 패치 12 (QA A-04 · 승-01): 직원 월 급여 승인에서 단기(gig) 근무자를 뺀다.
-- 단기 근무자(facility_staff.worker_kind='gig')는 근무별 단가로 '단기 근무 지급'(gig_payouts)에서만 정산한다.
-- 지금은 transition_staff_wage_payment('approve')가 worker_kind 를 보지 않아, 같은 근태가 기본 단가(facility_staff.pay_rate)로
-- 직원 월 급여에도 승인될 수 있다(근무별 단가를 잃고 두 지급 화면에 다른 금액).
-- 바꾼 뒤: 단기 근무자의 '승인'을 막는다. 이미 승인된 월 급여 행의 이체·지급 완료 표시(mark_exported·mark_paid)는 그대로 된다.
-- 이미 저장된 단기 근무자의 승인 전 임시 행(draft)은 맨 아래에서 'cancelled' 로 정리한다(기록은 audit_logs).
-- 함수 본문은 운영에서 여러 번 고쳐졌으므로(hospital_qa_1105 · staff_bank_optional) 파일을 다시 쓰지 않고,
-- 운영 본문의 '직원을 찾을 수 없어요' 검사 바로 뒤에 한 덩어리를 끼운다. 여러 번 돌려도 같은 결과(이미 있으면 건너뜀).
DO $exclude_gig$
DECLARE
  r record; v_def text; v_new text; v_found boolean := false;
  v_anchor constant text := $a$IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;$a$;
  v_guard constant text := $g$
  -- 단기(gig) 근무자는 직원 월 급여로 승인하지 않는다 — 단기 근무 지급에서만 정산(2026-12-21 A-04)
  IF p_action='approve' AND v_staff.worker_kind='gig' THEN
    RAISE EXCEPTION '단기 근무자는 직원 월 급여가 아니라 단기 근무 지급에서 정산해요.';
  END IF;$g$;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'transition_staff_wage_payment'
  LOOP
    v_found := true;
    v_def := pg_get_functiondef(r.oid);
    IF position('v_staff.worker_kind=''gig''' IN v_def) > 0 THEN
      RAISE NOTICE 'transition_staff_wage_payment: 단기 근무자 승인 막기가 이미 있음 — 건너뜀';
      CONTINUE;
    END IF;
    IF position(v_anchor IN v_def) = 0 THEN
      -- 돈 검사라 조용히 넘어가지 않는다: 본문이 예상과 다르면 마이그레이션을 멈춘다
      RAISE EXCEPTION 'transition_staff_wage_payment: 끼울 자리(직원을 찾을 수 없어요 검사)를 찾지 못했어요(본문이 예상과 다름)';
    END IF;
    v_new := replace(v_def, v_anchor, v_anchor || v_guard);
    EXECUTE v_new;
    RAISE NOTICE 'transition_staff_wage_payment: 단기 근무자 승인 막기 추가';
  END LOOP;
  IF NOT v_found THEN RAISE NOTICE 'transition_staff_wage_payment 없음 — 건너뜀'; END IF;
END $exclude_gig$;

-- 이미 저장된 단기(gig) 근무자의 직원 월 급여 임시 행(draft)을 정리한다(검증 반려 12-v1·v2).
-- 위 막기로 이 행은 승인할 수 없고 급여 화면에서도 빠지는데, 홈 '지급 대기'와 사업장 종료(close_my_facility)의
-- 지급 대기 검사는 모든 달의 draft 를 센다 — 단기 지급을 끝내도 사업장을 닫지 못한다. 그래서 draft 만 'cancelled' 로 바꾸고
-- 바꾼 행마다 audit_logs 에 이전 금액을 남긴다. 승인·이체·완료된 행, 일반 직원 행, 단기 근무 지급(gig_payouts)은 건드리지 않는다.
-- 실제로 안 받은 단기 근태는 종료 검사의 '지급 확인이 안 된 단기 근무'가 그대로 막는다. 다시 돌리면 draft 가 없어 바뀌는 것이 없다.
WITH cancelled AS (
  UPDATE public.staff_wage_payments p
  SET status = 'cancelled', updated_at = now()
  FROM public.facility_staff fs
  WHERE fs.id = p.staff_id AND fs.facility_id = p.facility_id
    AND fs.worker_kind = 'gig' AND p.status = 'draft'
  RETURNING p.id, p.facility_id, p.staff_id, p.period_month, p.gross_amount, p.net_amount
)
INSERT INTO public.audit_logs(actor_type, actor_id, action, entity_type, entity_id, before_data, after_data)
SELECT 'system', NULL, 'staff_wage_payment.cancel_gig_draft', 'staff_wage_payment', c.id,
       jsonb_build_object('status', 'draft', 'gross_amount', c.gross_amount, 'net_amount', c.net_amount),
       jsonb_build_object('status', 'cancelled', 'facility_id', c.facility_id, 'staff_id', c.staff_id,
                          'period_month', c.period_month, 'reason', '단기 근무자는 단기 근무 지급에서 정산(2026-12-21 A-04)')
FROM cancelled c;
