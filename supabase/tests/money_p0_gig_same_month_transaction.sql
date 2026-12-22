-- 돈 P0 ①(2026-12-22) 시험 — 공고 단기 근무 지급은 그달에도 근무 한 건 단위로 승인·지급하고, 승인 뒤 금액은 그대로다.
-- 앱(payroll/actions.ts)이 '이전 달만 + 그달 근태 전체 자동 마감'을 뺀 근거를 DB 에서 확인한다. 마이그레이션 변경 없음.
-- 모든 마이그레이션을 올린 로컬 DB 사본에서 한 트랜잭션으로 돌리고 되돌린다. 결과: 행마다 (case_id, ok, detail), 끝 줄 SUMMARY.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE p0_result(no serial PRIMARY KEY, case_id text NOT NULL, ok boolean NOT NULL, detail text);
CREATE TEMP TABLE p0_ids(k text PRIMARY KEY, id uuid);
CREATE FUNCTION pg_temp.ok(p_case text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO p0_result(case_id, ok, detail) VALUES (p_case, coalesce(p_ok, false), p_detail);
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
CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM p0_ids WHERE k = p_k $$;
CREATE FUNCTION pg_temp.fid() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'f0000000-0000-4000-8000-0000000000f1'::uuid $$;
-- 근무: 오늘(KST) 20분 전 출근 · 10분 전 퇴근. 그달 = 오늘이 속한 달
CREATE FUNCTION pg_temp.month() RETURNS date LANGUAGE sql STABLE AS $$ SELECT date_trunc('month', ((now() - interval '20 minutes') AT TIME ZONE 'Asia/Seoul')::date)::date $$;

-- 고정 자료(트리거 끔): 로컬 1판 사본의 QA실제병원(시연 아님)과 승인된 근무자 한 명
SET LOCAL session_replication_role = replica;
INSERT INTO p0_ids SELECT 'worker', id FROM public.workers WHERE verification_status = 'approved' AND deleted_at IS NULL AND COALESCE(is_demo, false) = false ORDER BY id LIMIT 1;
INSERT INTO p0_ids VALUES ('shift', gen_random_uuid()), ('app', gen_random_uuid()), ('att', gen_random_uuid());
INSERT INTO public.shifts(id, facility_id, required_role, shift_date, start_time, end_time, hourly_wage, estimated_total_pay, description, status, audience)
VALUES (pg_temp.id('shift'), pg_temp.fid(), 'rn', ((now() - interval '20 minutes') AT TIME ZONE 'Asia/Seoul')::date,
  ((now() - interval '20 minutes') AT TIME ZONE 'Asia/Seoul')::time(0), ((now() - interval '10 minutes') AT TIME ZONE 'Asia/Seoul')::time(0),
  12000, 2000, 'p0 그달 단기 근무', 'completed', 'public');
INSERT INTO public.shift_applications(id, shift_id, worker_id, status) VALUES (pg_temp.id('app'), pg_temp.id('shift'), pg_temp.id('worker'), 'completed');
INSERT INTO public.shift_attendances(id, shift_id, worker_id, application_id, check_in_at, check_out_at, check_in_status, check_out_status)
VALUES (pg_temp.id('att'), pg_temp.id('shift'), pg_temp.id('worker'), pg_temp.id('app'), now() - interval '20 minutes', now() - interval '10 minutes', 'SUCCESS', 'SUCCESS');
SET LOCAL session_replication_role = origin;
-- 그달 근태 마감 행이 있으면 지운다(이 시험은 '마감 안 된 그달'을 본다)
DELETE FROM public.attendance_period_closures WHERE facility_id = pg_temp.fid() AND period_month = pg_temp.month();

-- 퇴근 처리와 같은 공용 계산으로 지급 지시(draft)를 만든다
SELECT pg_temp.ok('pre 근무자·지급 지시 생성', pg_temp.id('worker') IS NOT NULL AND public.recompute_shift_wage(pg_temp.id('att')) IS NOT NULL);
INSERT INTO p0_ids SELECT 'pay', id FROM public.wage_payment_instructions WHERE attendance_id = pg_temp.id('att');
SELECT pg_temp.ok('pre 지급 지시 draft', (SELECT status FROM public.wage_payment_instructions WHERE id = pg_temp.id('pay')) = 'draft');
CREATE TEMP TABLE p0_gross AS SELECT gross_amount, net_amount FROM public.wage_payment_instructions WHERE id = pg_temp.id('pay');

-- 관리자(소유자) a…0a 로 RPC 를 부른다
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000a', true);
SELECT pg_temp.ok('pre 관리자 권한 owner·super', public.facility_access_role(pg_temp.fid()) IN ('owner', 'super'), public.facility_access_role(pg_temp.fid()));

-- ① 그달 근무를 마감 없이 승인
SELECT pg_temp.ok('U1 그달 근무 승인 → approved', (public.update_wage_payment_status(pg_temp.id('pay'), 'approve', NULL, NULL)).status = 'approved');
SELECT pg_temp.ok('U2 승인해도 그달 근태(상시 직원 포함)는 마감되지 않는다',
  NOT EXISTS (SELECT 1 FROM public.attendance_period_closures WHERE facility_id = pg_temp.fid() AND period_month = pg_temp.month() AND status = 'closed'));
-- ② 승인 뒤 근태가 바뀌어 다시 계산돼도 승인 금액은 그대로
SET LOCAL session_replication_role = replica;
UPDATE public.shift_attendances SET check_out_at = now() - interval '15 minutes' WHERE id = pg_temp.id('att');
SET LOCAL session_replication_role = origin;
SELECT public.recompute_shift_wage(pg_temp.id('att'));
SELECT pg_temp.ok('U3 승인 뒤 재계산은 지급 지시 금액을 바꾸지 않는다',
  (SELECT w.gross_amount = g.gross_amount AND w.net_amount = g.net_amount AND w.status = 'approved' FROM public.wage_payment_instructions w, p0_gross g WHERE w.id = pg_temp.id('pay')),
  (SELECT format('gross %s→%s', g.gross_amount, w.gross_amount) FROM public.wage_payment_instructions w, p0_gross g WHERE w.id = pg_temp.id('pay')));
-- ③ 승인한 근무는 근태 정정을 거절(마감 안 된 달이어도)
SELECT pg_temp.rejects('U4 승인한 근무의 근태 정정 거절',
  format('SELECT public.correct_shift_attendance(%L, %L, %L, %L)', pg_temp.id('att'), now() - interval '20 minutes', now() - interval '12 minutes', '돈 P0 시험 정정'),
  '이미 승인·지급된 근무는 수정할 수 없어요');
-- ④ 그달 안에 지급 완료까지
SELECT pg_temp.ok('U5 그달 이체 준비 → 지급 완료',
  (public.update_wage_payment_status(pg_temp.id('pay'), 'mark_exported', NULL, NULL)).status = 'exported'
  AND (public.update_wage_payment_status(pg_temp.id('pay'), 'mark_paid', NULL, NULL)).status = 'paid');
-- ⑤ 권한 없는 사용자는 그달에도 승인 불가(기존 규칙 그대로)
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000ff', true);
SELECT pg_temp.rejects('U6 남의 사업장 사용자는 승인 불가', format('SELECT public.update_wage_payment_status(%L, %L, NULL, NULL)', pg_temp.id('pay'), 'approve'), '권한');

SELECT case_id, ok, detail FROM p0_result ORDER BY no;
SELECT 'SUMMARY pass=' || count(*) FILTER (WHERE ok) || ' fail=' || count(*) FILTER (WHERE NOT ok) AS summary FROM p0_result;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM p0_result WHERE NOT ok) THEN RAISE EXCEPTION 'money_p0_gig_same_month: 실패 %건', (SELECT count(*) FROM p0_result WHERE NOT ok); END IF; END $$;
ROLLBACK;
