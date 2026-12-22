-- 잇닿 돈 P0 조각 2 — 돈 바탕·최저임금·단기 (설계_최종.md §2.1·§2.6·§3.1·§4 단계 2 `…_money_core.sql`)
-- 7차 합본(12/22): 5090 원래 이름 20261222231000_money_core.sql → 운영 최신 마이그레이션(20261223020000) 뒤로 이름만 옮김. 본문 동일.
--
-- 바꾸는 것
--   1. 최저임금 표 `private.minimum_wage_rates` 하나(씨앗: 1판 CASE 와 같은 2026 10,320 · 2027 10,700).
--   2. 부품 함수: `private.elapsed_minutes` · `private.paid_minutes`(인정 분) · `private.minimum_wage_reference`(근무 한 건의 기준)
--      · `private.minimum_wage_open_contract_end`(무기한 계약의 검사 끝).
--   3. `public.minimum_hourly_wage_for_period` — 서명·의미·오류 문구는 1판 그대로, CASE 대신 표를 읽고 IMMUTABLE → STABLE.
--   4. `public.guard_year_aware_minimum_wage` — 전체 본문. 표마다 그 표의 열만 읽고, 직원은 단가·방식·계약 날짜가 바뀔 때만,
--      무기한 계약은 표에 있는 마지막 해 12/31 까지 검사한다. 기존 급여 기준과 계좌를 동시에 바꾸는 UPDATE는 거절한다.
--   5. `public.gig_recorded_pay_items` — 전체 본문. 1판과 같은 묶음·반올림·결과(amount·items)에 근태별 기준·부족과 합계를 더한다.
--   6. `public.gig_pay_preview` — 지급 보드가 부르는 읽기 RPC(권한 확인 뒤 5의 결과).
--
-- 지키는 것
--   · 여러 번 돌려도 같다(IF NOT EXISTS · ON CONFLICT DO NOTHING · CREATE OR REPLACE 전체 본문). 글자 치환(DO … replace) 없음.
--   · 금액을 UPDATE 하지 않는다. 근태·지급 원장·확정 행·공고 정산을 건드리지 않는다. 트리거 정의(열 목록)는 1판 그대로다.
--   · 같은 입력이면 1판과 같은 단기 지급액: guard_gig_payout_attendances 가 읽는 amount·items 의 값과 모양은 그대로다.
--   · private 스키마는 조각 1(…_h10_headcount.sql)도 만든다. 두 파일 모두 IF NOT EXISTS 와 같은 권한 문장이라 어느 순서로 올라가도 같다.

-- ── 0. private 스키마 (API 가 노출하지 않음) ─────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
DO $schema_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA private FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA private FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON TABLES FROM authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM authenticated';
  END IF;
END
$schema_grants$;
ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE ALL ON FUNCTIONS FROM PUBLIC;

-- ── 1. 해별 최저임금 표 (§3.1) ─────────────────────────────────────────────────────────
-- 효력은 법으로 1/1~12/31(최저임금법 제10조 제2항)이라 시작·종료 칸을 두지 않는다(K21).
-- 쓰기는 마이그레이션으로만 한다(앱 역할에는 스키마 사용 권한도 없다). 2028 값은 고시 뒤 한 줄 마이그레이션으로 넣는다.
CREATE TABLE IF NOT EXISTS private.minimum_wage_rates (
  year smallint PRIMARY KEY CONSTRAINT minimum_wage_rates_year_range CHECK (year BETWEEN 2000 AND 2100),
  hourly_wage integer NOT NULL CONSTRAINT minimum_wage_rates_hourly_positive CHECK (hourly_wage > 0),
  notice_no text,
  notice_date date,
  source_url text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE private.minimum_wage_rates IS
  '해별 최저시급(원). 돈 계산·저장 검사의 유일한 기준. 앱 입력 안내용 TS 사본은 packages/gig-pay/minimum-wage.ts 하나이고 거울 시험이 이 씨앗과 비교한다. updated_at 최댓값 = 최저임금 표 판(조각 3 토큰).';
REVOKE ALL ON private.minimum_wage_rates FROM PUBLIC;
DO $table_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON private.minimum_wage_rates FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON private.minimum_wage_rates FROM authenticated'; END IF;
END
$table_grants$;

-- 씨앗: 1판 CASE(20261015000000) 와 같은 두 해뿐. 2025 는 넣지 않는다(1판도 미등록 해로 저장을 막음, K14).
-- 2026-notice_date 는 확인하지 못해 비워 둔다(고시 번호·주소는 설계 §9 인용).
INSERT INTO private.minimum_wage_rates (year, hourly_wage, notice_no, notice_date, source_url) VALUES
  (2026, 10320, '고용노동부 고시 제2025-47호', NULL, 'https://www.moel.go.kr/info/lawinfo/instruction/view.do?bbs_seq=20250800121'),
  (2027, 10700, '고용노동부 고시 제2026-60호', DATE '2026-08-05', 'https://www.minimumwage.go.kr/customer/notice/view.do?bultnId=4774')
ON CONFLICT (year) DO NOTHING;

DO $seed_check$
BEGIN
  -- 다시 돌릴 때 표가 1판 값과 어긋나 있으면(누가 손으로 고침) 조용히 넘어가지 않고 멈춘다.
  IF (SELECT hourly_wage FROM private.minimum_wage_rates WHERE year = 2026) IS DISTINCT FROM 10320
     OR (SELECT hourly_wage FROM private.minimum_wage_rates WHERE year = 2027) IS DISTINCT FROM 10700 THEN
    RAISE EXCEPTION 'money_core: private.minimum_wage_rates 의 2026·2027 값이 1판(10,320·10,700)과 다릅니다';
  END IF;
END
$seed_check$;

-- ── 2. 부품 함수 (§2.6) — 조각 2 소유, 조각 3 은 부르기만 한다(§7.2-1) ───────────────────────
-- 출근~퇴근 경과 분: 두 시각을 밀리초로 자른 뒤 차이를 분으로 바꾸고 0.5 올림(구판 호환 규칙, U-X1 481분).
-- AT TIME ZONE 'UTC' 로 바꾼 timestamp 에서 자르므로 세션 시간대와 무관하다(IMMUTABLE 이 참이다).
CREATE OR REPLACE FUNCTION private.elapsed_minutes(p_check_in timestamptz, p_check_out timestamptz)
RETURNS integer LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT round(extract(epoch FROM (
      date_trunc('milliseconds', p_check_out AT TIME ZONE 'UTC') - date_trunc('milliseconds', p_check_in AT TIME ZONE 'UTC')
    )) / 60)::integer;
$$;
COMMENT ON FUNCTION private.elapsed_minutes(timestamptz, timestamptz) IS
  '출근~퇴근 경과 분(밀리초로 자른 뒤 분 단위 0.5 올림). 휴게를 빼기 전 값. H4 ②(원시 시각 합산) 전환 때 고칠 곳.';

-- 인정 분 = 경과 분 − 휴게. 휴게는 max(0, coalesce(휴게, 0)) 를 경과 분 이하로 잘라 뺀다(휴게가 더 크면 0분, #35).
-- 1판 gig_recorded_pay_items·guard_gig_payout_attendances·앱 calculateRecordedPay 와 같은 값이다.
CREATE OR REPLACE FUNCTION private.paid_minutes(p_check_in timestamptz, p_check_out timestamptz, p_break_minutes integer)
RETURNS integer LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT CASE WHEN e.m IS NULL THEN NULL ELSE greatest(0, e.m - least(e.m, greatest(0, coalesce(p_break_minutes, 0)))) END
  FROM (SELECT private.elapsed_minutes(p_check_in, p_check_out) AS m) e;
$$;
COMMENT ON FUNCTION private.paid_minutes(timestamptz, timestamptz, integer) IS
  '인정 분(경과 분 − 휴게, 0 미만 없음). 직원 월 급여(조각 3)와 단기 지급이 함께 쓴다. 휴게가 경과 분보다 크면 0분 — 확인 표시는 부르는 쪽이 elapsed_minutes 와 비교해 단다.';

-- 근무 한 건의 최저시급 기준: [출근, 퇴근) 이 걸친 KST 해(출근 해 ~ '퇴근 − 1µs' 의 해) 가운데 표에 있는 해의 최댓값.
-- 자정 정각 퇴근은 다음 해를 넣지 않는다(합본 3). 하나도 없거나 출퇴근이 비면 NULL(판정 보류, M8).
CREATE OR REPLACE FUNCTION private.minimum_wage_reference(p_check_in timestamptz, p_check_out timestamptz)
RETURNS integer LANGUAGE sql STABLE PARALLEL SAFE SET search_path = '' AS $$
  WITH span AS (
    -- §2.6: 출근 해부터 '퇴근 − 1µs'의 해까지, 저장된 시각 그대로(ms 로 자르지 않는다). 자정 정각 퇴근은 다음 해를 넣지 않고,
    -- 자정 뒤 1µs 라도 일했으면 다음 해를 넣는다(U-X11 · 합본 3).
    SELECT extract(year FROM p_check_in AT TIME ZONE 'Asia/Seoul')::integer AS first_year,
           extract(year FROM (p_check_out - interval '1 microsecond') AT TIME ZONE 'Asia/Seoul')::integer AS last_year
    WHERE p_check_in IS NOT NULL AND p_check_out IS NOT NULL
      AND isfinite(p_check_in) AND isfinite(p_check_out)
  )
  SELECT max(r.hourly_wage)
  FROM span s JOIN private.minimum_wage_rates r ON r.year BETWEEN s.first_year AND greatest(s.first_year, s.last_year);
$$;
COMMENT ON FUNCTION private.minimum_wage_reference(timestamptz, timestamptz) IS
  '근무 한 건이 걸친 KST 해 가운데 가장 높은 최저시급(D-HMW-2 기본안). 미등록 해만 걸치면 NULL. 일급·월급은 부르는 쪽이 판정하지 않는다.';

-- 무기한 계약의 검사 끝: 표에 있는 마지막 해의 12/31.
CREATE OR REPLACE FUNCTION private.minimum_wage_open_contract_end()
RETURNS date LANGUAGE sql STABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT make_date(max(year)::integer, 12, 31) FROM private.minimum_wage_rates;
$$;
COMMENT ON FUNCTION private.minimum_wage_open_contract_end() IS
  '계약 종료일이 없는 시급 계약을 검사할 끝 날(표의 마지막 해 12/31). 2028 값이 들어오면 저절로 2028-12-31 이 된다.';

REVOKE ALL ON FUNCTION private.elapsed_minutes(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.paid_minutes(timestamptz, timestamptz, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.minimum_wage_reference(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.minimum_wage_open_contract_end() FROM PUBLIC;

-- ── 3. 기간 최저시급 — 1판 서명·의미·오류 문구 그대로, 표를 읽음 ─────────────────────────────
-- 1판은 IMMUTABLE 이었다. 표를 읽는 함수를 IMMUTABLE 로 두면 계획 캐시가 옛 값을 쓸 수 있어 STABLE 로 바꾼다.
-- 이 함수를 쓰는 색인·생성 열·CHECK·기본값은 없다(조각 2 확인: pg_depend·pg_index·pg_constraint·pg_attrdef 0건, 본문 참조는 guard 하나).
-- 앱 역할이 private 표를 읽지 못하므로 SECURITY DEFINER 로 표만 읽는다(권한 부여는 1판 그대로).
CREATE OR REPLACE FUNCTION public.minimum_hourly_wage_for_period(p_start date, p_end date)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE y integer; v_rate integer; v_min integer := 0;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start OR NOT isfinite(p_start) OR NOT isfinite(p_end) THEN
    RAISE EXCEPTION '근무 기간을 확인해 주세요';
  END IF;
  FOR y IN extract(year FROM p_start)::integer..extract(year FROM p_end)::integer LOOP
    SELECT r.hourly_wage INTO v_rate FROM private.minimum_wage_rates r WHERE r.year = y;
    IF v_rate IS NULL THEN RAISE EXCEPTION '%년 최저시급 기준이 등록되지 않아 저장할 수 없어요', y; END IF;
    v_min := greatest(v_min, v_rate);
  END LOOP;
  RETURN v_min;
END;
$$;
REVOKE ALL ON FUNCTION public.minimum_hourly_wage_for_period(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.minimum_hourly_wage_for_period(date, date) TO authenticated, service_role;

-- ── 4. 저장 검사 트리거 — 전체 본문 (반려 #12·#16, U-W3·W4·W5·W17·W18) ─────────────────────────
-- 표마다 그 표의 열만 읽는다(ELSIF 갈래 밖의 NEW.<열> 을 평가하지 않음, 42703 없음).
-- 공고·프로젝트·서식·인원기준: 1판 기간 규칙 그대로, 값만 표에서 읽는다.
-- 직원(facility_staff): 단가·방식·계약 시작·종료가 그대로인 UPDATE(계좌·이름·상태만, 같은 값 재기록)는 건너뛴다.
--   기간 = [max(오늘, 계약 시작), 계약 종료 또는 표의 마지막 해 12/31]. 시급인데 단가가 비면 거절한다.
-- 오류 문구는 앱 packages/gig-pay/minimum-wage.ts 와 글자까지 같다(금액 천 단위 쉼표 포함): 일반은 hourlyWageError,
--   종료일 없는 직원 계약이 다음 해로 이어지는 경우는 staffHourlyWageError.
CREATE OR REPLACE FUNCTION public.guard_year_aware_minimum_wage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_start date; v_end date; v_rate numeric; v_min integer;
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_open_end boolean := false;
  v_check_minimum boolean := true;
  v_mixed_edit boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'shifts' THEN
    IF NEW.status IN ('cancelled','completed') THEN RETURN NEW; END IF;
    v_start := NEW.shift_date;
    -- 끝 시각 ≤ 시작 시각이면 다음 날까지(1판). 다만 00:00 정각에 끝나는 근무는 그날 자정에 끝나므로 다음 날(해)을 넣지 않는다
    -- (U-X11 '자정 정각 종료는 2026 기준만' — 1판과 다른 경계는 이 하나. 앱 lastWorkDate 와 같다).
    v_end := NEW.shift_date + CASE WHEN NEW.end_time <= NEW.start_time AND NEW.end_time <> time '00:00' THEN 1 ELSE 0 END;
    v_rate := NEW.hourly_wage;
  ELSIF TG_TABLE_NAME = 'gig_projects' THEN
    IF NEW.status IN ('cancelled','completed') OR NEW.pay_basis <> 'hourly' OR NEW.pay_rate IS NULL THEN RETURN NEW; END IF;
    v_start := NEW.starts_on;
    v_end := NEW.ends_on + CASE WHEN NEW.end_time <= NEW.start_time AND NEW.end_time <> time '00:00' THEN 1 ELSE 0 END;
    v_rate := NEW.pay_rate;
  ELSIF TG_TABLE_NAME = 'facility_staff' THEN
    IF TG_OP = 'UPDATE'
       AND NEW.pay_basis IS NOT DISTINCT FROM OLD.pay_basis
       AND NEW.pay_rate IS NOT DISTINCT FROM OLD.pay_rate
       AND NEW.contract_start IS NOT DISTINCT FROM OLD.contract_start
       AND NEW.contract_end IS NOT DISTINCT FROM OLD.contract_end THEN
      RETURN NEW;
    END IF;
    -- U-W4b: 판 번호가 없는 복합 양식에서는 의도한 동시 수정과 옛 단가 재전송을 구분할 수 없다.
    -- 행 잠금 뒤의 OLD와 비교해 실제로 두 묶음이 다를 때만 거절한다. 최초 설정과 단독 수정은 허용한다.
    v_mixed_edit := TG_OP = 'UPDATE' AND OLD.pay_rate IS NOT NULL
      AND (NEW.pay_basis, NEW.pay_rate) IS DISTINCT FROM (OLD.pay_basis, OLD.pay_rate)
      AND (NEW.bank_name, NEW.account_last4) IS DISTINCT FROM (OLD.bank_name, OLD.account_last4);
    v_check_minimum := NEW.pay_basis IS NOT DISTINCT FROM 'hourly' AND NEW.status IS DISTINCT FROM 'ended';
    IF v_check_minimum THEN
      v_start := greatest(v_today, NEW.contract_start);
      IF NEW.contract_end IS NULL THEN
        v_open_end := true;
        v_end := greatest(v_start, private.minimum_wage_open_contract_end());
      ELSE
        v_end := greatest(v_start, NEW.contract_end);
      END IF;
      v_rate := NEW.pay_rate;
    END IF;
  ELSIF TG_TABLE_NAME = 'shift_templates' THEN
    v_start := v_today; v_end := v_today; v_rate := NEW.hourly_wage;
  ELSIF TG_TABLE_NAME = 'staffing_requirements' THEN
    v_start := v_today; v_end := v_today; v_rate := NEW.replacement_hourly_wage;
  ELSE
    RAISE EXCEPTION 'Unsupported minimum wage guard table';
  END IF;
  -- 하한 미달이면 기존의 구체적인 금액 안내를 우선한다.
  IF v_check_minimum THEN
    v_min := public.minimum_hourly_wage_for_period(v_start, v_end);
    IF v_rate IS NULL OR v_rate < v_min OR v_rate <> trunc(v_rate) THEN
      IF v_open_end AND extract(year FROM v_end) > extract(year FROM v_start) THEN
        RAISE EXCEPTION '계약 종료일이 없어서 %년에도 이어지는 계약으로 봐요. 선택한 근무 기간의 시급은 %원 이상이어야 해요. 종료일이 정해진 계약이면 종료일을 넣어 주세요.',
          extract(year FROM v_end)::integer, to_char(v_min, 'FM999,999,999');
      END IF;
      RAISE EXCEPTION '선택한 근무 기간의 시급은 %원 이상이어야 해요.', to_char(v_min, 'FM999,999,999');
    END IF;
  END IF;
  IF v_mixed_edit THEN
    RAISE EXCEPTION '급여 기준과 계좌가 모두 달라 저장하지 않았어요. 새로고침한 뒤 급여 기준과 계좌를 따로 저장해 주세요.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_year_aware_minimum_wage() FROM PUBLIC, anon, authenticated;

-- ── 5. 단기 지급액 — 전체 본문 (U-W16·W17·W20·W21·X1·X11) ─────────────────────────────────
-- amount·items 는 1판과 같은 묶음(방식·단가)·반올림(시급은 묶음마다 한 번)·모양이다. 지급 트리거가 이 두 칸만 읽는다.
-- 더한 칸(표시·확인용, 지급액에는 넣지 않음):
--   workedMinutes · workedDays · breakMinutes  보드 표시용 합계 — 넘긴 근태 전부(확인 대상 포함, 1판 보드와 같은 셈). 금액에는 쓰지 않는다
--   lines[]          근태별 {attendanceId, workDate, payBasis, payRate, workedMinutes, minimumReference, shortfall, needsReview, breakExceedsWork}
--   shortfallTotal   Σ(분 × (기준 − 기록 시급)) ÷ 60 을 한 번 반올림. 높은 날의 초과액으로 다른 날의 부족을 상쇄하지 않는다.
--   belowMinimumCount · minimumReference(미달 근무 가운데 가장 높은 기준) · unknownYearCount(미등록 해, 판정 보류)
--   reviewIds · reviewCount  저장된 단가 스냅숏이 없거나 출퇴근이 맞지 않는 근태 — 계산 0, 확인 대상(G9, 현재값으로 대체하지 않음)
--   breakExceedsCount        휴게가 근무 분보다 커 0분이 된 근태(#35)
-- 일급은 최저임금을 판정하지 않는다.
CREATE OR REPLACE FUNCTION public.gig_recorded_pay_items(p_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH work AS (
    SELECT a.id, a.work_date, a.break_minutes,
      a.pay_basis_snapshot AS basis, a.pay_rate_snapshot AS rate,
      coalesce(a.pay_basis_snapshot IN ('hourly','daily') AND a.pay_rate_snapshot > 0
        AND a.check_in_at IS NOT NULL AND a.check_out_at IS NOT NULL AND a.check_out_at >= a.check_in_at, false) AS priced,
      private.elapsed_minutes(a.check_in_at, a.check_out_at) AS elapsed,
      private.paid_minutes(a.check_in_at, a.check_out_at, a.break_minutes) AS minutes,
      CASE WHEN a.pay_basis_snapshot = 'hourly' THEN private.minimum_wage_reference(a.check_in_at, a.check_out_at) END AS reference
    FROM public.staff_attendances a
    WHERE a.id = ANY(p_ids)
  ), grouped AS (
    SELECT basis, rate, sum(minutes)::integer AS minutes, count(DISTINCT work_date)::integer AS days
    FROM work WHERE priced GROUP BY basis, rate
  ), items AS (
    SELECT basis, rate, minutes, days,
      CASE WHEN basis = 'hourly' THEN round(minutes::numeric * rate / 60)::integer ELSE days * rate END AS amount
    FROM grouped
  ), lines AS (
    SELECT w.*,
      CASE WHEN w.priced AND w.basis = 'hourly' AND w.reference > w.rate THEN w.minutes::numeric * (w.reference - w.rate) END AS shortfall_raw
    FROM work w
  )
  SELECT jsonb_build_object(
    'amount', (SELECT coalesce(sum(amount), 0) FROM items),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('payBasis', basis, 'payRate', rate,
        'workedMinutes', minutes, 'workedDays', days, 'amount', amount) ORDER BY basis COLLATE "C", rate), '[]'::jsonb) FROM items),
    'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'attendanceId', l.id, 'workDate', l.work_date, 'payBasis', l.basis, 'payRate', l.rate,
        'workedMinutes', CASE WHEN l.priced THEN l.minutes ELSE 0 END,
        'minimumReference', CASE WHEN l.priced THEN l.reference END,
        'shortfall', CASE WHEN l.shortfall_raw > 0 THEN round(l.shortfall_raw / 60)::integer ELSE 0 END,
        'needsReview', NOT l.priced,
        'breakExceedsWork', coalesce(greatest(0, l.break_minutes) > l.elapsed, false)
      ) ORDER BY l.work_date, l.id), '[]'::jsonb) FROM lines l),
    'workedMinutes', (SELECT coalesce(sum(minutes), 0)::integer FROM lines),
    'workedDays', (SELECT count(DISTINCT work_date)::integer FROM lines),
    'breakMinutes', (SELECT coalesce(sum(greatest(0, elapsed) - minutes), 0)::integer FROM lines WHERE minutes IS NOT NULL),
    'shortfallTotal', (SELECT coalesce(round(sum(shortfall_raw) / 60), 0)::integer FROM lines),
    'belowMinimumCount', (SELECT count(*)::integer FROM lines WHERE shortfall_raw > 0),
    'minimumReference', (SELECT max(reference) FROM lines WHERE shortfall_raw > 0),
    'unknownYearCount', (SELECT count(*)::integer FROM lines WHERE priced AND basis = 'hourly' AND reference IS NULL),
    'reviewIds', (SELECT coalesce(jsonb_agg(id ORDER BY work_date, id), '[]'::jsonb) FROM lines WHERE NOT priced),
    'reviewCount', (SELECT count(*)::integer FROM lines WHERE NOT priced),
    'breakExceedsCount', (SELECT count(*)::integer FROM lines WHERE priced AND greatest(0, break_minutes) > elapsed)
  );
$$;
REVOKE ALL ON FUNCTION public.gig_recorded_pay_items(uuid[]) FROM PUBLIC, anon, authenticated;

-- ── 6. 지급 보드 미리보기 RPC ─────────────────────────────────────────────────────────
-- 지급 보드·지급 서버 액션은 이 결과만 쓴다(TS 계산 없음). 권한은 앱 지급 화면과 같다:
-- owner·operator·super 이면서 급여 열람 권한(can_view_facility_payroll). 근태는 그 사업장 단기(gig) 근무자의 완료 근태만 받는다.
CREATE OR REPLACE FUNCTION public.gig_pay_preview(p_facility_id uuid, p_attendance_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ids uuid[];
BEGIN
  IF p_facility_id IS NULL
     OR NOT public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super'])
     OR NOT public.can_view_facility_payroll(p_facility_id) THEN
    RAISE EXCEPTION '급여 관리 권한이 없어요.' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}'::uuid[]) INTO v_ids
  FROM unnest(coalesce(p_attendance_ids, '{}'::uuid[])) AS u(x) WHERE x IS NOT NULL;
  IF cardinality(v_ids) > 10000 THEN
    RAISE EXCEPTION '한 번에 확인할 근무가 너무 많아요. 정산 기간을 나눠 주세요.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_ids) AS i(id)
    LEFT JOIN public.staff_attendances a ON a.id = i.id AND a.facility_id = p_facility_id AND a.status = 'completed'
    LEFT JOIN public.facility_staff s ON s.id = a.staff_id AND s.facility_id = p_facility_id AND s.worker_kind = 'gig'
    WHERE s.id IS NULL
  ) THEN
    RAISE EXCEPTION '근태가 바뀌었어요. 화면을 새로고침해 주세요.';
  END IF;
  RETURN public.gig_recorded_pay_items(v_ids);
END;
$$;
COMMENT ON FUNCTION public.gig_pay_preview(uuid, uuid[]) IS
  '단기 지급 보드·지급 서버 액션의 금액·최저시급 부족·확인 대상. gig_recorded_pay_items(지급 트리거와 같은 계산)를 권한 확인 뒤 돌려준다.';
REVOKE ALL ON FUNCTION public.gig_pay_preview(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gig_pay_preview(uuid, uuid[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
