-- 돈 P0 조각 3(…_staff_pay_history.sql · …_staff_month_pay.sql) 시험 — 모든 마이그레이션을 올린 DB 사본에서 한 트랜잭션으로 돌리고 되돌린다.
-- 결과: 행마다 (case_id, result, detail). 마지막 줄 'SUMMARY pass=… fail=…'. 실패가 있으면 마지막 문장이 예외를 낸다.
-- 시험 시각: '오늘'은 DB now() 의 KST 날짜다. 기대값은 오늘이 2026-12-02~2026-12-30 일 때의 값이다(11월 승인 가능, 12/31 종료 계약의 남은 기간).
-- 합본 시험(out/2판/돈/합본-시험 mode 3)이 KST 시계를 바꿔 가며 U-P·U-W·U-X 를 돌린다. 여기는 그 시험이 다루지 않거나
-- 설계와 다른 준비로 다루는 경우(U-X2 유효한 준비, U-W11 K19 두 갈래), 반환 모양(§2.3), 보호 트리거·권한·되살리기 연쇄를 본다.
BEGIN;
SET LOCAL client_min_messages = warning;
CREATE TEMP TABLE sp_result(no serial PRIMARY KEY, case_id text NOT NULL, ok boolean NOT NULL, detail text);
CREATE FUNCTION pg_temp.ok(p_case text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO sp_result(case_id, ok, detail) VALUES (p_case, coalesce(p_ok, false), p_detail);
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
-- 직원 하나: 트리거를 끄고 직원 행과 기준 줄(이관과 같은 모양)을 넣는다. 근태는 트리거를 켜고 넣는다(합본 시험과 같다).
CREATE FUNCTION pg_temp.seed(p_rate integer, p_basis text DEFAULT 'hourly', p_end date DEFAULT NULL, p_status text DEFAULT 'active',
  p_fac uuid DEFAULT 'f0000000-0000-4000-8000-0000000000f1') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO public.facility_staff(id, facility_id, name, role, status, worker_kind, engagement_type, pay_basis, pay_rate, contract_start, contract_end, created_at)
  VALUES (v, p_fac, '조각3 시험', 'rn', p_status, 'staff', 'regular', p_basis, p_rate, '2026-01-01', p_end, '2026-01-01');
  IF p_rate IS NOT NULL THEN
    INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, source) VALUES (p_fac, v, p_basis, p_rate, true, 'migration');
  END IF;
  PERFORM set_config('session_replication_role', 'origin', true);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.work(p_staff uuid, p_day date, p_minutes integer DEFAULT 480, p_break integer DEFAULT 0, p_at time DEFAULT '09:00',
  p_status text DEFAULT 'completed') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status, check_in_at, check_out_at, break_minutes)
  SELECT s.facility_id, s.id, p_day, p_status, (p_day + p_at) AT TIME ZONE 'Asia/Seoul',
         CASE WHEN p_status = 'working' THEN NULL ELSE ((p_day + p_at) AT TIME ZONE 'Asia/Seoul') + make_interval(mins => p_minutes) END, p_break
  FROM public.facility_staff s WHERE s.id = p_staff RETURNING id;
$$;
CREATE FUNCTION pg_temp.ver(p_staff uuid) RETURNS bigint LANGUAGE sql AS $$ SELECT pay_version FROM public.facility_staff WHERE id = p_staff $$;
CREATE FUNCTION pg_temp.q(p_staff uuid, p_month date DEFAULT '2026-11-01') RETURNS jsonb LANGUAGE sql AS $$
  SELECT private.staff_month_pay(s.facility_id, s.id, p_month) FROM public.facility_staff s WHERE s.id = p_staff $$;
CREATE FUNCTION pg_temp.set(p_staff uuid, p_rate integer, p_from date, p_basis text DEFAULT 'hourly', p_until date DEFAULT NULL,
  p_decrease boolean DEFAULT false, p_initial boolean DEFAULT false, p_version bigint DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.set_staff_pay_rate(pg_temp.fid(), p_staff, p_basis, p_rate, p_from, coalesce(p_version, pg_temp.ver(p_staff)),
    '조각3 시험 정정', p_decrease, p_initial, false, p_until) $$;
CREATE FUNCTION pg_temp.approve(p_staff uuid, p_month date DEFAULT '2026-11-01', p_token text DEFAULT NULL, p_final integer DEFAULT NULL,
  p_reason text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.transition_staff_wage_payment(pg_temp.fid(), p_staff, p_month, 'approve',
    coalesce(p_token, pg_temp.q(p_staff, p_month)->>'calc_token'), true, p_final, p_reason) $$;
CREATE FUNCTION pg_temp.codes(p jsonb) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(b->>'code' ORDER BY b->>'code'), '{}') FROM jsonb_array_elements(p->'blockers') b $$;

-- ── §2.3 반환 모양(조각 4·5 가 붙는 고정 모양) ─────────────────────────────────────────────
DO $shape$
DECLARE sid uuid := pg_temp.seed(12000); q jsonb; k text[];
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-10');
  q := pg_temp.q(sid);
  SELECT array_agg(x ORDER BY x COLLATE "C") INTO k FROM jsonb_object_keys(q) x;
  PERFORM pg_temp.ok('§2.3 draft 키 = 설계 목록(+연차수당 v2 칸)', k = ARRAY['after_freeze_diff','approvable','below_minimum','blockers','calc_token','calc_version',
    'days','excluded_count','gross','holiday_amount','holiday_lines','holiday_minutes','holiday_not_in_frozen','holiday_warnings','holiday_work','leave_amount','leave_lines','leave_minutes','leave_not_in_frozen','leave_warnings','legacy_leave_minutes',
    'lines','minutes','outside_contract','segments','shortfall_total','state','stored','unknown_year','unpaid_leave_minutes','work_gross'], k::text);
  SELECT array_agg(x ORDER BY x) INTO k FROM jsonb_object_keys(q->'segments'->0) x;
  PERFORM pg_temp.ok('§2.3 segments 키 {방식·실제 단가·첫·마지막 근무일·분·일·금액}',
    k = ARRAY['amount','days','first_work_date','last_work_date','minutes','pay_basis','pay_rate'], k::text);
  PERFORM pg_temp.ok('§2.3 draft 값 96,000·480분·1일·approvable', q->>'state' = 'draft' AND (q->>'gross')::int = 96000
    AND (q->>'minutes')::int = 480 AND (q->>'days')::int = 1 AND (q->>'approvable')::boolean AND length(q->>'calc_token') = 32, q::text);
  PERFORM pg_temp.approve(sid);
  q := pg_temp.q(sid);
  SELECT array_agg(x ORDER BY x COLLATE "C") INTO k FROM jsonb_object_keys(q) x;
  PERFORM pg_temp.ok('§2.3 frozen 같은 키 + stored', k = ARRAY['after_freeze_diff','approvable','below_minimum','blockers','calc_token','calc_version',
    'days','excluded_count','gross','holiday_amount','holiday_lines','holiday_minutes','holiday_not_in_frozen','holiday_warnings','holiday_work','leave_amount','leave_lines','leave_minutes','leave_not_in_frozen','leave_warnings','legacy_leave_minutes',
    'lines','minutes','outside_contract','segments','shortfall_total','state','stored','unknown_year','unpaid_leave_minutes','work_gross']
    AND q->>'state' = 'frozen' AND NOT (q->>'approvable')::boolean AND (q->'stored'->>'gross_amount')::int = 96000
    AND (SELECT calc_detail->>'gross' FROM public.staff_wage_payments WHERE staff_id = sid) = '96000', q::text);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('§2.3 반환 모양', false, SQLSTATE || ' ' || SQLERRM);
END $shape$;

-- ── U-X2 교차 #22 (유효한 준비: 계약 12/31 종료 — 무기한이면 11/15 10,320 저장은 2027 하한으로 거절, 아래 별도 행) ─────
DO $ux2$
DECLARE sid uuid := pg_temp.seed(10000, 'hourly', '2026-12-31'); q jsonb;
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-04'); PERFORM pg_temp.work(sid, '2026-11-20');
  PERFORM pg_temp.set(sid, 10320, '2026-11-15');
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('U-X2 162,560·11/04 부족 2,560·막음', (q->>'gross')::int = 162560 AND (q->>'shortfall_total')::int = 2560
    AND 'below_minimum' = ANY (pg_temp.codes(q)) AND q->'below_minimum'->0->>'work_date' = '2026-11-04', q::text);
  PERFORM pg_temp.rejects('U-X2 미달 달 승인 거절(최종액으로도)', format($s$SELECT pg_temp.approve(%L, '2026-11-01', NULL, 162560, '최종액 우회 시도')$s$, sid), '최저임금 미달');
  PERFORM pg_temp.set(sid, 10320, '2026-11-01', 'hourly', '2026-11-14');
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('U-X2 11/01~11/14 정정 뒤 165,120 승인 가능', (q->>'gross')::int = 165120 AND (q->>'approvable')::boolean, q::text);
  PERFORM pg_temp.approve(sid);
  PERFORM pg_temp.ok('U-X2 승인 165,120 저장', (SELECT gross_amount FROM public.staff_wage_payments WHERE staff_id = sid) = 165120);
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('U-X2', false, SQLSTATE || ' ' || SQLERRM);
END $ux2$;
DO $ux2open$
DECLARE sid uuid := pg_temp.seed(10000);
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-04');
  PERFORM pg_temp.rejects('U-X2 무기한 계약: 11/15부터 10,320 은 2027 하한 10,700 으로 거절(§2.5-8 나, 합본 시험 준비와 다름)',
    format($s$SELECT pg_temp.set(%L, 10320, '2026-11-15')$s$, sid), '10,700');
END $ux2open$;

-- U-W11. 종료일 유무와 무관하게 SQL 예외로 거절한다. 먼저 연 다른 양식은 여러 번 보내도 만료 상태다.
DO $uw11$
DECLARE sid uuid; v bigint; q jsonb; h jsonb; form_a bigint; form_b bigint; until_day date; label text; a bigint;
BEGIN
  FOREACH until_day IN ARRAY ARRAY['2026-11-30'::date, NULL::date] LOOP
    sid := pg_temp.seed(10000, 'hourly', '2026-11-30', 'ended');
    PERFORM pg_temp.work(sid, '2026-11-06');
    label := 'U-W11 ' || coalesce(until_day::text, 'p_until NULL');
    v := pg_temp.ver(sid);
    h := public.staff_pay_rate_history(pg_temp.fid(), sid);
    form_a := (h->>'pay_version')::bigint;
    form_b := (public.staff_pay_rate_history(pg_temp.fid(), sid)->>'pay_version')::bigint;
    SELECT count(*) INTO a FROM public.audit_logs;
    BEGIN
      PERFORM pg_temp.set(sid, 10100, '2026-11-01', 'hourly', until_day, true, false, form_b);
      PERFORM pg_temp.ok(label || ' 10,100원 SQL 거절', false, '정상 반환');
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      PERFORM pg_temp.ok(label || ' 10,100원 SQL 거절', SQLERRM LIKE '%최저시급 10,320원%', SQLERRM);
    END;
    PERFORM pg_temp.ok(label || ' 판·거울·이력·감사 불변',
      pg_temp.ver(sid) = v AND (SELECT count(*) FROM public.audit_logs) = a
      AND (public.staff_pay_rate_history(pg_temp.fid(), sid) - 'pay_version') = (h - 'pay_version')
      AND (SELECT pay_rate FROM public.facility_staff WHERE id = sid) = 10000);
    PERFORM pg_temp.rejects(label || ' 옛 판 정정 거절', format($s$
      SELECT pg_temp.set(%L, 10320, '2026-11-01', 'hourly', '2026-11-30', false, false, %s)$s$, sid, v), 'STALE');
    PERFORM pg_temp.rejects(label || ' 옛 양식 재전송도 거절', format($s$
      SELECT pg_temp.set(%L, 10320, '2026-11-01', 'hourly', '2026-11-30', false, false, %s)$s$, sid, form_a), 'STALE');
    q := pg_temp.q(sid);
    PERFORM pg_temp.ok(label || ' 11월 80,000원·부족 2,560원 유지',
      q->>'gross' = '80000' AND q->>'shortfall_total' = '2560' AND NOT (q->>'approvable')::boolean);
    form_a := (public.staff_pay_rate_history(pg_temp.fid(), sid)->>'pay_version')::bigint;
    PERFORM pg_temp.set(sid, 10320, '2026-11-01', 'hourly', '2026-11-30', false, false, form_a);
    q := pg_temp.q(sid);
    PERFORM pg_temp.ok(label || ' 다시 열어 정정하면 82,560원', q->>'gross' = '82560'
      AND (q->>'approvable')::boolean AND pg_temp.ver(sid) = v + 1);
  END LOOP;
END $uw11$;
-- 원래 양식이 저장 판만 보내는 경로도, 11월 퇴사자와 재직자 모두 같은 거절이어야 한다.
DO $uw11_raw$
DECLARE sid uuid; v bigint; last_day date; label text;
BEGIN
  FOREACH last_day IN ARRAY ARRAY['2026-11-30'::date, NULL::date] LOOP
    label := 'U-W11 raw NULL ' || CASE WHEN last_day IS NULL THEN '재직자' ELSE '퇴사자' END;
    sid := pg_temp.seed(10000, 'hourly', last_day, CASE WHEN last_day IS NULL THEN 'active' ELSE 'ended' END);
    PERFORM pg_temp.work(sid, '2026-11-06');
    v := pg_temp.ver(sid);
    PERFORM pg_temp.rejects(label || ' 종료일 생략 시 최저시급 예외', format($s$
      SELECT public.set_staff_pay_rate(pg_temp.fid(), %L, 'hourly', 10100, '2026-11-01', %s, '정정', true)$s$, sid, v),
      '최저시급 10,320원');
    PERFORM pg_temp.rejects(label || ' 판만 보낸 옛 정정도 거절', format($s$
      SELECT pg_temp.set(%L, 10320, '2026-11-01', 'hourly', '2026-11-30', true, false, %s)$s$, sid, v), 'STALE');
    PERFORM pg_temp.ok(label || ' 판·11월 급여 유지', pg_temp.ver(sid) = v AND pg_temp.q(sid)->>'gross' = '80000');
  END LOOP;
END $uw11_raw$;
DO $uw11b$
DECLARE sid uuid := pg_temp.seed(10000, 'hourly', '2026-11-30', 'ended'); v bigint; q jsonb;
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-06');
  v := pg_temp.ver(sid);
  -- (나) 1판 경로(직접 쓰기, 퇴사 직원은 저장 검사가 건너뜀): 오늘 날짜 줄이 되어 11월에 닿지 않고 판이 오른다(K19)
  UPDATE public.facility_staff SET pay_rate = 10100 WHERE id = sid;
  PERFORM pg_temp.ok('U-W11 (나) 1판 직접 쓰기 = 오늘 날짜 줄, 판 +1',
    pg_temp.ver(sid) = v + 1 AND EXISTS (SELECT 1 FROM private.staff_pay_rates r WHERE r.staff_id = sid AND r.effective_from = (now() AT TIME ZONE 'Asia/Seoul')::date AND r.pay_rate = 10100 AND r.source = 'legacy'));
  PERFORM pg_temp.rejects('U-W11 (나) 옛 정정 양식은 판 불일치', format($s$SELECT pg_temp.set(%L, 10320, '2026-11-01', 'hourly', '2026-11-30', false, false, %s)$s$, sid, v), 'STALE');
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('U-W11 (나) 11월 80,000 그대로(K19)', (q->>'gross')::int = 80000 AND (q->>'shortfall_total')::int = 2560, q::text);
END $uw11b$;

-- 기간 정정 거절은 같은 날 줄 무효화·복원 줄을 남기지 않는다. 거절받은 양식에서 오타를 고칠 수 있다.
DO $uw12$
DECLARE sid uuid := pg_temp.seed(12000); v bigint; h jsonb; r jsonb; a bigint; other_id uuid := pg_temp.seed(12000);
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-06');
  PERFORM pg_temp.set(sid, 13000, '2026-11-01');
  v := pg_temp.ver(sid);
  h := public.staff_pay_rate_history(pg_temp.fid(), sid);
  SELECT count(*) INTO a FROM public.audit_logs;
  PERFORM pg_temp.rejects('U-W12 공란은 입력 오류', format($s$
    SELECT pg_temp.set(%L, NULL, '2026-11-01', 'hourly', '2026-11-30', true)$s$,sid),'금액');
  PERFORM pg_temp.ok('U-W12 입력 오류는 판 유지', pg_temp.ver(sid) = v);
  PERFORM pg_temp.rejects('U-W12 10,319원 최저시급 예외', format($s$
    SELECT pg_temp.set(%L, 10319, '2026-11-01', 'hourly', '2026-11-30', true)$s$,sid),'최저시급 10,320원');
  PERFORM pg_temp.ok('U-W12 같은 날 이전 줄 보존·복원 줄과 감사 없음',
    pg_temp.ver(sid) = v AND pg_temp.ver(other_id) = 0 AND (SELECT count(*) FROM public.audit_logs) = a
    AND (public.staff_pay_rate_history(pg_temp.fid(),sid) - 'pay_version') = (h - 'pay_version')
    AND pg_temp.q(sid)->>'gross' = '104000');
  sid := pg_temp.seed(10000, 'hourly', '2026-11-30', 'ended');
  PERFORM pg_temp.work(sid, '2026-11-06');
  v := (public.staff_pay_rate_history(pg_temp.fid(), sid)->>'pay_version')::bigint;
  PERFORM pg_temp.rejects('U-W12 퇴사자 오타는 P0001', format($s$
    SELECT pg_temp.set(%L, 10319, '2026-11-01', 'hourly', '2026-11-30', true, false, %s)$s$,sid,v),'최저시급 10,320원');
  r := pg_temp.set(sid, 10320, '2026-11-01', 'hourly', '2026-11-30', true, false, v);
  PERFORM pg_temp.ok('U-W12 같은 양식에서 10,320원으로 고쳐 저장', r->>'saved' = 'true'
    AND pg_temp.q(sid)->>'gross' = '82560' AND pg_temp.ver(sid) = 1);
END $uw12$;

-- ── U-X1 µs 경계·U-X3 해 넘김(조회값) ─────────────────────────────────────────────────────
DO $ux1$
DECLARE sid uuid := pg_temp.seed(10320); q jsonb;
BEGIN
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status, check_in_at, check_out_at, break_minutes)
  VALUES (pg_temp.fid(), sid, '2026-11-10', 'completed', '2026-11-10 09:00:00.000400+09', '2026-11-10 17:00:30.000300+09', 0);
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('U-X1 직원 481분 82,732', (q->>'minutes')::int = 481 AND (q->>'gross')::int = 82732, q::text);
  PERFORM pg_temp.approve(sid);
  PERFORM pg_temp.ok('U-X1 승인 저장 worked_minutes 481·82,732', (SELECT worked_minutes = 481 AND gross_amount = 82732 FROM public.staff_wage_payments WHERE staff_id = sid));
END $ux1$;
DO $ux3$
DECLARE sid uuid := pg_temp.seed(10320); q jsonb;
BEGIN
  PERFORM pg_temp.work(sid, '2026-12-31', 480, 0, '22:00');
  q := pg_temp.q(sid, '2026-12-01');
  PERFORM pg_temp.ok('U-X3 12월 82,560·기준 10,700·부족 3,040·막음', (q->>'gross')::int = 82560 AND (q->>'shortfall_total')::int = 3040
    AND (q->'below_minimum'->0->>'minimum_reference')::int = 10700 AND 'below_minimum' = ANY (pg_temp.codes(q)), q::text);
  PERFORM pg_temp.ok('U-X3 1월 0분(중복 없음)', (pg_temp.q(sid, '2027-01-01')->>'minutes')::int = 0);
END $ux3$;

-- ── U-X12 자동 마감은 같은 트랜잭션: 뒤에서 거절되면 마감도 남지 않는다 ───────────────────────────
DO $ux12$
DECLARE sid uuid := pg_temp.seed(12000); tok text; f uuid := pg_temp.fid();
BEGIN
  DELETE FROM public.attendance_period_closures WHERE facility_id = f AND period_month = '2026-11-01';
  PERFORM pg_temp.work(sid, '2026-11-10');
  tok := pg_temp.q(sid)->>'calc_token';
  PERFORM pg_temp.set(sid, 15000, '2026-11-01');   -- 다른 탭의 저장
  PERFORM pg_temp.rejects('U-X12 옛 토큰 거절', format($s$SELECT pg_temp.approve(%L, '2026-11-01', %L)$s$, sid, tok), '새로고침');
  PERFORM pg_temp.ok('U-X12 거절 뒤 마감·지급 행 0', NOT EXISTS (SELECT 1 FROM public.attendance_period_closures WHERE facility_id = f AND period_month = '2026-11-01')
    AND NOT EXISTS (SELECT 1 FROM public.staff_wage_payments WHERE staff_id = sid));
  PERFORM pg_temp.approve(sid);
  PERFORM pg_temp.ok('U-X12 새로고침 뒤 120,000 승인 + 마감 1건', (SELECT gross_amount FROM public.staff_wage_payments WHERE staff_id = sid) = 120000
    AND EXISTS (SELECT 1 FROM public.attendance_period_closures WHERE facility_id = f AND period_month = '2026-11-01' AND status = 'closed'));
  PERFORM pg_temp.rejects('U-X12 두 번째 승인은 "이미 승인됨"', format($s$SELECT pg_temp.approve(%L)$s$, sid), '이미 승인');
  PERFORM pg_temp.rejects('1판 서명 승인 거절(새로 열기)', format($s$SELECT public.transition_staff_wage_payment(%L, %L, '2026-11-01', 'approve', NULL::integer)$s$, f, sid), '새로 열어');
  PERFORM public.transition_staff_wage_payment(f, sid, '2026-11-01', 'mark_exported', NULL::integer);
  PERFORM pg_temp.ok('1판 서명 이체 준비는 저장값으로 진행', (SELECT status = 'exported' AND gross_amount = 120000 FROM public.staff_wage_payments WHERE staff_id = sid));
  PERFORM pg_temp.rejects('확정 행 금액 직접 변경 거절', format($s$UPDATE public.staff_wage_payments SET gross_amount = 1 WHERE staff_id = %L$s$, sid), '바꿀 수 없어요');
  PERFORM pg_temp.rejects('확정 행 상태 되돌림 거절', format($s$UPDATE public.staff_wage_payments SET status = 'approved' WHERE staff_id = %L$s$, sid), '순서로만');
  PERFORM pg_temp.rejects('RPC 밖 승인 INSERT 거절', format($s$INSERT INTO public.staff_wage_payments(facility_id, staff_id, period_month, pay_basis, pay_rate, gross_amount, net_amount, status) VALUES (%L, %L, '2026-10-01', 'hourly', 12000, 1, 1, 'approved')$s$, f, sid), '급여 승인');
END $ux12$;

-- ── 이력 표: 같은 날 재저장·보호·판 번호·동기화·시연·연쇄 삭제 ─────────────────────────────────
DO $hist$
DECLARE sid uuid := pg_temp.seed(12000); v bigint; n integer; demo_fac uuid; d uuid;
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-06');
  PERFORM pg_temp.set(sid, 14000, '2026-11-01');
  PERFORM pg_temp.set(sid, 15000, '2026-11-01');
  SELECT count(*) INTO n FROM private.staff_pay_rates WHERE staff_id = sid AND effective_from = '2026-11-01';
  PERFORM pg_temp.ok('K6 같은 날 재저장: 앞 줄 무효 + 새 줄(유효 1)', n = 2 AND (SELECT count(*) FROM private.staff_pay_rates WHERE staff_id = sid AND effective_from = '2026-11-01' AND voided_at IS NULL) = 1
    AND (pg_temp.q(sid)->>'gross')::int = 120000);
  PERFORM pg_temp.rejects('이력 단가 UPDATE 거절', format($s$UPDATE private.staff_pay_rates SET pay_rate = 1 WHERE staff_id = %L$s$, sid), '고칠 수 없어요');
  PERFORM pg_temp.rejects('이력 DELETE 거절(직원 행이 있을 때)', format($s$DELETE FROM private.staff_pay_rates WHERE staff_id = %L$s$, sid), '지울 수 없어요');
  v := pg_temp.ver(sid);
  UPDATE public.facility_staff SET name = '이름만', bank_name = '국민', account_last4 = '2222' WHERE id = sid;
  PERFORM pg_temp.ok('이름·계좌만: 판·이력 그대로(U-W18)', pg_temp.ver(sid) = v AND (SELECT count(*) FROM private.staff_pay_rates WHERE staff_id = sid) = 3);
  UPDATE public.facility_staff SET pay_rate = pay_rate WHERE id = sid;
  PERFORM pg_temp.ok('같은 값 재기록: 새 줄·판 없음', pg_temp.ver(sid) = v AND (SELECT count(*) FROM private.staff_pay_rates WHERE staff_id = sid) = 3);
  UPDATE public.facility_staff SET contract_end = '2027-06-30' WHERE id = sid;
  PERFORM pg_temp.ok('계약 날짜 변경: 판 +1', pg_temp.ver(sid) = v + 1);
  UPDATE public.facility_staff SET pay_version = 0 WHERE id = sid;
  PERFORM pg_temp.ok('판 번호는 내려가지 않음', pg_temp.ver(sid) = v + 1);
  PERFORM pg_temp.rejects('판 불일치 저장 거절(STALE)', format($s$SELECT pg_temp.set(%L, 16000, '2026-11-20', 'hourly', NULL, false, false, %s)$s$, sid, v), 'STALE');
  PERFORM pg_temp.rejects('미래 적용일 거절', format($s$SELECT pg_temp.set(%L, 16000, (now() AT TIME ZONE 'Asia/Seoul')::date + 1)$s$, sid), '미래');
  PERFORM pg_temp.rejects('계약 시작 전(1900-01-01) 거절', format($s$SELECT pg_temp.set(%L, 16000, '1900-01-01')$s$, sid), '계약 시작일');
  PERFORM pg_temp.rejects('낮춤은 확인·사유 필요', format($s$SELECT pg_temp.set(%L, 13000, '2026-11-01')$s$, sid), '낮춤 확인');
  -- 시연 사업장: 1판 경로 단가 쓰기 → 이력은 기준 줄 하나
  SELECT f.id INTO demo_fac FROM public.facilities f WHERE f.is_demo LIMIT 1;
  d := pg_temp.seed(18000, 'hourly', NULL, 'active', demo_fac);
  UPDATE public.facility_staff SET pay_rate = 25000 WHERE id = d;
  UPDATE public.facility_staff SET pay_rate = 18000 WHERE id = d;
  PERFORM pg_temp.ok('시연 사업장: 유효 이력 = 기준 줄 18,000 하나', (SELECT count(*) = 1 AND min(pay_rate) = 18000 AND bool_and(is_initial)
    FROM private.staff_pay_rates WHERE staff_id = d AND voided_at IS NULL));
  -- 시연 되살리기처럼 직원 행을 지우면 이력도 함께 지워진다(설계 질문 Q-P3-1: RESTRICT 대신 CASCADE)
  DELETE FROM public.facility_staff WHERE id = d;
  PERFORM pg_temp.ok('직원 삭제 연쇄: 이력 0, 오류 없음', NOT EXISTS (SELECT 1 FROM private.staff_pay_rates WHERE staff_id = d));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('이력 표', false, SQLSTATE || ' ' || SQLERRM);
END $hist$;

-- ── 첫 단가 확인(K7)·이관 멱등·근무자 노출 ─────────────────────────────────────────────────
DO $first$
DECLARE sid uuid := pg_temp.seed(NULL, NULL); r jsonb; v bigint;
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-06'); PERFORM pg_temp.work(sid, '2026-12-01');
  v := pg_temp.ver(sid);
  r := pg_temp.set(sid, 12000, '2026-12-01');
  PERFORM pg_temp.ok('U-P1 첫 단가: 확인 전 저장 0·영향 11/06 1건', (r->>'saved')::boolean IS FALSE AND (r->'affected'->>'count')::int = 1
    AND r->'affected'->'dates'->>0 = '2026-11-06' AND pg_temp.ver(sid) = v AND NOT EXISTS (SELECT 1 FROM private.staff_pay_rates WHERE staff_id = sid), r::text);
  PERFORM pg_temp.set(sid, 12000, '2026-12-01', 'hourly', NULL, false, true);
  PERFORM pg_temp.set(sid, 15000, '2026-12-01');
  PERFORM pg_temp.ok('U-P1 확인 뒤 11월 96,000·12월 120,000·기준 줄 입력일 12/01',
    (pg_temp.q(sid)->>'gross')::int = 96000 AND (pg_temp.q(sid, '2026-12-01')->>'gross')::int = 120000
    AND (SELECT entered_from FROM private.staff_pay_rates WHERE staff_id = sid AND is_initial AND voided_at IS NULL) = '2026-12-01');
END $first$;
DO $migr$
DECLARE before bigint; after bigint;
BEGIN
  SELECT count(*) INTO before FROM private.staff_pay_rates;
  INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, initial_confirmed, source, reason)
  SELECT s.facility_id, s.id, s.pay_basis, s.pay_rate, true, true, 'migration', '이관 당시 현재값'
  FROM public.facility_staff s
  WHERE s.worker_kind = 'staff' AND s.pay_basis IN ('hourly','daily','monthly') AND s.pay_rate > 0
    AND NOT EXISTS (SELECT 1 FROM private.staff_pay_rates r WHERE r.staff_id = s.id AND r.is_initial AND r.voided_at IS NULL);
  SELECT count(*) INTO after FROM private.staff_pay_rates;
  PERFORM pg_temp.ok('U-P22 이관 문장 다시 실행: 새 줄 0', before = after, before || '→' || after);
  PERFORM pg_temp.ok('U-P22 단가 있는 직원마다 유효 기준 줄 정확히 1',
    NOT EXISTS (SELECT 1 FROM public.facility_staff s WHERE s.worker_kind = 'staff' AND s.pay_rate > 0
      AND (SELECT count(*) FROM private.staff_pay_rates r WHERE r.staff_id = s.id AND r.is_initial AND r.voided_at IS NULL) <> 1));
END $migr$;
DO $worker$
DECLARE sid uuid := pg_temp.seed(12000); r jsonb; t text;
BEGIN
  UPDATE public.facility_staff SET worker_id = 'e0000000-0000-4000-8000-0000000000e1', bank_name = '국민', account_last4 = '1111' WHERE id = sid;
  PERFORM pg_temp.work(sid, '2026-11-10');
  PERFORM set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
  r := public.my_staff_month_pay('2026-11-01');
  t := r::text;
  PERFORM pg_temp.ok('U-X9 근무자 본인 카드 96,000, 계좌·토큰·사유·작성자 없음',
    t LIKE '%96000%' AND t NOT LIKE '%bank_name%' AND t NOT LIKE '%account_last4%' AND t NOT LIKE '%calc_token%'
    AND t NOT LIKE '%manual_reason%' AND t NOT LIKE '%created_by%' AND t NOT LIKE '%rate_id%', t);
  PERFORM pg_temp.rejects('U-X9 근무자는 관리자 목록 거절', $s$SELECT public.staff_month_pay_list('f0000000-0000-4000-8000-0000000000f1', '2026-11-01')$s$, '권한');
  PERFORM pg_temp.rejects('U-X9 근무자는 단가 저장 거절', format($s$SELECT pg_temp.set(%L, 15000, '2026-11-01')$s$, sid), '권한');
  PERFORM pg_temp.owner();
END $worker$;
-- U-X6(DB 몫): 같은 직원·같은 달이면 관리자 목록 = 근무자 카드 = 계산 = 승인 저장값 = calc_detail(금액·분). 확정 달은 저장값.
-- (화면·CSV 는 조각 4·5 — 여기서는 그 화면이 읽을 RPC 값까지)
CREATE FUNCTION pg_temp.row_on2(p_staff uuid, p_rate integer, p_from date) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source)
  VALUES (pg_temp.fid(), p_staff, 'hourly', p_rate, false, p_from, 'admin');
  PERFORM set_config('session_replication_role', 'origin', true);
END $$;
DO $ux6$
DECLARE sid uuid := pg_temp.seed(12000); q jsonb; q0 jsonb; l jsonb; m jsonb; p public.staff_wage_payments%ROWTYPE;
BEGIN
  -- 근무자 연결은 사업장마다 하나(uq_facility_staff_worker): 앞 블록의 연결을 풀고 이 직원에 잇는다(트랜잭션 안, 끝에 되돌림)
  UPDATE public.facility_staff SET worker_id = NULL WHERE facility_id = pg_temp.fid() AND worker_id = 'e0000000-0000-4000-8000-0000000000e1';
  UPDATE public.facility_staff SET worker_id = 'e0000000-0000-4000-8000-0000000000e1' WHERE id = sid;
  PERFORM pg_temp.row_on2(sid, 15000, '2026-11-15');
  PERFORM pg_temp.work(sid, '2026-11-10'); PERFORM pg_temp.work(sid, '2026-11-17', 485, 5);
  FOR i IN 1..2 LOOP
    q := pg_temp.q(sid);
    SELECT x->'pay' INTO l FROM jsonb_array_elements(public.staff_month_pay_list(pg_temp.fid(), '2026-11-01')->'rows') x WHERE x->>'staff_id' = sid::text;
    PERFORM set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
    SELECT x->'pay' INTO m FROM jsonb_array_elements(public.my_staff_month_pay('2026-11-01')->'rows') x WHERE x->>'staff_id' = sid::text;
    PERFORM pg_temp.owner();
    PERFORM pg_temp.ok('U-X6(DB) 관리자 목록 = 근무자 카드 = 계산 ' || CASE i WHEN 1 THEN '(초안 216,000)' ELSE '(확정 216,000)' END,
      l = q AND m->'gross' = q->'gross' AND m->'minutes' = q->'minutes' AND m->'days' = q->'days' AND m->'segments' = q->'segments'
      AND (q->>'gross')::int = 216000 AND q->>'state' = CASE i WHEN 1 THEN 'draft' ELSE 'frozen' END, (q->'segments')::text);
    IF i = 1 THEN q0 := q; PERFORM pg_temp.approve(sid); END IF;
  END LOOP;
  SELECT * INTO p FROM public.staff_wage_payments WHERE staff_id = sid;
  PERFORM pg_temp.ok('U-X6(DB) 승인 저장값 = calc_detail = 승인 전 계산(금액·분·일·구간·토큰)',
    p.gross_amount = (q0->>'gross')::int AND p.worked_minutes = (q0->>'minutes')::int AND p.worked_days = (q0->>'days')::int
    AND p.calc_detail = q0 AND p.calc_token = q0->>'calc_token' AND (q->'stored'->>'gross_amount')::int = p.gross_amount, p.calc_detail->>'gross');
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('U-X6(DB)', false, SQLSTATE || ' ' || SQLERRM);
END $ux6$;
SELECT pg_temp.ok('권한: anon·authenticated 는 private 스키마·이력 표·계산 함수에 권한 없음',
  NOT has_schema_privilege('anon', 'private', 'USAGE') AND NOT has_schema_privilege('authenticated', 'private', 'USAGE')
  AND NOT has_table_privilege('authenticated', 'private.staff_pay_rates', 'SELECT')
  AND NOT has_function_privilege('authenticated', 'private.staff_month_pay(uuid,uuid,date)', 'EXECUTE'));
SELECT pg_temp.ok('권한: 새 RPC 는 anon 실행 없음, authenticated 실행 있음',
  NOT has_function_privilege('anon', 'public.staff_month_pay_list(uuid,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.my_staff_month_pay(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.set_staff_pay_rate(uuid,uuid,text,integer,date,bigint,text,boolean,boolean,boolean,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.transition_staff_wage_payment(uuid,uuid,date,text,text,boolean,integer,text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.staff_month_pay_list(uuid,date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.set_staff_pay_rate(uuid,uuid,text,integer,date,bigint,text,boolean,boolean,boolean,date)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'public.staff_wage_payments', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.staff_wage_payments', 'UPDATE'));

-- ── 화면 조각(4·5) 시험이 금액을 보는 U-P 행의 DB 값: 2027 적용일은 오늘(2026-12) 기준 미래라 RPC 대신 고정 줄로 넣는다 ─────
CREATE FUNCTION pg_temp.row_on(p_staff uuid, p_basis text, p_rate integer, p_from date) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source)
  VALUES (pg_temp.fid(), p_staff, p_basis, p_rate, false, p_from, 'admin');
  PERFORM set_config('session_replication_role', 'origin', true);
END $$;
CREATE FUNCTION pg_temp.seg(p jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(format('%s %s×%s분/%s일=%s', s->>'pay_basis', s->>'pay_rate', s->>'minutes', s->>'days', coalesce(s->>'amount', '∅')), ' + ' ORDER BY o)
  FROM jsonb_array_elements(p->'segments') WITH ORDINALITY t(s, o) $$;
DO $up$
DECLARE s uuid; q jsonb; jan date := '2027-01-01';
BEGIN
  -- U-P5 A05: 12/01부터 월급 300만 → 330만, 11월 3,000,000
  s := pg_temp.seed(3000000, 'monthly'); PERFORM pg_temp.row_on(s, 'monthly', 3300000, '2026-12-01');
  q := pg_temp.q(s);
  PERFORM pg_temp.ok('U-P5 11월 월급 3,000,000(12/01 인상 무관)', (q->>'gross')::int = 3000000 AND (q->>'approvable')::boolean, pg_temp.seg(q));
  -- U-P12 L01: 1/4 에만 10,320 8시간, 1/15부터 10,700 → 82,560·기준 10,700·부족 3,040·막음·식은 실제 10,320
  s := pg_temp.seed(10320); PERFORM pg_temp.row_on(s, 'hourly', 10700, '2027-01-15'); PERFORM pg_temp.work(s, '2027-01-04');
  q := pg_temp.q(s, jan);
  PERFORM pg_temp.ok('U-P12 82,560·기준 10,700·부족 3,040·막음·식 10,320', (q->>'gross')::int = 82560 AND (q->>'shortfall_total')::int = 3040
    AND (q->'below_minimum'->0->>'minimum_reference')::int = 10700 AND 'below_minimum' = ANY (pg_temp.codes(q))
    AND q->'segments'->0->>'pay_rate' = '10320' AND jsonb_array_length(q->'segments') = 1, pg_temp.seg(q));
  s := pg_temp.seed(10320); PERFORM pg_temp.row_on(s, 'hourly', 10700, '2027-01-01'); PERFORM pg_temp.work(s, '2027-01-04');
  q := pg_temp.q(s, jan);
  PERFORM pg_temp.ok('U-P12 1/1부터 10,700 → 85,600 무경고', (q->>'gross')::int = 85600 AND (q->>'shortfall_total')::int = 0 AND (q->>'approvable')::boolean, pg_temp.seg(q));
  -- U-P13 L02: 1/10·1/20 각 8시간, 1/15 11,000 → 170,560·부족 3,040·막음(자동 증액 없음)
  s := pg_temp.seed(10320); PERFORM pg_temp.row_on(s, 'hourly', 11000, '2027-01-15');
  PERFORM pg_temp.work(s, '2027-01-10'); PERFORM pg_temp.work(s, '2027-01-20');
  q := pg_temp.q(s, jan);
  PERFORM pg_temp.ok('U-P13 170,560·부족 3,040·막음', (q->>'gross')::int = 170560 AND (q->>'shortfall_total')::int = 3040
    AND 'below_minimum' = ANY (pg_temp.codes(q)), pg_temp.seg(q));
  -- U-P14 L03·L04·L05: 인상일 1/01 → 176,000 / 2/01 → 165,120·부족 6,080·막음 / 1/15 인상 뒤에만 근무 → 88,000
  s := pg_temp.seed(10320); PERFORM pg_temp.row_on(s, 'hourly', 11000, '2027-01-01');
  PERFORM pg_temp.work(s, '2027-01-10'); PERFORM pg_temp.work(s, '2027-01-20'); q := pg_temp.q(s, jan);
  PERFORM pg_temp.ok('U-P14 L03 176,000 무경고', (q->>'gross')::int = 176000 AND (q->>'approvable')::boolean, pg_temp.seg(q));
  s := pg_temp.seed(10320); PERFORM pg_temp.row_on(s, 'hourly', 11000, '2027-02-01');
  PERFORM pg_temp.work(s, '2027-01-10'); PERFORM pg_temp.work(s, '2027-01-20'); q := pg_temp.q(s, jan);
  PERFORM pg_temp.ok('U-P14 L04 165,120·부족 6,080·막음', (q->>'gross')::int = 165120 AND (q->>'shortfall_total')::int = 6080
    AND 'below_minimum' = ANY (pg_temp.codes(q)), pg_temp.seg(q));
  s := pg_temp.seed(10320); PERFORM pg_temp.row_on(s, 'hourly', 11000, '2027-01-15');
  PERFORM pg_temp.work(s, '2027-01-20'); q := pg_temp.q(s, jan);
  PERFORM pg_temp.ok('U-P14 L05 88,000 무경고', (q->>'gross')::int = 88000 AND (q->>'approvable')::boolean, pg_temp.seg(q));
  -- U-P16 W01: 12/15부터 12,000 → 15,000, 12/10·12/17 → 216,000, 식 두 줄(15,000×16 아님)
  s := pg_temp.seed(12000); PERFORM pg_temp.row_on(s, 'hourly', 15000, '2026-12-15');
  PERFORM pg_temp.work(s, '2026-12-10'); PERFORM pg_temp.work(s, '2026-12-17'); q := pg_temp.q(s, '2026-12-01');
  PERFORM pg_temp.ok('U-P16 216,000·두 줄 96,000 + 120,000', (q->>'gross')::int = 216000 AND jsonb_array_length(q->'segments') = 2
    AND (q->'segments'->0->>'amount')::int = 96000 AND (q->'segments'->1->>'amount')::int = 120000, pg_temp.seg(q));
  -- U-P17 W02: 단위 혼합 달 → needs_final_gross, 금액·구간 금액 공란(240,000·0원 금지)
  s := pg_temp.seed(12000); PERFORM pg_temp.row_on(s, 'daily', 100000, '2026-11-15');
  PERFORM pg_temp.work(s, '2026-11-10'); PERFORM pg_temp.work(s, '2026-11-20'); q := pg_temp.q(s);
  PERFORM pg_temp.ok('U-P17 혼합 달: gross·구간 금액 공란, needs_final_gross mixed_basis', q->'gross' = 'null'::jsonb
    AND 'needs_final_gross' = ANY (pg_temp.codes(q)) AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'segments') x WHERE x->'amount' <> 'null'::jsonb),
    pg_temp.seg(q));
  -- U-P26: 15일 인상 전 10일에만 8시간 / 일급 하루 → 식은 실제 단가 한 줄(15,000·120,000 아님)
  s := pg_temp.seed(12000); PERFORM pg_temp.row_on(s, 'hourly', 15000, '2026-11-15'); PERFORM pg_temp.work(s, '2026-11-10'); q := pg_temp.q(s);
  PERFORM pg_temp.ok('U-P26 시급 12,000 × 480분 = 96,000 한 줄', pg_temp.seg(q) = 'hourly 12000×480분/1일=96000', pg_temp.seg(q));
  s := pg_temp.seed(100000, 'daily'); PERFORM pg_temp.row_on(s, 'daily', 120000, '2026-11-15'); PERFORM pg_temp.work(s, '2026-11-10'); q := pg_temp.q(s);
  PERFORM pg_temp.ok('U-P26 일급 100,000 × 1일 = 100,000 한 줄', pg_temp.seg(q) = 'daily 100000×480분/1일=100000' AND (q->>'gross')::int = 100000, pg_temp.seg(q));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('U-P 화면 행의 DB 값', false, SQLSTATE || ' ' || SQLERRM);
END $up$;

-- 반려 재현 1. 승인 직전의 자동액 공란과 수동 확정액을 구분한다. 자동액이 없는 구간은 그대로 비운다.
DO $manual$
DECLARE x record; sid uuid; q jsonb; p public.staff_wage_payments%ROWTYPE; old_token text;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('U-P8 월급→시급', 'monthly', 3000000, 'hourly', 12000, 1520000, 960),
    ('U-P8 일급→시급', 'daily',    100000, 'hourly', 15000,  220000, 960),
    ('U-P9 월급 변경', 'monthly', 3000000, 'monthly',3300000,3150000, 0),
    ('U-P23 시급→월급','hourly',    12000, 'monthly',3000000,1520000,960)
  ) t(label, b1, r1, b2, r2, final_amount, mins) LOOP
    sid := pg_temp.seed(x.r1, x.b1);
    IF x.mins > 0 THEN
      PERFORM pg_temp.work(sid, '2026-11-10');
      PERFORM pg_temp.work(sid, '2026-11-20');
    END IF;
    old_token := pg_temp.q(sid)->>'calc_token';
    PERFORM pg_temp.set(sid, x.r2, '2026-11-15', x.b2);
    q := pg_temp.q(sid);
    PERFORM pg_temp.ok(x.label || ' 초안 자동액 공란', q->'gross' = 'null'::jsonb
      AND pg_temp.codes(q) = ARRAY['needs_final_gross'] AND NOT (q->>'approvable')::boolean);
    IF x.label LIKE 'U-P23%' THEN
      PERFORM pg_temp.rejects('U-P23 옛 토큰 수동 승인 거절',
        format($s$SELECT pg_temp.approve(%L,'2026-11-01',%L,1520000,'월중 계약 변경 정산')$s$, sid, old_token), '새로고침');
    END IF;
    PERFORM pg_temp.approve(sid, '2026-11-01', q->>'calc_token', x.final_amount, '월중 계약 변경 정산');
    SELECT * INTO STRICT p FROM public.staff_wage_payments WHERE staff_id = sid AND period_month = '2026-11-01';
    PERFORM pg_temp.ok(x.label || ' U-X6 원장·상세·확정 조회 일치',
      p.status = 'approved' AND p.gross_amount = x.final_amount AND p.worked_minutes = x.mins
      AND p.calc_detail->'gross' = to_jsonb(p.gross_amount) AND p.calc_detail->'minutes' = to_jsonb(p.worked_minutes)
      AND p.calc_detail->'auto_gross' = 'null'::jsonb AND p.calc_detail->'manual_gross' = to_jsonb(p.gross_amount)
      AND p.calc_detail->'days' = to_jsonb(p.worked_days) AND p.calc_detail->'segments' = q->'segments'
      AND p.calc_token = q->>'calc_token' AND p.calc_detail->>'calc_token' = p.calc_token
      AND p.manual_reason = '월중 계약 변경 정산' AND pg_temp.q(sid)->'gross' = to_jsonb(p.gross_amount),
      format('ledger %s detail %s minutes %s', p.gross_amount, p.calc_detail->>'gross', p.worked_minutes));
  END LOOP;
END $manual$;

-- 반려 재현 3. 2d-G가 소유한 복합 UPDATE 거절이 이력·당일 급여까지 보호해야 한다.
DO $stale_bank$
DECLARE sid uuid := pg_temp.seed(10700); v bigint; d date := (now() AT TIME ZONE 'Asia/Seoul')::date; q jsonb; h jsonb;
BEGIN
  UPDATE public.facility_staff SET bank_name = '국민', account_last4 = '1111' WHERE id = sid;
  PERFORM pg_temp.work(sid, d);
  PERFORM pg_temp.set(sid, 12000, NULL);
  v := pg_temp.ver(sid);
  q := pg_temp.q(sid, date_trunc('month', d)::date);
  h := public.staff_pay_rate_history(pg_temp.fid(), sid);
  PERFORM pg_temp.rejects('U-W4b 옛 10,700원 양식의 계좌 수정 거절', format($s$
    UPDATE public.facility_staff SET pay_basis='hourly', pay_rate=10700, bank_name='우리', account_last4='2222' WHERE id=%L$s$, sid), '새로고침');
  PERFORM pg_temp.ok('U-W4b 거절 뒤 480분 96,000·기존 계좌·판·이력 유지',
    q->>'minutes' = '480' AND q->>'gross' = '96000' AND q = pg_temp.q(sid, date_trunc('month', d)::date)
    AND h = public.staff_pay_rate_history(pg_temp.fid(), sid)
    AND EXISTS (SELECT 1 FROM public.facility_staff WHERE id = sid AND pay_rate = 12000 AND pay_version = v
                  AND bank_name = '국민' AND account_last4 = '1111'));
  UPDATE public.facility_staff SET bank_name = '우리', account_last4 = '2222' WHERE id = sid;
  PERFORM pg_temp.ok('U-W4b 계좌 단독 수정 허용·급여 유지',
    q = pg_temp.q(sid, date_trunc('month', d)::date) AND h = public.staff_pay_rate_history(pg_temp.fid(), sid)
    AND EXISTS (SELECT 1 FROM public.facility_staff WHERE id = sid AND account_last4 = '2222'));
END $stale_bank$;

-- v2 B1/B2. 계약 밖도 세는 달에 모든 실제 단가와 계약 구간의 단가를 함께 판단한다.
DO $outside_mix$
DECLARE sid uuid; q jsonb; x record;
BEGIN
  FOR x IN SELECT * FROM (VALUES
    ('B1 일급→시급', 'daily', 100000, 'hourly', 12000, 2),
    ('B2 시급→일급', 'hourly', 12000, 'daily', 100000, 1)
  ) t(label, b1, r1, b2, r2, n) LOOP
    sid := pg_temp.seed(x.r1, x.b1);
    UPDATE public.facility_staff SET contract_start = '2026-11-20' WHERE id = sid;
    PERFORM pg_temp.work(sid, '2026-11-10');
    IF x.n = 2 THEN PERFORM pg_temp.work(sid, '2026-11-25'); END IF;
    PERFORM pg_temp.set(sid, x.r2, '2026-11-20', x.b2);
    q := pg_temp.q(sid);
    PERFORM pg_temp.ok(x.label || ' 입사 전 근태 포함·혼합 자동액 공란',
      q->'gross' = 'null'::jsonb AND NOT (q->>'approvable')::boolean AND pg_temp.codes(q) = ARRAY['needs_final_gross']
      AND q#>>'{blockers,0,detail,reason}' = 'mixed_basis' AND jsonb_array_length(q->'outside_contract') = 1
      AND (q->>'minutes')::integer = x.n * 480 AND jsonb_array_length(q->'segments') = x.n
      AND NOT EXISTS (SELECT FROM jsonb_array_elements(q->'segments') s WHERE s->'amount' IS DISTINCT FROM 'null'::jsonb), q->>'gross');
    PERFORM pg_temp.rejects(x.label || ' 자동 승인 차단', format('SELECT pg_temp.approve(%L)', sid), '최종 세전액');
  END LOOP;
END $outside_mix$;

-- v2 C1/C2. 계약 안 날짜 줄은 그대로 두고 입사 전 기준 줄만 바꿀 때도 세 검사를 적용한다.
DO $outside_guard$
DECLARE sid uuid := pg_temp.seed(12000); h jsonb; v bigint; r jsonb;
BEGIN
  UPDATE public.facility_staff SET contract_start = '2026-11-20' WHERE id = sid;
  PERFORM pg_temp.work(sid, '2026-11-10');
  PERFORM pg_temp.set(sid, 12000, '2026-11-20');
  h := public.staff_pay_rate_history(pg_temp.fid(), sid);
  v := pg_temp.ver(sid);
  PERFORM pg_temp.rejects('C1 입사 전 10,000원 하한 미달 거절', format($s$
    SELECT public.set_staff_pay_rate(pg_temp.fid(),%L,'hourly',10000,NULL,%s,NULL,false,false,true)$s$,sid,v),'최저시급');
  PERFORM pg_temp.rejects('C1 입사 전 11,000원 확인 누락 거절', format($s$
    SELECT public.set_staff_pay_rate(pg_temp.fid(),%L,'hourly',11000,NULL,%s,'조정',false,false,true)$s$,sid,v),'낮춤');
  PERFORM pg_temp.rejects('C1 입사 전 11,000원 사유 누락 거절', format($s$
    SELECT public.set_staff_pay_rate(pg_temp.fid(),%L,'hourly',11000,NULL,%s,NULL,true,false,true)$s$,sid,v),'사유');
  PERFORM pg_temp.ok('C1 거절 뒤 이력 불변·96,000원 유지', h = public.staff_pay_rate_history(pg_temp.fid(), sid)
    AND pg_temp.q(sid)->>'gross' = '96000');
  PERFORM public.set_staff_pay_rate(pg_temp.fid(),sid,'hourly',11000,NULL,pg_temp.ver(sid),'단가 정정 확인',true,false,true);
  PERFORM pg_temp.ok('C1 확인·사유 입력 뒤 88,000원', pg_temp.q(sid)->>'gross' = '88000');
  sid := pg_temp.seed(NULL, NULL);
  UPDATE public.facility_staff SET contract_start = '2026-11-20' WHERE id = sid;
  PERFORM pg_temp.work(sid, '2026-11-10');
  v := pg_temp.ver(sid);
  r := pg_temp.set(sid, 12000, '2026-11-20');
  PERFORM pg_temp.ok('C2 소급 확인 전 저장 0·11/10 96,000원 안내', r @> '{"saved":false,"needs_confirm_initial":true,"affected":{"count":1,"dates":["2026-11-10"],"amount":96000}}'
    AND pg_temp.ver(sid) = v AND NOT EXISTS (SELECT FROM private.staff_pay_rates WHERE staff_id = sid));
  PERFORM pg_temp.set(sid, 12000, '2026-11-20', 'hourly', NULL, false, true);
  PERFORM pg_temp.ok('C2 소급 확인 뒤 96,000원', pg_temp.q(sid)->>'gross' = '96000');
END $outside_guard$;

-- 퇴사 뒤라도 같은 달 급여에 들어가는 근무는 적용 단가가 낮아질 때 확인이 필요하다.
DO $after_end$
DECLARE sid uuid := pg_temp.seed(12000, 'hourly', '2026-11-20', 'ended'); q jsonb;
BEGIN
  PERFORM pg_temp.work(sid, '2026-11-25');
  PERFORM pg_temp.rejects('퇴사 뒤 완료 근무도 하한 검사', format($s$
    SELECT pg_temp.set(%L, 10000, '2026-11-20', 'hourly', NULL, true)$s$,sid),'최저시급');
  PERFORM pg_temp.rejects('퇴사 뒤 완료 근무도 낮춤 확인', format($s$
    SELECT pg_temp.set(%L, 11000, '2026-11-20')$s$,sid),'낮춤');
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('퇴사 뒤 같은 달 근무 96,000원 불변', q->>'gross' = '96000' AND pg_temp.ver(sid) = 0
    AND q#>>'{outside_contract,0,work_date}' = '2026-11-25');
END $after_end$;

-- 7차 v2: 근태 0일 월급 결근 공제(hospital_qa_1105 ⑫, 11/05 결정 4b) — 자동 전액 이하 최종액만, 넣으면 공제액·사유를 이력에 남긴다
DO $deduct$
DECLARE sid uuid; s2 uuid; s3 uuid; s4 uuid; s5 uuid; q jsonb; p public.staff_wage_payments%ROWTYPE; a jsonb;
BEGIN
  -- 근태는 첫 승인(11월 자동 마감) 전에 모두 넣는다
  sid := pg_temp.seed(3000000, 'monthly'); s2 := pg_temp.seed(3000000, 'monthly'); s3 := pg_temp.seed(3000000, 'monthly');
  s4 := pg_temp.seed(3000000, 'monthly'); PERFORM pg_temp.work(s4, '2026-11-10');
  s5 := pg_temp.seed(12000); PERFORM pg_temp.work(s5, '2026-11-10');
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('D0 근태 0일 월급 11월: 자동 전액 3,000,000·승인 가능·0일', (q->>'gross')::int = 3000000 AND (q->>'approvable')::boolean AND (q->>'days')::int = 0
    AND q#>>'{segments,0,pay_basis}' = 'monthly', pg_temp.seg(q));
  PERFORM pg_temp.rejects('D1 월급 초과(3,000,001) 거절', format('SELECT pg_temp.approve(%L, %L, NULL, 3000001)', sid, '2026-11-01'), '월급 3,000,000원 이하');
  PERFORM pg_temp.rejects('D2 0원 거절', format('SELECT pg_temp.approve(%L, %L, NULL, 0)', sid, '2026-11-01'), '1원 이상');
  PERFORM pg_temp.rejects('D2 음수 거절', format('SELECT pg_temp.approve(%L, %L, NULL, -1)', sid, '2026-11-01'), '1원 이상');
  PERFORM pg_temp.ok('D2 거절 뒤 지급 행 없음', NOT EXISTS (SELECT 1 FROM public.staff_wage_payments WHERE staff_id = sid));
  -- 사유 없이 공제: 기본 사유로 남는다
  PERFORM pg_temp.approve(sid, '2026-11-01', NULL, 2800000);
  SELECT * INTO p FROM public.staff_wage_payments WHERE staff_id = sid AND period_month = '2026-11-01';
  PERFORM pg_temp.ok('D3 공제 승인: 세전·지급 2,800,000·사유 기본값·상세에 공제 200,000·자동 3,000,000·구간 금액 공란',
    p.status = 'approved' AND p.gross_amount = 2800000 AND p.net_amount = 2800000 AND p.manual_reason = '근태 0일 월급 · 결근 공제'
    AND p.calc_detail->'deduction' @> '{"kind":"zero_attendance_monthly","amount":200000,"reason":"근태 0일 월급 · 결근 공제"}'
    AND (p.calc_detail->>'auto_gross')::int = 3000000 AND (p.calc_detail->>'manual_gross')::int = 2800000 AND (p.calc_detail->>'gross')::int = 2800000
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.calc_detail->'segments') x WHERE x->'amount' <> 'null'::jsonb)
    AND jsonb_array_length(p.calc_detail->'segments') = 1, p.gross_amount || ' ' || coalesce(p.manual_reason, '∅') || ' ' || coalesce(p.calc_detail->>'deduction', '∅'));
  SELECT l.after_data INTO a FROM public.audit_logs l WHERE l.entity_id = sid AND l.action = 'staff_wage_payment.approve' ORDER BY l.created_at DESC LIMIT 1;
  PERFORM pg_temp.ok('D3 감사 기록에 공제액·사유·자동 전액', a @> '{"gross_amount":2800000,"manual":true,"auto_gross":3000000,"deduction_amount":200000,"deduction_reason":"근태 0일 월급 · 결근 공제"}', a::text);
  q := pg_temp.q(sid);
  PERFORM pg_temp.ok('D3 확정 달 조회: 2,800,000·공제 200,000 표시·manual·확정 뒤 차액 없음(공제를 차액으로 안 봄)',
    q->>'state' = 'frozen' AND (q->>'gross')::int = 2800000 AND (q#>>'{stored,deduction_amount}')::int = 200000 AND (q#>>'{stored,manual}')::boolean
    AND q->'after_freeze_diff' = 'null'::jsonb, coalesce(q->>'after_freeze_diff', '∅'));
  PERFORM pg_temp.ok('D3 근무자 조회에는 사유·공제 칸이 없다', private.staff_month_pay_for_worker(q)::text NOT LIKE '%결근 공제%'
    AND NOT (private.staff_month_pay_for_worker(q)->'stored' ? 'manual_reason'));
  -- 사유를 넣으면 그 사유로
  PERFORM pg_temp.approve(s2, '2026-11-01', NULL, 2900000, '11/12 결근 1일');
  SELECT * INTO p FROM public.staff_wage_payments WHERE staff_id = s2 AND period_month = '2026-11-01';
  PERFORM pg_temp.ok('D4 사유 입력: 사유·공제 100,000 기록', p.gross_amount = 2900000 AND p.manual_reason = '11/12 결근 1일'
    AND p.calc_detail->'deduction' @> '{"amount":100000,"reason":"11/12 결근 1일"}', coalesce(p.manual_reason, '∅'));
  -- 월급 그대로(기록만 빠짐): 공제 없음, 자동 확정과 같다
  PERFORM pg_temp.approve(s3, '2026-11-01', NULL, 3000000, '넣어도 무시');
  SELECT * INTO p FROM public.staff_wage_payments WHERE staff_id = s3 AND period_month = '2026-11-01';
  PERFORM pg_temp.ok('D5 월급 그대로: 3,000,000·사유 없음·공제 없음·구간 금액 3,000,000', p.gross_amount = 3000000 AND p.manual_reason IS NULL
    AND NOT (p.calc_detail ? 'deduction') AND (p.calc_detail#>>'{segments,0,amount}')::int = 3000000, coalesce(p.manual_reason, '∅'));
  -- 근무가 있는 월급 달·시급 달은 최종액을 받지 않는다(운영 1105 와 같다: 근태 0일 월급만)
  PERFORM pg_temp.rejects('D6 근무 있는 월급 달 최종액 거절', format('SELECT pg_temp.approve(%L, %L, NULL, 2800000)', s4, '2026-11-01'), '자동으로 계산된 달은');
  PERFORM pg_temp.rejects('D7 시급 달 최종액 거절', format('SELECT pg_temp.approve(%L, %L, NULL, 90000)', s5, '2026-11-01'), '자동으로 계산된 달은');
  PERFORM pg_temp.approve(s4, '2026-11-01');
  PERFORM pg_temp.ok('D6 근무 있는 월급 달은 최종액 없이 3,000,000 자동 승인', (SELECT gross_amount FROM public.staff_wage_payments WHERE staff_id = s4) = 3000000);
END $deduct$;

-- 7차 v3: 결근·휴가 기록만 있는 월급 달도 '완료 근무 0일'이라 공제를 받는다(6차 화면과 같음). 지각 출근(퇴근 전)은 열린 근태라 막는다.
-- 화면(payroll.ts needsAttendanceCheck·deductionMax)이 이 결과와 같은 조건을 쓴다. 7월·6월은 다른 시험이 마감하지 않는 달.
-- 지각(퇴근 전)은 6월에 따로 둔다 — 같은 달에 열린 근태가 있으면 승인 직전 사업장 근태 마감이 그 달 전체를 막는다(6차와 같음).
DO $deduct_excluded$
DECLARE ab uuid; lv uuid; mx uuid; lt uuid; q jsonb; p public.staff_wage_payments%ROWTYPE; lbl text; sid uuid; n int;
BEGIN
  ab := pg_temp.seed(3000000, 'monthly'); lv := pg_temp.seed(3000000, 'monthly'); mx := pg_temp.seed(3000000, 'monthly'); lt := pg_temp.seed(3000000, 'monthly');
  INSERT INTO public.staff_attendances(facility_id, staff_id, work_date, status)
  SELECT pg_temp.fid(), x.sid, x.d, x.st FROM (VALUES
    (ab, date '2026-07-06', 'absent'), (ab, date '2026-07-07', 'absent'),
    (lv, date '2026-07-06', 'leave'), (lv, date '2026-07-07', 'leave'), (lv, date '2026-07-08', 'leave'),
    (mx, date '2026-07-06', 'absent'), (mx, date '2026-07-07', 'leave')) AS x(sid, d, st);
  PERFORM pg_temp.work(lt, '2026-06-08', 0, 0, '09:20', 'working');
  UPDATE public.staff_attendances SET status = 'late' WHERE staff_id = lt;
  FOR lbl, sid, n IN SELECT * FROM (VALUES ('결근 전부', ab, 2), ('휴가 전부', lv, 3), ('결근+휴가', mx, 2)) AS t(l, s, c) LOOP
    q := pg_temp.q(sid, '2026-07-01');
    PERFORM pg_temp.ok('D8 ' || lbl || ': 완료 0일·제외 ' || n || '건·자동 3,000,000·월급 구간·막는 것 없음',
      (q->>'days')::int = 0 AND (q->>'excluded_count')::int = n AND (q->>'gross')::int = 3000000 AND (q->>'approvable')::boolean
      AND jsonb_array_length(q->'lines') = n AND q#>>'{segments,0,pay_basis}' = 'monthly', q::text);
  END LOOP;
  PERFORM pg_temp.approve(ab, '2026-07-01', NULL, 2800000, '7/6·7/7 결근');
  SELECT * INTO p FROM public.staff_wage_payments WHERE staff_id = ab AND period_month = '2026-07-01';
  PERFORM pg_temp.ok('D8 결근 전부: 공제 승인 2,800,000·공제 200,000·사유', p.gross_amount = 2800000 AND p.manual_reason = '7/6·7/7 결근'
    AND p.calc_detail->'deduction' @> '{"amount":200000}', coalesce(p.manual_reason, '∅'));
  PERFORM pg_temp.approve(lv, '2026-07-01', NULL, 3000000);
  PERFORM pg_temp.ok('D8 휴가 전부: 월급 그대로 승인 3,000,000·공제 없음', (SELECT gross_amount = 3000000 AND NOT (calc_detail ? 'deduction')
    FROM public.staff_wage_payments WHERE staff_id = lv AND period_month = '2026-07-01'));
  q := pg_temp.q(lt, '2026-06-01');
  PERFORM pg_temp.ok('D8 지각만(퇴근 전): 열린 근태 blocker·승인 불가', 'open_attendance' = ANY (pg_temp.codes(q)) AND NOT (q->>'approvable')::boolean
    AND (q->>'days')::int = 0, q::text);
  PERFORM pg_temp.rejects('D8 지각만(퇴근 전): 공제 최종액도 거절', format('SELECT pg_temp.approve(%L, %L, NULL, 2800000)', lt, '2026-06-01'), '먼저 정리해 주세요');
  PERFORM pg_temp.ok('D8 지각만: 거절 뒤 지급 행 없음', NOT EXISTS (SELECT 1 FROM public.staff_wage_payments WHERE staff_id = lt));
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.ok('D8 결근·휴가 0일 월급', false, SQLSTATE || ' ' || SQLERRM);
END $deduct_excluded$;

-- 7차 v3: 직원 카드의 오늘 단가는 거울 칸(facility_staff.pay_rate)이 아니라 이력의 오늘 줄이다.
-- 미래 적용일이 지난 상황 = 거울 칸은 그대로인데 오늘 이전 적용일의 날짜 줄이 있음(트리거 없이 줄만 넣어 재현).
DO $today_list$
DECLARE sid uuid; t date := (now() AT TIME ZONE 'Asia/Seoul')::date; l jsonb; e jsonb;
BEGIN
  sid := pg_temp.seed(3000000, 'monthly');
  INSERT INTO private.staff_pay_rates(facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source)
  VALUES (pg_temp.fid(), sid, 'monthly', 3200000, false, t - 1, 'admin'), (pg_temp.fid(), sid, 'monthly', 3500000, false, t + 1, 'admin');
  l := public.staff_pay_today_list(pg_temp.fid());
  SELECT x INTO e FROM jsonb_array_elements(l) x WHERE x->>'staff_id' = sid::text;
  PERFORM pg_temp.ok('T1 오늘 단가 목록: 어제 적용 3,200,000(거울 칸 3,000,000·내일 3,500,000 아님)·이력 화면 today_rate 와 같음',
    e->>'pay_basis' = 'monthly' AND (e->>'pay_rate')::int = 3200000
    AND (SELECT pay_rate FROM public.facility_staff WHERE id = sid) = 3000000
    AND public.staff_pay_rate_history(pg_temp.fid(), sid)->'today_rate' = jsonb_build_object('pay_basis', 'monthly', 'pay_rate', 3200000), coalesce(e::text, '∅'));
  PERFORM pg_temp.ok('T1 단기 근무자·퇴사자는 목록에 없음', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(l) x
    JOIN public.facility_staff s ON s.id::text = x->>'staff_id' WHERE s.worker_kind <> 'staff' OR s.status = 'ended'));
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}', true);
  PERFORM pg_temp.rejects('T1 권한 없는 계정 거절', format('SELECT public.staff_pay_today_list(%L)', pg_temp.fid()), '급여 관리 권한');
  PERFORM pg_temp.owner();
EXCEPTION WHEN OTHERS THEN PERFORM pg_temp.owner(); PERFORM pg_temp.ok('T1 오늘 단가 목록', false, SQLSTATE || ' ' || SQLERRM);
END $today_list$;

-- 결과
SELECT case_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, detail FROM sp_result ORDER BY no;
SELECT format('SUMMARY pass=%s fail=%s', count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) AS summary FROM sp_result;
DO $end$ BEGIN
  IF EXISTS (SELECT 1 FROM sp_result WHERE NOT ok) THEN RAISE EXCEPTION 'staff_pay 시험 실패 %건', (SELECT count(*) FROM sp_result WHERE NOT ok); END IF;
END $end$;
ROLLBACK;
