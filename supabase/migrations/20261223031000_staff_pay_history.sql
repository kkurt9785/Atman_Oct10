-- 잇닿 돈 P0 조각 3a — 직원 단가 이력 (설계_최종.md §2.1·§2.5·§3.2·§3.4·§4 단계 3a `…_staff_pay_history.sql`)
-- 7차 합본(12/22): 5090 원래 이름 20261222232000_staff_pay_history.sql → 운영 최신 마이그레이션(20261223020000) 뒤로 이름만 옮김. 본문 동일.
--
-- 바꾸는 것
--   1. `private.staff_pay_rates` — 직원 단가 이력(더하기만). 기준 줄(적용일 없음) 1개 + 날짜 줄. 같은 날 재저장은 앞 줄을 무효로 표시(K6).
--   2. `facility_staff.pay_version` — 판 번호. 단가·방식·계약 날짜가 바뀌면 올라가고 내려가지 않는다(U-X12 ABA).
--   3. 이관: 단가가 있는 모든 직원(worker_kind='staff', 퇴사 포함)의 현재 단가를 기준 줄로 한 번만 넣는다(멱등, S15).
--   4. `private.staff_pay_rate_on(직원, 날짜)` — 근무일 단가를 정하는 유일한 곳.
--   5. `public.staff_pay_rate_history(사업장, 직원)` — 관리자 이력 조회(권한 확인).
--   5b. `public.staff_pay_today_list(사업장)` — 직원 명단 카드의 오늘 단가(읽기만, 권한 확인). 7차 v3 에서 더함(운영 미적용 번호라 본문에 넣음).
--   6. `public.set_staff_pay_rate(…)` — 직원 단가 저장 RPC(판 대조·적용일·첫 단가 확인·낮춤 확인·'이 기간만' 정정·최저임금).
--   7. 트리거: 동기화(1판 경로의 직접 쓰기 → 오늘 날짜 줄, 시연 사업장은 기준 줄 하나), 판 번호, 이력 보호.
--
-- 지키는 것
--   · 여러 번 돌려도 같다(IF NOT EXISTS · CREATE OR REPLACE 전체 본문 · 이관은 기준 줄이 없을 때만). 글자 치환(DO … replace) 없음.
--   · 금액을 UPDATE 하지 않는다. 근태·지급 원장·확정 행·단기 근태·공고 원장을 건드리지 않는다.
--   · 부품 함수(paid_minutes·minimum_wage_reference·minimum_wage_open_contract_end·minimum_hourly_wage_for_period)는 조각 2 소유 — 부르기만 한다(§7.2-1).
--   · 특수 날짜(1900-01-01)·UPSERT 덮어쓰기 없음. 이관 표시(app.pay_rate_migration)는 쓰지 않는다 — 이관은 이 파일 안의 INSERT 뿐이고
--     RPC 는 어떤 세션 표시로도 검사를 건너뛰지 않는다(U-P27 이관 표시 사칭).
--
-- 설계와 다른 한 곳(조각3-결과.md 설계 질문 Q-P3-1): 이력 → 직원 FK 는 ON DELETE RESTRICT 가 아니라 CASCADE 다.
--   시연 되살리기(`20261222001000` reset_gig_demo… 의 DELETE FROM facility_staff)가 방문자가 만든 직원을 지우는데, RESTRICT 면
--   매일 되살리기가 멈춘다(같은 일이 정정 기록 RESTRICT 로 이미 있었다: 검증 DEMOc-v1·v2). 1판 staff_wage_payments 도 CASCADE 다.
--   직원 행이 남아 있는 동안 이력 줄의 DELETE·단가 UPDATE 는 보호 트리거가 막는다.

-- ── 0. private 스키마 (조각 1·2 와 같은 문장, 어느 순서로 올라가도 같다) ─────────────────────────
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

-- ── 1. 판 번호 칸 (§3.4) ───────────────────────────────────────────────────────────────
ALTER TABLE public.facility_staff ADD COLUMN IF NOT EXISTS pay_version bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.facility_staff.pay_version IS
  '직원 단가 판 번호. 단가·방식·계약 시작·종료가 바뀌거나 set_staff_pay_rate가 저장하면 +1. 거절 시 저장 판은 그대로이며, 미달 정정의 옛 양식은 별도로 만료한다. 내려가지 않는다. 화면이 본 판과 다르면 저장·승인을 거절한다.';
COMMENT ON COLUMN public.facility_staff.pay_rate IS
  '오늘 적용 단가의 거울(표시·1판 호환). 돈 계산은 private.staff_pay_rates(staff_pay_rate_on)만 읽는다.';

-- 복합 FK 대상(사업장·직원 쌍). id 가 PK 라 값은 이미 유일하다.
CREATE UNIQUE INDEX IF NOT EXISTS facility_staff_facility_id_id_key ON public.facility_staff (facility_id, id);

-- ── 2. 단가 이력 표 (§3.2) ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS private.staff_pay_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  facility_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  pay_basis text NOT NULL CONSTRAINT staff_pay_rates_basis CHECK (pay_basis IN ('hourly','daily','monthly')),
  pay_rate integer NOT NULL CONSTRAINT staff_pay_rates_rate_positive CHECK (pay_rate > 0),
  is_initial boolean NOT NULL,
  effective_from date,
  entered_from date,
  initial_confirmed boolean NOT NULL DEFAULT true,
  source text NOT NULL CONSTRAINT staff_pay_rates_source CHECK (source IN ('migration','registration','legacy','admin','correction','demo_reset')),
  reason text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text,
  CONSTRAINT staff_pay_rates_initial_shape CHECK (is_initial = (effective_from IS NULL)),
  CONSTRAINT staff_pay_rates_dates_finite CHECK ((effective_from IS NULL OR isfinite(effective_from)) AND (entered_from IS NULL OR isfinite(entered_from))),
  CONSTRAINT staff_pay_rates_entered_only_initial CHECK (entered_from IS NULL OR is_initial),
  CONSTRAINT staff_pay_rates_void_shape CHECK (voided_at IS NOT NULL OR (voided_by IS NULL AND void_reason IS NULL)),
  CONSTRAINT staff_pay_rates_staff_fk FOREIGN KEY (facility_id, staff_id)
    REFERENCES public.facility_staff (facility_id, id) ON DELETE CASCADE
);
COMMENT ON TABLE private.staff_pay_rates IS
  '직원 단가 이력(더하기만). 근무일 단가 = 무효 아닌 날짜 줄 중 적용일 ≤ 근무일인 가장 늦은 줄, 없으면 무효 아닌 기준 줄. 읽기는 staff_pay_rate_on·staff_pay_rate_history 로만.';
-- K6: 그날 유효 단가는 하나. 기준 줄도 하나.
CREATE UNIQUE INDEX IF NOT EXISTS staff_pay_rates_one_initial ON private.staff_pay_rates (staff_id)
  WHERE is_initial AND voided_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS staff_pay_rates_one_per_day ON private.staff_pay_rates (staff_id, effective_from)
  WHERE NOT is_initial AND voided_at IS NULL;
CREATE INDEX IF NOT EXISTS staff_pay_rates_lookup ON private.staff_pay_rates (facility_id, staff_id, effective_from DESC)
  WHERE voided_at IS NULL;
REVOKE ALL ON private.staff_pay_rates FROM PUBLIC;
DO $table_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON private.staff_pay_rates FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON private.staff_pay_rates FROM authenticated'; END IF;
END
$table_grants$;

-- ── 3. 이력 보호 트리거 ─────────────────────────────────────────────────────────────────
-- UPDATE 는 무효 표시(voided_at·voided_by·void_reason 을 NULL 에서 한 번)만. 단가·방식·날짜·출처는 못 바꾼다.
-- DELETE 는 직원 행이 지워질 때의 연쇄(CASCADE)만 통과한다(직원 행이 남아 있으면 거절).
CREATE OR REPLACE FUNCTION private.protect_staff_pay_rates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 AND NOT EXISTS (SELECT 1 FROM public.facility_staff s WHERE s.id = OLD.staff_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION '직원 단가 이력은 지울 수 없어요.';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.seq IS DISTINCT FROM OLD.seq
     OR NEW.facility_id IS DISTINCT FROM OLD.facility_id OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
     OR NEW.pay_basis IS DISTINCT FROM OLD.pay_basis OR NEW.pay_rate IS DISTINCT FROM OLD.pay_rate
     OR NEW.is_initial IS DISTINCT FROM OLD.is_initial OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
     OR NEW.entered_from IS DISTINCT FROM OLD.entered_from OR NEW.initial_confirmed IS DISTINCT FROM OLD.initial_confirmed
     OR NEW.source IS DISTINCT FROM OLD.source OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION '직원 단가 이력은 고칠 수 없어요. 새 적용일로 저장해 주세요.';
  END IF;
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION '이미 무효로 표시한 단가 줄이에요.';
  END IF;
  IF NEW.voided_at IS NULL THEN
    RAISE EXCEPTION '직원 단가 이력은 고칠 수 없어요. 새 적용일로 저장해 주세요.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.protect_staff_pay_rates() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_protect_staff_pay_rates ON private.staff_pay_rates;
CREATE TRIGGER trg_protect_staff_pay_rates BEFORE UPDATE OR DELETE ON private.staff_pay_rates
  FOR EACH ROW EXECUTE FUNCTION private.protect_staff_pay_rates();

-- ── 4. 근무일 단가 (§2.1 · §3.2) ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.staff_pay_rate_on(p_staff_id uuid, p_date date)
RETURNS private.staff_pay_rates LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT r.* FROM private.staff_pay_rates r
  WHERE r.staff_id = p_staff_id AND r.voided_at IS NULL
    AND (r.is_initial OR r.effective_from <= p_date)
  ORDER BY r.is_initial, r.effective_from DESC
  LIMIT 1;
$$;
COMMENT ON FUNCTION private.staff_pay_rate_on(uuid, date) IS
  '근무일 단가: 무효 아닌 날짜 줄 중 적용일 ≤ 근무일인 가장 늦은 줄, 없으면 무효 아닌 기준 줄, 그것도 없으면 NULL 행. 단가를 정하는 유일한 곳.';
REVOKE ALL ON FUNCTION private.staff_pay_rate_on(uuid, date) FROM PUBLIC;

-- 내부: 한 줄의 적용 기간 끝(다음 무효 아닌 날짜 줄 전날, 계약 종료일, 무기한이면 표의 마지막 해 12/31 가운데 가장 이른 날).
CREATE OR REPLACE FUNCTION private.staff_pay_rate_period_end(p_staff_id uuid, p_from date, p_contract_end date)
RETURNS date LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT least(
    (SELECT min(r.effective_from) - 1 FROM private.staff_pay_rates r
      WHERE r.staff_id = p_staff_id AND r.voided_at IS NULL AND NOT r.is_initial
        AND (p_from IS NULL OR r.effective_from > p_from)),
    coalesce(p_contract_end, private.minimum_wage_open_contract_end()));
$$;
REVOKE ALL ON FUNCTION private.staff_pay_rate_period_end(uuid, date, date) FROM PUBLIC;

-- ── 5. 판 번호 트리거 (§2.5) ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION private.bump_staff_pay_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (NEW.pay_basis IS DISTINCT FROM OLD.pay_basis OR NEW.pay_rate IS DISTINCT FROM OLD.pay_rate
      OR NEW.contract_start IS DISTINCT FROM OLD.contract_start OR NEW.contract_end IS DISTINCT FROM OLD.contract_end)
     AND NEW.pay_version <= OLD.pay_version THEN
    NEW.pay_version := OLD.pay_version + 1;
  END IF;
  IF NEW.pay_version < OLD.pay_version THEN
    NEW.pay_version := OLD.pay_version;   -- 판 번호는 내려가지 않는다
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.bump_staff_pay_version() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_bump_staff_pay_version ON public.facility_staff;
CREATE TRIGGER trg_bump_staff_pay_version BEFORE UPDATE ON public.facility_staff
  FOR EACH ROW EXECUTE FUNCTION private.bump_staff_pay_version();

-- ── 6. 동기화 트리거 (§2.5) — 1판 경로(등록·직접 단가 쓰기·전환·시연 갱신)의 값을 이력에 잇는다 ─────────
-- staff 이고 값이 바뀌었고 RPC 표시가 없을 때만. 기준 줄이 없으면 기준 줄(등록=registration, 그 밖=legacy),
-- 있으면 KST 오늘 날짜 줄(같은 날 줄이 있으면 무효로 표시하고 새 줄). 시연 사업장은 이력을 무효로 하고 기준 줄 하나(demo_reset).
-- 기준 줄을 처음 만들 때 오늘 전 미확정 완료 근태가 있으면 확인 전(initial_confirmed=false, K7)으로 둔다.
CREATE OR REPLACE FUNCTION private.sync_staff_pay_rate_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_demo boolean;
  v_confirmed boolean;
BEGIN
  IF NEW.worker_kind IS DISTINCT FROM 'staff' THEN RETURN NULL; END IF;
  IF coalesce(current_setting('app.staff_pay_write', true), '') = 'rpc' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NEW.pay_basis IS NOT DISTINCT FROM OLD.pay_basis AND NEW.pay_rate IS NOT DISTINCT FROM OLD.pay_rate
     AND OLD.worker_kind IS NOT DISTINCT FROM 'staff' THEN
    RETURN NULL;   -- 같은 값 재기록·계좌·이름만: 새 줄 없음(U-W18)
  END IF;
  IF NEW.pay_basis IS NULL OR NEW.pay_basis NOT IN ('hourly','daily','monthly') OR NEW.pay_rate IS NULL OR NEW.pay_rate <= 0 THEN
    RETURN NULL;   -- 단가를 비우는 쓰기는 이력을 지우지 않는다(계산은 마지막 이력, 거울과 다르면 조각 6 점검)
  END IF;
  SELECT f.is_demo INTO v_demo FROM public.facilities f WHERE f.id = NEW.facility_id;
  IF coalesce(v_demo, false) THEN
    UPDATE private.staff_pay_rates SET voided_at = now(), voided_by = auth.uid(), void_reason = '시연 되살리기'
    WHERE staff_id = NEW.id AND voided_at IS NULL;
    INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, source, created_by, reason)
    VALUES (NEW.facility_id, NEW.id, NEW.pay_basis, NEW.pay_rate, true, 'demo_reset', auth.uid(), '시연 사업장: 기준 줄 하나');
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.staff_pay_rates r WHERE r.staff_id = NEW.id AND r.is_initial AND r.voided_at IS NULL) THEN
    v_confirmed := NOT EXISTS (
      SELECT 1 FROM public.staff_attendances a
      WHERE a.staff_id = NEW.id AND a.facility_id = NEW.facility_id AND a.status = 'completed' AND a.work_date < v_today
        AND NOT EXISTS (SELECT 1 FROM public.staff_wage_payments p
          WHERE p.staff_id = NEW.id AND p.period_month = date_trunc('month', a.work_date)::date
            AND p.status IN ('approved','exported','paid')));
    INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, initial_confirmed, source, created_by)
    VALUES (NEW.facility_id, NEW.id, NEW.pay_basis, NEW.pay_rate, true, v_confirmed,
            CASE WHEN TG_OP = 'INSERT' THEN 'registration' ELSE 'legacy' END, auth.uid());
    RETURN NULL;
  END IF;
  UPDATE private.staff_pay_rates SET voided_at = now(), voided_by = auth.uid(), void_reason = '같은 날 재저장'
  WHERE staff_id = NEW.id AND NOT is_initial AND effective_from = v_today AND voided_at IS NULL;
  INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source, created_by)
  VALUES (NEW.facility_id, NEW.id, NEW.pay_basis, NEW.pay_rate, false, v_today, 'legacy', auth.uid());
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_staff_pay_rate_history() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_sync_staff_pay_rate_history ON public.facility_staff;
CREATE TRIGGER trg_sync_staff_pay_rate_history AFTER INSERT OR UPDATE OF pay_basis, pay_rate, worker_kind ON public.facility_staff
  FOR EACH ROW EXECUTE FUNCTION private.sync_staff_pay_rate_history();

-- ── 7. 이관 (§4 3a) — 현재 단가를 기준 줄로 한 번만. 과거 실제 합의액으로 보지 않는다. 금액 UPDATE 없음 ─────────────
INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, initial_confirmed, source, reason)
SELECT s.facility_id, s.id, s.pay_basis, s.pay_rate, true, true, 'migration', '이관 당시 현재값'
FROM public.facility_staff s
WHERE s.worker_kind = 'staff' AND s.pay_basis IN ('hourly','daily','monthly') AND s.pay_rate > 0
  AND NOT EXISTS (SELECT 1 FROM private.staff_pay_rates r WHERE r.staff_id = s.id AND r.is_initial AND r.voided_at IS NULL);

-- U-W11 / U-W12. SQL 예외는 직원 행·이력·감사를 모두 되돌린다. 다른 탭의 옛 정정만
-- 만료시키려면 롤백되지 않는 표지가 필요하다. 세션·PID·시간·해시 대신 직원 UUID별로
-- 마지막 거절 때까지의 양식 번호와 재입력 가능한 양식 번호를 따로 보관한다.
-- 거절되는 트랜잭션에서 시퀀스를 만들면 생성도 취소되므로 시급 이력 등록·이관 때 준비한다.
CREATE SEQUENCE IF NOT EXISTS private.staff_pay_form_serial AS bigint MAXVALUE 4294967295 NO CYCLE CACHE 1;
REVOKE ALL ON SEQUENCE private.staff_pay_form_serial FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.prepare_pay_forms(p_staff uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['pay_cutoff_' || p_staff, 'pay_retry_' || p_staff] LOOP
    IF to_regclass(format('private.%I', name)) IS NULL THEN
      EXECUTE format('CREATE SEQUENCE private.%I AS bigint MINVALUE 0 START 0 CACHE 1', name);
      EXECUTE format('REVOKE ALL ON SEQUENCE private.%I FROM PUBLIC, anon, authenticated', name);
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION private.prepare_pay_forms(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.manage_pay_forms()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- 이력 삭제는 직원 삭제의 연쇄만 허용된다. 기준 줄이 여러 개였어도 한 번만 지운다.
    IF OLD.is_initial AND to_regclass(format('private.%I', 'pay_cutoff_' || OLD.staff_id)) IS NOT NULL THEN
      EXECUTE format('DROP SEQUENCE private.%I, private.%I', 'pay_cutoff_' || OLD.staff_id, 'pay_retry_' || OLD.staff_id);
    END IF;
  ELSIF NEW.pay_basis = 'hourly' THEN
    PERFORM private.prepare_pay_forms(NEW.staff_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.manage_pay_forms() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_staff_pay_forms ON private.staff_pay_rates;
CREATE TRIGGER trg_staff_pay_forms AFTER INSERT OR DELETE ON private.staff_pay_rates
  FOR EACH ROW EXECUTE FUNCTION private.manage_pay_forms();
-- 이력 일괄 이관에서도 같은 준비를 한다. 시급 이력이 없는 직원에게는 만들지 않는다.
ALTER TABLE private.staff_pay_rates ENABLE ALWAYS TRIGGER trg_staff_pay_forms;
DO $forms$
BEGIN
  PERFORM private.prepare_pay_forms(staff_id)
  FROM (SELECT DISTINCT staff_id FROM private.staff_pay_rates WHERE pay_basis = 'hourly' AND voided_at IS NULL) h;
END $forms$;

-- 기존 시급이 이미 미달인 미확정 근무의 정정만 별도 양식 번호를 발급한다.
-- 조각 4의 숫자 칸 하나에 (저장 판 + 1, 양식 일련번호)를 담는다. 일반 양식은 기존 판 그대로다.
-- 거절과 발급은 같은 CACHE 1 시퀀스에서 번호를 받는다. 조회가 저장을 막지 않는다.
CREATE OR REPLACE FUNCTION private.pay_form_version(p_staff uuid, p_version bigint)
RETURNS bigint LANGUAGE plpgsql VOLATILE SET search_path = '' AS $$
DECLARE stride CONSTANT bigint := 4294967296;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff_attendances a
    CROSS JOIN LATERAL private.staff_pay_rate_on(a.staff_id, a.work_date) r
    WHERE a.staff_id = p_staff AND a.status = 'completed' AND r.pay_basis = 'hourly'
      AND r.pay_rate < private.minimum_wage_reference(a.check_in_at, a.check_out_at)
      AND NOT EXISTS (SELECT 1 FROM public.staff_wage_payments p WHERE p.staff_id = p_staff
        AND p.period_month = date_trunc('month', a.work_date)::date AND p.status IN ('approved','exported','paid'))
  ) AND coalesce(pg_sequence_last_value(to_regclass(format('private.%I', 'pay_cutoff_' || p_staff))), 0) / stride <> p_version + 1 THEN
    RETURN p_version;
  END IF;
  IF p_version >= 2097151 THEN RAISE EXCEPTION '단가 양식 판 번호 범위를 넘었어요.'; END IF;
  RETURN (p_version + 1) * stride + nextval('private.staff_pay_form_serial');
END;
$$;
REVOKE ALL ON FUNCTION private.pay_form_version(uuid,bigint) FROM PUBLIC;

-- ── 8. 관리자 이력 조회 ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.staff_pay_rate_history(p_facility_id uuid, p_staff_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_staff public.facility_staff%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL
     OR public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super']) IS NOT TRUE
     OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 관리 권한이 없어요.';
  END IF;
  SELECT * INTO v_staff FROM public.facility_staff WHERE id = p_staff_id AND facility_id = p_facility_id;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;
  RETURN jsonb_build_object(
    'staff_id', v_staff.id, 'pay_version', CASE WHEN v_staff.worker_kind = 'staff'
      THEN private.pay_form_version(v_staff.id, v_staff.pay_version) ELSE v_staff.pay_version END,
    'contract_start', v_staff.contract_start, 'contract_end', v_staff.contract_end,
    'today_rate', (SELECT jsonb_build_object('pay_basis', r.pay_basis, 'pay_rate', r.pay_rate)
                   FROM private.staff_pay_rate_on(v_staff.id, (now() AT TIME ZONE 'Asia/Seoul')::date) r WHERE r.id IS NOT NULL),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'seq', r.seq, 'pay_basis', r.pay_basis, 'pay_rate', r.pay_rate, 'is_initial', r.is_initial,
        'effective_from', r.effective_from, 'entered_from', r.entered_from, 'initial_confirmed', r.initial_confirmed,
        'source', r.source, 'reason', r.reason, 'created_by', r.created_by, 'created_at', r.created_at,
        'voided_at', r.voided_at, 'void_reason', r.void_reason)
      ORDER BY r.is_initial DESC, r.effective_from, r.seq)
      FROM private.staff_pay_rates r WHERE r.staff_id = v_staff.id), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.staff_pay_rate_history(uuid, uuid) FROM PUBLIC;
DO $history_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.staff_pay_rate_history(uuid, uuid) FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.staff_pay_rate_history(uuid, uuid) TO authenticated'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.staff_pay_rate_history(uuid, uuid) TO service_role'; END IF;
END
$history_grants$;

-- ── 8b. 직원 명단의 오늘 단가 (7차 v3) ─────────────────────────────────────────────────────
-- /staff 직원 카드 요약 한 줄. facility_staff.pay_rate(거울 칸)는 저장할 때만 바뀌어, 미래 적용일·기간 정정 끝이 지나면 옛 값이 된다.
-- 이력 화면의 '오늘 적용 단가'와 같은 줄(staff_pay_rate_on, KST 오늘)을 사업장 직원 전체에 한 번에 읽는다. 읽기만, 판 번호·양식 번호를 건드리지 않는다.
CREATE OR REPLACE FUNCTION public.staff_pay_today_list(p_facility_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL
     OR public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super']) IS NOT TRUE
     OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 관리 권한이 없어요.';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'pay_basis', r.pay_basis, 'pay_rate', r.pay_rate) ORDER BY s.id)
    FROM public.facility_staff s
    CROSS JOIN LATERAL private.staff_pay_rate_on(s.id, (now() AT TIME ZONE 'Asia/Seoul')::date) r
    WHERE s.facility_id = p_facility_id AND s.worker_kind = 'staff' AND s.status <> 'ended' AND r.id IS NOT NULL), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.staff_pay_today_list(uuid) FROM PUBLIC;
DO $today_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.staff_pay_today_list(uuid) FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.staff_pay_today_list(uuid) TO authenticated'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.staff_pay_today_list(uuid) TO service_role'; END IF;
END
$today_grants$;

-- ── 9. 직원 단가 저장 RPC (§2.5) ─────────────────────────────────────────────────────────
-- 순서: 권한 → 직원 행 잠금(월 잠금은 요청하지 않음 — 승인과 교착 없음, U-X5) → 판 대조 → 입력 검사 → 첫 단가 확인(K7)
--       → 줄 쓰기(같은 날 앞 줄 무효, '이 기간만'이면 다음 날 원래 단가 복원 줄) → 최저임금 (가)(나) · 낮춤 확인 → 판 +1 · 거울 칸.
-- 확정 달(승인·이체 준비·지급 완료)의 근태는 검사·영향에서 빼고 결과에 "확정된 N개월은 그대로"를 싣는다(그 달 금액은 저장값 그대로).
CREATE OR REPLACE FUNCTION public.set_staff_pay_rate(
  p_facility_id uuid, p_staff_id uuid, p_pay_basis text, p_pay_rate integer, p_effective_from date,
  p_expected_version bigint, p_reason text,
  p_confirm_decrease boolean DEFAULT false, p_confirm_initial boolean DEFAULT false,
  p_from_start boolean DEFAULT false, p_until date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_staff public.facility_staff%ROWTYPE;
  v_start date;
  v_end date;
  v_from date;
  v_from_start boolean := coalesce(p_from_start, false);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_source text := CASE WHEN p_until IS NULL THEN 'admin' ELSE 'correction' END;
  v_initial private.staff_pay_rates;
  v_prev private.staff_pay_rates;
  v_after_until private.staff_pay_rates;
  v_today_rate private.staff_pay_rates;
  v_before jsonb;
  v_new_ids uuid[] := '{}';
  v_voided uuid[] := '{}';
  v_id uuid;
  v_restored jsonb;
  v_frozen date[];
  v_bad record;
  v_n integer;
  v_minutes bigint;
  v_days integer;
  v_min integer;
  v_version bigint;
  v_stride CONSTANT bigint := 4294967296;
  v_cutoff regclass;
  v_retry regclass;
  v_limit bigint;
BEGIN
  -- 1. 권한(1판 setStaffPayAction 과 같은 역할 + 급여 열람 권한). 1판 단가 저장에는 시연 가드가 없다(시연은 동기화 트리거가 되돌림).
  IF auth.uid() IS NULL
     OR public.can_manage_facility(p_facility_id, ARRAY['owner','operator','super']) IS NOT TRUE
     OR public.can_view_facility_payroll(p_facility_id) IS NOT TRUE THEN
    RAISE EXCEPTION '급여 관리 권한이 없어요.';
  END IF;
  -- 2. 직원 행 잠금
  SELECT * INTO v_staff FROM public.facility_staff WHERE id = p_staff_id AND facility_id = p_facility_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '직원을 찾을 수 없어요.'; END IF;
  IF v_staff.worker_kind IS DISTINCT FROM 'staff' THEN
    RAISE EXCEPTION '단기 근무자의 단가는 여기서 바꾸지 않아요. 근태가 있는 단기 계약은 정산 뒤 새 계약으로 등록해 주세요.';
  END IF;
  -- 3. 저장 판이 바뀌면 항상 STALE. 같은 판이라도 거절 시점까지 열린 양식 중
  -- 직접 거절받은 양식 하나만 오타를 고쳐 다시 낼 수 있다. 판만 있는 구 양식에는 예외가 없다.
  v_cutoff := to_regclass(format('private.%I', 'pay_cutoff_' || p_staff_id));
  v_retry := to_regclass(format('private.%I', 'pay_retry_' || p_staff_id));
  v_limit := coalesce(pg_sequence_last_value(v_cutoff), 0);
  IF p_expected_version IS NULL OR p_expected_version < 0 OR
     (CASE WHEN p_expected_version < v_stride THEN
       p_expected_version <> v_staff.pay_version OR v_limit / v_stride = v_staff.pay_version + 1
     ELSE
       v_cutoff IS NULL OR p_expected_version / v_stride <> v_staff.pay_version + 1
       OR p_expected_version % v_stride NOT BETWEEN 1 AND coalesce(pg_sequence_last_value('private.staff_pay_form_serial'), 0)
       OR (p_expected_version <= v_limit AND p_expected_version IS DISTINCT FROM pg_sequence_last_value(v_retry))
     END) THEN
    RAISE EXCEPTION 'STALE: 다른 화면에서 이 직원의 단가·계약을 저장하거나 정정을 시도했어요. 화면을 다시 열어 주세요.';
  END IF;
  -- 4. 입력 검사
  IF p_pay_basis IS NULL OR p_pay_basis NOT IN ('hourly','daily','monthly') OR p_pay_rate IS NULL OR p_pay_rate <= 0 THEN
    RAISE EXCEPTION '급여 계산 방식과 금액을 확인해 주세요.';
  END IF;
  IF v_from_start AND p_effective_from IS NOT NULL THEN
    RAISE EXCEPTION '처음부터 적용과 적용일을 함께 넣을 수 없어요.';
  END IF;
  IF v_from_start AND p_until IS NOT NULL THEN
    RAISE EXCEPTION '이 기간만 정정은 적용일과 끝 날짜로 넣어 주세요.';
  END IF;
  v_start := coalesce(v_staff.contract_start, (v_staff.created_at AT TIME ZONE 'Asia/Seoul')::date);
  v_end := v_staff.contract_end;
  IF NOT v_from_start THEN
    v_from := coalesce(p_effective_from, v_today);
    IF NOT isfinite(v_from) THEN RAISE EXCEPTION '적용일을 확인해 주세요.'; END IF;
    IF v_from > v_today THEN RAISE EXCEPTION '미래 날짜(%)는 아직 적용할 수 없어요. 그날이 되면 저장해 주세요.', v_from; END IF;
    IF v_from < v_start THEN RAISE EXCEPTION '계약 시작일(%) 전 날짜는 적용할 수 없어요.', v_start; END IF;
    IF v_end IS NOT NULL AND v_from > v_end THEN RAISE EXCEPTION '계약 종료일(%) 뒤 날짜는 적용할 수 없어요.', v_end; END IF;
  END IF;
  IF p_until IS NOT NULL THEN
    IF NOT isfinite(p_until) OR p_until < v_from THEN RAISE EXCEPTION '정정 끝 날짜를 확인해 주세요.'; END IF;
    IF p_until >= v_today AND (v_end IS NULL OR v_end > p_until) THEN
      RAISE EXCEPTION '이 기간만 정정은 어제까지의 기간만 고칠 수 있어요.';
    END IF;
  END IF;

  -- 월 계산이 세는 입사 전·퇴사 뒤 근태도 첫 단가 소급·최저시급·낮춤 검사에서 빠지지 않아야 한다.
  SELECT coalesce(jsonb_object_agg(a.id::text, jsonb_build_object('id', r.id, 'basis', r.pay_basis, 'rate', r.pay_rate)), '{}'::jsonb)
  INTO v_before
  FROM public.staff_attendances a
  LEFT JOIN LATERAL private.staff_pay_rate_on(a.staff_id, a.work_date) r ON true
  WHERE a.staff_id = p_staff_id AND a.facility_id = p_facility_id AND a.status = 'completed'
    AND NOT EXISTS (SELECT 1 FROM public.staff_wage_payments p
      WHERE p.staff_id = p_staff_id AND p.period_month = date_trunc('month', a.work_date)::date
        AND p.status IN ('approved','exported','paid'));

  SELECT * INTO v_initial FROM private.staff_pay_rates r
  WHERE r.staff_id = p_staff_id AND r.is_initial AND r.voided_at IS NULL;

  -- 5. 첫 단가(K7): 기준 줄이 없으면(또는 확인 전 기준 줄을 처음부터 바꾸면) 입력한 날짜 앞 미확정 근태에 대한 확인이 먼저다
  IF v_initial.id IS NULL OR (v_from_start AND NOT v_initial.initial_confirmed) THEN
    IF p_until IS NOT NULL THEN
      RAISE EXCEPTION '첫 단가는 이 기간만 정정으로 넣을 수 없어요. 단가를 먼저 저장해 주세요.';
    END IF;
    SELECT count(*)::integer, coalesce(sum(private.paid_minutes(a.check_in_at, a.check_out_at, a.break_minutes)), 0),
           count(DISTINCT a.work_date)::integer
    INTO v_n, v_minutes, v_days
    FROM public.staff_attendances a
    WHERE (a.id::text) IN (SELECT jsonb_object_keys(v_before))
      AND (v_from_start OR a.work_date < v_from);
    IF v_n > 0 AND NOT coalesce(p_confirm_initial, false) THEN
      RETURN jsonb_build_object(
        'saved', false, 'needs_confirm_initial', true, 'pay_version', v_staff.pay_version,
        'entered_from', v_from,
        'affected', jsonb_build_object(
          'count', v_n, 'minutes', v_minutes, 'days', v_days,
          'dates', (SELECT jsonb_agg(DISTINCT a.work_date ORDER BY a.work_date) FROM public.staff_attendances a
                    WHERE (a.id::text) IN (SELECT jsonb_object_keys(v_before)) AND (v_from_start OR a.work_date < v_from)),
          'amount', CASE p_pay_basis WHEN 'hourly' THEN round(v_minutes::numeric * p_pay_rate / 60)::bigint
                                     WHEN 'daily' THEN v_days::bigint * p_pay_rate END),
        'message', format('입력한 날짜 전 근무 %s건에도 이 단가가 적용돼요. 과거 적용을 확인하면 저장해요.', v_n));
    END IF;
    IF v_initial.id IS NOT NULL THEN
      UPDATE private.staff_pay_rates SET voided_at = now(), voided_by = auth.uid(), void_reason = '처음부터 다시 저장(확인)'
      WHERE id = v_initial.id;
      v_voided := v_voided || v_initial.id;
    END IF;
    INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, entered_from, initial_confirmed, source, reason, created_by)
    VALUES (p_facility_id, p_staff_id, p_pay_basis, p_pay_rate, true, v_from, true, v_source, v_reason, auth.uid())
    RETURNING id INTO v_id;
    v_new_ids := v_new_ids || v_id;
  ELSIF v_from_start THEN
    -- 6a. 처음부터: 기준 줄을 바꾼다(날짜 줄은 그대로)
    UPDATE private.staff_pay_rates SET voided_at = now(), voided_by = auth.uid(), void_reason = '처음부터 다시 저장'
    WHERE id = v_initial.id;
    v_voided := v_voided || v_initial.id;
    INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, initial_confirmed, source, reason, created_by)
    VALUES (p_facility_id, p_staff_id, p_pay_basis, p_pay_rate, true, true, v_source, v_reason, auth.uid())
    RETURNING id INTO v_id;
    v_new_ids := v_new_ids || v_id;
  ELSE
    -- 6b. 날짜 줄. 날짜 줄은 기준 줄을 바꾸지 못한다(#5).
    v_prev := private.staff_pay_rate_on(p_staff_id, v_from);
    IF p_until IS NOT NULL THEN
      SELECT min(r.effective_from) INTO v_bad FROM private.staff_pay_rates r
      WHERE r.staff_id = p_staff_id AND r.voided_at IS NULL AND NOT r.is_initial
        AND r.effective_from > v_from AND r.effective_from <= p_until;
      IF v_bad.min IS NOT NULL THEN
        RAISE EXCEPTION '정정 기간 안에 다른 적용일(%)이 있어요. 기간을 나눠 정정해 주세요.', v_bad.min;
      END IF;
      IF v_prev.pay_basis IS DISTINCT FROM p_pay_basis THEN
        RAISE EXCEPTION '이 기간만 정정은 같은 급여 방식의 단가만 고칠 수 있어요(지금 %).', coalesce(v_prev.pay_basis, '단가 없음');
      END IF;
      v_after_until := private.staff_pay_rate_on(p_staff_id, p_until + 1);
    END IF;
    UPDATE private.staff_pay_rates SET voided_at = now(), voided_by = auth.uid(), void_reason = '같은 날 재저장'
    WHERE staff_id = p_staff_id AND NOT is_initial AND effective_from = v_from AND voided_at IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN v_voided := v_voided || v_id; END IF;
    INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source, reason, created_by)
    VALUES (p_facility_id, p_staff_id, p_pay_basis, p_pay_rate, false, v_from, v_source, v_reason, auth.uid())
    RETURNING id INTO v_id;
    v_new_ids := v_new_ids || v_id;
    -- 7. '이 기간만'(K8): 다음 날 원래 단가 복원. 그날 날짜 줄이 이미 있거나 계약이 끝 날짜 이하에서 끝나면 넣지 않는다.
    IF p_until IS NOT NULL AND v_after_until.id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM private.staff_pay_rates r WHERE r.staff_id = p_staff_id AND r.voided_at IS NULL
                       AND NOT r.is_initial AND r.effective_from = p_until + 1)
       AND (v_end IS NULL OR v_end > p_until) THEN
      INSERT INTO private.staff_pay_rates (facility_id, staff_id, pay_basis, pay_rate, is_initial, effective_from, source, reason, created_by)
      VALUES (p_facility_id, p_staff_id, v_after_until.pay_basis, v_after_until.pay_rate, false, p_until + 1, 'correction',
              '정정 기간 다음 날 원래 단가 복원', auth.uid())
      RETURNING id INTO v_id;
      v_new_ids := v_new_ids || v_id;
      v_restored := jsonb_build_object('id', v_id, 'effective_from', p_until + 1,
                                       'pay_basis', v_after_until.pay_basis, 'pay_rate', v_after_until.pay_rate);
    END IF;
  END IF;

  -- 8 (가). 새 줄을 쓰게 된 미확정 완료 근태: 시급 ≥ 그 근무의 기준(미등록 해는 판정 보류)
  SELECT a.work_date, r.pay_rate, private.minimum_wage_reference(a.check_in_at, a.check_out_at) AS ref,
         bool_or((v_before -> a.id::text ->> 'basis') = 'hourly'
           AND (v_before -> a.id::text ->> 'rate')::integer < private.minimum_wage_reference(a.check_in_at, a.check_out_at))
           OVER () AS was_below
  INTO v_bad
  FROM public.staff_attendances a
  CROSS JOIN LATERAL private.staff_pay_rate_on(a.staff_id, a.work_date) r
  WHERE (a.id::text) IN (SELECT jsonb_object_keys(v_before))
    AND r.id = ANY (v_new_ids) AND r.pay_basis = 'hourly'
    AND r.pay_rate < private.minimum_wage_reference(a.check_in_at, a.check_out_at)
  ORDER BY a.work_date LIMIT 1;
  IF FOUND THEN
    -- E3: 이미 미달인 근무를 여전히 미달인 시급으로 정정했다. 종료일 생략도 같은 검사다.
    -- 새 단가가 처음 미달이 되는 일반 입력 오류(U-P27 등)는 다른 양식을 만료시키지 않는다.
    IF v_bad.was_below THEN
      IF v_cutoff IS NULL OR v_retry IS NULL THEN RAISE EXCEPTION '단가 양식 정보를 다시 확인해 주세요.'; END IF;
      PERFORM setval(v_retry, CASE WHEN p_expected_version >= v_stride THEN p_expected_version ELSE 0 END);
      PERFORM setval(v_cutoff, (v_staff.pay_version + 1) * v_stride + nextval('private.staff_pay_form_serial'));
    END IF;
    RAISE EXCEPTION '% 근무의 시급 %원이 그 근무의 최저시급 %원보다 낮아요. 저장하지 않았어요.',
      v_bad.work_date, to_char(v_bad.pay_rate, 'FM999,999,999'), to_char(v_bad.ref, 'FM999,999,999');
  END IF;
  -- 8 (나). 새 시급 줄의 적용 기간 중 오늘 이후 부분: 단가 ≥ 그 기간의 최저시급(기준 줄도 예외 없음, #10)
  FOR v_bad IN
    SELECT r.pay_rate, greatest(coalesce(r.effective_from, v_start), v_today) AS f,
           private.staff_pay_rate_period_end(p_staff_id, r.effective_from, v_end) AS t
    FROM private.staff_pay_rates r
    WHERE r.id = ANY (v_new_ids) AND r.pay_basis = 'hourly'
  LOOP
    IF v_bad.t >= v_bad.f THEN
      v_min := public.minimum_hourly_wage_for_period(v_bad.f, v_bad.t);
      IF v_bad.pay_rate < v_min THEN
        RAISE EXCEPTION '%부터 %까지 이어지는 시급은 최저시급 %원 이상이어야 해요. 저장하지 않았어요.',
          v_bad.f, v_bad.t, to_char(v_min, 'FM999,999,999');
      END IF;
    END IF;
  END LOOP;
  -- 9. 낮춤 확인(D-H12-2): 같은 방식에서 적용 단가가 내려간 미확정 완료 근태
  SELECT count(*)::integer INTO v_n
  FROM public.staff_attendances a
  CROSS JOIN LATERAL private.staff_pay_rate_on(a.staff_id, a.work_date) r
  WHERE (a.id::text) IN (SELECT jsonb_object_keys(v_before))
    AND (v_before -> (a.id::text) ->> 'id') IS NOT NULL
    AND (v_before -> (a.id::text) ->> 'id')::uuid IS DISTINCT FROM r.id
    AND (v_before -> (a.id::text) ->> 'basis') = r.pay_basis
    AND r.pay_rate < (v_before -> (a.id::text) ->> 'rate')::integer;
  IF v_n > 0 AND (NOT coalesce(p_confirm_decrease, false) OR v_reason IS NULL) THEN
    RAISE EXCEPTION '지난 근무 %건의 단가가 내려가요. 낮춤 확인과 사유를 넣어 주세요.', v_n;
  END IF;

  -- 10. 확정 달은 그대로(저장값). 새 줄이 닿는 확정 달을 알린다.
  SELECT array_agg(DISTINCT p.period_month ORDER BY p.period_month) INTO v_frozen
  FROM public.staff_wage_payments p
  JOIN private.staff_pay_rates r ON r.id = ANY (v_new_ids)
  WHERE p.staff_id = p_staff_id AND p.status IN ('approved','exported','paid')
    AND (p.period_month + interval '1 month' - interval '1 day')::date >= coalesce(r.effective_from, v_start)
    AND p.period_month <= private.staff_pay_rate_period_end(p_staff_id, r.effective_from, v_end);

  -- 11. 판 +1, 거울 칸 = 오늘 적용 단가(동기화 트리거는 RPC 표시로 건너뜀)
  v_today_rate := private.staff_pay_rate_on(p_staff_id, v_today);
  PERFORM set_config('app.staff_pay_write', 'rpc', true);
  IF v_today_rate.id IS NOT NULL AND (v_today_rate.pay_basis IS DISTINCT FROM v_staff.pay_basis
                                      OR v_today_rate.pay_rate IS DISTINCT FROM v_staff.pay_rate) THEN
    UPDATE public.facility_staff SET pay_version = v_staff.pay_version + 1, pay_basis = v_today_rate.pay_basis,
      pay_rate = v_today_rate.pay_rate, updated_at = now()
    WHERE id = p_staff_id RETURNING pay_version INTO v_version;
  ELSE
    UPDATE public.facility_staff SET pay_version = v_staff.pay_version + 1, updated_at = now()
    WHERE id = p_staff_id RETURNING pay_version INTO v_version;
  END IF;
  PERFORM set_config('app.staff_pay_write', '', true);

  INSERT INTO public.audit_logs (actor_type, actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ('admin', auth.uid(), 'staff_pay_rate.set', 'facility_staff', p_staff_id,
          jsonb_build_object('pay_version', v_staff.pay_version, 'voided', to_jsonb(v_voided)),
          jsonb_build_object('pay_version', v_version, 'inserted', to_jsonb(v_new_ids), 'pay_basis', p_pay_basis,
                             'pay_rate', p_pay_rate, 'effective_from', v_from, 'until', p_until, 'from_start', v_from_start,
                             'reason', v_reason, 'frozen_months', to_jsonb(v_frozen)));

  -- 12. 새 판 번호·이력·영향 요약
  RETURN jsonb_build_object(
    'saved', true, 'staff_id', p_staff_id, 'pay_version', v_version,
    'inserted', to_jsonb(v_new_ids), 'voided', to_jsonb(v_voided), 'restored', v_restored,
    'frozen_months', coalesce(to_jsonb(v_frozen), '[]'::jsonb),
    'message', CASE WHEN coalesce(array_length(v_frozen, 1), 0) > 0
                    THEN format('저장했어요. 확정된 %s개월(%s)은 그대로예요.', array_length(v_frozen, 1),
                                array_to_string(ARRAY(SELECT to_char(m, 'YYYY-MM') FROM unnest(v_frozen) m), ', '))
                    ELSE '저장했어요.' END,
    'today_rate', jsonb_build_object('pay_basis', v_today_rate.pay_basis, 'pay_rate', v_today_rate.pay_rate),
    'history', (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'pay_basis', r.pay_basis, 'pay_rate', r.pay_rate,
                  'is_initial', r.is_initial, 'effective_from', r.effective_from, 'entered_from', r.entered_from, 'source', r.source)
                  ORDER BY r.is_initial DESC, r.effective_from)
                FROM private.staff_pay_rates r WHERE r.staff_id = p_staff_id AND r.voided_at IS NULL));
END;
$$;
REVOKE ALL ON FUNCTION public.set_staff_pay_rate(uuid, uuid, text, integer, date, bigint, text, boolean, boolean, boolean, date) FROM PUBLIC;
DO $set_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.set_staff_pay_rate(uuid, uuid, text, integer, date, bigint, text, boolean, boolean, boolean, date) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.set_staff_pay_rate(uuid, uuid, text, integer, date, bigint, text, boolean, boolean, boolean, date) TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.set_staff_pay_rate(uuid, uuid, text, integer, date, bigint, text, boolean, boolean, boolean, date) TO service_role';
  END IF;
END
$set_grants$;
