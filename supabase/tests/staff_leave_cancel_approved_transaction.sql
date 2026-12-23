-- 승인한 휴가 취소(20261223130000_staff_leave_cancel_approved.sql) 시험 — 모든 마이그레이션을 올린 로컬 DB 사본에서
-- 한 트랜잭션으로 돌리고 되돌린다. 결과: 행마다 (case_id, ok, detail), 끝 줄 SUMMARY. 실패가 있으면 마지막 문장이 예외를 낸다.
-- 시험 시각: '오늘'은 DB now() 의 KST 날짜. 지난 휴가 = 오늘-1, 앞으로 휴가 = 오늘+5 (근무요일을 7일 전부로 둬 요일과 무관).
-- 마감 달·급여 승인 달은 2달 전·3달 전(이번 달과 겹치지 않게).
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE lc_result(no serial PRIMARY KEY, case_id text NOT NULL, ok boolean NOT NULL, detail text);
CREATE TEMP TABLE lc_ids(k text PRIMARY KEY, id uuid);
CREATE FUNCTION pg_temp.ok(p_case text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO lc_result(case_id, ok, detail) VALUES (p_case, coalesce(p_ok, false), p_detail);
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
CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM lc_ids WHERE k = p_k $$;
CREATE FUNCTION pg_temp.fid() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'f0000000-0000-4000-8000-0000000000f1'::uuid $$;
CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql STABLE AS $$ SELECT (now() AT TIME ZONE 'Asia/Seoul')::date $$;
CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE sql AS $$
  -- claims 만 쓴다(request.jwt.claim.sub 를 건드리면 같은 세션에서 뒤에 도는 시험의 auth.uid() 가 바뀐다)
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.owner() RETURNS void LANGUAGE sql AS $$ SELECT pg_temp.as_user('a0000000-0000-4000-8000-00000000000a') $$;
CREATE FUNCTION pg_temp.used(p_staff uuid, p_year integer) RETURNS integer LANGUAGE sql AS $$
  SELECT used_minutes FROM public.staff_leave_balances WHERE staff_id = p_staff AND leave_year = p_year $$;
-- 승인된 휴가 한 건(트리거 끔 — 신청 알림이 섞이지 않게)
CREATE FUNCTION pg_temp.leave(p_staff uuid, p_type text, p_start date, p_end date, p_minutes integer) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO public.staff_leave_requests(id, facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, decided_at,
    half_day_period, updated_at)
  VALUES (v, pg_temp.fid(), p_staff, p_type, p_start, p_end, p_minutes, 'approved', now() - interval '1 day',
    CASE WHEN p_type = 'half_day' THEN 'am' END, now() - interval '1 day');
  PERFORM set_config('session_replication_role', 'origin', true);
  RETURN v;
END $$;

-- 고정 자료: QA실제병원(f…f1, 시연 아님) · 소유자 a…0a · 계정 있는 근무자 두 명(본인 / 남)
SET LOCAL session_replication_role = replica;
INSERT INTO lc_ids SELECT 'worker', id FROM public.workers
  WHERE auth_user_id IS NOT NULL AND deleted_at IS NULL AND coalesce(is_demo, false) = false ORDER BY id LIMIT 1;
INSERT INTO lc_ids SELECT 'worker_auth', auth_user_id FROM public.workers WHERE id = pg_temp.id('worker');
INSERT INTO lc_ids SELECT 'other_worker', id FROM public.workers
  WHERE auth_user_id IS NOT NULL AND deleted_at IS NULL AND coalesce(is_demo, false) = false AND id <> pg_temp.id('worker') ORDER BY id LIMIT 1;
INSERT INTO lc_ids SELECT 'other_auth', auth_user_id FROM public.workers WHERE id = pg_temp.id('other_worker');
INSERT INTO lc_ids VALUES ('staff', gen_random_uuid()), ('staff_other', gen_random_uuid()),
  ('operator', gen_random_uuid()), ('sales', gen_random_uuid()), ('stranger', gen_random_uuid());
INSERT INTO public.facility_staff(id, facility_id, worker_id, name, role, status, worker_kind, engagement_type, pay_basis, pay_rate,
  contract_start, work_weekdays, created_at)
VALUES (pg_temp.id('staff'), pg_temp.fid(), pg_temp.id('worker'), '취소 시험', 'rn', 'active', 'staff', 'regular', 'hourly', 12000,
  '2025-01-01', ARRAY[1,2,3,4,5,6,7]::smallint[], '2025-01-01'),
       (pg_temp.id('staff_other'), pg_temp.fid(), pg_temp.id('other_worker'), '다른 직원', 'rn', 'active', 'staff', 'regular', 'hourly', 12000,
  '2025-01-01', ARRAY[1,2,3,4,5,6,7]::smallint[], '2025-01-01');
INSERT INTO auth.users(id, email, aud, role, created_at, updated_at)
SELECT id, 'leave-cancel-' || k || '@test.invalid', 'authenticated', 'authenticated', now(), now() FROM lc_ids WHERE k IN ('operator','sales','stranger');
INSERT INTO public.facility_admin_access(facility_id, user_id, access_role)
VALUES (pg_temp.fid(), pg_temp.id('operator'), 'operator'), (pg_temp.fid(), pg_temp.id('sales'), 'sales');
-- 잔여: 올해·작년·재작년(2·3달 전 달이 작년일 수 있다)
INSERT INTO public.staff_leave_balances(facility_id, staff_id, leave_year, granted_minutes, used_minutes)
SELECT pg_temp.fid(), pg_temp.id('staff'), y, 7200, 2400
FROM generate_series(extract(year FROM pg_temp.today())::int - 1, extract(year FROM pg_temp.today())::int + 1) y;
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE lc_m AS SELECT
  pg_temp.today() - 1 AS past, pg_temp.today() + 5 AS future,
  (date_trunc('month', pg_temp.today()) - interval '2 month')::date AS closed_m,
  (date_trunc('month', pg_temp.today()) - interval '3 month')::date AS paid_m;
DELETE FROM public.attendance_period_closures WHERE facility_id = pg_temp.fid()
  AND period_month >= (SELECT paid_m FROM lc_m);
SELECT pg_temp.ok('pre 근무자 2명·직원 2명', pg_temp.id('worker') IS NOT NULL AND pg_temp.id('other_worker') IS NOT NULL);

-- 근무자 휴가들
INSERT INTO lc_ids SELECT 'L_future', pg_temp.leave(pg_temp.id('staff'), 'annual', future, future, 480) FROM lc_m;          -- ①·요청 흐름
INSERT INTO lc_ids SELECT 'L_past', pg_temp.leave(pg_temp.id('staff'), 'half_day', past, past, 240) FROM lc_m;               -- ②
INSERT INTO lc_ids SELECT 'L_future2', pg_temp.leave(pg_temp.id('staff'), 'hourly', future + 1, future + 1, 120) FROM lc_m;  -- ③
INSERT INTO lc_ids SELECT 'L_sick', pg_temp.leave(pg_temp.id('staff'), 'sick', future + 2, future + 3, 960) FROM lc_m;       -- 병가: 잔여 그대로
INSERT INTO lc_ids SELECT 'L_closed', pg_temp.leave(pg_temp.id('staff'), 'annual', closed_m + 9, closed_m + 9, 480) FROM lc_m;
INSERT INTO lc_ids SELECT 'L_paid', pg_temp.leave(pg_temp.id('staff'), 'annual', paid_m + 9, paid_m + 9, 480) FROM lc_m;
INSERT INTO lc_ids SELECT 'L_clamp', pg_temp.leave(pg_temp.id('staff'), 'annual', future + 4, future + 6, 1440) FROM lc_m;   -- 음수 금지
INSERT INTO lc_ids SELECT 'L_pending', gen_random_uuid();
SET LOCAL session_replication_role = replica;
INSERT INTO public.staff_leave_requests(id, facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status)
SELECT pg_temp.id('L_pending'), pg_temp.fid(), pg_temp.id('staff'), 'annual', future + 10, future + 10, 480, 'pending' FROM lc_m;
-- 마감 달·급여 승인 달
INSERT INTO public.attendance_period_closures(facility_id, period_month, status, reason, closed_at) SELECT pg_temp.fid(), closed_m, 'closed', '시험 마감', now() FROM lc_m;
INSERT INTO public.staff_wage_payments(facility_id, staff_id, period_month, pay_basis, pay_rate, gross_amount, net_amount, status, approved_at)
SELECT pg_temp.fid(), pg_temp.id('staff'), paid_m, 'hourly', 12000, 100000, 100000, 'approved', now() FROM lc_m;
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE lc_before AS SELECT id, updated_at FROM public.staff_leave_requests WHERE staff_id = pg_temp.id('staff');

-- ── 근무자 요청 흐름 ──
SELECT pg_temp.as_user(pg_temp.id('worker_auth'));
SELECT pg_temp.ok('pre 근무자 본인 인식', public.current_worker_id() = pg_temp.id('worker'));
SELECT pg_temp.rejects('W1 대기 중 신청은 새 요청 함수로 못 함(기존 취소 함수 사용)',
  format('SELECT public.request_staff_leave_cancel(%L)', pg_temp.id('L_pending')), '승인된 휴가만');
SELECT pg_temp.ok('W2 승인 휴가 취소 요청', public.request_staff_leave_cancel(pg_temp.id('L_future'), '  일정이 바뀌었어요  '));
SELECT pg_temp.ok('W3 요청 뒤 휴가는 그대로 승인·잔여 그대로·updated_at 그대로',
  (SELECT r.status = 'approved' AND r.cancel_request_status = 'pending' AND r.cancel_request_note = '일정이 바뀌었어요'
     AND r.updated_at = b.updated_at FROM public.staff_leave_requests r JOIN lc_before b USING (id) WHERE r.id = pg_temp.id('L_future'))
  AND pg_temp.used(pg_temp.id('staff'), extract(year FROM (SELECT future FROM lc_m))::int) = 2400);
SELECT pg_temp.rejects('W4 같은 휴가에 두 번 요청 거절', format('SELECT public.request_staff_leave_cancel(%L)', pg_temp.id('L_future')), '이미 취소를 요청');
SELECT pg_temp.ok('W5 관리자 알림(소유자 포함)', EXISTS (SELECT 1 FROM public.notification_outbox
  WHERE event_type = 'leave.cancel_requested' AND data->>'leaveRequestId' = pg_temp.id('L_future')::text
    AND worker_auth_user_id = 'a0000000-0000-4000-8000-00000000000a'));
SELECT pg_temp.ok('W6 감사 로그(근무자)', EXISTS (SELECT 1 FROM public.audit_logs
  WHERE action = 'staff_leave.cancel_requested' AND entity_id = pg_temp.id('L_future') AND actor_type = 'worker' AND actor_id = pg_temp.id('worker')));
SELECT pg_temp.rejects('W7 마감 달 휴가는 요청부터 거절', format('SELECT public.request_staff_leave_cancel(%L)', pg_temp.id('L_closed')), '근태가 마감돼 앱에서');
SELECT pg_temp.rejects('W8 급여 확정 달 휴가는 요청부터 거절', format('SELECT public.request_staff_leave_cancel(%L)', pg_temp.id('L_paid')), '급여가 이미 확정돼');
SELECT pg_temp.rejects('W9 근무자는 관리자 취소 함수를 못 씀', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future'), 'worker_request'), '권한');
SELECT pg_temp.ok('W10 지난 휴가에도 요청 가능(시작 후)', public.request_staff_leave_cancel(pg_temp.id('L_past')));
SELECT pg_temp.as_user(pg_temp.id('other_auth'));
SELECT pg_temp.rejects('W11 남의 휴가에 요청 거절', format('SELECT public.request_staff_leave_cancel(%L)', pg_temp.id('L_future2')), '찾지 못했어요');
SELECT set_config('request.jwt.claims', '', true);
SELECT pg_temp.rejects('W12 로그인 없이 요청 거절', format('SELECT public.request_staff_leave_cancel(%L)', pg_temp.id('L_future2')), '로그인');

-- ── 권한 ──
SELECT pg_temp.as_user(pg_temp.id('stranger'));
SELECT pg_temp.rejects('P1 남의 사업장 사용자 취소 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future'), 'worker_request'), '권한');
SELECT pg_temp.rejects('P2 남의 사업장 사용자 반려 거절', format('SELECT public.decline_staff_leave_cancel_request(%L, now())', pg_temp.id('L_future')), '권한');
SELECT pg_temp.as_user(pg_temp.id('sales'));
SELECT pg_temp.rejects('P3 영업(sales) 권한은 취소 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future'), 'worker_request'), '권한');
SELECT pg_temp.ok('P4 anon 실행 권한 없음',
  NOT has_function_privilege('anon', 'public.cancel_approved_staff_leave(uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.request_staff_leave_cancel(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.decline_staff_leave_cancel_request(uuid,timestamptz,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.cancel_approved_staff_leave(uuid,text,text)', 'EXECUTE'));
SELECT pg_temp.ok('P5 근무자가 표를 직접 고칠 수 없음(새 칸 포함)',
  NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'staff_leave_requests' AND cmd IN ('UPDATE','ALL')));

-- ── 관리자 취소: 사유 3종 ──
SELECT pg_temp.owner();
SELECT pg_temp.rejects('R0 사유 없음 거절', format('SELECT public.cancel_approved_staff_leave(%L, NULL)', pg_temp.id('L_future')), '취소 사유를 골라');
SELECT pg_temp.rejects('R0b 모르는 사유 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future'), 'other'), '취소 사유를 골라');
-- ① 근무자 요청·동의 (운영자 권한으로)
SELECT pg_temp.as_user(pg_temp.id('operator'));
CREATE TEMP TABLE lc_r1 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_future'), 'worker_request') AS r;
SELECT pg_temp.ok('R1 ① 운영자 취소 → cancelled·사유 기록·요청 accepted',
  (SELECT status = 'cancelled' AND cancel_reason_code = 'worker_request' AND cancel_request_status = 'accepted'
     AND cancelled_by = pg_temp.id('operator') AND cancelled_at IS NOT NULL AND decided_at IS NOT NULL
   FROM public.staff_leave_requests WHERE id = pg_temp.id('L_future')), (SELECT r::text FROM lc_r1));
SELECT pg_temp.ok('R1b ① 잔여 480분 복원(2400→1920)·반환값',
  (SELECT r->>'leave_type' = 'annual' AND r->>'requested_minutes' = '480' AND NOT (r->>'clamped')::boolean AND (r->>'deducts_balance')::boolean FROM lc_r1) AND
  pg_temp.used(pg_temp.id('staff'), extract(year FROM (SELECT future FROM lc_m))::int) = 1920
  AND (SELECT (r->>'restored_minutes')::int = 480 FROM lc_r1));
SELECT pg_temp.ok('R1c ① 근무자 알림·감사 로그', EXISTS (SELECT 1 FROM public.notification_outbox
    WHERE dedupe_key = 'leave.decided:' || pg_temp.id('L_future') || ':cancelled' AND worker_auth_user_id = pg_temp.id('worker_auth')
      AND body LIKE '%근무자 요청·동의%' AND body LIKE '%8시간을 돌려놨어요%')
  AND EXISTS (SELECT 1 FROM public.audit_logs WHERE action = 'staff_leave.cancel_approved' AND entity_id = pg_temp.id('L_future')
      AND after_data->>'reason_code' = 'worker_request' AND (after_data->>'restored_minutes')::int = 480));
SELECT pg_temp.rejects('R1d 이미 취소한 휴가 다시 취소 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future'), 'worker_request'), '승인된 휴가만');
SELECT pg_temp.ok('R1e 두 번째 취소 시도 뒤에도 잔여 1920 그대로(이중 복원 없음)',
  pg_temp.used(pg_temp.id('staff'), extract(year FROM (SELECT future FROM lc_m))::int) = 1920);
-- ② 그날 실제로 근무함 — 지난 휴가만
SELECT pg_temp.owner();
SELECT pg_temp.rejects('R2a ② 앞으로 휴가에는 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future2'), 'worked'), '이미 시작한 휴가에서만');
-- 함수가 바꾼 행은 같은 문장의 하위 SELECT 에 보이지 않는다(문장 스냅숏) → 부르기와 확인을 나눈다
CREATE TEMP TABLE lc_r2 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_past'), 'worked') AS r;
SELECT pg_temp.ok('R2b ② 지난 반차 취소 → 240분 복원',
  (SELECT r->>'restored_minutes' FROM lc_r2) = '240'
  AND (SELECT status = 'cancelled' AND cancel_reason_code = 'worked' AND cancel_request_status = 'accepted' FROM public.staff_leave_requests WHERE id = pg_temp.id('L_past')));
-- ③ 사업장 사정 — 사유 글 필수
INSERT INTO lc_ids SELECT 'L_past2', pg_temp.leave(pg_temp.id('staff'), 'annual', past - 1, past - 1, 480) FROM lc_m;
SELECT pg_temp.rejects('R3f ③ 이미 시작한 휴가에는 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L, %L)', pg_temp.id('L_past2'), 'business', '같은 날 2명 결근, 대체 인력 없음'), '시작 전 휴가에서만');
INSERT INTO lc_ids SELECT 'L_today', pg_temp.leave(pg_temp.id('staff'), 'annual', pg_temp.today(), pg_temp.today(), 480);
SELECT pg_temp.rejects('R3g ③ 오늘 시작 휴가도 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L, %L)', pg_temp.id('L_today'), 'business', '같은 날 2명 결근, 대체 인력 없음'), '시작 전 휴가에서만');
SELECT pg_temp.ok('R2c ② 오늘 시작 휴가는 가능', (public.cancel_approved_staff_leave(pg_temp.id('L_today'), 'worked'))->>'status' = 'cancelled');
SELECT pg_temp.rejects('R3a ③ 사유 글 없음 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_future2'), 'business'), '5자 이상');
SELECT pg_temp.rejects('R3b ③ 사유 글 4자 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L, %L)', pg_temp.id('L_future2'), 'business', ' 인원부족 '), '5자 이상');
CREATE TEMP TABLE lc_r3 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_future2'), 'business', '같은 날 2명 결근, 대체 인력 없음') AS r;
SELECT pg_temp.rejects('R3h ③ 탭·줄바꿈으로 채운 사유 글 거절(앞뒤 공백류 모두 뺌)',
  format('SELECT public.cancel_approved_staff_leave(%L, %L, %L)', pg_temp.id('L_future2'), 'business', E'\t\t\t\t\t\n  \r'), '5자 이상');
SELECT pg_temp.rejects('R3i 표 제약도 탭을 뺀 길이로 본다',
  format($s$UPDATE public.staff_leave_requests SET status = 'cancelled', cancel_reason_code = 'business', cancel_reason = %L WHERE id = %L$s$, E'\t\t\t\t\t\t', pg_temp.id('L_future2')), 'cancel_business_reason');
SELECT pg_temp.ok('R3c ③ 사유 글 있으면 취소 → 120분 복원·사유 저장',
  (SELECT r->>'restored_minutes' FROM lc_r3) = '120'
  AND (SELECT cancel_reason_code = 'business' AND cancel_reason = '같은 날 2명 결근, 대체 인력 없음' AND cancel_request_status IS NULL
       FROM public.staff_leave_requests WHERE id = pg_temp.id('L_future2')));
SELECT pg_temp.ok('R3d ③ 근무자 알림에 사유·다시 신청 안내', EXISTS (SELECT 1 FROM public.notification_outbox
  WHERE dedupe_key = 'leave.decided:' || pg_temp.id('L_future2') || ':cancelled' AND body LIKE '%사업장 사정%대체 인력 없음%다시 신청%'));
SELECT pg_temp.rejects('R3e 표 제약: ③ 사유 없이 직접 기록 거절',
  format($s$UPDATE public.staff_leave_requests SET cancel_reason = NULL WHERE id = %L$s$, pg_temp.id('L_future2')), 'cancel_business_reason');

-- ── 공통 잠금 ──
SELECT pg_temp.rejects('K1 근태 마감 달 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_closed'), 'worker_request'), '근태가 마감돼 이 휴가는');
SELECT pg_temp.rejects('K2 급여 승인 달 거절', format('SELECT public.cancel_approved_staff_leave(%L, %L)', pg_temp.id('L_paid'), 'worked'), '급여가 이미 승인돼');
SELECT pg_temp.ok('K3 거절된 휴가는 승인 그대로', (SELECT bool_and(status = 'approved') FROM public.staff_leave_requests WHERE id IN (pg_temp.id('L_closed'), pg_temp.id('L_paid'))));
-- 급여가 draft 면 통과(승인 이상만 막음)
SET LOCAL session_replication_role = replica;
UPDATE public.staff_wage_payments SET status = 'draft' WHERE staff_id = pg_temp.id('staff') AND period_month = (SELECT paid_m FROM lc_m);
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok('K4 급여 draft 달은 취소 가능', (public.cancel_approved_staff_leave(pg_temp.id('L_paid'), 'worked'))->>'status' = 'cancelled');
-- 마감을 풀면 통과
UPDATE public.attendance_period_closures SET status = 'open' WHERE facility_id = pg_temp.fid() AND period_month = (SELECT closed_m FROM lc_m);
SELECT pg_temp.ok('K5 마감을 풀면 취소 가능', (public.cancel_approved_staff_leave(pg_temp.id('L_closed'), 'worker_request'))->>'status' = 'cancelled');

-- ── 잔여: 병가는 그대로 · 0 아래 금지 ──
CREATE TEMP TABLE lc_y AS SELECT extract(year FROM future + 2)::int AS y_sick, extract(year FROM future + 4)::int AS y_clamp FROM lc_m;
CREATE TEMP TABLE lc_u AS SELECT pg_temp.used(pg_temp.id('staff'), (SELECT y_sick FROM lc_y)) AS before_sick;
CREATE TEMP TABLE lc_b1 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_sick'), 'worker_request') AS r;
SELECT pg_temp.ok('B1 병가 취소는 잔여를 건드리지 않음',
  (SELECT r->>'restored_minutes' = '0' AND NOT (r->>'deducts_balance')::boolean AND NOT (r->>'clamped')::boolean FROM lc_b1)
  AND pg_temp.used(pg_temp.id('staff'), (SELECT y_sick FROM lc_y)) = (SELECT before_sick FROM lc_u));
UPDATE public.staff_leave_balances SET used_minutes = 300 WHERE staff_id = pg_temp.id('staff') AND leave_year = (SELECT y_clamp FROM lc_y);
CREATE TEMP TABLE lc_b2 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_clamp'), 'worker_request') AS r;
SELECT pg_temp.ok('B2 사용 300분인데 1440분 휴가 취소 → 0까지만(음수 금지)·감사에 clamped',
  (SELECT r->>'restored_minutes' = '300' AND (r->>'clamped')::boolean AND r->>'requested_minutes' = '1440' FROM lc_b2)
  AND pg_temp.used(pg_temp.id('staff'), (SELECT y_clamp FROM lc_y)) = 0
  AND EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id = pg_temp.id('L_clamp') AND (after_data->>'clamped')::boolean));

-- ── 요청 반려 ──
INSERT INTO lc_ids SELECT 'L_decline', pg_temp.leave(pg_temp.id('staff'), 'annual', future + 8, future + 8, 480) FROM lc_m;
SELECT pg_temp.rejects('D0 요청 없는 휴가 반려 거절', format('SELECT public.decline_staff_leave_cancel_request(%L, now())', pg_temp.id('L_decline')), '처리할 취소 요청이 없어요');
SELECT pg_temp.as_user(pg_temp.id('worker_auth'));
SELECT public.request_staff_leave_cancel(pg_temp.id('L_decline'));
SELECT pg_temp.owner();
CREATE TEMP TABLE lc_d AS SELECT updated_at FROM public.staff_leave_requests WHERE id = pg_temp.id('L_decline');
CREATE TEMP TABLE lc_seen AS SELECT cancel_requested_at AS at FROM public.staff_leave_requests WHERE id = pg_temp.id('L_decline');
SELECT pg_temp.rejects('D0b 화면이 본 요청 시각이 다르면(낡은 화면) 반려 거절',
  format('SELECT public.decline_staff_leave_cancel_request(%L, %L)', pg_temp.id('L_decline'), (SELECT at - interval '1 second' FROM lc_seen)), '새로 보냈어요');
SELECT pg_temp.rejects('D0c 요청 시각 없이 반려 거절',
  format('SELECT public.decline_staff_leave_cancel_request(%L, NULL)', pg_temp.id('L_decline')), '새로 보냈어요');
CREATE TEMP TABLE lc_d1 AS SELECT public.decline_staff_leave_cancel_request(pg_temp.id('L_decline'), (SELECT at FROM lc_seen), '  그날 대체 인력이 없어요 ') AS r;
SELECT pg_temp.ok('D1 반려 → 휴가 승인 그대로·declined·updated_at 그대로·근무자 알림',
  (SELECT r FROM lc_d1)
  AND (SELECT r.status = 'approved' AND r.cancel_request_status = 'declined' AND r.updated_at = d.updated_at
       FROM public.staff_leave_requests r, lc_d d WHERE r.id = pg_temp.id('L_decline'))
  AND EXISTS (SELECT 1 FROM public.notification_outbox WHERE dedupe_key LIKE 'leave.decided:' || pg_temp.id('L_decline') || ':cancel_declined:%'
      AND body LIKE '%대체 인력이 없어요%'));
SELECT pg_temp.as_user(pg_temp.id('worker_auth'));
SELECT pg_temp.ok('D2 반려 뒤 다시 요청 가능', public.request_staff_leave_cancel(pg_temp.id('L_decline'), '다시 부탁드려요'));

-- ── 소수 분(연차수당 패치가 분 칸을 numeric(10,2) 로 바꾼 뒤) — 이 트랜잭션 안에서만 칸 형식을 바꿔 본다 ──
ALTER TABLE public.staff_leave_requests ALTER COLUMN requested_minutes TYPE numeric(10,2);
ALTER TABLE public.staff_leave_balances ALTER COLUMN granted_minutes TYPE numeric(10,2), ALTER COLUMN used_minutes TYPE numeric(10,2);
CREATE TEMP TABLE lc_n AS SELECT extract(year FROM future + 12)::int AS y FROM lc_m;
INSERT INTO lc_ids SELECT 'L_q975', gen_random_uuid();
INSERT INTO lc_ids SELECT 'L_q975b', gen_random_uuid();
SET LOCAL session_replication_role = replica;
INSERT INTO public.staff_leave_requests(id, facility_id, staff_id, leave_type, start_date, end_date, requested_minutes, status, decided_at)
SELECT pg_temp.id('L_q975'), pg_temp.fid(), pg_temp.id('staff'), 'quarter_day', future + 12, future + 12, 97.5, 'approved', now() FROM lc_m
UNION ALL
SELECT pg_temp.id('L_q975b'), pg_temp.fid(), pg_temp.id('staff'), 'quarter_day', future + 13, future + 13, 97.5, 'approved', now() FROM lc_m;
SET LOCAL session_replication_role = origin;
UPDATE public.staff_leave_balances SET used_minutes = 1000.5 WHERE staff_id = pg_temp.id('staff') AND leave_year = (SELECT y FROM lc_n);
SELECT pg_temp.owner();
CREATE TEMP TABLE lc_n1 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_q975'), 'worker_request') AS r;
SELECT pg_temp.ok('N1 반반차 97.5분 취소 → 97.5분 그대로 복원(98 아님), 잔여 1000.5→903',
  (SELECT (r->>'restored_minutes')::numeric = 97.5 AND NOT (r->>'clamped')::boolean FROM lc_n1)
  AND (SELECT used_minutes FROM public.staff_leave_balances WHERE staff_id = pg_temp.id('staff') AND leave_year = (SELECT y FROM lc_n)) = 903,
  (SELECT r::text FROM lc_n1));
SELECT pg_temp.ok('N1b 알림에 1.6시간(97.5분)', EXISTS (SELECT 1 FROM public.notification_outbox
  WHERE dedupe_key = 'leave.decided:' || pg_temp.id('L_q975') || ':cancelled' AND body LIKE '%1.6시간을 돌려놨어요%'));
UPDATE public.staff_leave_balances SET used_minutes = 50.25 WHERE staff_id = pg_temp.id('staff') AND leave_year = (SELECT y FROM lc_n);
CREATE TEMP TABLE lc_n2 AS SELECT public.cancel_approved_staff_leave(pg_temp.id('L_q975b'), 'worker_request') AS r;
SELECT pg_temp.ok('N2 사용 50.25분에 97.5분 취소 → 50.25분만, 잔여 0(음수 아님)',
  (SELECT (r->>'restored_minutes')::numeric = 50.25 AND (r->>'clamped')::boolean FROM lc_n2)
  AND (SELECT used_minutes FROM public.staff_leave_balances WHERE staff_id = pg_temp.id('staff') AND leave_year = (SELECT y FROM lc_n)) = 0,
  (SELECT r::text FROM lc_n2));

SELECT pg_temp.as_user(pg_temp.id('worker_auth'));
-- ── 기존 함수 그대로 ──
SELECT pg_temp.ok('E1 기존 근무자 취소는 대기 신청만(그대로)', public.cancel_staff_leave_request(pg_temp.id('L_pending')));
SELECT pg_temp.rejects('E2 기존 근무자 취소는 승인 휴가 거절(그대로)',
  format('SELECT public.cancel_staff_leave_request(%L)', pg_temp.id('L_decline')), '대기 중인 휴가 신청만');

SELECT case_id, ok, detail FROM lc_result ORDER BY no;
SELECT 'SUMMARY pass=' || count(*) FILTER (WHERE ok) || ' fail=' || count(*) FILTER (WHERE NOT ok) AS summary FROM lc_result;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM lc_result WHERE NOT ok) THEN RAISE EXCEPTION 'staff_leave_cancel_approved: 실패 %건', (SELECT count(*) FROM lc_result WHERE NOT ok); END IF; END $$;
ROLLBACK;
