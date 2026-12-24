-- 공휴일 유급 임금 DB 시험(20261224020000, 2026-12-24). 도우미는 연차수당 독립 시험(leavepay_dbtest.sql)과 같음. 로컬 사본에서만, 한 트랜잭션 ROLLBACK.
-- 시험 시각: 오늘(KST)이 2026-12-02~2026-12-31 이어야 11월 승인(STALE 절)이 된다.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE lpx(no serial PRIMARY KEY, case_id text NOT NULL, grade text NOT NULL, ok boolean, expected text, actual text, diff text, detail text);

-- ── 0. 자리 이름(구현 함수 이름이 바뀌면 여기만 고친다) ─────────────────────────────────────
--   휴가 등록(관리자, 승인 상태로)      : public.create_approved_staff_leave_v2
--   휴가 결정(대기 → 승인)             : public.decide_staff_leave_request
--   휴가 분 계산                       : public.calculate_staff_leave_minutes
--   부여(일수 / 분)                    : public.set_staff_leave_grant / public.set_staff_leave_grant_minutes
--   월 급여(휴가 포함)                  : private.staff_month_pay  (칸: gross, work_gross, leave_amount, leave_minutes, leave_lines[], leave_warnings[], legacy_leave_minutes, calc_token)
--   월 급여 승인                       : public.transition_staff_wage_payment(..., 'approve', token, auto_close, final, reason)
--   단가 변경                          : public.set_staff_pay_rate
CREATE FUNCTION pg_temp.fid() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'f0000000-0000-4000-8000-0000000000f1'::uuid $$;
CREATE FUNCTION pg_temp.owner() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true) $$;
SELECT pg_temp.owner();

CREATE FUNCTION pg_temp.rec(p_case text, p_grade text, p_ok boolean, p_exp text, p_act text, p_diff text DEFAULT NULL, p_detail text DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO lpx(case_id, grade, ok, expected, actual, diff, detail)
  VALUES (p_case, p_grade, CASE WHEN p_grade = '정보' THEN NULL ELSE coalesce(p_ok, false) END, p_exp, p_act, p_diff, left(p_detail, 600)) $$;
-- 숫자 비교(원·분): 차이 = 실제 − 기대
CREATE FUNCTION pg_temp.eq(p_case text, p_grade text, p_exp numeric, p_act numeric, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.rec(p_case, p_grade, p_act IS NOT DISTINCT FROM p_exp, p_exp::text, coalesce(p_act::text, 'NULL'),
    CASE WHEN p_act IS NULL OR p_exp IS NULL OR p_act = p_exp THEN NULL ELSE rtrim(to_char(p_act - p_exp, 'FMS999,999,990.99'), '.') END,
    CASE WHEN p_act IS NOT DISTINCT FROM p_exp THEN NULL ELSE p_detail END) $$;
CREATE FUNCTION pg_temp.rejects(p_case text, p_grade text, p_sql text, p_contains text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.rec(p_case, p_grade, position(p_contains IN SQLERRM) > 0, '거절: ' || p_contains, '거절: ' || SQLERRM);
    RETURN;
  END;
  PERFORM pg_temp.rec(p_case, p_grade, false, '거절: ' || p_contains, '통과(거절 안 됨)');
END $$;
CREATE FUNCTION pg_temp.err(p_case text) RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;

-- 직원: 트리거 끄고 직원·첫 단가 줄을 넣는다(다른 돈 시험과 같은 씨앗). 계약 시간·요일·요일별 시간. 2026·2027 잔여 넉넉히.
CREATE FUNCTION pg_temp.staff(p_rate integer, p_basis text DEFAULT 'hourly', p_start time DEFAULT '09:00', p_end time DEFAULT '18:00',
  p_break integer DEFAULT 60, p_days smallint[] DEFAULT '{1,2,3,4,5}', p_wh jsonb DEFAULT '{}', p_grant boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO public.facility_staff(id, facility_id, name, role, status, worker_kind, engagement_type, pay_basis, pay_rate, contract_start,
    created_at, default_start_time, default_end_time, default_break_minutes, work_weekdays, weekday_hours)
  VALUES (v, pg_temp.fid(), '연차수당 DB시험', 'rn', 'active', 'staff', 'regular', p_basis, p_rate, '2026-01-01', '2026-01-01',
    p_start, p_end, p_break, p_days, p_wh);
  IF p_rate IS NOT NULL THEN
    INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, source) VALUES (pg_temp.fid(), v, p_basis, p_rate, true, 'migration');
  END IF;
  PERFORM set_config('session_replication_role', 'origin', true);
  IF p_grant THEN
    PERFORM public.set_staff_leave_grant_minutes(pg_temp.fid(), v, 2026, 100000);
    PERFORM public.set_staff_leave_grant_minutes(pg_temp.fid(), v, 2027, 100000);
  END IF;
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.lv(p_staff uuid, p_type text, p_start date, p_end date DEFAULT NULL, p_hourly integer DEFAULT NULL, p_period text DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  SELECT public.create_approved_staff_leave_v2(pg_temp.fid(), p_staff, p_type, p_start, coalesce(p_end, p_start), p_hourly, 'DB시험',
    coalesce(p_period, CASE WHEN p_type = 'half_day' THEN 'am' END)) $$;
-- RPC 를 거치지 않는 행(경합·옛 입구·화면이 막는 단위를 흉내). p_contract=false 면 옛 행(minutes_basis NULL).
CREATE FUNCTION pg_temp.raw(p_staff uuid, p_type text, p_start date, p_end date, p_minutes numeric, p_status text DEFAULT 'approved',
  p_contract boolean DEFAULT true) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  IF p_contract THEN
    INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status)
    VALUES (pg_temp.fid(), p_staff, p_type, p_start, p_end, p_minutes, p_status) RETURNING id INTO v;
  ELSE
    INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, minutes_basis)
    VALUES (pg_temp.fid(), p_staff, p_type, p_start, p_end, p_minutes, p_status, NULL) RETURNING id INTO v;
  END IF;
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.work(p_staff uuid, p_day date, p_minutes integer DEFAULT 480, p_at time DEFAULT '09:00') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status, check_in_at, check_out_at, break_minutes)
  SELECT s.facility_id, s.id, p_day, 'completed', (p_day + p_at) AT TIME ZONE 'Asia/Seoul',
         ((p_day + p_at) AT TIME ZONE 'Asia/Seoul') + make_interval(mins => p_minutes), 0
  FROM public.facility_staff s WHERE s.id = p_staff RETURNING id $$;
CREATE FUNCTION pg_temp.q(p_staff uuid, p_month date DEFAULT '2026-11-01') RETURNS jsonb LANGUAGE sql AS $$
  SELECT private.staff_month_pay(pg_temp.fid(), p_staff, p_month) $$;
CREATE FUNCTION pg_temp.amt(p jsonb, p_req uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT sum((l->>'amount')::numeric) FROM jsonb_array_elements(p->'leave_lines') l WHERE l->>'request_id' = p_req::text $$;
CREATE FUNCTION pg_temp.amt_day(p jsonb, p_day date) RETURNS numeric LANGUAGE sql AS $$
  SELECT sum((l->>'amount')::numeric) FROM jsonb_array_elements(p->'leave_lines') l WHERE (l->>'work_date')::date = p_day $$;
CREATE FUNCTION pg_temp.min_day(p jsonb, p_day date) RETURNS numeric LANGUAGE sql AS $$
  SELECT sum((l->>'minutes')::numeric) FROM jsonb_array_elements(p->'leave_lines') l WHERE (l->>'work_date')::date = p_day $$;
CREATE FUNCTION pg_temp.n(p jsonb, k text) RETURNS numeric LANGUAGE sql AS $$ SELECT (p->>k)::numeric $$;
CREATE FUNCTION pg_temp.rm(p_req uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT requested_minutes FROM public.staff_leave_requests WHERE id = p_req $$;
CREATE FUNCTION pg_temp.used(p_staff uuid, p_year integer DEFAULT 2026) RETURNS numeric LANGUAGE sql AS $$
  SELECT used_minutes FROM public.staff_leave_balances WHERE staff_id = p_staff AND leave_year = p_year $$;
CREATE FUNCTION pg_temp.granted(p_staff uuid, p_year integer) RETURNS numeric LANGUAGE sql AS $$
  SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p_staff AND leave_year = p_year $$;
CREATE FUNCTION pg_temp.warns(p jsonb, p_code text DEFAULT NULL) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM jsonb_array_elements(coalesce(p->'leave_warnings', '[]')) w WHERE p_code IS NULL OR w->>'code' = p_code $$;
CREATE FUNCTION pg_temp.codes(p jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(b->>'code' ORDER BY b->>'code'), '{}') FROM jsonb_array_elements(p->'blockers') b $$;
-- 합 맞음: 구간 합 + 휴가 금액 = 총액, 휴가 줄 합 = 휴가 금액
CREATE FUNCTION pg_temp.sums(p jsonb) RETURNS boolean LANGUAGE sql AS $$
  SELECT coalesce((SELECT sum((s->>'amount')::bigint) FROM jsonb_array_elements(p->'segments') s), 0) + coalesce((p->>'leave_amount')::bigint, 0)
           = (p->>'gross')::bigint
     AND coalesce((SELECT sum((l->>'amount')::bigint) FROM jsonb_array_elements(p->'leave_lines') l), 0) = coalesce((p->>'leave_amount')::bigint, 0) $$;
CREATE FUNCTION pg_temp.ver(p_staff uuid) RETURNS bigint LANGUAGE sql AS $$ SELECT pay_version FROM public.facility_staff WHERE id = p_staff $$;
-- 단가 변경: 오늘 이전은 RPC, 미래(2027-01-01 등)는 RPC 가 '그날이 되면 저장' 으로 막으므로 이력 줄을 직접 넣는다(그날 등록된 상태를 흉내).
CREATE FUNCTION pg_temp.rate(p_staff uuid, p_rate integer, p_from date, p_basis text DEFAULT 'hourly') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_from <= (now() AT TIME ZONE 'Asia/Seoul')::date THEN
    PERFORM public.set_staff_pay_rate(pg_temp.fid(), p_staff, p_basis, p_rate, p_from, pg_temp.ver(p_staff), 'DB시험 단가 변경', false, false, false, NULL);
  ELSE
    PERFORM set_config('session_replication_role', 'replica', true);
    INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source, reason)
    VALUES (pg_temp.fid(), p_staff, p_basis, p_rate, false, p_from, 'admin', 'DB시험 미래 단가');
    PERFORM set_config('session_replication_role', 'origin', true);
  END IF;
END $$;

-- 날짜 자리: 시험 안에서만 오늘·시작일을 바꾼다(ROLLBACK 으로 되돌아감).
CREATE FUNCTION pg_temp.today(p date) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  EXECUTE format('CREATE OR REPLACE FUNCTION private.kst_today() RETURNS date LANGUAGE sql STABLE SET search_path = '''' AS $x$ SELECT %L::date $x$', p); END $f$;
CREATE FUNCTION pg_temp.start(p date) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  EXECUTE format('CREATE OR REPLACE FUNCTION private.holiday_pay_start() RETURNS date LANGUAGE sql IMMUTABLE SET search_path = '''' AS $x$ SELECT %L::date $x$', p); END $f$;
CREATE FUNCTION pg_temp.five(p integer) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facilities SET employee_count = p WHERE id = pg_temp.fid();
  PERFORM set_config('session_replication_role', 'origin', true); END $f$;
CREATE FUNCTION pg_temp.st(p_staff uuid, p_status text, p_end date DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$ BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facility_staff SET status = p_status, contract_end = p_end WHERE id = p_staff;
  PERFORM set_config('session_replication_role', 'origin', true); END $f$;
CREATE FUNCTION pg_temp.hw(p jsonb) RETURNS text LANGUAGE sql AS $f$ SELECT string_agg(concat_ws(',', w->>'holiday_amount', w->>'premium_amount'), ';') FROM jsonb_array_elements(p->'holiday_work') w $f$;
CREATE FUNCTION pg_temp.hwarn(p jsonb) RETURNS text LANGUAGE sql AS $f$ SELECT string_agg(w->>'code', ',') FROM jsonb_array_elements(p->'holiday_warnings') w $f$;
CREATE FUNCTION pg_temp.tx(p_case text, p_exp text, p_act text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  SELECT pg_temp.rec(p_case, '확정', p_act IS NOT DISTINCT FROM p_exp, coalesce(p_exp, 'NULL'), coalesce(p_act, 'NULL'), NULL, p_detail) $f$;
-- 총액 = 근태 + 휴가 + 공휴일, 줄 합 = 각 금액
CREATE FUNCTION pg_temp.hsum(p jsonb) RETURNS boolean LANGUAGE sql AS $f$
  SELECT (p->>'work_gross')::bigint + (p->>'leave_amount')::bigint + (p->>'holiday_amount')::bigint = (p->>'gross')::bigint
    AND coalesce((SELECT sum((l->>'amount')::bigint) FROM jsonb_array_elements(p->'holiday_lines') l), 0) = (p->>'holiday_amount')::bigint
    AND coalesce((SELECT sum((l->>'amount')::bigint) FROM jsonb_array_elements(p->'leave_lines') l), 0) = (p->>'leave_amount')::bigint $f$;

-- ═════ 1. 쉰 공휴일(12/25 금) ═════
DO $$
DECLARE s uuid := pg_temp.staff(10320); d uuid := pg_temp.staff(120000, 'daily'); m uuid := pg_temp.staff(2500000, 'monthly');
  w3 uuid := pg_temp.staff(10320, 'hourly', '09:00', '18:00', 60, '{1,2,3}'); p4 uuid := pg_temp.staff(10320, 'hourly', '09:00', '13:00', 0);
  p3 uuid := pg_temp.staff(10320, 'hourly', '09:00', '12:00', 0, '{1,2,3,5}'); n12 uuid := pg_temp.staff(150000, 'daily', '09:00', '22:00', 60); q jsonb; x uuid;
BEGIN
  PERFORM pg_temp.today('2026-12-24');
  FOREACH x IN ARRAY ARRAY[s, d, m, w3, p4, p3, n12] LOOP PERFORM pg_temp.work(x, '2026-12-22', 240); END LOOP;
  q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.eq('H0 아직 오지 않은 공휴일은 0', '확정', 0, pg_temp.n(q, 'holiday_amount'), q->>'holiday_lines');
  PERFORM pg_temp.today('2026-12-31');
  q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.eq('H1 시급 8시간 쉼 82,560', '확정', 82560, pg_temp.n(q, 'holiday_amount'), q->>'holiday_lines');
  PERFORM pg_temp.eq('H1 총액 = 근무 41,280 + 공휴일', '확정', 123840, pg_temp.n(q, 'gross'));
  PERFORM pg_temp.eq('H1 근무 분은 그대로 240', '확정', 240, pg_temp.n(q, 'minutes'));
  PERFORM pg_temp.tx('H1 줄 이름', '성탄절', q->'holiday_lines'->0->>'name');
  PERFORM pg_temp.eq('H1 calc_version 3', '확정', 3, pg_temp.n(q, 'calc_version'));
  PERFORM pg_temp.rec('H1 합 맞음', '확정', pg_temp.hsum(q), 'true', pg_temp.hsum(q)::text);
  PERFORM pg_temp.eq('H1 근무자 카드에도 82,560', '확정', 82560, pg_temp.n(private.staff_month_pay_for_worker(q), 'holiday_amount'));
  PERFORM pg_temp.rec('H1 근무자 카드에 일한 공휴일 알림 칸 없음', '확정', NOT (private.staff_month_pay_for_worker(q) ? 'holiday_work'), '없음', '');
  PERFORM pg_temp.eq('H2 일급 120,000', '확정', 120000, pg_temp.n(pg_temp.q(d, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.eq('H2 12시간 교대 일급도 하루치', '확정', 150000, pg_temp.n(pg_temp.q(n12, '2026-12-01'), 'holiday_amount'));
  q := pg_temp.q(m, '2026-12-01');
  PERFORM pg_temp.eq('H3 월급은 그대로', '확정', 2500000, pg_temp.n(q, 'gross')); PERFORM pg_temp.eq('H3 월급 공휴일 0', '확정', 0, pg_temp.n(q, 'holiday_amount'));
  PERFORM pg_temp.eq('H4 근무요일 아닌 공휴일 0', '확정', 0, pg_temp.n(pg_temp.q(w3, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.eq('H5 하루 4시간 41,280', '확정', 41280, pg_temp.n(pg_temp.q(p4, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.eq('H6 주 12시간 0', '확정', 0, pg_temp.n(pg_temp.q(p3, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.st(s, 'active', '2026-12-24');
  PERFORM pg_temp.eq('H7 12/24 퇴사면 12/25 0', '확정', 0, pg_temp.n(pg_temp.q(s, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.st(s, 'ended', '2026-12-31');
  PERFORM pg_temp.eq('H7 12/31 퇴사는 82,560', '확정', 82560, pg_temp.n(pg_temp.q(s, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.st(s, 'ended'); PERFORM pg_temp.tx('H7 퇴사일 없는 퇴사자는 알림만', 'ended_no_date', pg_temp.hwarn(pg_temp.q(s, '2026-12-01')));
  PERFORM pg_temp.st(s, 'leave'); PERFORM pg_temp.tx('H7 휴직 중은 알림만', 'on_leave', pg_temp.hwarn(pg_temp.q(s, '2026-12-01')));
  PERFORM pg_temp.eq('H7 휴직 중 금액 0', '확정', 0, pg_temp.n(pg_temp.q(s, '2026-12-01'), 'holiday_amount'));
  x := pg_temp.staff(10320); q := pg_temp.q(x, '2026-12-01');
  PERFORM pg_temp.tx('H8 근무 기록 없는 달은 알림만', 'no_work_month', pg_temp.hwarn(q)); PERFORM pg_temp.eq('H8 금액 0', '확정', 0, pg_temp.n(q, 'holiday_amount'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('1절 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;

-- ═════ 2. 일한 공휴일 ═════
DO $$
DECLARE s uuid := pg_temp.staff(10320); l uuid := pg_temp.staff(10320); d uuid := pg_temp.staff(120000, 'daily'); m uuid := pg_temp.staff(2500000, 'monthly');
  w3 uuid := pg_temp.staff(10320, 'hourly', '09:00', '18:00', 60, '{1,2,3}'); o uuid := pg_temp.staff(10320); q jsonb;
BEGIN
  PERFORM pg_temp.today('2026-12-31');
  PERFORM pg_temp.work(s, '2026-12-25', 480); PERFORM pg_temp.work(l, '2026-12-25', 600); PERFORM pg_temp.work(d, '2026-12-25', 480);
  PERFORM pg_temp.work(m, '2026-12-25', 480); PERFORM pg_temp.work(w3, '2026-12-25', 480);
  q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.eq('W1 총액은 일한 분만 82,560', '확정', 82560, pg_temp.n(q, 'gross'), q->>'holiday_work');
  PERFORM pg_temp.tx('W1 알림 82,560 + 41,280', '82560,41280', pg_temp.hw(q));
  PERFORM pg_temp.tx('W2 10시간: 가산 4+2시간분 61,920', '82560,61920', pg_temp.hw(pg_temp.q(l, '2026-12-01')));
  PERFORM pg_temp.tx('W3 일급 120,000 + 60,000', '120000,60000', pg_temp.hw(pg_temp.q(d, '2026-12-01')));
  q := pg_temp.q(m, '2026-12-01');
  PERFORM pg_temp.rec('W4 월급은 금액 없이 알림', '확정', jsonb_array_length(q->'holiday_work') = 1 AND q->'holiday_work'->0->'holiday_amount' = 'null'::jsonb, '알림·null', q->>'holiday_work');
  PERFORM pg_temp.tx('W5 근무요일 아닌 공휴일 근무는 가산만', '0,41280', pg_temp.hw(pg_temp.q(w3, '2026-12-01')));
  PERFORM pg_temp.work(o, '2026-12-22', 480);
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status, check_in_at) VALUES (pg_temp.fid(), o, '2026-12-25', 'working', '2026-12-25 09:00+09');
  PERFORM pg_temp.eq('W6 퇴근 전 공휴일 근무는 쉰 것으로 안 셈', '확정', 0, pg_temp.n(pg_temp.q(o, '2026-12-01'), 'holiday_amount'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('2절 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;

-- ═════ 3. 휴가와 함께 ═════
DO $$
DECLARE s uuid := pg_temp.staff(10320); o uuid := pg_temp.staff(10320); k uuid := pg_temp.staff(10320); q jsonb;
BEGIN
  PERFORM pg_temp.today('2026-12-31');
  PERFORM pg_temp.lv(s, 'annual', '2026-12-24', '2026-12-28'); q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.eq('L1 연차 12/24~28: 휴가 2일 165,120', '확정', 165120, pg_temp.n(q, 'leave_amount'));
  PERFORM pg_temp.eq('L1 + 성탄절 82,560 = 247,680', '확정', 247680, pg_temp.n(q, 'gross'), q->>'holiday_lines');
  PERFORM pg_temp.rec('L1 합 맞음', '확정', pg_temp.hsum(q), 'true', pg_temp.hsum(q)::text);
  PERFORM pg_temp.raw(o, 'annual', '2026-12-25', '2026-12-25', 480); q := pg_temp.q(o, '2026-12-01');
  PERFORM pg_temp.eq('L2 옛 규칙으로 공휴일에 쓴 연차: 한 번만 82,560', '확정', 82560, pg_temp.n(q, 'gross'), q::text);
  PERFORM pg_temp.eq('L2 공휴일분 0', '확정', 0, pg_temp.n(q, 'holiday_amount'));
  PERFORM pg_temp.work(k, '2026-12-22', 480); PERFORM pg_temp.lv(k, 'sick', '2026-12-24', '2026-12-28'); q := pg_temp.q(k, '2026-12-01');
  PERFORM pg_temp.eq('L3 병가 기간 공휴일 0', '확정', 0, pg_temp.n(q, 'holiday_amount')); PERFORM pg_temp.tx('L3 알림', 'unpaid_leave', pg_temp.hwarn(q));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('3절 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;

-- ═════ 4. 5인 미만 · 노동절 · 제헌절 · 단가 바뀜 · 원 단위 ═════
DO $$
DECLARE s uuid := pg_temp.staff(10320); b uuid := pg_temp.staff(10700); r uuid := pg_temp.staff(10320); f uuid := pg_temp.staff(10333, 'hourly', '09:00', '15:35', 0); c0 integer; q jsonb;
BEGIN
  SELECT employee_count INTO c0 FROM public.facilities WHERE id = pg_temp.fid();
  PERFORM pg_temp.today('2027-07-31');
  PERFORM pg_temp.work(s, '2026-12-22', 480); PERFORM pg_temp.work(b, '2027-07-05', 480); PERFORM pg_temp.work(b, '2027-05-06', 480);
  PERFORM pg_temp.eq('S1 7/19 제헌절 대체(월) 85,600', '확정', 85600, pg_temp.n(pg_temp.q(b, '2027-07-01'), 'holiday_amount'));
  q := pg_temp.q(b, '2027-05-01');
  PERFORM pg_temp.eq('S2 2027년 5월: 5/3 대체·5/5·5/13 = 3일', '확정', 256800, pg_temp.n(q, 'holiday_amount'), q->>'holiday_lines');
  PERFORM pg_temp.five(3);
  PERFORM pg_temp.eq('S3 5인 미만 성탄절 0', '확정', 0, pg_temp.n(pg_temp.q(s, '2026-12-01'), 'holiday_amount'));
  PERFORM pg_temp.start('2026-01-01'); PERFORM pg_temp.work(s, '2026-05-06', 480); PERFORM pg_temp.work(r, '2026-05-01', 480);
  PERFORM pg_temp.eq('S4 5인 미만 노동절(2026-05-01 금) 82,560', '확정', 82560, pg_temp.n(pg_temp.q(s, '2026-05-01'), 'holiday_amount'));
  PERFORM pg_temp.tx('S5 5인 미만 노동절 근무: 유급분만, 가산 0', '82560,0', pg_temp.hw(pg_temp.q(r, '2026-05-01')));
  PERFORM pg_temp.rejects('S6 5인 미만 노동절 연차 거절', '확정', format($s$SELECT pg_temp.lv(%L, 'annual', '2026-05-01')$s$, s), '노동절');
  PERFORM pg_temp.five(c0); PERFORM pg_temp.start('2026-12-01');
  PERFORM pg_temp.eq('S7 시작 전(2026-05) 은 0', '확정', 0, pg_temp.n(pg_temp.q(s, '2026-05-01'), 'holiday_amount'));
  PERFORM pg_temp.rate(r, 10700, '2027-01-01'); PERFORM pg_temp.work(r, '2027-01-04', 480);
  PERFORM pg_temp.eq('S8 신정은 새 단가 85,600', '확정', 85600, pg_temp.n(pg_temp.q(r, '2027-01-01'), 'holiday_amount'));
  PERFORM pg_temp.work(f, '2026-12-22', 397); PERFORM pg_temp.lv(f, 'quarter_day', '2026-12-23'); q := pg_temp.q(f, '2026-12-01');
  PERFORM pg_temp.rec('S9 끝수: 합 맞음', '확정', pg_temp.hsum(q), 'true', pg_temp.hsum(q)::text, q::text);
  PERFORM pg_temp.eq('S9 총액 = round((397 + 98.75 + 395) × 10,333 ÷ 60)', '확정', round((397 + 98.75 + 395) * 10333 / 60), pg_temp.n(q, 'gross'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('4절 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;

-- ═════ 5. 확정(10월로) · v2 로 확정한 달 ═════
DO $$
DECLARE s uuid := pg_temp.staff(10320); v2 uuid := pg_temp.staff(10320); t0 text; t1 text; q jsonb;
BEGIN
  PERFORM pg_temp.start('2026-10-01'); PERFORM pg_temp.today('2026-10-04');
  PERFORM pg_temp.work(s, '2026-10-06', 480); PERFORM pg_temp.work(v2, '2026-10-06', 480);
  t0 := pg_temp.q(s, '2026-10-01')->>'calc_token';
  PERFORM pg_temp.today('2026-10-31');
  q := pg_temp.q(s, '2026-10-01'); t1 := q->>'calc_token';
  PERFORM pg_temp.eq('F1 10월 10/5·10/9 = 165,120', '확정', 165120, pg_temp.n(q, 'holiday_amount'));
  PERFORM pg_temp.rejects('F2 공휴일이 지나기 전 토큰은 거절', '확정',
    format($s$SELECT public.transition_staff_wage_payment(%L, %L, '2026-10-01', 'approve', %L, true, NULL, NULL)$s$, pg_temp.fid(), s, t0), '금액이 바뀌었어요');
  PERFORM public.transition_staff_wage_payment(pg_temp.fid(), s, '2026-10-01', 'approve', t1, true, NULL, NULL);
  q := pg_temp.q(s, '2026-10-01');
  PERFORM pg_temp.eq('F3 확정 저장액 247,680', '확정', 247680, pg_temp.n(q, 'gross')); PERFORM pg_temp.eq('F3 확정 공휴일 그대로', '확정', 165120, pg_temp.n(q, 'holiday_amount'));
  PERFORM pg_temp.rec('F3 확정 뒤 차액 없음', '확정', q->'after_freeze_diff' = 'null'::jsonb, 'null', q->>'after_freeze_diff');
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO public.staff_wage_payments(facility_id, staff_id, period_month, pay_basis, pay_rate, worked_minutes, worked_days, gross_amount, net_amount, status, approved_at, calc_version, calc_detail)
  VALUES (pg_temp.fid(), v2, '2026-10-01', 'hourly', 10320, 480, 1, 82560, 82560, 'approved', now(), 2,
    (SELECT (c - 'holiday_minutes' - 'holiday_amount' - 'holiday_lines') || jsonb_build_object('gross', 82560) FROM private.staff_month_calc(pg_temp.fid(), v2, '2026-10-01') c));
  PERFORM set_config('session_replication_role', 'origin', true);
  q := pg_temp.q(v2, '2026-10-01');
  PERFORM pg_temp.eq('F4 v2 확정 달 저장액 그대로', '확정', 82560, pg_temp.n(q, 'gross')); PERFORM pg_temp.eq('F4 공휴일 0', '확정', 0, pg_temp.n(q, 'holiday_amount'));
  PERFORM pg_temp.rec('F4 확정 뒤 차액으로 안 보임', '확정', q->'after_freeze_diff' = 'null'::jsonb, 'null', q->>'after_freeze_diff');
  PERFORM pg_temp.eq('F4 따로 알림 165,120', '확정', 165120, pg_temp.n(q, 'holiday_not_in_frozen'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('5절 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;

-- ═════ 6. 독립 검증에서 나온 경우(2026-12-24) ═════
DO $$
DECLARE g uuid := pg_temp.staff(10320); z uuid := pg_temp.staff(120000, 'daily'); e uuid := pg_temp.staff(10320); m uuid := pg_temp.staff(2500000, 'monthly');
  w uuid := pg_temp.staff(120000, 'daily', '09:00', '18:00', 60, '{1,2,3}'); c uuid := pg_temp.staff(10320); x uuid := pg_temp.staff(10320); q jsonb; t text;
BEGIN
  PERFORM pg_temp.start('2026-12-01'); PERFORM pg_temp.today('2026-12-31');
  FOREACH c IN ARRAY ARRAY[g, z, e, c, x] LOOP PERFORM pg_temp.work(c, '2026-12-22', 480); END LOOP;
  PERFORM pg_temp.raw(g, 'annual', '2026-12-24', '2026-12-28', 1440, 'approved', false); q := pg_temp.q(g, '2026-12-01');
  PERFORM pg_temp.eq('V1 옛 연차가 덮은 공휴일은 또 넣지 않음', '확정', 0, pg_temp.n(q, 'holiday_amount')); PERFORM pg_temp.tx('V1 알림', 'legacy_leave', pg_temp.hwarn(q));
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status, check_in_at, check_out_at, break_minutes)
  VALUES (pg_temp.fid(), z, '2026-12-25', 'completed', '2026-12-25 09:00+09', '2026-12-25 09:30+09', 60),
         (pg_temp.fid(), e, '2026-12-25', 'late', '2026-12-25 09:30+09', '2026-12-25 18:00+09', 60);
  q := pg_temp.q(z, '2026-12-01');
  PERFORM pg_temp.eq('V3 일급 인정 0분 공휴일 출근: 240,000(하루치 한 번)', '확정', 240000, pg_temp.n(q, 'gross')); PERFORM pg_temp.tx('V3 일한 공휴일 알림', '120000,0', pg_temp.hw(q));
  q := pg_temp.q(e, '2026-12-01');
  PERFORM pg_temp.eq('V3 확정 안 된 출근 기록이면 자동 0', '확정', 0, pg_temp.n(q, 'holiday_amount')); PERFORM pg_temp.tx('V3 알림', 'unconfirmed_attendance', pg_temp.hwarn(q));
  PERFORM pg_temp.lv(m, 'sick', '2026-12-24', '2026-12-28');
  PERFORM pg_temp.tx('V4 월급 직원 병가: 공휴일 알림 없음', NULL, pg_temp.hwarn(pg_temp.q(m, '2026-12-01')));
  PERFORM pg_temp.work(w, '2026-12-25', 480);
  PERFORM pg_temp.tx('V5 일급, 근무요일 아닌 공휴일 근무: 가산만 60,000', '0,60000', pg_temp.hw(pg_temp.q(w, '2026-12-01')));
  -- 근무시간 이력: 트리거로 남은 줄의 시각을 공휴일 뒤로 옮겨 1월 변경을 흉내 낸다.
  UPDATE public.facility_staff SET updated_at = now(), name = '이름만 바꿈' WHERE id = x;
  PERFORM pg_temp.eq('V2 근무시간과 무관한 수정은 이력 0', '확정', 0, (SELECT count(*) FROM private.staff_schedule_history WHERE staff_id = x));
  UPDATE public.facility_staff SET default_end_time = '13:00', default_break_minutes = 0 WHERE id = x;
  PERFORM pg_temp.eq('V2 근무시간 변경은 이력 1', '확정', 1, (SELECT count(*) FROM private.staff_schedule_history WHERE staff_id = x));
  q := pg_temp.q(x, '2026-12-01');
  PERFORM pg_temp.eq('V2 공휴일 전에 바꿨으면 새 시간 41,280', '확정', 41280, pg_temp.n(q, 'holiday_amount')); PERFORM pg_temp.tx('V2 그때는 알림 없음', NULL, pg_temp.hwarn(q));
  UPDATE private.staff_schedule_history SET changed_at = '2027-01-05 10:00+09' WHERE staff_id = x;
  q := pg_temp.q(x, '2026-12-01');
  PERFORM pg_temp.eq('V2 공휴일 뒤에 바꿨으면 그날 기준 82,560', '확정', 82560, pg_temp.n(q, 'holiday_amount')); PERFORM pg_temp.tx('V2 확인 알림', 'staff_changed', pg_temp.hwarn(q));
  UPDATE public.facility_staff SET work_weekdays = '{1,2}' WHERE id = x;
  UPDATE private.staff_schedule_history SET changed_at = '2027-01-06 10:00+09' WHERE staff_id = x AND default_end_time = '13:00';
  PERFORM pg_temp.eq('V2 뒤에 금요일을 빼고 주 15시간 미만이 돼도 82,560', '확정', 82560, pg_temp.n(pg_temp.q(x, '2026-12-01'), 'holiday_amount'));
  c := pg_temp.staff(10320, 'hourly', '09:00', '18:00', 60, '{1,2,3,4}'); PERFORM pg_temp.work(c, '2026-12-22', 480);
  UPDATE public.facility_staff SET work_weekdays = '{1,2,3,4,5}' WHERE id = c; UPDATE private.staff_schedule_history SET changed_at = '2026-12-28 10:00+09' WHERE staff_id = c;
  q := pg_temp.q(c, '2026-12-01');
  PERFORM pg_temp.eq('V8 금요일을 뒤늦게 넣은 직원: 자동 0', '확정', 0, pg_temp.n(q, 'holiday_amount')); PERFORM pg_temp.tx('V8 알림', 'staff_changed_unpaid', pg_temp.hwarn(q));
  c := pg_temp.staff(10320); PERFORM pg_temp.work(c, '2026-12-22', 480); PERFORM pg_temp.raw(c, 'half_day', '2026-12-25', '2026-12-25', 240, 'approved', false);
  PERFORM pg_temp.eq('V6 옛 반차가 덮은 공휴일은 남은 4시간 41,280', '확정', 41280, pg_temp.n(pg_temp.q(c, '2026-12-01'), 'holiday_amount'));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('6절 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;
-- 확정 뒤 근무시간·인원이 바뀌어도 거짓 차액 없음 (10월은 5절에서 마감)
DO $$
DECLARE s uuid; q jsonb; c0 integer;
BEGIN
  PERFORM pg_temp.start('2026-10-01'); PERFORM pg_temp.today('2026-10-31');
  SELECT staff_id INTO s FROM public.staff_wage_payments WHERE facility_id = pg_temp.fid() AND period_month = '2026-10-01' AND calc_version = 3 AND gross_amount = 247680 LIMIT 1;
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facility_staff SET default_end_time = '13:00', default_break_minutes = 0 WHERE id = s;
  PERFORM set_config('session_replication_role', 'origin', true);
  q := pg_temp.q(s, '2026-10-01');
  PERFORM pg_temp.rec('V2 확정 뒤 4시간으로 바꿔도 차액 없음', '확정', s IS NOT NULL AND q->'after_freeze_diff' = 'null'::jsonb, 'null', q->>'after_freeze_diff');
  SELECT employee_count INTO c0 FROM public.facilities WHERE id = pg_temp.fid(); PERFORM pg_temp.five(3); q := pg_temp.q(s, '2026-10-01');
  PERFORM pg_temp.rec('V2 확정 뒤 5인 미만이 돼도 차액 없음', '확정', q->'after_freeze_diff' = 'null'::jsonb, 'null', q->>'after_freeze_diff'); PERFORM pg_temp.five(c0);
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE private.staff_pay_rates SET pay_rate = 11320 WHERE staff_id = s;
  PERFORM set_config('session_replication_role', 'origin', true);
  q := pg_temp.q(s, '2026-10-01');
  PERFORM pg_temp.eq('V7 확정 뒤 단가 1,000원 정정: 근무 8 + 공휴일 16시간 = 24,000', '확정', 24000, (q->'after_freeze_diff'->>'amount')::numeric, q->>'after_freeze_diff');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.rec('6절 확정 실행', '확정', false, '오류 없음', SQLSTATE || ' ' || SQLERRM);
END $$;

-- ── 출력 ──────────────────────────────────────────────────────────────────────────────
SELECT lpad(no::text, 3) || ' | ' || case_id || ' | ' || grade || ' | ' ||
       CASE WHEN ok IS NULL THEN 'INFO' WHEN ok THEN 'PASS' ELSE 'FAIL' END || ' | ' || coalesce(expected, '') || ' | ' || coalesce(actual, '') ||
       ' | ' || coalesce(diff, '') || ' | ' || coalesce(detail, '') AS line
FROM lpx ORDER BY no;
SELECT 'SUMMARY 확정 pass=' || count(*) FILTER (WHERE grade = '확정' AND ok) || ' fail=' || count(*) FILTER (WHERE grade = '확정' AND NOT ok)
    || ' · 함정 pass=' || count(*) FILTER (WHERE grade = '함정' AND ok) || ' fail=' || count(*) FILTER (WHERE grade = '함정' AND NOT ok)
    || ' · 정보 ' || count(*) FILTER (WHERE grade = '정보') AS line FROM lpx;
ROLLBACK;
