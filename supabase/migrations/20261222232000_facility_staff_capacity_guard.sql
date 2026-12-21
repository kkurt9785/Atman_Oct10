-- 잇닿 CON-FLEX-01 갈래 C (12/21 사용자 결정 2): 관리 인원(정원) 동시성 가드.
-- 앱의 '읽고 쓰기' 정원 검사(lib/billing-gates.ts getStaffCapacity → insert/update)는 두 요청이 동시에 오면
-- 마지막 1자리를 둘 다 써서 6/5명이 될 수 있었다(서버 여러 대·신규 등록과 만료 갱신이 겹칠 때 포함).
-- 이 트리거는 facility_staff 행이 '관리 인원 집계'에 새로 들어올 때(신규 등록, 끝난 계약의 '만료→진행 중' 갱신,
-- ended → active 되돌리기) 사업장 단위 pg_advisory_xact_lock 을 잡고 정원을 다시 센다. 잠금은 트랜잭션이 끝날 때 풀리므로
-- 뒤 요청은 앞 요청이 커밋한 행까지 보고 센다(READ COMMITTED: 트리거 안 SELECT 마다 새 스냅샷).
-- 집계 기준은 getStaffCapacity 와 같다: status <> 'ended' AND (contract_end IS NULL OR contract_end >= 오늘(KST)).
-- 요금제 기준도 getFacilityPlan 과 같다: 현재 구독(active·past_due·pending, 체험 끝나지 않은 것) → 없으면 free.
-- 시연 사업장(facilities.is_demo)은 08:30 재시드를 위해 검사하지 않는다. 요금제를 하나도 못 찾으면 막지 않는다(앱이 먼저 막는다).
-- 이미 집계에 든 행의 수정(이름·시급·종료일을 미래로 더 늘리기 등)은 막지 않는다 — 이미 정원을 넘은 사업장도 기존 직원은 그대로 쓴다.

CREATE OR REPLACE FUNCTION public.facility_staff_capacity_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_new_counts boolean;
  v_old_counted boolean;
  v_limit integer;
  v_plan_name text;
  v_used integer;
BEGIN
  v_new_counts := NEW.status IS DISTINCT FROM 'ended' AND (NEW.contract_end IS NULL OR NEW.contract_end >= v_today);
  IF NOT v_new_counts THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_old_counted := OLD.facility_id = NEW.facility_id
      AND OLD.status IS DISTINCT FROM 'ended' AND (OLD.contract_end IS NULL OR OLD.contract_end >= v_today);
    IF v_old_counted THEN
      RETURN NEW;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.facilities f WHERE f.id = NEW.facility_id AND f.is_demo) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('itdot.facility_staff_capacity:' || NEW.facility_id::text, 0));

  SELECT sp.included_attendance_slots, sp.name INTO v_limit, v_plan_name
  FROM public.facility_subscriptions fs
  JOIN public.service_plans sp ON sp.code = fs.plan_code
  WHERE fs.facility_id = NEW.facility_id
    AND fs.status IN ('active', 'past_due', 'pending')
    AND (fs.trial_ends_at IS NULL OR fs.trial_ends_at >= v_today)
  ORDER BY fs.updated_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    SELECT sp.included_attendance_slots, sp.name INTO v_limit, v_plan_name
    FROM public.service_plans sp
    WHERE sp.code = 'free' AND sp.is_active
    LIMIT 1;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;
  END IF;
  v_limit := COALESCE(v_limit, 0);

  SELECT count(*) INTO v_used
  FROM public.facility_staff s
  WHERE s.facility_id = NEW.facility_id
    AND s.id IS DISTINCT FROM NEW.id
    AND s.status <> 'ended'
    AND (s.contract_end IS NULL OR s.contract_end >= v_today);

  IF v_used >= v_limit THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = format('관리 인원 %s명이 다 찼어요(%s 요금제). 끝난 계약을 정리하거나 이용 현황에서 문의해 주세요.', v_limit, COALESCE(v_plan_name, '현재'));
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.facility_staff_capacity_guard() FROM PUBLIC;

-- 다른 BEFORE 트리거(상태·종료일을 고치는 것)가 먼저 돌도록 이름을 zz_ 로 둔다(같은 시점 트리거는 이름순).
DROP TRIGGER IF EXISTS zz_facility_staff_capacity_guard ON public.facility_staff;
CREATE TRIGGER zz_facility_staff_capacity_guard
  BEFORE INSERT OR UPDATE OF status, contract_end, facility_id ON public.facility_staff
  FOR EACH ROW EXECUTE FUNCTION public.facility_staff_capacity_guard();
