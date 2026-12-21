-- 근무자 개인 화면은 로그인한 근무자 본인 행만 센다(2026-12-21, 2판 01 · BE-PERF 1절 · 승-04 반려 사유).
--
-- 지금: 근무자 앱의 '받을 돈'·지급 현황이 wage_payment_instructions 를 본인 조건 없이 RLS 에만 기대 읽었다.
--       RLS 는 "본인 행 또는 급여를 볼 수 있는 사업장의 행"을 허용하므로, 사업장 관리자를 겸하는 근무자에게는
--       그 사업장의 남의 지급이 개인 합계에 섞였다. 최근 50건만 받아 더해 51건째부터 예정액이 빠졌고,
--       본인 조건이 없어 지급지시 10만 건에서 홈 조회가 전 표를 훑었다(30.7초).
-- 바뀐 뒤: 본인(current_worker_id) 행만, 기간 상한 없이 상태별로 서버에서 더한다. RLS 는 그대로 둔다(SECURITY INVOKER — 이중 보호).
--          어떤 상태를 '지급 예정'·'지급 완료'로 볼지는 화면이 정한다(지금 화면 기준 그대로: 예정 = draft·approved·exported).
--
-- 여러 번 돌려도 결과가 같다: CREATE OR REPLACE · IF NOT EXISTS · REVOKE/GRANT 만 쓴다.

-- 1) 상태별 본인 지급 합계·건수·예정일(오늘 이전 가장 이른 날 / 오늘 이후 가장 이른 날)
CREATE OR REPLACE FUNCTION public.get_my_wage_payment_status_totals(p_today date DEFAULT NULL)
RETURNS TABLE (
  status text,
  payment_count integer,
  net_total bigint,
  overdue_due date,
  next_due date
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH day AS (
    SELECT COALESCE(p_today, (now() AT TIME ZONE 'Asia/Seoul')::date) AS today
  )
  SELECT
    w.status::text,
    count(*)::integer,
    COALESCE(sum(w.net_amount), 0)::bigint,
    min(w.due_date) FILTER (WHERE w.due_date < day.today),
    min(w.due_date) FILTER (WHERE w.due_date >= day.today)
  FROM public.wage_payment_instructions AS w
  CROSS JOIN day
  -- 본인 조건을 RLS 와 별도로 명시한다 — 관리자 겸직자의 사업장 행이 개인 합계에 들어가지 않는다.
  -- (SELECT ...) 로 감싸 한 번만 계산하고 idx_wpi_worker_created(worker_id, created_at) 를 탄다.
  WHERE w.worker_id = (SELECT public.current_worker_id())
  GROUP BY w.status;
$$;

COMMENT ON FUNCTION public.get_my_wage_payment_status_totals(date) IS
  '근무자 앱: 로그인한 근무자 본인의 지급지시를 상태별로 합산(기간 상한 없음). SECURITY INVOKER 라 RLS 도 그대로 적용된다.';

REVOKE ALL ON FUNCTION public.get_my_wage_payment_status_totals(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_wage_payment_status_totals(date) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_wage_payment_status_totals(date) TO authenticated;

-- 2) 근무자 화면의 직장 연결 조회(facility_staff.worker_id = 본인)와 RLS 보조식(worker_id = current_worker_id())용 인덱스.
--    기존 인덱스는 facility_id 가 앞이라 본인 조건으로는 표 전체를 훑었다(직장 연결 1만 행에서 2.9ms → 0.06ms, BE-PERF index-test2).
CREATE INDEX IF NOT EXISTS idx_facility_staff_worker
  ON public.facility_staff (worker_id)
  WHERE worker_id IS NOT NULL;
