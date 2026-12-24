-- 연차수당(20261223050000_staff_leave_pay.sql) 시험 — 모든 마이그레이션을 올린 DB 사본에서 한 트랜잭션으로 돌리고 되돌린다.
-- 기대값: 결정 카드 예시 + 교차 검산(XCHECK.md 1장, GPT·Gemini 0건 차이) 그대로.
-- 결과: 행마다 (case_id, result, detail). 마지막 줄 'SUMMARY pass=… fail=…'. 실패가 있으면 마지막 문장이 예외를 낸다.
-- 시험 시각: 오늘(KST)이 2026-12-02~2026-12-31 일 때의 값(11월 승인 가능). 사업장·관리자는 staff_pay_transaction.sql 과 같은 QA 씨앗.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE lp_result(no serial PRIMARY KEY, case_id text NOT NULL, ok boolean NOT NULL, detail text);
CREATE FUNCTION pg_temp.ok(p_case text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO lp_result(case_id, ok, detail) VALUES (p_case, coalesce(p_ok, false), p_detail);
$$;
CREATE FUNCTION pg_temp.rejects(p_case text, p_sql text, p_contains text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.ok(p_case, position(p_contains IN SQLERRM) > 0, SQLSTATE || ' ' || SQLERRM);
    RETURN;
  END;
  PERFORM pg_temp.ok(p_case, false, 'no error (expected "' || p_contains || '")');
END $$;
CREATE FUNCTION pg_temp.fid() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'f0000000-0000-4000-8000-0000000000f1'::uuid $$;
CREATE FUNCTION pg_temp.owner() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
$$;
SELECT pg_temp.owner();
-- 직원 하나: 트리거를 끄고 직원 행·기준 단가 줄을 넣고, 계약 시간(시작·끝·휴게·요일·요일별 시간)을 정한다. 2026·2027 잔여는 넉넉히 준다.
CREATE FUNCTION pg_temp.staff(p_rate integer, p_basis text DEFAULT 'hourly', p_start time DEFAULT '09:00', p_end time DEFAULT '18:00',
  p_break integer DEFAULT 60, p_days smallint[] DEFAULT '{1,2,3,4,5}', p_wh jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO public.facility_staff(id, facility_id, name, role, status, worker_kind, engagement_type, pay_basis, pay_rate, contract_start,
    created_at, default_start_time, default_end_time, default_break_minutes, work_weekdays, weekday_hours)
  VALUES (v, pg_temp.fid(), '연차수당 시험', 'rn', 'active', 'staff', 'regular', p_basis, p_rate, '2026-01-01', '2026-01-01',
    p_start, p_end, p_break, p_days, p_wh);
  IF p_rate IS NOT NULL THEN
    INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, source) VALUES (pg_temp.fid(), v, p_basis, p_rate, true, 'migration');
  END IF;
  PERFORM set_config('session_replication_role', 'origin', true);
  PERFORM public.set_staff_leave_grant_minutes(pg_temp.fid(), v, 2026, 100000);
  PERFORM public.set_staff_leave_grant_minutes(pg_temp.fid(), v, 2027, 100000);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.leave(p_staff uuid, p_type text, p_start date, p_end date DEFAULT NULL, p_hourly integer DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  SELECT public.create_approved_staff_leave_v2(pg_temp.fid(), p_staff, p_type, p_start, coalesce(p_end, p_start), p_hourly, '시험',
    CASE WHEN p_type = 'half_day' THEN 'am' END) $$;
CREATE FUNCTION pg_temp.work(p_staff uuid, p_day date, p_minutes integer DEFAULT 480) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status, check_in_at, check_out_at, break_minutes)
  SELECT s.facility_id, s.id, p_day, 'completed', (p_day + time '09:00') AT TIME ZONE 'Asia/Seoul',
         ((p_day + time '09:00') AT TIME ZONE 'Asia/Seoul') + make_interval(mins => p_minutes), 0
  FROM public.facility_staff s WHERE s.id = p_staff RETURNING id;
$$;
CREATE FUNCTION pg_temp.q(p_staff uuid, p_month date DEFAULT '2026-11-01') RETURNS jsonb LANGUAGE sql AS $$
  SELECT private.staff_month_pay(s.facility_id, s.id, p_month) FROM public.facility_staff s WHERE s.id = p_staff $$;
CREATE FUNCTION pg_temp.amt(p jsonb, p_req uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT sum((l->>'amount')::bigint)::bigint FROM jsonb_array_elements(p->'leave_lines') l WHERE l->>'request_id' = p_req::text $$;
CREATE FUNCTION pg_temp.req_min(p_req uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT requested_minutes FROM public.staff_leave_requests WHERE id = p_req $$;
CREATE FUNCTION pg_temp.used(p_staff uuid, p_year integer DEFAULT 2026) RETURNS numeric LANGUAGE sql AS $$
  SELECT used_minutes FROM public.staff_leave_balances WHERE staff_id = p_staff AND leave_year = p_year $$;
CREATE FUNCTION pg_temp.codes(p jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(b->>'code' ORDER BY b->>'code'), '{}') FROM jsonb_array_elements(p->'blockers') b $$;
-- 화면과 같은 검사: 구간 합 + 휴가 금액 = 총액
CREATE FUNCTION pg_temp.sums(p jsonb) RETURNS boolean LANGUAGE sql AS $$
  SELECT coalesce((SELECT sum((s->>'amount')::bigint) FROM jsonb_array_elements(p->'segments') s), 0)
       + coalesce((p->>'leave_amount')::bigint, 0) = (p->>'gross')::bigint
     AND coalesce((SELECT sum((l->>'amount')::bigint) FROM jsonb_array_elements(p->'leave_lines') l), 0) = coalesce((p->>'leave_amount')::bigint, 0) $$;
CREATE FUNCTION pg_temp.approve(p_staff uuid, p_month date DEFAULT '2026-11-01', p_token text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.transition_staff_wage_payment(pg_temp.fid(), p_staff, p_month, 'approve',
    coalesce(p_token, pg_temp.q(p_staff, p_month)->>'calc_token'), true, NULL, NULL) $$;

-- ── H1 시급 10,320 · 09–18 휴게 60(480분) ──────────────────────────────────────────────
DO $h1$
DECLARE s uuid := pg_temp.staff(10320); a uuid; h uuid; qd uuid; t uuid; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-02'); h := pg_temp.leave(s, 'half_day', '2026-11-03');
  qd := pg_temp.leave(s, 'quarter_day', '2026-11-04'); t := pg_temp.leave(s, 'hourly', '2026-11-05', NULL, 180);
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('H1 분 480·240·120·180', pg_temp.req_min(a) = 480 AND pg_temp.req_min(h) = 240 AND pg_temp.req_min(qd) = 120 AND pg_temp.req_min(t) = 180);
  PERFORM pg_temp.ok('H1 잔여 차감 1,020분(같은 분)', pg_temp.used(s) = 1020, pg_temp.used(s)::text);
  PERFORM pg_temp.ok('H1 연차 82,560 / 반차 41,280 / 반반차 20,640 / 시간차 3h 30,960',
    pg_temp.amt(q, a) = 82560 AND pg_temp.amt(q, h) = 41280 AND pg_temp.amt(q, qd) = 20640 AND pg_temp.amt(q, t) = 30960, q->>'leave_lines');
  PERFORM pg_temp.ok('H1 총액 175,440 = 휴가 금액·근태 0·유급 1,020분·calc_version 3',
    (q->>'gross')::int = 175440 AND (q->>'leave_amount')::int = 175440 AND (q->>'work_gross')::int = 0
    AND (q->>'leave_minutes')::numeric = 1020 AND (q->>'calc_version')::int = 3 AND pg_temp.sums(q), q::text);
  PERFORM pg_temp.ok('H1 분은 글자로도 정수 그대로("240", "480" — "240.00" 아님)',
    (SELECT requested_minutes::text FROM public.staff_leave_requests WHERE id = h) = '240'
    AND (SELECT requested_minutes::text FROM public.staff_leave_requests WHERE id = a) = '480'
    AND (SELECT used_minutes::text FROM public.staff_leave_balances WHERE staff_id = s AND leave_year = 2026) = '1020');
  PERFORM pg_temp.ok('H1 leave_days 기록(날짜·분·기준 분)', (SELECT leave_days FROM public.staff_leave_requests WHERE id = h)
    = '[{"d":"2026-11-03","m":240,"b":480}]'::jsonb AND (SELECT minutes_basis FROM public.staff_leave_requests WHERE id = h) = 'contract',
    (SELECT leave_days::text FROM public.staff_leave_requests WHERE id = h));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('H1', false, SQLSTATE || ' ' || SQLERRM);
END $h1$;

-- ── H2 시급 10,320 · 13–17 휴게 0(240분, 주 20시간) ───────────────────────────────────
DO $h2$
DECLARE s uuid := pg_temp.staff(10320, 'hourly', '13:00', '17:00', 0); a uuid; h uuid; qd uuid; t uuid; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-02'); h := pg_temp.leave(s, 'half_day', '2026-11-03');
  qd := pg_temp.leave(s, 'quarter_day', '2026-11-04'); t := pg_temp.leave(s, 'hourly', '2026-11-05', NULL, 180);
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('H2 분 240·120·60·180 · 잔여 600', pg_temp.req_min(a) = 240 AND pg_temp.req_min(h) = 120 AND pg_temp.req_min(qd) = 60
    AND pg_temp.req_min(t) = 180 AND pg_temp.used(s) = 600);
  PERFORM pg_temp.ok('H2 연차 41,280 / 반차 20,640 / 반반차 10,320 / 시간차 3h 30,960',
    pg_temp.amt(q, a) = 41280 AND pg_temp.amt(q, h) = 20640 AND pg_temp.amt(q, qd) = 10320 AND pg_temp.amt(q, t) = 30960 AND pg_temp.sums(q), q->>'leave_lines');
  PERFORM pg_temp.rejects('H2 시간차 5h 신청 거절(그날 4시간까지)', format($s$SELECT pg_temp.leave(%L, 'hourly', '2026-11-06', NULL, 300)$s$, s), '그날 근무시간(4시간)까지');
  PERFORM pg_temp.rejects('H2 근무요일 아닌 날 거절', format($s$SELECT pg_temp.leave(%L, 'annual', '2026-11-07')$s$, s), '근무요일이 아니에요');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('H2', false, SQLSTATE || ' ' || SQLERRM);
END $h2$;

-- ── H4 12시간 교대 08–21 휴게 60(계약 720 → 상한 480) · N1 야간 22–07 휴게 60 ────────────────
DO $h4$
DECLARE s uuid := pg_temp.staff(10320, 'hourly', '08:00', '21:00', 60); n uuid := pg_temp.staff(10320, 'hourly', '22:00', '07:00', 60);
  a uuid; b uuid; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-02'); b := pg_temp.leave(n, 'annual', '2026-11-02');
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('H4 연차 1일 480분(상한)·82,560', pg_temp.req_min(a) = 480 AND pg_temp.amt(q, a) = 82560, q->>'leave_lines');
  q := pg_temp.q(n);
  PERFORM pg_temp.ok('N1 야간(자정 넘김) 연차 480분·82,560', pg_temp.req_min(b) = 480 AND pg_temp.amt(q, b) = 82560, q->>'leave_lines');
  -- 하루 상한 자리: 15~17세 420분으로 바꾸면 휴가 기준 분도 420(트랜잭션 안에서만 바꿔 봄)
  CREATE OR REPLACE FUNCTION private.staff_daily_cap_minutes(p_staff_id uuid) RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $f$ SELECT 420 $f$;
  PERFORM pg_temp.ok('상한 함수 420 이면 12시간 교대 하루 420분', public.calculate_staff_leave_minutes(s, 'annual', '2026-11-09', '2026-11-09') = 420);
  CREATE OR REPLACE FUNCTION private.staff_daily_cap_minutes(p_staff_id uuid) RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $f$ SELECT 480 $f$;
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('H4·N1', false, SQLSTATE || ' ' || SQLERRM);
END $h4$;

-- ── H5·H6·H7 2027 시급 10,700 ──────────────────────────────────────────────────────────
DO $h5$
DECLARE s uuid := pg_temp.staff(10700); a uuid; h uuid; qd uuid; t uuid; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2027-01-04'); h := pg_temp.leave(s, 'half_day', '2027-01-05');
  qd := pg_temp.leave(s, 'quarter_day', '2027-01-06');
  -- 시간차 1시간 30분: 화면은 1시간 단위만 받으므로 행을 직접 넣어 계산만 본다(분당 단가를 먼저 반올림하면 16,020)
  INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status)
  VALUES (pg_temp.fid(), s, 'hourly', '2027-01-07', '2027-01-07', 90, 'approved') RETURNING id INTO t;
  q := pg_temp.q(s, '2027-01-01');
  PERFORM pg_temp.ok('H5 연차 85,600 / 반차 42,800 / 반반차 21,400 / 시간차 1h30 16,050',
    pg_temp.amt(q, a) = 85600 AND pg_temp.amt(q, h) = 42800 AND pg_temp.amt(q, qd) = 21400 AND pg_temp.amt(q, t) = 16050
    AND (q->>'gross')::int = 165850 AND pg_temp.sums(q), q->>'leave_lines');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('H5', false, SQLSTATE || ' ' || SQLERRM);
END $h5$;

DO $h6$
DECLARE s uuid := pg_temp.staff(10700, 'hourly', '09:00', '16:00', 30); s4 uuid := pg_temp.staff(10700, 'hourly', '09:00', '16:00', 30);
  s1 uuid := pg_temp.staff(10700, 'hourly', '09:00', '16:00', 30); s7 uuid := pg_temp.staff(10700, 'hourly', '13:00', '17:00', 0);
  a uuid; h uuid; qd uuid; a7 uuid; h7 uuid; q jsonb; d date;
BEGIN
  a := pg_temp.leave(s, 'annual', '2027-01-04'); h := pg_temp.leave(s, 'half_day', '2027-01-05');
  q := pg_temp.q(s, '2027-01-01');
  PERFORM pg_temp.ok('H6 390분 날 연차 69,550 / 반차 195분 34,775', pg_temp.req_min(a) = 390 AND pg_temp.req_min(h) = 195
    AND pg_temp.amt(q, a) = 69550 AND pg_temp.amt(q, h) = 34775, q->>'leave_lines');
  qd := pg_temp.leave(s1, 'quarter_day', '2027-01-04');
  q := pg_temp.q(s1, '2027-01-01');
  PERFORM pg_temp.ok('H6 반반차 97.5분(소수 분 그대로, 글자 "97.5") · 17,388(17,387.5) · 잔여 97.5', pg_temp.req_min(qd) = 97.5 AND pg_temp.req_min(qd)::text = '97.5' AND pg_temp.used(s1, 2027) = 97.5
    AND (q->>'gross')::int = 17388 AND pg_temp.amt(q, qd) = 17388, q::text);
  FOREACH d IN ARRAY ARRAY['2027-01-04','2027-01-05','2027-01-06','2027-01-07']::date[] LOOP PERFORM pg_temp.leave(s4, 'quarter_day', d); END LOOP;
  q := pg_temp.q(s4, '2027-01-01');
  PERFORM pg_temp.ok('H6 불변식 반반차 4번 = 390분·69,550(건별 반올림 69,552 아님)·잔여 390',
    (q->>'leave_minutes')::numeric = 390 AND (q->>'gross')::int = 69550 AND pg_temp.used(s4, 2027) = 390 AND pg_temp.sums(q), q::text);
  a7 := pg_temp.leave(s7, 'annual', '2027-01-04'); h7 := pg_temp.leave(s7, 'half_day', '2027-01-05');
  q := pg_temp.q(s7, '2027-01-01');
  PERFORM pg_temp.ok('H7 4시간 날 연차 42,800 / 반차 21,400', pg_temp.amt(q, a7) = 42800 AND pg_temp.amt(q, h7) = 21400, q->>'leave_lines');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('H6·H7', false, SQLSTATE || ' ' || SQLERRM);
END $h6$;

-- ── D 일급 120,000 ────────────────────────────────────────────────────────────────────
DO $d1$
DECLARE s uuid := pg_temp.staff(120000, 'daily'); a uuid; h uuid; qd uuid; t3 uuid; t1 uuid; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-02'); h := pg_temp.leave(s, 'half_day', '2026-11-03');
  qd := pg_temp.leave(s, 'quarter_day', '2026-11-04'); t3 := pg_temp.leave(s, 'hourly', '2026-11-05', NULL, 180);
  t1 := pg_temp.leave(s, 'hourly', '2026-11-06', NULL, 60);
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('D1 8시간 날 연차 120,000 / 반차 60,000 / 반반차 30,000 / 시간차 3h 45,000 / 1h 15,000',
    pg_temp.amt(q, a) = 120000 AND pg_temp.amt(q, h) = 60000 AND pg_temp.amt(q, qd) = 30000 AND pg_temp.amt(q, t3) = 45000
    AND pg_temp.amt(q, t1) = 15000 AND (q->>'gross')::int = 270000 AND pg_temp.sums(q), q->>'leave_lines');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('D1', false, SQLSTATE || ' ' || SQLERRM);
END $d1$;

DO $d2$
DECLARE s uuid := pg_temp.staff(120000, 'daily', '09:00', '17:00', 0, '{1,2,3,4,5,6}', '{"6":{"start":"09:00","end":"13:00"}}');
  a uuid; h uuid; t2 uuid; t3 uuid; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-07'); h := pg_temp.leave(s, 'half_day', '2026-11-14');
  t2 := pg_temp.leave(s, 'hourly', '2026-11-21', NULL, 120); t3 := pg_temp.leave(s, 'hourly', '2026-11-28', NULL, 180);
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('D2 토요일 4시간 날 연차 120,000 / 반차 60,000 / 시간차 2h 60,000 / 3h 90,000 · 분 240·120·120·180',
    pg_temp.amt(q, a) = 120000 AND pg_temp.amt(q, h) = 60000 AND pg_temp.amt(q, t2) = 60000 AND pg_temp.amt(q, t3) = 90000
    AND pg_temp.req_min(a) = 240 AND pg_temp.req_min(h) = 120, q->>'leave_lines');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('D2', false, SQLSTATE || ' ' || SQLERRM);
END $d2$;

DO $d3$
DECLARE s uuid := pg_temp.staff(120000, 'daily', '09:00', '17:00', 60); s7 uuid := pg_temp.staff(120000, 'daily', '09:00', '17:00', 60);
  s4 uuid := pg_temp.staff(120000, 'daily', '08:00', '21:00', 60);
  t uuid; qd uuid; a uuid; t4 uuid; q jsonb; d date;
BEGIN
  t := pg_temp.leave(s, 'hourly', '2026-11-02', NULL, 60); qd := pg_temp.leave(s, 'quarter_day', '2026-11-03');
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('D3 7시간 날 시간차 1h 17,143(17,142.857) / 반반차 105분 30,000',
    pg_temp.amt(q, t) = 17143 AND pg_temp.amt(q, qd) = 30000 AND pg_temp.req_min(qd) = 105 AND (q->>'gross')::int = 47143, q->>'leave_lines');
  FOREACH d IN ARRAY ARRAY['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06','2026-11-09','2026-11-10']::date[] LOOP
    PERFORM pg_temp.leave(s7, 'hourly', d, NULL, 60);
  END LOOP;
  q := pg_temp.q(s7);
  PERFORM pg_temp.ok('D3 불변식 시간차 1h × 7 = 120,000(17,143×7=120,001 아님)', (q->>'gross')::int = 120000 AND pg_temp.sums(q), q::text);
  a := pg_temp.leave(s4, 'annual', '2026-11-02'); t4 := pg_temp.leave(s4, 'hourly', '2026-11-03', NULL, 60);
  q := pg_temp.q(s4);
  PERFORM pg_temp.ok('D4 12시간 교대 일급 연차 120,000(분모 min(계약,480), 80,000 아님) / 시간차 1h 15,000',
    pg_temp.amt(q, a) = 120000 AND pg_temp.amt(q, t4) = 15000, q->>'leave_lines');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('D3·D4', false, SQLSTATE || ' ' || SQLERRM);
END $d3$;

-- ── M1 월 경계(KST 날짜별 귀속) · R1 단가 바뀐 날 ─────────────────────────────────────────
DO $m1$
DECLARE s uuid := pg_temp.staff(10320); r uuid := pg_temp.staff(10320); a uuid; b uuid; q11 jsonb; q12 jsonb; q jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-30', '2026-12-02');
  q11 := pg_temp.q(s); q12 := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.ok('M1 11/30~12/02 분 1,440·잔여 1,440 · 11월 82,560 · 12월 165,120',
    pg_temp.req_min(a) = 1440 AND pg_temp.used(s) = 1440 AND (q11->>'leave_amount')::int = 82560 AND (q12->>'leave_amount')::int = 165120
    AND (q11->>'leave_minutes')::numeric = 480 AND (q12->>'leave_minutes')::numeric = 960, q11->>'leave_lines' || ' / ' || (q12->>'leave_lines'));
  PERFORM public.set_staff_pay_rate(pg_temp.fid(), r, 'hourly', 11000, '2026-12-15',
    (SELECT pay_version FROM public.facility_staff WHERE id = r), '연차수당 시험 단가 변경', false, false, false, NULL);
  b := pg_temp.leave(r, 'annual', '2026-12-14', '2026-12-16');
  q := pg_temp.q(r, '2026-12-01');
  PERFORM pg_temp.ok('R1 12/14 @10,320 82,560 + 12/15·16 @11,000 176,000 = 258,560(날짜마다 그날 단가)',
    (q->>'leave_amount')::int = 258560 AND (SELECT sum((l->>'amount')::int) FROM jsonb_array_elements(q->'leave_lines') l WHERE l->>'work_date' = '2026-12-14') = 82560
    AND pg_temp.sums(q), q->>'leave_lines');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('M1·R1', false, SQLSTATE || ' ' || SQLERRM);
END $m1$;

-- ── 월급·무급(3A)·옛 행·단가 없음 ─────────────────────────────────────────────────────────
DO $misc$
DECLARE m uuid := pg_temp.staff(3000000, 'monthly'); u uuid := pg_temp.staff(10320); n uuid := pg_temp.staff(NULL, 'hourly');
  o uuid := pg_temp.staff(10320); a uuid; q jsonb; used0 numeric;
BEGIN
  a := pg_temp.leave(m, 'annual', '2026-11-02');
  q := pg_temp.q(m);
  PERFORM pg_temp.ok('월급 직원 연차: 총액 3,000,000 그대로·휴가 금액 0·유급 480분·월급에 포함 표시',
    (q->>'gross')::int = 3000000 AND (q->>'leave_amount')::int = 0 AND (q->>'leave_minutes')::numeric = 480
    AND q->'leave_lines'->0->>'note' = 'monthly_included' AND pg_temp.sums(q), q::text);
  used0 := pg_temp.used(u);
  PERFORM pg_temp.leave(u, 'sick', '2026-11-02'); PERFORM pg_temp.leave(u, 'other', '2026-11-03', '2026-11-04');
  PERFORM pg_temp.work(u, '2026-11-05');
  q := pg_temp.q(u);
  PERFORM pg_temp.ok('3A 병가·기타 무급: 0원·무급 1,440분·잔여 그대로·근태 82,560만',
    (q->>'gross')::int = 82560 AND (q->>'leave_amount')::int = 0 AND (q->>'unpaid_leave_minutes')::numeric = 1440
    AND (q->>'leave_minutes')::numeric = 0 AND pg_temp.used(u) = used0
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'leave_lines') l WHERE (l->>'paid')::boolean OR (l->>'amount')::int <> 0), q::text);
  -- 단가 이력이 없는 직원: 0원이 아니라 '급여 기준 설정 필요'
  PERFORM pg_temp.leave(n, 'annual', '2026-11-02');
  q := pg_temp.q(n);
  PERFORM pg_temp.ok('단가 없음 → 0원 아님: config_required·gross NULL·휴가 금액 NULL', q->'gross' = 'null'::jsonb AND q->'leave_amount' = 'null'::jsonb
    AND 'config_required' = ANY (pg_temp.codes(q)), q::text);
  -- 옛 행(이 마이그레이션 전 기록: minutes_basis NULL, 480 고정) — 새 산식 소급 금지
  INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, minutes_basis)
  VALUES (pg_temp.fid(), o, 'annual', '2026-11-02', '2026-11-02', 480, 'approved', NULL);
  q := pg_temp.q(o);
  PERFORM pg_temp.ok('옛 행: 금액 0·옛 휴가 480분 따로 표시·leave_days 없음', (q->>'gross')::int = 0 AND (q->>'leave_amount')::int = 0
    AND (q->>'legacy_leave_minutes')::numeric = 480 AND q->'leave_lines'->0->>'note' = 'legacy_row', q::text);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('월급·무급·옛 행', false, SQLSTATE || ' ' || SQLERRM);
END $misc$;

-- ── 중복 지급 막기(근무와 겹침) ───────────────────────────────────────────────────────────
DO $overlap$
DECLARE s uuid := pg_temp.staff(10320); d uuid := pg_temp.staff(120000, 'daily'); q jsonb;
BEGIN
  PERFORM pg_temp.leave(s, 'annual', '2026-11-02'); PERFORM pg_temp.work(s, '2026-11-02', 480);
  PERFORM pg_temp.leave(s, 'hourly', '2026-11-03', NULL, 180); PERFORM pg_temp.work(s, '2026-11-03', 480);
  PERFORM pg_temp.leave(s, 'hourly', '2026-11-04', NULL, 180); PERFORM pg_temp.work(s, '2026-11-04', 300);
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('겹침: 종일 휴가일 근무 480 → 휴가 0 / 시간차 3h+근무 480 → 0 / 시간차 3h+근무 300 → 180분 30,960 · 경고 2건',
    (q->>'leave_amount')::int = 30960 AND (q->>'work_gross')::int = 216720 AND (q->>'gross')::int = 247680
    AND jsonb_array_length(q->'leave_warnings') = 2
    AND (SELECT bool_and(w->>'code' = 'leave_overlap') FROM jsonb_array_elements(q->'leave_warnings') w) AND pg_temp.sums(q), q::text);
  PERFORM pg_temp.leave(d, 'annual', '2026-11-02'); PERFORM pg_temp.work(d, '2026-11-02', 480);
  PERFORM pg_temp.leave(d, 'half_day', '2026-11-03'); PERFORM pg_temp.work(d, '2026-11-03', 240);
  q := pg_temp.q(d);
  PERFORM pg_temp.ok('일급 겹침: 근태 일급만(240,000)·휴가 0·종일 겹침만 경고 1건',
    (q->>'gross')::int = 240000 AND (q->>'leave_amount')::int = 0 AND jsonb_array_length(q->'leave_warnings') = 1
    AND (SELECT bool_and(l->>'note' = 'daily_attendance_same_day') FROM jsonb_array_elements(q->'leave_lines') l), q::text);
  -- 2027 단가를 아직 안 올린 시급 직원의 휴가만 있는 달: 금액은 그날 단가 그대로, 최저시급 미달 경고
  PERFORM pg_temp.leave(s, 'annual', '2027-01-04');
  q := pg_temp.q(s, '2027-01-01');
  PERFORM pg_temp.ok('2027 휴가만 있는 달 · 시급 10,320 < 10,700 → 82,560 + below_minimum 경고(최저 10,700)',
    (q->>'leave_amount')::int = 82560 AND q->'leave_warnings'->0->>'code' = 'below_minimum'
    AND (q->'leave_warnings'->0->>'minimum_reference')::int = 10700, q->>'leave_warnings');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('겹침', false, SQLSTATE || ' ' || SQLERRM);
END $overlap$;

-- ── 공휴일 미차감(5인 이상) · 근무자 목록의 사업장 5인 여부 ─────────────────────────────
DO $holiday$
DECLARE s uuid := pg_temp.staff(10320); a uuid; q jsonb; cnt integer;
BEGIN
  SELECT employee_count INTO cnt FROM public.facilities WHERE id = pg_temp.fid();
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facilities SET employee_count = 10 WHERE id = pg_temp.fid();  -- is_5plus 는 생성 열(빈칸·5 이상 = true)
  PERFORM set_config('session_replication_role', 'origin', true);
  a := pg_temp.leave(s, 'annual', '2026-12-24', '2026-12-25');
  q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.ok('공휴일: 5인 이상 12/24~25 연차 → 성탄절 빼고 480분·82,560(2026-12-24 규칙)',
    pg_temp.req_min(a) = 480 AND (q->>'leave_amount')::int = 82560
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'leave_warnings') w WHERE w->>'code' = 'public_holiday'), q->>'leave_warnings');
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facilities SET employee_count = 3 WHERE id = pg_temp.fid();
  PERFORM set_config('session_replication_role', 'origin', true);
  s := pg_temp.staff(10320);
  a := pg_temp.leave(s, 'annual', '2026-12-24', '2026-12-25');
  q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.ok('공휴일: 5인 미만이면 성탄절도 차감 960분·165,120 · 경고 없음', pg_temp.req_min(a) = 960 AND (q->>'leave_amount')::int = 165120
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'leave_warnings') w WHERE w->>'code' = 'public_holiday'), q->>'leave_warnings');
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facilities SET employee_count = cnt WHERE id = pg_temp.fid();
  PERFORM set_config('session_replication_role', 'origin', true);
  PERFORM pg_temp.ok('공휴일 표: 2027-01-01 신정·2027-02-08 대체공휴일·평일 NULL', private.kr_public_holiday('2027-01-01') = '신정'
    AND private.kr_public_holiday('2027-02-08') = '대체공휴일' AND private.kr_public_holiday('2026-12-24') IS NULL);
  PERFORM pg_temp.ok('근무자 목록 my_staff_month_pay 에 facility_is_5plus 칸', position('facility_is_5plus' IN pg_get_functiondef('public.my_staff_month_pay(date)'::regprocedure)) > 0);
EXCEPTION WHEN OTHERS THEN PERFORM set_config('session_replication_role', 'origin', true); PERFORM pg_temp.ok('공휴일', false, SQLSTATE || ' ' || SQLERRM);
END $holiday$;

-- ── 검증 지적 고침(12/23 독립 검증 상1·중1~3) ────────────────────────────────────────────
DO $verify$
DECLARE p uuid := pg_temp.staff(10320, 'hourly', '13:00', '17:00', 0); lid uuid; q jsonb;
  h uuid := pg_temp.staff(10700, 'hourly', '09:00', '16:10', 0); dd uuid := pg_temp.staff(120005, 'daily', '09:00', '15:00', 0);
  m uuid := pg_temp.staff(3000000, 'monthly'); o uuid := pg_temp.staff(10320); d date;
BEGIN
  -- 상1: 반영 전에 들어온 대기 신청(옛 행: minutes_basis NULL, 480 고정)을 반영 뒤 승인 → 승인 시점 새 산식
  INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, minutes_basis)
  VALUES (pg_temp.fid(), p, 'annual', '2026-11-02', '2026-11-02', 480, 'pending', NULL) RETURNING id INTO lid;
  PERFORM public.decide_staff_leave_request(lid, 'approved');
  q := pg_temp.q(p);
  PERFORM pg_temp.ok('상1 옛 대기 신청을 반영 뒤 승인 → 4시간 직원 240분 차감·41,280원·새 기준 기록',
    pg_temp.req_min(lid) = 240 AND pg_temp.used(p) = 240 AND (q->>'leave_amount')::int = 41280
    AND (SELECT minutes_basis = 'contract' AND leave_days = '[{"d":"2026-11-02","m":240,"b":240}]'::jsonb FROM public.staff_leave_requests WHERE id = lid)
    AND (q->>'legacy_leave_minutes')::numeric = 0, q::text);
  -- 승인된 뒤 기록은 다시 고정(UPDATE 로 못 바꿈)
  UPDATE public.staff_leave_requests SET minutes_basis = NULL, leave_days = NULL WHERE id = lid;
  PERFORM pg_temp.ok('상1 승인 뒤 기록 고정', (SELECT minutes_basis = 'contract' FROM public.staff_leave_requests WHERE id = lid));
  -- 중1: .5 경계 1원 — 시급 10,700 · 430분 날 반반차 107.5분 × 3 = 57,512.5 → 57,513
  FOREACH d IN ARRAY ARRAY['2027-01-04','2027-01-05','2027-01-06']::date[] LOOP PERFORM pg_temp.leave(h, 'quarter_day', d); END LOOP;
  q := pg_temp.q(h, '2027-01-01');
  PERFORM pg_temp.ok('중1 시급 10,700 · 반반차 107.5분 × 3 = 57,513(57,512 아님)', (q->>'gross')::int = 57513 AND pg_temp.sums(q), q->>'leave_lines');
  -- 중1: 일급 120,005 · 360분 날 시간차 1h × 3 = 60,002.5 → 60,003
  FOREACH d IN ARRAY ARRAY['2026-11-02','2026-11-03','2026-11-04']::date[] LOOP PERFORM pg_temp.leave(dd, 'hourly', d, NULL, 60); END LOOP;
  q := pg_temp.q(dd);
  PERFORM pg_temp.ok('중1 일급 120,005 · 360분 날 시간차 1h × 3 = 60,003(60,002 아님)', (q->>'gross')::int = 60003 AND pg_temp.sums(q), q->>'leave_lines');
  -- 중2: 월급 직원의 옛 휴가는 '따로 지급' 대상이 아님(월급에 포함)
  INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, minutes_basis)
  VALUES (pg_temp.fid(), m, 'annual', '2026-11-02', '2026-11-02', 480, 'approved', NULL);
  q := pg_temp.q(m);
  PERFORM pg_temp.ok('중2 월급 직원 옛 휴가 → 옛 휴가 분 0·월급에 포함 480분·총액 3,000,000',
    (q->>'legacy_leave_minutes')::numeric = 0 AND (q->>'leave_minutes')::numeric = 480 AND (q->>'gross')::int = 3000000
    AND q->'leave_lines'->0->>'note' = 'monthly_included', q::text);
  -- 중3: 달을 넘는 옛 휴가 11/30(월)~12/01(화) 960분 → 11월 480·12월 480 안내
  INSERT INTO public.staff_leave_requests(facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, minutes_basis)
  VALUES (pg_temp.fid(), o, 'annual', '2026-11-30', '2026-12-01', 960, 'approved', NULL);
  PERFORM pg_temp.ok('중3 달을 넘는 옛 휴가 → 11월·12월 옛 휴가 분 각 480(금액 0)',
    (pg_temp.q(o)->>'legacy_leave_minutes')::numeric = 480 AND (pg_temp.q(o, '2026-12-01')->>'legacy_leave_minutes')::numeric = 480
    AND (pg_temp.q(o)->>'leave_amount')::int = 0 AND (pg_temp.q(o, '2026-12-01')->>'leave_amount')::int = 0);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('검증 지적 고침', false, SQLSTATE || ' ' || SQLERRM);
END $verify$;

-- ── 부여(별표2 비례·올림 함수) ───────────────────────────────────────────────────────────
DO $grant$
DECLARE f uuid := pg_temp.staff(10320); p3 uuid := pg_temp.staff(10320, 'hourly', '09:00', '18:00', 60, '{1,3,5}');
  p5 uuid := pg_temp.staff(10320, 'hourly', '13:00', '17:00', 0); g numeric;
BEGIN
  PERFORM public.set_staff_leave_grant(pg_temp.fid(), f, 2028, 15);
  PERFORM public.set_staff_leave_grant(pg_temp.fid(), p3, 2028, 15);
  PERFORM public.set_staff_leave_grant(pg_temp.fid(), p5, 2028, 15);
  PERFORM pg_temp.ok('부여 15일: 주 40h 7,200분 · 주 24h 4,320분(72h) · 주 20h 3,600분(60h)',
    (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = f AND leave_year = 2028) = 7200
    AND (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p3 AND leave_year = 2028) = 4320
    AND (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p5 AND leave_year = 2028) = 3600);
  PERFORM public.set_staff_leave_grant(pg_temp.fid(), p3, 2029, 1);
  PERFORM public.set_staff_leave_grant(pg_temp.fid(), p5, 2029, 1);
  PERFORM pg_temp.ok('월 개근 1일: 주 24h 4.8h → 300분(올림 켬) · 주 20h 240분',
    (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p3 AND leave_year = 2029) = 300
    AND (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p5 AND leave_year = 2029) = 240);
  CREATE OR REPLACE FUNCTION private.leave_grant_round_up_hours() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $f$ SELECT false $f$;
  PERFORM public.set_staff_leave_grant(pg_temp.fid(), p3, 2030, 1);
  PERFORM pg_temp.ok('올림 끔 → 288분', (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p3 AND leave_year = 2030) = 288);
  CREATE OR REPLACE FUNCTION private.leave_grant_round_up_hours() RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $f$ SELECT true $f$;
  g := public.set_staff_leave_grant_minutes(pg_temp.fid(), p3, 2031, 290);
  PERFORM pg_temp.ok('시간 부여 290분 → 300분 저장(같은 올림 함수)', g = 300
    AND (SELECT granted_minutes FROM public.staff_leave_balances WHERE staff_id = p3 AND leave_year = 2031) = 300);
  PERFORM pg_temp.rejects('시간 부여 음수 거절', format($s$SELECT public.set_staff_leave_grant_minutes(%L, %L, 2031, -1)$s$, pg_temp.fid(), p3), '부여시간을 확인');
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
  PERFORM pg_temp.rejects('시간 부여 권한 없는 계정 거절', format($s$SELECT public.set_staff_leave_grant_minutes(%L, %L, 2031, 60)$s$, pg_temp.fid(), p3), '권한');
  PERFORM pg_temp.owner();
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.owner(); PERFORM pg_temp.ok('부여', false, SQLSTATE || ' ' || SQLERRM);
END $grant$;

-- ── 기록 고정 · STALE · 승인 · 확정 뒤 · v1 확정 달 ─────────────────────────────────────────
DO $stale$
DECLARE s uuid := pg_temp.staff(10320); v uuid := pg_temp.staff(10320); a uuid; b uuid; tok text; q jsonb; r jsonb;
BEGIN
  a := pg_temp.leave(s, 'annual', '2026-11-02');
  -- 계약 시간이 나중에 바뀌어도 기록한 분으로 계산(잔여와 금액이 같은 기준)
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE public.facility_staff SET default_end_time = '13:00', default_break_minutes = 0 WHERE id = s;
  PERFORM set_config('session_replication_role', 'origin', true);
  UPDATE public.staff_leave_requests SET leave_days = '[]'::jsonb, minutes_basis = NULL WHERE id = a;
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('기록 고정: 계약 시간 변경·기록 칸 UPDATE 뒤에도 480분·82,560', (q->>'leave_amount')::int = 82560
    AND (SELECT minutes_basis = 'contract' AND jsonb_array_length(leave_days) = 1 FROM public.staff_leave_requests WHERE id = a), q::text);
  tok := q->>'calc_token';
  b := pg_temp.leave(s, 'half_day', '2026-11-03');
  PERFORM pg_temp.ok('휴가 승인되면 토큰이 바뀜', pg_temp.q(s)->>'calc_token' <> tok);
  PERFORM pg_temp.rejects('STALE: 화면 연 뒤 휴가가 바뀌면 승인 거절', format($s$SELECT pg_temp.approve(%L, '2026-11-01', %L)$s$, s, tok), '금액이 바뀌었어요');
  tok := pg_temp.q(s)->>'calc_token';
  UPDATE public.staff_leave_requests SET status = 'cancelled', updated_at = now() WHERE id = b;
  PERFORM pg_temp.ok('휴가 취소되면 토큰이 바뀜·금액 82,560 으로', pg_temp.q(s)->>'calc_token' <> tok AND (pg_temp.q(s)->>'leave_amount')::int = 82560);
  r := pg_temp.approve(s);
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('승인: 82,560 저장·calc_version 3·확정 화면 휴가 칸 그대로', (r->>'gross_amount')::int = 82560
    AND (SELECT gross_amount = 82560 AND calc_version = 3 AND (calc_detail->>'leave_amount')::int = 82560 FROM public.staff_wage_payments WHERE staff_id = s)
    AND q->>'state' = 'frozen' AND (q->>'leave_amount')::int = 82560 AND jsonb_array_length(q->'leave_lines') = 1 AND q->'after_freeze_diff' = 'null'::jsonb, q::text);
  PERFORM pg_temp.leave(s, 'quarter_day', '2026-11-05');
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('확정 뒤 휴가 추가: 저장액 그대로·확정 뒤 차액 10,320', (q->>'gross')::int = 82560
    AND (q->'after_freeze_diff'->>'amount')::int = 10320, q::text);
  -- v1 으로 확정한 달(휴가 금액 없던 판): 근태끼리 비교, 휴가 금액은 따로 알림
  PERFORM pg_temp.work(v, '2026-11-02'); PERFORM pg_temp.leave(v, 'annual', '2026-11-03');
  PERFORM set_config('app.wage_transition', 'rpc', true);
  INSERT INTO public.staff_wage_payments(facility_id, staff_id, period_month, pay_basis, pay_rate, worked_minutes, worked_days, gross_amount, net_amount,
    status, approved_at, calc_version, calc_detail)
  VALUES (pg_temp.fid(), v, '2026-11-01', 'hourly', 10320, 480, 1, 82560, 82560, 'approved', now(), 1, '{"gross":82560,"segments":[]}');
  PERFORM set_config('app.wage_transition', '', true);
  q := pg_temp.q(v);
  PERFORM pg_temp.ok('v1 확정 달: 확정 뒤 차액 없음·leave_not_in_frozen 82,560·휴가 칸 0', q->'after_freeze_diff' = 'null'::jsonb
    AND (q->>'leave_not_in_frozen')::int = 82560 AND (q->>'leave_amount')::int = 0, q::text);
  r := private.staff_month_pay_for_worker(q);
  PERFORM pg_temp.ok('근무자 카드: 휴가 칸 전달·요청 id 빼고', (r->>'leave_not_in_frozen')::int = 82560 AND r ? 'leave_lines' AND r ? 'unpaid_leave_minutes'
    AND NOT (private.staff_month_pay_for_worker(pg_temp.q(s))->'leave_lines'->0 ? 'request_id'), r::text);
EXCEPTION WHEN OTHERS THEN PERFORM set_config('session_replication_role', 'origin', true); PERFORM pg_temp.ok('STALE·승인', false, SQLSTATE || ' ' || SQLERRM);
END $stale$;

-- ── 권한 ──────────────────────────────────────────────────────────────────────────────
DO $perm$
BEGIN
  PERFORM pg_temp.ok('새 private 함수 anon·authenticated 실행 없음', NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname IN ('staff_daily_cap_minutes','leave_grant_round_up_hours','leave_grant_minutes_rounded',
      'staff_contract_minutes_on','staff_leave_day_base','leave_part_minutes','staff_weekly_contract_minutes','leave_grant_minutes_from_days',
      'set_staff_leave_grant_core','staff_leave_fill_days','kr_public_holiday','round_half_up_ratio')
      AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))));
  PERFORM pg_temp.ok('set_staff_leave_grant_minutes: anon 없음·authenticated 있음',
    NOT has_function_privilege('anon', 'public.set_staff_leave_grant_minutes(uuid,uuid,integer,integer)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.set_staff_leave_grant_minutes(uuid,uuid,integer,integer)', 'EXECUTE'));
  PERFORM pg_temp.ok('calculate_staff_leave_minutes: anon 없음·authenticated 있음(바꾸기 전과 같음)',
    NOT has_function_privilege('anon', 'public.calculate_staff_leave_minutes(uuid,text,date,date,integer)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.calculate_staff_leave_minutes(uuid,text,date,date,integer)', 'EXECUTE'));
END $perm$;

-- 결과
SELECT case_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, detail FROM lp_result ORDER BY no;
SELECT format('SUMMARY pass=%s fail=%s', count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) AS summary FROM lp_result;
DO $end$ BEGIN
  IF EXISTS (SELECT 1 FROM lp_result WHERE NOT ok) THEN RAISE EXCEPTION 'staff_leave_pay 시험 실패 %건', (SELECT count(*) FROM lp_result WHERE NOT ok); END IF;
END $end$;
ROLLBACK;
