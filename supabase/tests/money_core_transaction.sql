-- 돈 P0 조각 2(…_money_core.sql) 시험 — 모든 마이그레이션을 올린 DB 사본에서 한 트랜잭션으로 돌리고 되돌린다.
-- 결과: 행마다 (case_id, ok, detail). 마지막 줄 'SUMMARY pass=… fail=…'. 실패가 있으면 마지막 문장이 예외를 낸다.
-- 시험 시각: 저장 검사의 '오늘'은 DB now() 의 KST 날짜다. 기대값은 오늘이 2026-12-21~2026-12-30 일 때의 값이다(U-W3 의 12/31 종료 등).
-- 근거: 설계_최종.md §5.3(U-W3~W7·W16·W17·W18·W20·W21) · §5.4(U-X1 단기·U-X11) · §5.3.1(G1~G9·W1) · §4 단계 2(1판과 같은 단기 지급액).
BEGIN;
SET LOCAL client_min_messages = warning;
-- 7차 합본: 6차의 정원 트리거(20261222232000_facility_staff_capacity_guard)가 시험 직원 씨앗을 '관리 인원 30명' 으로 막는다.
-- 이 시험은 정원이 아니라 돈 계산을 본다 — 이 트랜잭션 안에서만 끄고 끝의 ROLLBACK 으로 되돌린다(정원은 conflex 시험이 본다).
ALTER TABLE public.facility_staff DISABLE TRIGGER zz_facility_staff_capacity_guard;
CREATE TEMP TABLE mc_result(no serial PRIMARY KEY, case_id text NOT NULL, ok boolean NOT NULL, detail text);
CREATE TEMP TABLE mc_ids(case_id text PRIMARY KEY, ids uuid[] NOT NULL);

CREATE FUNCTION pg_temp.ok(p_case text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO mc_result(case_id, ok, detail) VALUES (p_case, coalesce(p_ok, false), p_detail);
$$;
CREATE FUNCTION pg_temp.rejects(p_case text, p_sql text, p_code text, p_contains text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.ok(p_case, SQLSTATE = p_code AND position(p_contains IN SQLERRM) > 0, SQLSTATE || ' ' || SQLERRM);
    RETURN;
  END;
  PERFORM pg_temp.ok(p_case, false, 'no error (expected ' || p_code || ' "' || p_contains || '")');
END $$;
CREATE FUNCTION pg_temp.accepts(p_case text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.ok(p_case, false, SQLSTATE || ' ' || SQLERRM);
    RETURN;
  END;
  PERFORM pg_temp.ok(p_case, n = 1, 'rows=' || n);
END $$;

-- 사업장: 로컬 1판 사본의 QA실제병원(일반 사업장, 시연 아님). 관리자 a…0a 로 RPC 를 부른다.
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
CREATE FUNCTION pg_temp.fid() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT 'f0000000-0000-4000-8000-0000000000f1'::uuid $$;

-- 고정 자료는 트리거를 끄고 넣는다(단가 스냅숏·휴게 자동 채움이 시험 값을 바꾸지 않게). 저장 검사 시험에서는 다시 켠다.
SET LOCAL session_replication_role = replica;
CREATE FUNCTION pg_temp.gig(p_n integer, p_rate integer DEFAULT 12000, p_kind text DEFAULT 'gig') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.facility_staff(id, facility_id, name, role, status, worker_kind, engagement_type, pay_basis, pay_rate)
  VALUES (('c2000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid, pg_temp.fid(), 'mc-' || p_kind || '-' || p_n, 'rn', 'active', p_kind, 'temporary', 'hourly', p_rate)
  RETURNING id;
$$;
CREATE FUNCTION pg_temp.att(p_staff uuid, p_work date, p_in text, p_out text, p_break integer, p_basis text, p_rate integer, p_status text DEFAULT 'completed')
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.staff_attendances(id, facility_id, staff_id, work_date, status, check_in_at, check_out_at, break_minutes, pay_basis_snapshot, pay_rate_snapshot)
  VALUES (gen_random_uuid(), pg_temp.fid(), p_staff, p_work, p_status, p_in::timestamptz, p_out::timestamptz, p_break, p_basis, p_rate)
  RETURNING id;
$$;
CREATE FUNCTION pg_temp.keep(p_case text, p_ids uuid[]) RETURNS void LANGUAGE sql AS $$ INSERT INTO mc_ids VALUES (p_case, p_ids) $$;
CREATE FUNCTION pg_temp.ids(p_case text) RETURNS uuid[] LANGUAGE sql AS $$ SELECT ids FROM mc_ids WHERE case_id = p_case $$;
CREATE FUNCTION pg_temp.preview(p_case text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.gig_pay_preview(pg_temp.fid(), pg_temp.ids(p_case)) $$;
-- 지급액·부족 합계·확인 대상 수를 한 번에 본다.
CREATE FUNCTION pg_temp.expect_pay(p_case text, p_amount integer, p_shortfall integer, p_review integer DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  r := pg_temp.preview(p_case);
  PERFORM pg_temp.ok(p_case,
    (r->>'amount')::integer = p_amount AND (r->>'shortfallTotal')::integer = p_shortfall AND (r->>'reviewCount')::integer = p_review,
    format('amount=%s shortfall=%s review=%s ref=%s below=%s', r->>'amount', r->>'shortfallTotal', r->>'reviewCount', r->>'minimumReference', r->>'belowMinimumCount'));
END $$;

-- ── 부품 함수 ────────────────────────────────────────────────────────────────
SELECT pg_temp.ok('part paid_minutes µs 경계(U-X1) 481', private.paid_minutes('2026-11-02 09:00:00.000400+09', '2026-11-02 17:00:30.000300+09', 0) = 481);
SELECT pg_temp.ok('part paid_minutes 휴게 60 → 480', private.paid_minutes('2026-11-02 09:00+09', '2026-11-02 18:00+09', 60) = 480);
SELECT pg_temp.ok('part paid_minutes 휴게 > 분 → 0 (#35)', private.paid_minutes('2026-11-02 09:00+09', '2026-11-02 09:20+09', 30) = 0);
SELECT pg_temp.ok('part paid_minutes 휴게 NULL·음수는 0 으로', private.paid_minutes('2026-11-02 09:00+09', '2026-11-02 18:00+09', NULL) = 540
  AND private.paid_minutes('2026-11-02 09:00+09', '2026-11-02 18:00+09', -5) = 540);
SELECT pg_temp.ok('part paid_minutes 퇴근 없음 → NULL', private.paid_minutes('2026-11-02 09:00+09', NULL, 0) IS NULL);
SELECT pg_temp.ok('part paid_minutes 세션 시간대와 무관', (SELECT bool_and(v = 481) FROM (
  SELECT private.paid_minutes('2026-11-02 09:00:00.000400+09', '2026-11-02 17:00:30.000300+09', 0) v) x));
SELECT pg_temp.ok('part 부품 변동성(paid·elapsed IMMUTABLE, reference·open_end·기간 STABLE)', (
  SELECT string_agg(proname || '=' || provolatile::text, ',' ORDER BY proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (nspname = 'private' AND proname IN ('paid_minutes','elapsed_minutes','minimum_wage_reference','minimum_wage_open_contract_end'))
     OR (nspname = 'public' AND proname = 'minimum_hourly_wage_for_period'))
  = 'elapsed_minutes=i,minimum_hourly_wage_for_period=s,minimum_wage_open_contract_end=s,minimum_wage_reference=s,paid_minutes=i');
SELECT pg_temp.ok('part reference 자정 정각 퇴근은 2026 만(U-X11·합본 3)', private.minimum_wage_reference('2026-12-31 16:00+09', '2027-01-01 00:00+09') = 10320);
SELECT pg_temp.ok('part reference 자정 뒤 1µs 퇴근은 2027 포함(§2.6 퇴근 − 1µs, ms 로 자르지 않음)', private.minimum_wage_reference('2026-12-31 16:00+09', '2027-01-01 00:00:00.000001+09') = 10700);
SELECT pg_temp.ok('part reference 12/31 23:59:59.9999 퇴근은 2026 만', private.minimum_wage_reference('2026-12-31 16:00+09', '2026-12-31 23:59:59.9999+09') = 10320);
SELECT pg_temp.ok('part reference 자정 1ms 뒤 퇴근은 2027 포함', private.minimum_wage_reference('2026-12-31 16:00+09', '2027-01-01 00:00:00.001+09') = 10700);
SELECT pg_temp.ok('part reference 자정 뒤 근무 2027', private.minimum_wage_reference('2027-01-01 00:00+09', '2027-01-01 08:00+09') = 10700);
SELECT pg_temp.ok('part reference UTC 12/31 14:59:59 퇴근 = KST 12/31(W1)', private.minimum_wage_reference('2026-12-31 06:59:59Z', '2026-12-31 14:59:59Z') = 10320);
SELECT pg_temp.ok('part reference UTC 12/31 15:00 출근 = KST 1/1(W1)', private.minimum_wage_reference('2026-12-31 15:00:00Z', '2026-12-31 23:00:00Z') = 10700);
SELECT pg_temp.ok('part reference 2027→2028 밤샘은 등록된 2027 기준', private.minimum_wage_reference('2027-12-31 22:00+09', '2028-01-01 06:00+09') = 10700);
SELECT pg_temp.ok('part reference 미등록 해만 → NULL(판정 보류 M8)', private.minimum_wage_reference('2028-03-02 09:00+09', '2028-03-02 17:00+09') IS NULL);
SELECT pg_temp.ok('part reference 퇴근 없음 → NULL', private.minimum_wage_reference('2027-01-04 09:00+09', NULL) IS NULL);
SELECT pg_temp.ok('part open_contract_end = 2027-12-31', private.minimum_wage_open_contract_end() = DATE '2027-12-31');
SELECT pg_temp.ok('part 기간 최저시급 2026 = 10320', public.minimum_hourly_wage_for_period('2026-12-21', '2026-12-31') = 10320);
SELECT pg_temp.ok('part 기간 최저시급 해 넘김 = 10700', public.minimum_hourly_wage_for_period('2026-12-31', '2027-01-01') = 10700);
SELECT pg_temp.rejects('part 기간 최저시급 2028 미등록(1판 문구)', $q$SELECT public.minimum_hourly_wage_for_period('2028-01-01','2028-01-01')$q$, 'P0001', '2028년 최저시급 기준이 등록되지 않아 저장할 수 없어요');
SELECT pg_temp.rejects('part 기간 최저시급 거꾸로(1판 문구)', $q$SELECT public.minimum_hourly_wage_for_period('2027-01-02','2027-01-01')$q$, 'P0001', '근무 기간을 확인해 주세요');
SELECT pg_temp.rejects('part 기간 최저시급 무한 날짜', $q$SELECT public.minimum_hourly_wage_for_period('2026-12-21','infinity')$q$, 'P0001', '근무 기간을 확인해 주세요');
SELECT pg_temp.ok('part 최저임금 표 씨앗 = 2026 10320 · 2027 10700 뿐', (SELECT string_agg(year || ':' || hourly_wage, ',' ORDER BY year) FROM private.minimum_wage_rates) = '2026:10320,2027:10700');

-- ── 권한 ──────────────────────────────────────────────────────────────────
SELECT pg_temp.ok('perm private 스키마 사용 권한 anon·authenticated 없음', NOT has_schema_privilege('anon', 'private', 'USAGE') AND NOT has_schema_privilege('authenticated', 'private', 'USAGE'));
SELECT pg_temp.ok('perm private 함수·표 직접 실행·읽기 없음', NOT has_function_privilege('authenticated', 'private.paid_minutes(timestamptz,timestamptz,integer)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.minimum_wage_reference(timestamptz,timestamptz)', 'EXECUTE')
  AND NOT has_table_privilege('authenticated', 'private.minimum_wage_rates', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'private.minimum_wage_rates', 'INSERT'));
SELECT pg_temp.ok('perm gig_pay_preview: anon 실행 없음, authenticated 있음', NOT has_function_privilege('anon', 'public.gig_pay_preview(uuid,uuid[])', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.gig_pay_preview(uuid,uuid[])', 'EXECUTE'));
SELECT pg_temp.ok('perm gig_recorded_pay_items: 앱 역할 실행 없음(1판 그대로)', NOT has_function_privilege('authenticated', 'public.gig_recorded_pay_items(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.gig_recorded_pay_items(uuid[])', 'EXECUTE'));
SELECT pg_temp.ok('perm 기간 최저시급: authenticated 실행 유지, anon 없음(1판 그대로)', has_function_privilege('authenticated', 'public.minimum_hourly_wage_for_period(date,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.minimum_hourly_wage_for_period(date,date)', 'EXECUTE'));

-- ── 단기 지급(U-W16 G1~G9 · W1 · U-W20·W21 · U-X1 · U-X11) ─────────────────────────────
SELECT pg_temp.keep('U-W16 G1 휴게 60 2027 10,320', ARRAY[pg_temp.att(pg_temp.gig(1), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 18:00+09', 60, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W16 G2 12/31 22~1/1 06 10,320', ARRAY[pg_temp.att(pg_temp.gig(2), '2026-12-31', '2026-12-31 22:00+09', '2027-01-01 06:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W16 G3 20시간 10,320(1월 12시간만 미달) + 8시간 12,000', ARRAY[
  pg_temp.att(pg_temp.gig(3), '2026-12-28', '2026-12-28 09:00+09', '2026-12-28 17:00+09', 0, 'hourly', 10320),
  pg_temp.att('c2000000-0000-4000-8000-000000000003', '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 21:00+09', 0, 'hourly', 10320),
  pg_temp.att('c2000000-0000-4000-8000-000000000003', '2027-01-05', '2027-01-05 09:00+09', '2027-01-05 17:00+09', 0, 'hourly', 12000)]);
SELECT pg_temp.keep('U-W16 G4 2026 10,320 8시간', ARRAY[pg_temp.att(pg_temp.gig(4), '2026-12-30', '2026-12-30 09:00+09', '2026-12-30 17:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W16 G5 2027 10,700 8시간', ARRAY[pg_temp.att(pg_temp.gig(5), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 17:00+09', 0, 'hourly', 10700)]);
SELECT pg_temp.keep('U-W16 G6 휴게 기록 없음 9시간 10,320', ARRAY[pg_temp.att(pg_temp.gig(6), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 18:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W16 G7 12월 10,000 + 1월 10,320', ARRAY[
  pg_temp.att(pg_temp.gig(7), '2026-12-29', '2026-12-29 09:00+09', '2026-12-29 17:00+09', 0, 'hourly', 10000),
  pg_temp.att('c2000000-0000-4000-8000-000000000007', '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 17:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W16 G8 10,320 8시간 + 일급 90,000(기지급 8시간 제외)', ARRAY[
  pg_temp.att(pg_temp.gig(8), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 17:00+09', 0, 'hourly', 10320),
  pg_temp.att('c2000000-0000-4000-8000-000000000008', '2027-01-05', '2027-01-05 09:00+09', '2027-01-05 17:00+09', 0, 'daily', 90000)]);
SELECT pg_temp.att('c2000000-0000-4000-8000-000000000008', '2027-01-03', '2027-01-03 09:00+09', '2027-01-03 17:00+09', 0, 'hourly', 10320); -- 기지급분(넘기지 않음)
SELECT pg_temp.keep('U-W16 G9 단가 스냅숏 없음', ARRAY[pg_temp.att(pg_temp.gig(9), '2026-12-15', '2026-12-15 09:00+09', '2026-12-15 17:00+09', 0, NULL, NULL)]);
SELECT pg_temp.keep('U-W17 W1 12/31·1/1 각 8시간 10,320', ARRAY[
  pg_temp.att(pg_temp.gig(10), '2026-12-31', '2026-12-31 15:59:59+09', '2026-12-31 23:59:59+09', 0, 'hourly', 10320),
  pg_temp.att('c2000000-0000-4000-8000-000000000010', '2027-01-01', '2027-01-01 00:00:00+09', '2027-01-01 08:00:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W20 11월 09~18 휴게 60', ARRAY[pg_temp.att(pg_temp.gig(11), '2026-11-09', '2026-11-09 09:00+09', '2026-11-09 18:00+09', 60, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W20 11/30 22~12/01 07 휴게 60', ARRAY[pg_temp.att(pg_temp.gig(12), '2026-11-30', '2026-11-30 22:00+09', '2026-12-01 07:00+09', 60, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W20 휴게가 분보다 큼', ARRAY[pg_temp.att(pg_temp.gig(13), '2026-11-10', '2026-11-10 09:00+09', '2026-11-10 09:20+09', 30, 'hourly', 10320)]);
SELECT pg_temp.keep('U-W21 #33 130분 12,345', ARRAY[pg_temp.att(pg_temp.gig(14), '2026-11-11', '2026-11-11 10:00+09', '2026-11-11 12:10+09', 0, 'hourly', 12345)]);
SELECT pg_temp.keep('U-W21 #36 240분 10,320', ARRAY[pg_temp.att(pg_temp.gig(15), '2026-11-12', '2026-11-12 10:00+09', '2026-11-12 14:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.gig(16);
SELECT pg_temp.keep('U-W21 #37 20일 9,600분 10,320', (SELECT array_agg(pg_temp.att('c2000000-0000-4000-8000-000000000016', d::date,
    (d::date || ' 09:00+09'), (d::date || ' 17:00+09'), 0, 'hourly', 10320) ORDER BY d)
  FROM generate_series(DATE '2026-11-01', DATE '2026-11-20', interval '1 day') d));
SELECT pg_temp.gig(17);
SELECT pg_temp.att('c2000000-0000-4000-8000-000000000017', '2026-11-02', '2026-11-02 09:00+09', '2026-11-02 17:00+09', 0, 'hourly', 10320, 'late');
SELECT pg_temp.keep('U-W21 #38 late 제외 완료 480분', ARRAY[pg_temp.att('c2000000-0000-4000-8000-000000000017', '2026-11-03', '2026-11-03 09:00+09', '2026-11-03 17:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.gig(18);
SELECT pg_temp.att('c2000000-0000-4000-8000-000000000018', '2026-10-30', '2026-10-30 09:00+09', '2026-10-30 18:00+09', 30, 'hourly', 10320); -- 10월분(넘기지 않음)
SELECT pg_temp.keep('U-W21 #39 11월 540분 휴게 30', ARRAY[pg_temp.att('c2000000-0000-4000-8000-000000000018', '2026-11-04', '2026-11-04 09:00+09', '2026-11-04 18:00+09', 30, 'hourly', 10320)]);
SELECT pg_temp.keep('U-X1 단기 09:00:00.000400~17:00:30.000300', ARRAY[pg_temp.att(pg_temp.gig(19), '2026-11-02', '2026-11-02 09:00:00.000400+09', '2026-11-02 17:00:30.000300+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-X1 단기 8시간 30초 + 별도 29초', ARRAY[
  pg_temp.att(pg_temp.gig(20), '2026-11-02', '2026-11-02 09:00:00+09', '2026-11-02 17:00:30+09', 0, 'hourly', 10320),
  pg_temp.att('c2000000-0000-4000-8000-000000000020', '2026-11-03', '2026-11-03 18:00:00+09', '2026-11-03 18:00:29+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-X11 2027 8시간 10,320', ARRAY[pg_temp.att(pg_temp.gig(21), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 17:00+09', 0, 'hourly', 10320)]);
SELECT pg_temp.keep('U-X11 12/31 자정 정각 종료', ARRAY[pg_temp.att(pg_temp.gig(22), '2026-12-31', '2026-12-31 16:00+09', '2027-01-01 00:00+09', 0, 'hourly', 10320)]);
-- A-11(2026-12-20) 짧은 근무: 금액 규칙은 1판 그대로 — 일급 0분도 1일, 시급 29초는 0분, 혼합·스냅숏 없음은 확인 대상(앱 시험 patch09 의 금액을 DB 로 확인)
SELECT pg_temp.keep('A-11 일급 0분·29분·30분', ARRAY[
  pg_temp.att(pg_temp.gig(31), '2026-12-01', '2026-12-01 09:00+09', '2026-12-01 09:00+09', 0, 'daily', 100000),
  pg_temp.att('c2000000-0000-4000-8000-000000000031', '2026-12-02', '2026-12-02 09:00+09', '2026-12-02 09:29+09', 0, 'daily', 100000),
  pg_temp.att('c2000000-0000-4000-8000-000000000031', '2026-12-03', '2026-12-03 09:00+09', '2026-12-03 09:30+09', 0, 'daily', 100000)]);
SELECT pg_temp.keep('A-11 시급 29초 10,700', ARRAY[pg_temp.att(pg_temp.gig(32), '2027-01-04', '2027-01-04 09:00:00+09', '2027-01-04 09:00:29+09', 0, 'hourly', 10700)]);
SELECT pg_temp.keep('A-11 시급 10분 12,000', ARRAY[pg_temp.att(pg_temp.gig(33), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 09:10+09', 0, 'hourly', 12000)]);
SELECT pg_temp.keep('A-11 혼합 + 스냅숏 없음', ARRAY[
  pg_temp.att(pg_temp.gig(34), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 09:10+09', 0, 'hourly', 12000),
  pg_temp.att('c2000000-0000-4000-8000-000000000034', '2027-01-05', '2027-01-05 09:00+09', '2027-01-05 09:05+09', 0, 'daily', 100000),
  pg_temp.att('c2000000-0000-4000-8000-000000000034', '2027-01-06', '2027-01-06 09:00+09', '2027-01-06 17:00+09', 0, 'daily', 100000),
  pg_temp.att('c2000000-0000-4000-8000-000000000034', '2027-01-07', '2027-01-07 09:00+09', '2027-01-07 09:01+09', 0, NULL, NULL)]);
SELECT pg_temp.keep('U-W6 근태 있는 단기 계약 2027 10,320', ARRAY[pg_temp.att(pg_temp.gig(23, 10320), '2027-01-04', '2027-01-04 09:00+09', '2027-01-04 17:00+09', 0, 'hourly', 10320)]);

SELECT pg_temp.expect_pay('U-W16 G1 휴게 60 2027 10,320', 82560, 3040);
SELECT pg_temp.expect_pay('U-W16 G2 12/31 22~1/1 06 10,320', 82560, 3040);
SELECT pg_temp.expect_pay('U-W16 G3 20시간 10,320(1월 12시간만 미달) + 8시간 12,000', 302400, 4560);
SELECT pg_temp.ok('U-W16 G3 보드 합계: 28시간·3일·휴게 0', (SELECT (r->>'workedMinutes')::integer = 1680 AND (r->>'workedDays')::integer = 3 AND (r->>'breakMinutes')::integer = 0
  FROM (SELECT pg_temp.preview('U-W16 G3 20시간 10,320(1월 12시간만 미달) + 8시간 12,000') r) x));
SELECT pg_temp.ok('U-W21 #39 보드 합계: 510분·1일·휴게 30', (SELECT (r->>'workedMinutes')::integer = 510 AND (r->>'workedDays')::integer = 1 AND (r->>'breakMinutes')::integer = 30
  FROM (SELECT pg_temp.preview('U-W21 #39 11월 540분 휴게 30') r) x));
SELECT pg_temp.ok('U-W16 G9 보드 합계: 확인 대상도 1판 보드처럼 480분·1일(금액 0)', (SELECT (r->>'workedMinutes')::integer = 480 AND (r->>'workedDays')::integer = 1 AND (r->>'amount')::integer = 0
  FROM (SELECT pg_temp.preview('U-W16 G9 단가 스냅숏 없음') r) x));
SELECT pg_temp.expect_pay('U-W16 G4 2026 10,320 8시간', 82560, 0);
SELECT pg_temp.expect_pay('U-W16 G5 2027 10,700 8시간', 85600, 0);
SELECT pg_temp.expect_pay('U-W16 G6 휴게 기록 없음 9시간 10,320', 92880, 3420);
SELECT pg_temp.expect_pay('U-W16 G7 12월 10,000 + 1월 10,320', 162560, 5600);
SELECT pg_temp.expect_pay('U-W16 G8 10,320 8시간 + 일급 90,000(기지급 8시간 제외)', 172560, 3040);
SELECT pg_temp.expect_pay('U-W16 G9 단가 스냅숏 없음', 0, 0, 1);
SELECT pg_temp.ok('U-W16 G4·G5 미달 0건', (pg_temp.preview('U-W16 G4 2026 10,320 8시간')->>'belowMinimumCount')::integer = 0
  AND (pg_temp.preview('U-W16 G5 2027 10,700 8시간')->>'belowMinimumCount')::integer = 0);
SELECT pg_temp.ok('U-W16 G9 확인 대상 id·근무 0분(현재값 대체 없음)', (SELECT r->'reviewIds' = to_jsonb(pg_temp.ids('U-W16 G9 단가 스냅숏 없음'))
    AND r->'items' = '[]'::jsonb AND (r->'lines'->0->>'workedMinutes')::integer = 0 AND (r->'lines'->0->>'needsReview')::boolean
  FROM (SELECT pg_temp.preview('U-W16 G9 단가 스냅숏 없음') r) x));
SELECT pg_temp.ok('U-W16 G8 일급은 판정하지 않음(근태별 기준 NULL)', (SELECT bool_and(CASE WHEN l->>'payBasis' = 'daily' THEN l->'minimumReference' = 'null'::jsonb AND (l->>'shortfall')::integer = 0 ELSE true END)
  FROM jsonb_array_elements(pg_temp.preview('U-W16 G8 10,320 8시간 + 일급 90,000(기지급 8시간 제외)')->'lines') l));
SELECT pg_temp.ok('U-W16 G2 근태별 기준 10,700·부족 3,040', (SELECT (r->'lines'->0->>'minimumReference')::integer = 10700 AND (r->'lines'->0->>'shortfall')::integer = 3040 AND (r->>'minimumReference')::integer = 10700
  FROM (SELECT pg_temp.preview('U-W16 G2 12/31 22~1/1 06 10,320') r) x));
SELECT pg_temp.expect_pay('U-W17 W1 12/31·1/1 각 8시간 10,320', 165120, 3040);
SELECT pg_temp.ok('U-W17 W1 근태별 기준 10,320 / 10,700 · 비교 168,160', (SELECT
    (SELECT array_agg((l->>'minimumReference')::integer ORDER BY l->>'workDate') FROM jsonb_array_elements(r->'lines') l) = ARRAY[10320, 10700]
    AND (r->>'amount')::integer + (r->>'shortfallTotal')::integer = 168160
  FROM (SELECT pg_temp.preview('U-W17 W1 12/31·1/1 각 8시간 10,320') r) x));
SELECT pg_temp.expect_pay('U-W20 11월 09~18 휴게 60', 82560, 0);
SELECT pg_temp.expect_pay('U-W20 11/30 22~12/01 07 휴게 60', 82560, 0);
SELECT pg_temp.ok('U-W20 11/30 밤샘 480분·근무일 11/30 한 건(월 경계 중복 0)', (SELECT (r->'items'->0->>'workedMinutes')::integer = 480 AND (r->'items'->0->>'workedDays')::integer = 1
    AND jsonb_array_length(r->'lines') = 1 AND r->'lines'->0->>'workDate' = '2026-11-30'
  FROM (SELECT pg_temp.preview('U-W20 11/30 22~12/01 07 휴게 60') r) x));
SELECT pg_temp.ok('U-W20 휴게가 분보다 큼 → 0분·확인 표시', (SELECT (r->>'amount')::integer = 0 AND (r->>'breakExceedsCount')::integer = 1
    AND (r->'lines'->0->>'breakExceedsWork')::boolean AND (r->'lines'->0->>'workedMinutes')::integer = 0
  FROM (SELECT pg_temp.preview('U-W20 휴게가 분보다 큼') r) x));
SELECT pg_temp.expect_pay('U-W21 #33 130분 12,345', 26748, 0);
SELECT pg_temp.expect_pay('U-W21 #36 240분 10,320', 41280, 0);
SELECT pg_temp.expect_pay('U-W21 #37 20일 9,600분 10,320', 1651200, 0);
SELECT pg_temp.expect_pay('U-W21 #38 late 제외 완료 480분', 82560, 0);
SELECT pg_temp.expect_pay('U-W21 #39 11월 540분 휴게 30', 87720, 0);
SELECT pg_temp.expect_pay('U-X1 단기 09:00:00.000400~17:00:30.000300', 82732, 0);
SELECT pg_temp.ok('U-X1 단기 481분(µs 480분 아님)', (pg_temp.preview('U-X1 단기 09:00:00.000400~17:00:30.000300')->'items'->0->>'workedMinutes')::integer = 481);
SELECT pg_temp.expect_pay('U-X1 단기 8시간 30초 + 별도 29초', 82732, 0);
SELECT pg_temp.expect_pay('U-X11 2027 8시간 10,320', 82560, 3040);
SELECT pg_temp.expect_pay('U-X11 12/31 자정 정각 종료', 82560, 0);
SELECT pg_temp.expect_pay('U-W6 근태 있는 단기 계약 2027 10,320', 82560, 3040);
SELECT pg_temp.expect_pay('A-11 일급 0분·29분·30분', 300000, 0);
SELECT pg_temp.ok('A-11 일급 0분·29분·30분 → 3일', (pg_temp.preview('A-11 일급 0분·29분·30분')->>'workedDays')::integer = 3);
SELECT pg_temp.expect_pay('A-11 시급 29초 10,700', 0, 0);
SELECT pg_temp.expect_pay('A-11 시급 10분 12,000', 2000, 0);
SELECT pg_temp.expect_pay('A-11 혼합 + 스냅숏 없음', 202000, 0, 1);
SELECT pg_temp.ok('A-11 혼합: 스냅숏 없는 1건만 확인 대상', (pg_temp.preview('A-11 혼합 + 스냅숏 없음')->>'reviewCount')::integer = 1);

-- U-X11: 인원(4인·5인)과 무관 — 단기 지급·저장 검사 모두 facilities 인원을 읽지 않는다.
UPDATE public.facilities SET employee_count = 4 WHERE id = pg_temp.fid();
SELECT pg_temp.ok('U-X11 4인: 2027 8시간 비교액 85,600', (SELECT (r->>'amount')::integer + (r->>'shortfallTotal')::integer = 85600 FROM (SELECT pg_temp.preview('U-X11 2027 8시간 10,320') r) x));
UPDATE public.facilities SET employee_count = 5 WHERE id = pg_temp.fid();
SELECT pg_temp.ok('U-X11 5인: 2027 8시간 비교액 85,600', (SELECT (r->>'amount')::integer + (r->>'shortfallTotal')::integer = 85600 FROM (SELECT pg_temp.preview('U-X11 2027 8시간 10,320') r) x));

-- 미리보기 권한·입력 검사
SELECT pg_temp.rejects('perm preview 다른 사용자', $q$SELECT set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000ff","role":"authenticated"}',true), public.gig_pay_preview('f0000000-0000-4000-8000-0000000000f1', ARRAY[]::uuid[])$q$, '42501', '급여 관리 권한이 없어요');
SELECT pg_temp.rejects('perm preview 로그인 없음', $q$SELECT set_config('request.jwt.claims','',true), public.gig_pay_preview('f0000000-0000-4000-8000-0000000000f1', ARRAY[]::uuid[])$q$, '42501', '급여 관리 권한이 없어요');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
SELECT pg_temp.gig(24, 12000, 'staff');
SELECT pg_temp.rejects('perm preview 직원(staff) 근태는 받지 않음', format($q$SELECT public.gig_pay_preview(%L, ARRAY[%L]::uuid[])$q$, pg_temp.fid(),
  pg_temp.att('c2000000-0000-4000-8000-000000000024', '2026-11-05', '2026-11-05 09:00+09', '2026-11-05 17:00+09', 0, 'hourly', 12000)), 'P0001', '근태가 바뀌었어요');
SELECT pg_temp.rejects('perm preview 다른 사업장 id·없는 id', format($q$SELECT public.gig_pay_preview(%L, ARRAY[gen_random_uuid()])$q$, pg_temp.fid()), 'P0001', '근태가 바뀌었어요');
SELECT pg_temp.rejects('perm preview 완료 아닌(late) 근태', format($q$SELECT public.gig_pay_preview(%L, ARRAY[%L]::uuid[])$q$, pg_temp.fid(),
  (SELECT id FROM public.staff_attendances WHERE staff_id = 'c2000000-0000-4000-8000-000000000017' AND status = 'late')), 'P0001', '근태가 바뀌었어요');
SELECT pg_temp.ok('perm preview 빈 목록 → 0원', (public.gig_pay_preview(pg_temp.fid(), ARRAY[]::uuid[])->>'amount')::integer = 0);

-- ── 1판과 같은 단기 지급액(§4 단계 2 조건) ────────────────────────────────────────────
-- 1판 본문(20261117151000) 그대로를 임시 함수로 두고, 단가 스냅숏이 있는 근태 묶음마다 amount·items 가 같은지 본다.
CREATE FUNCTION pg_temp.gig_items_v1(p_ids uuid[]) RETURNS jsonb LANGUAGE sql STABLE AS $$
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
$$;
-- 무작위 근태 600건(30명 × 20일): µs 끝자리, 30초 경계, 휴게 0~480, 시급·일급, 단가 9개, 밤샘. 시드 고정.
SELECT setseed(0.20261221);
CREATE TEMP TABLE mc_random AS
SELECT s.n AS staff_n, d.k AS day_k,
  (DATE '2026-11-01' + d.k) AS work_date,
  ((DATE '2026-11-01' + d.k) + time '06:00' + make_interval(mins => (random() * 900)::integer, secs => round((random() * 60)::numeric, 6)::double precision)) AS local_in,
  make_interval(mins => (random() * 720)::integer, secs => round((random() * 60)::numeric, 6)::double precision) AS dur,
  (ARRAY[0, 0, 15, 30, 30, 60, 60, 90, 480])[1 + floor(random() * 9)::integer] AS brk,
  CASE WHEN random() < 0.2 THEN 'daily' ELSE 'hourly' END AS basis,
  (ARRAY[9860, 10000, 10320, 10321, 10699, 10700, 12345, 15000, 90000])[1 + floor(random() * 9)::integer] AS rate
FROM generate_series(101, 130) s(n) CROSS JOIN generate_series(0, 19) d(k);
SELECT count(pg_temp.gig(n)) FROM generate_series(101, 130) n;
ALTER TABLE mc_random ADD COLUMN id uuid;
UPDATE mc_random SET id = pg_temp.att(('c2000000-0000-4000-8000-' || lpad(staff_n::text, 12, '0'))::uuid, work_date,
  (local_in AT TIME ZONE 'Asia/Seoul')::text, ((local_in + dur) AT TIME ZONE 'Asia/Seoul')::text, least(brk, 480), basis, rate);
CREATE TEMP TABLE mc_sets AS
  SELECT 'single:' || id AS label, ARRAY[id] AS ids FROM mc_random
  UNION ALL SELECT 'staff:' || staff_n, array_agg(id) FROM mc_random GROUP BY staff_n
  UNION ALL SELECT 'subset:' || g, (SELECT array_agg(id) FROM mc_random r WHERE random() < 0.15 AND r.staff_n = 100 + 1 + (g % 30))
    FROM generate_series(1, 200) g
  -- 단가 스냅숏이 없는 근태가 든 묶음(G9·A-11 혼합)은 1판도 지급하지 않던 확인 대상이라 대조에서 뺀다(1판 본문은 그 줄을 금액 NULL 항목으로 묶는다)
  UNION ALL SELECT 'case:' || case_id, ids FROM mc_ids m WHERE NOT EXISTS (SELECT 1 FROM public.staff_attendances a
    WHERE a.id = ANY(m.ids) AND (a.pay_basis_snapshot IS NULL OR a.pay_rate_snapshot IS NULL));
DELETE FROM mc_sets WHERE ids IS NULL;
SELECT pg_temp.ok('1판 대조: 단가 스냅숏이 있는 근태 묶음 전부 amount·items 같음',
  count(*) FILTER (WHERE (n->'amount') IS DISTINCT FROM (o->'amount') OR (n->'items') IS DISTINCT FROM (o->'items')) = 0,
  format('묶음 %s개 · 다름 %s개 · 0원 아닌 묶음 %s개', count(*), count(*) FILTER (WHERE (n->'amount') IS DISTINCT FROM (o->'amount') OR (n->'items') IS DISTINCT FROM (o->'items')), count(*) FILTER (WHERE (o->>'amount')::integer > 0)))
FROM (SELECT public.gig_recorded_pay_items(ids) n, pg_temp.gig_items_v1(ids) o FROM mc_sets) x;
SELECT pg_temp.ok('1판 대조: 무작위 근태의 µs·30초 경계·휴게 초과가 실제로 섞였는지', (SELECT count(*) FILTER (WHERE extract(microseconds FROM local_in)::bigint % 1000 <> 0) > 100
  AND count(*) FILTER (WHERE brk > extract(epoch FROM dur) / 60) > 5 AND count(*) FILTER (WHERE basis = 'daily') > 50 FROM mc_random));

-- ── 저장 검사 트리거 (U-W3·W4·W5·W6·W17·W18) — 트리거를 다시 켠다 ─────────────────────────────
SET LOCAL session_replication_role = origin;
SELECT pg_temp.ok('U-W3 전제: 시험 날짜(KST 오늘)가 2026-12-21~30', (now() AT TIME ZONE 'Asia/Seoul')::date BETWEEN DATE '2026-12-21' AND DATE '2026-12-30',
  ((now() AT TIME ZONE 'Asia/Seoul')::date)::text);
CREATE FUNCTION pg_temp.staff_sql(p_kind text, p_rate text, p_start text, p_end text) RETURNS text LANGUAGE sql AS $$
  SELECT format($f$INSERT INTO public.facility_staff(facility_id,name,role,status,worker_kind,engagement_type,pay_basis,pay_rate,contract_start,contract_end)
    VALUES (%L,'mc-guard','rn','active',%L,'regular','hourly',%s,%s,%s)$f$, pg_temp.fid(), p_kind, p_rate,
    coalesce(quote_literal(p_start), 'NULL'), coalesce(quote_literal(p_end), 'NULL'));
$$;
DO $w3$
DECLARE k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['staff','gig'] LOOP
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 무기한 10,320 거절', pg_temp.staff_sql(k, '10320', '2026-12-01', NULL), 'P0001', '10,700원 이상이어야');
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 무기한 10,699 거절', pg_temp.staff_sql(k, '10699', '2026-12-01', NULL), 'P0001', '10,700원 이상이어야');
    PERFORM pg_temp.accepts('U-W3 ' || k || ' 무기한 10,700 허용', pg_temp.staff_sql(k, '10700', '2026-12-01', NULL));
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 두 날짜 공란 10,320 거절', pg_temp.staff_sql(k, '10320', NULL, NULL), 'P0001', '10,700원 이상이어야');
    PERFORM pg_temp.accepts('U-W3 ' || k || ' 두 날짜 공란 10,700 허용', pg_temp.staff_sql(k, '10700', NULL, NULL));
    PERFORM pg_temp.accepts('U-W3 ' || k || ' 12/31 종료 10,320 허용', pg_temp.staff_sql(k, '10320', '2026-12-01', '2026-12-31'));
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 1/1 종료 10,320 거절', pg_temp.staff_sql(k, '10320', '2026-12-01', '2027-01-01'), 'P0001', '10,700원 이상이어야');
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 2027 입사 무기한 10,320 거절', pg_temp.staff_sql(k, '10320', '2027-03-01', NULL), 'P0001', '10,700원 이상이어야');
    PERFORM pg_temp.accepts('U-W3 ' || k || ' 2027 입사 무기한 10,700 허용', pg_temp.staff_sql(k, '10700', '2027-03-01', NULL));
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 시급 공란 거절', pg_temp.staff_sql(k, 'NULL', '2026-12-01', '2026-12-31'), 'P0001', '원 이상이어야');
    PERFORM pg_temp.rejects('U-W3 ' || k || ' 2028 입사 무기한(미등록 해) 거절', pg_temp.staff_sql(k, '20000', '2028-03-01', NULL), 'P0001', '2028년 최저시급 기준이 등록되지 않아');
  END LOOP;
END
$w3$;
SELECT pg_temp.rejects('U-W3 무기한 문구에 이유(종료일 없음)', pg_temp.staff_sql('staff', '10320', '2026-12-01', NULL), 'P0001',
  '계약 종료일이 없어서 2027년에도 이어지는 계약으로 봐요. 선택한 근무 기간의 시급은 10,700원 이상이어야 해요. 종료일이 정해진 계약이면 종료일을 넣어 주세요.');
SELECT pg_temp.rejects('U-W3 기한 계약 문구 = 앱 hourlyWageError', pg_temp.staff_sql('staff', '10320', '2026-12-01', '2027-01-01'), 'P0001', '선택한 근무 기간의 시급은 10,700원 이상이어야 해요.');
SELECT pg_temp.accepts('U-W3 일급·월급은 판정하지 않음', format($f$INSERT INTO public.facility_staff(facility_id,name,role,status,worker_kind,engagement_type,pay_basis,pay_rate)
  VALUES (%L,'mc-daily','rn','active','staff','regular','daily',50000)$f$, pg_temp.fid()));

-- U-W4: 기존 무기한 10,320(1판에서 저장된 행) — 트리거를 끄고 넣는다.
SET LOCAL session_replication_role = replica;
INSERT INTO public.facility_staff(id, facility_id, name, role, status, worker_kind, engagement_type, pay_basis, pay_rate, contract_start)
VALUES ('c2000000-0000-4000-8000-000000000400', pg_temp.fid(), 'mc-w4', 'rn', 'active', 'staff', 'regular', 'hourly', 10320, '2026-06-01');
SET LOCAL session_replication_role = origin;
SELECT pg_temp.accepts('U-W4 이름만 저장', $q$UPDATE public.facility_staff SET name = 'mc-w4-renamed' WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$);
SELECT pg_temp.accepts('U-W4 계좌만 저장', $q$UPDATE public.facility_staff SET bank_name = '국민', account_last4 = '1234' WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$);
SELECT pg_temp.accepts('U-W4 같은 단가 재기록 + 이름(검사 없음, D1)', $q$UPDATE public.facility_staff SET pay_basis = 'hourly', pay_rate = 10320, contract_start = '2026-06-01', contract_end = NULL, name = 'mc-w4' WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$);
SELECT pg_temp.accepts('U-W4 상태만 변경', $q$UPDATE public.facility_staff SET status = 'leave' WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$);
SELECT pg_temp.rejects('U-W4 10,500 거절', $q$UPDATE public.facility_staff SET status = 'active', pay_rate = 10500 WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$, 'P0001', '10,700원 이상이어야');
SELECT pg_temp.accepts('U-W4 10,700 허용', $q$UPDATE public.facility_staff SET status = 'active', pay_rate = 10700 WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$);
SELECT pg_temp.ok('U-W4 계좌·단가 보존', (SELECT bank_name = '국민' AND account_last4 = '1234' AND pay_rate = 10700 FROM public.facility_staff WHERE id = 'c2000000-0000-4000-8000-000000000400'));
SELECT pg_temp.rejects('U-W4 계약 종료일을 1/1 로 바꾸면 기존 10,320 도 다시 검사', $q$UPDATE public.facility_staff SET pay_rate = 10320, contract_end = '2027-01-01' WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$, 'P0001', '10,700원 이상이어야');
-- U-W4 옛 복합 폼(§5 표의 경우 · 검증-조각2-v1 재현, 조각 2b): 기존 무기한 10,320 을 보여 준 급여 기준 양식이 열린 사이 다른 탭이 12,000 으로 저장했다.
-- 옛 양식이 계좌만 고쳐 보내면 setStaffPayAction 은 pay_basis·pay_rate·bank_name·account_last4·updated_at 을 한 UPDATE 로 쓴다 → DB 하한 검사가 통째로 거절, 쓰기 0.
-- 하한 이상인 옛 양식은 아래 U-W4b에서 별도로 검사한다.
SET LOCAL session_replication_role = replica;
UPDATE public.facility_staff SET pay_rate = 10320 WHERE id = 'c2000000-0000-4000-8000-000000000400';
SET LOCAL session_replication_role = origin;
SELECT pg_temp.accepts('U-W4 다른 탭이 12,000 으로 저장', $q$UPDATE public.facility_staff SET pay_basis = 'hourly', pay_rate = 12000, updated_at = now() WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$);
SELECT pg_temp.rejects('U-W4 옛 복합 폼(10,320 + 새 계좌) 거절', $q$UPDATE public.facility_staff SET pay_basis = 'hourly', pay_rate = 10320, bank_name = '우리', account_last4 = '2222', updated_at = now() WHERE id = 'c2000000-0000-4000-8000-000000000400'$q$, 'P0001', '10,700원 이상이어야');
SELECT pg_temp.ok('U-W4 옛 복합 폼 쓰기 0 — 12,000·기존 계좌 보존', (SELECT pay_rate = 12000 AND bank_name = '국민' AND account_last4 = '1234' FROM public.facility_staff WHERE id = 'c2000000-0000-4000-8000-000000000400'));

-- U-W4b(검증-조각2c-v1). 실제 setStaffPayAction처럼 양식의 네 칸을 항상 같이 보낸다.
-- 급여만 바꿀 때(내림 포함)와 계좌만 바꿀 때는 각각 1행, 두 그룹이 모두 다르면 0행이어야 한다.
DO $w4b$
DECLARE
  staff_id constant uuid := 'c2000000-0000-4000-8000-000000000400';
  save_form constant text := 'UPDATE public.facility_staff SET pay_basis=%L,pay_rate=%L,bank_name=%L,account_last4=%L,updated_at=clock_timestamp() WHERE id=%L';
  prev_tid tid;
  first_id uuid;
BEGIN
  PERFORM pg_temp.accepts('U-W4b A가 열기 전 12,000 → 10,700 허용',
    format(save_form, 'hourly', 10700, '국민', '1234', staff_id));
  PERFORM pg_temp.accepts('U-W4b 계좌 끝자리만 변경',
    format(save_form, 'hourly', 10700, '국민', '1111', staff_id));
  PERFORM pg_temp.accepts('U-W4b A가 열고 B가 12,000 저장',
    format(save_form, 'hourly', 12000, '국민', '1111', staff_id));
  SELECT ctid INTO STRICT prev_tid FROM public.facility_staff WHERE id = staff_id;
  PERFORM pg_temp.rejects('U-W4b 옛 10,700 + 새 계좌',
    format(save_form, 'hourly', 10700, '우리', '2222', staff_id), 'P0001', '새로고침');
  PERFORM pg_temp.rejects('U-W4b 옛 방식 + 은행만 다름',
    format(save_form, 'daily', 12000, '우리', '1111', staff_id), 'P0001', '새로고침');
  PERFORM pg_temp.rejects('U-W4b 더 높은 옛 단가 + 끝자리만 다름',
    format(save_form, 'hourly', 13000, '국민', '2222', staff_id), 'P0001', '새로고침');
  PERFORM pg_temp.rejects('U-W4b 옛 단가 + 계좌 지우기',
    format(save_form, 'hourly', 10700, NULL, NULL, staff_id), 'P0001', '새로고침');
  PERFORM pg_temp.ok('U-W4b 쓰기 0, 같은 튜플·시급 12,000·8시간 96,000·국민 1111 보존',
    (SELECT ctid = prev_tid AND pay_basis = 'hourly' AND pay_rate = 12000 AND pay_rate * 8 = 96000
       AND bank_name = '국민' AND account_last4 = '1111' FROM public.facility_staff WHERE id = staff_id));
  PERFORM pg_temp.accepts('U-W4b 새로고침 후 계좌만 1회 저장',
    format(save_form, 'hourly', 12000, '우리', '2222', staff_id));
  PERFORM pg_temp.ok('U-W4b 시급 유지·새 계좌 반영',
    (SELECT pay_rate = 12000 AND bank_name = '우리' AND account_last4 = '2222' FROM public.facility_staff WHERE id = staff_id));
  INSERT INTO public.facility_staff(facility_id, name, role, worker_kind)
    VALUES (pg_temp.fid(), 'mc-first-pay', 'rn', 'staff') RETURNING id INTO first_id;
  PERFORM pg_temp.accepts('U-W4b 단가 미설정 직원에게 급여와 계좌 최초 입력',
    format(save_form, 'hourly', 12000, '국민', '1111', first_id));
  PERFORM pg_temp.accepts('U-W4b 현재 단가 유지하고 계좌만 비우기',
    format(save_form, 'hourly', 12000, NULL, NULL, first_id));
  PERFORM pg_temp.rejects('U-W4b 옛 시급과 비어 있던 계좌에 새 값',
    format(save_form, 'hourly', 10700, '우리', '2222', first_id), 'P0001', '새로고침');
  PERFORM pg_temp.accepts('U-W4b 계좌 유지하고 일급 전환',
    format(save_form, 'daily', 90000, NULL, NULL, first_id));
END
$w4b$;

-- U-W5: 2026 공고·프로젝트·서식·인원기준 (각 표의 열만 읽음, 42703 없음)
CREATE FUNCTION pg_temp.table_sql(p_table text, p_rate integer) RETURNS text LANGUAGE sql AS $$
  SELECT CASE p_table
    WHEN 'shifts' THEN format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
      VALUES (%L,'rn','open','2026-12-22','09:00','17:00',%s,85600,'mc local shift')$f$, pg_temp.fid(), p_rate)
    WHEN 'gig_projects' THEN format($f$INSERT INTO public.gig_projects(facility_id,title,status,starts_on,ends_on,start_time,end_time,pay_basis,pay_rate)
      VALUES (%L,'mc','active','2026-12-22','2026-12-23','09:00','17:00','hourly',%s)$f$, pg_temp.fid(), p_rate)
    WHEN 'shift_templates' THEN format($f$INSERT INTO public.shift_templates(facility_id,name,start_time,end_time,hourly_wage,required_role,description)
      VALUES (%L,'mc','09:00','17:00',%s,'rn','mc local template')$f$, pg_temp.fid(), p_rate)
    WHEN 'staffing_requirements' THEN format($f$INSERT INTO public.staffing_requirements(facility_id,replacement_hourly_wage,name,required_role,start_time,end_time,required_headcount,replacement_description)
      VALUES (%L,%s,%L,'rn',%L,'17:00',1,'mc local requirement')$f$, pg_temp.fid(), p_rate, 'mc-' || p_rate,
        CASE WHEN p_rate >= 10700 THEN '10:00' ELSE '09:00' END) -- 같은 범위(사업장·직무·시간) 인원기준은 하나뿐이라 시간을 나눈다
  END;
$$;
DO $w5$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shifts','gig_projects','shift_templates','staffing_requirements'] LOOP
    PERFORM pg_temp.rejects('U-W5 ' || t || ' 10,000 → P0001·10,320원', pg_temp.table_sql(t, 10000), 'P0001', '선택한 근무 기간의 시급은 10,320원 이상이어야 해요.');
    PERFORM pg_temp.accepts('U-W5 ' || t || ' 10,320 허용', pg_temp.table_sql(t, 10320));
    PERFORM pg_temp.accepts('U-W5 ' || t || ' 10,700 허용', pg_temp.table_sql(t, 10700));
  END LOOP;
END
$w5$;
SELECT pg_temp.rejects('U-W5 공고 2027 이면 10,320 다시 검사', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
  VALUES (%L,'rn','open','2027-01-04','09:00','17:00',10320,82560,'mc 2027')$f$, pg_temp.fid()), 'P0001', '10,700원 이상이어야');
SELECT pg_temp.rejects('U-W5 2026 공고를 2027 로 옮기면 다시 검사', $q$UPDATE public.shifts SET shift_date = '2027-01-04' WHERE description = 'mc local shift' AND hourly_wage = 10320$q$, 'P0001', '10,700원 이상이어야');

-- U-W17: 12/31 낮 공고 10,320 허용, 밤샘(→1/1) 공고는 10,700 필요
SELECT pg_temp.accepts('U-W17 12/31 낮 공고 10,320 허용', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
  VALUES (%L,'rn','open','2026-12-31','09:00','18:00',10320,82560,'mc w17 day')$f$, pg_temp.fid()));
SELECT pg_temp.rejects('U-W17 12/31 밤샘 공고 10,320 거절', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
  VALUES (%L,'rn','open','2026-12-31','22:00','06:00',10320,82560,'mc w17 night')$f$, pg_temp.fid()), 'P0001', '10,700원 이상이어야');
SELECT pg_temp.accepts('U-W17 12/31 밤샘 공고 10,700 허용', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
  VALUES (%L,'rn','open','2026-12-31','22:00','06:00',10700,85600,'mc w17 night')$f$, pg_temp.fid()));
-- U-X11(합본 3): 00:00 정각에 끝나는 12/31 공고·근무 건은 2026 기준(10,320 허용). 4인·5인 모두. 00:30 까지면 2027(10,700)
DO $x11$
DECLARE people integer;
BEGIN
  FOREACH people IN ARRAY ARRAY[4, 5] LOOP
    UPDATE public.facilities SET employee_count = people WHERE id = pg_temp.fid();
    PERFORM pg_temp.accepts('U-X11 ' || people || '인 12/31 16:00~00:00 정각 종료 공고 10,320 허용', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
      VALUES (%L,'rn','open','2026-12-31','16:00','00:00',10320,82560,%L)$f$, pg_temp.fid(), 'mc x11 midnight ' || people));
  END LOOP;
END $x11$;
SELECT pg_temp.rejects('U-X11 12/31 16:00~00:30 공고 10,320 거절(자정 넘김)', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
  VALUES (%L,'rn','open','2026-12-31','16:00','00:30',10320,87720,'mc x11 0030')$f$, pg_temp.fid()), 'P0001', '10,700원 이상이어야');
SELECT pg_temp.accepts('U-X11 12/31 00:00~00:00(24시간) 공고 10,320 허용', format($f$INSERT INTO public.shifts(facility_id,required_role,status,shift_date,start_time,end_time,hourly_wage,estimated_total_pay,description)
  VALUES (%L,'rn','open','2026-12-31','00:00','00:00',10320,247680,'mc x11 24h')$f$, pg_temp.fid()));
SELECT pg_temp.accepts('U-X11 근무 건 12/31 16:00~00:00 10,320 허용', format($f$INSERT INTO public.gig_projects(facility_id,title,status,starts_on,ends_on,start_time,end_time,pay_basis,pay_rate)
  VALUES (%L,'mc x11','active','2026-12-31','2026-12-31','16:00','00:00','hourly',10320)$f$, pg_temp.fid()));
SELECT pg_temp.rejects('U-X11 근무 건 12/31 22:00~06:00 10,320 거절', format($f$INSERT INTO public.gig_projects(facility_id,title,status,starts_on,ends_on,start_time,end_time,pay_basis,pay_rate)
  VALUES (%L,'mc x11 night','active','2026-12-31','2026-12-31','22:00','06:00','hourly',10320)$f$, pg_temp.fid()), 'P0001', '10,700원 이상이어야');

-- U-W6: 근태가 있는 단기 계약의 시급 변경은 DB 가 거절(1판 20261019090000 그대로)
SELECT pg_temp.rejects('U-W6 근태 있는 단기 계약 시급 변경 거절', $q$UPDATE public.facility_staff SET pay_rate = 10700 WHERE id = 'c2000000-0000-4000-8000-000000000023'$q$, 'P0001', '기존 근무를 정산한 뒤 새 단가의 계약을 등록해 주세요');

-- 지급 기록 트리거(1판 guard_gig_payout_attendances)가 새 계산과 함께 그대로 동작하는지: 지급 1건 기록
DO $payout$
DECLARE r jsonb; v_ids uuid[] := pg_temp.ids('U-W21 #39 11월 540분 휴게 30'); v_id uuid; v_items jsonb;
BEGIN
  r := public.gig_pay_preview(pg_temp.fid(), v_ids);
  INSERT INTO public.gig_payouts(facility_id, staff_id, period_start, period_end, covered_until, attendance_ids, worked_minutes, worked_days,
    pay_basis, pay_rate, calculation_items, amount, withholding_rate, withholding_amount, net_amount, status, pay_at, note)
  SELECT pg_temp.fid(), a.staff_id, a.work_date, a.work_date, a.check_out_at, v_ids, (r->'items'->0->>'workedMinutes')::integer, 1,
    'hourly', 10320, r->'items', (r->>'amount')::integer, 0, 0, (r->>'amount')::integer, 'scheduled', DATE '2026-12-31', 'mc'
  FROM public.staff_attendances a WHERE a.id = v_ids[1]
  RETURNING id, calculation_items INTO v_id, v_items;
  PERFORM pg_temp.ok('지급 기록 트리거: 87,720 기록·근태별 계산 저장', v_id IS NOT NULL AND v_items = r->'items' AND (r->>'amount')::integer = 87720, v_items::text);
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.ok('지급 기록 트리거: 87,720 기록·근태별 계산 저장', false, SQLSTATE || ' ' || SQLERRM);
END
$payout$;

-- U-W18(D1): 시연 갱신 함수(직원 급여 칸을 쓰는 것) — 새 검사에서도 오류 없이 돌고, 시연 직원의 연결·구분·단가가 그대로다.
-- reset_gigworker_invite_demo_internal 은 로컬 1판 사본에 긱워커 시연 근무지(DEMO-GIGWORKER-2026)가 없어 1판에서도 돌지 않는다 → 넣지 않음(결과 문서에 적음).
CREATE TEMP TABLE mc_demo_before AS
  SELECT s.facility_id, s.name, s.worker_kind, s.pay_basis, s.pay_rate, s.worker_id IS NOT NULL AS linked, s.status
  FROM public.facility_staff s JOIN public.facilities f ON f.id = s.facility_id WHERE f.is_demo;
DO $demo$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['refresh_demo_pharmacy_workforce','refresh_demo_dental_workforce','refresh_demo_worker_readiness',
                             'seed_gig_demo_projects','seed_gig_demo_payable_examples'] LOOP
    BEGIN
      IF fn = 'reset_gigworker_invite_demo_internal' THEN
        -- 이 함수는 긱워커 시연 계정으로 로그인한 세션에서만 돈다(1판 조건).
        PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT w.auth_user_id FROM public.workers w JOIN auth.users u ON u.id = w.auth_user_id
          WHERE u.email = 'worker-gig-demo@demo.atman.co.kr' AND w.is_demo LIMIT 1), 'role', 'authenticated')::text, true);
      END IF;
      EXECUTE format('SELECT public.%I()', fn);
      PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
      PERFORM pg_temp.ok('U-W18 시연 갱신 ' || fn || ' 오류 없음', true);
    EXCEPTION WHEN OTHERS THEN
      PERFORM pg_temp.ok('U-W18 시연 갱신 ' || fn || ' 오류 없음', false, SQLSTATE || ' ' || SQLERRM);
    END;
  END LOOP;
END
$demo$;
SELECT pg_temp.ok('U-W18 시연 직원 연결·구분·단가 유지(갱신 전후 같은 행 묶음)',
  NOT EXISTS (SELECT facility_id, name, worker_kind, pay_basis, pay_rate, linked, status FROM mc_demo_before
              EXCEPT ALL
              SELECT s.facility_id, s.name, s.worker_kind, s.pay_basis, s.pay_rate, s.worker_id IS NOT NULL, s.status
              FROM public.facility_staff s JOIN public.facilities f ON f.id = s.facility_id WHERE f.is_demo),
  (SELECT count(*) FROM mc_demo_before)::text || '행');

-- 결과
SELECT case_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result, detail FROM mc_result ORDER BY no;
SELECT format('SUMMARY pass=%s fail=%s', count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) AS summary FROM mc_result;
DO $end$ BEGIN
  IF EXISTS (SELECT 1 FROM mc_result WHERE NOT ok) THEN RAISE EXCEPTION 'money_core 시험 실패 %건', (SELECT count(*) FROM mc_result WHERE NOT ok); END IF;
END $end$;
ROLLBACK;
