-- 같은 사업장이 이미 확인한 사람의 일반 지원은 자격 확인을 다시 묻지 않는다(2026-12-09, 12/07 관리자 감사 #3).
-- 대타·결원 확정은 이미 prior_facility_credential(20261002100000)로 이 사업장의 이전 확인 기록을 이어받는다.
-- 일반 지원만 지원할 때마다 'pending_facility_check' 로 돌아가 같은 사람을 매번 다시 확인해야 했다.
--
-- 규칙(대타와 같다):
--   · 플랫폼 승인(approved) → platform_verified (그대로)
--   · 간호사·간호조무사·약사:
--       이 사업장에서 facility_confirmed 된 지원이 있으면 → facility_confirmed, 그때의 확인 방법·확인자·시각을 이어받는다
--       이 사업장의 재직 직원(facility_staff active)이면 → facility_confirmed, 확인 방법 internal_hr_process(확인자·시각 없음)
--       둘 다 아니면 → pending_facility_check (그대로)
--       단, 면허·자격 서류(nursing_license·na_certificate·pharmacist_license)가 만료됐으면(상태 expired 이거나 만료일이 오늘 전) 이어받지 않는다
--       — 다시 확인하게 한다(해외 ShiftKey 도 '만료 전'일 때만 다시 안 냄, 2026-12-09 조사. 관리자 '함께한 근무자'의 '만료 서류 확인'과 같은 기준)
--   · 그 밖의 직군 → not_required (그대로)
-- 확인자·시각을 이어받는 까닭: 누가 언제 어떤 방법으로 확인했는지가 이 지원의 감사 기록에도 그대로 보이게(지원자 카드 '사업장 확인 기록 보기').
-- 이 함수는 20260818100000 에서 만들고 20260818120000 에서 직군 목록에 약사를 더한 것이다 — 그 두 내용을 포함해 다시 쓴다.

CREATE OR REPLACE FUNCTION public.set_application_credential_review_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_worker public.workers%ROWTYPE;
  v_facility_id uuid;
  v_prior public.shift_applications%ROWTYPE;
  v_expired boolean;
BEGIN
  IF NEW.status <> 'applied' OR (TG_OP = 'UPDATE' AND OLD.status = 'applied') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_worker FROM public.workers WHERE id = NEW.worker_id;
  NEW.credential_confirmed_by := NULL;
  NEW.credential_confirmed_at := NULL;
  NEW.credential_verification_method := NULL;

  IF v_worker.verification_status = 'approved' THEN
    NEW.credential_review_status := 'platform_verified';
  ELSIF v_worker.role IN ('rn', 'na', 'pharmacist') THEN
    NEW.credential_review_status := 'pending_facility_check';
    SELECT s.facility_id INTO v_facility_id FROM public.shifts s WHERE s.id = NEW.shift_id;
    SELECT EXISTS (SELECT 1 FROM public.worker_credentials c
                    WHERE c.worker_id = NEW.worker_id
                      AND c.credential_type IN ('nursing_license', 'na_certificate', 'pharmacist_license')
                      AND (c.verification_status = 'expired'
                           OR (c.expires_at IS NOT NULL AND c.expires_at < (now() AT TIME ZONE 'Asia/Seoul')::date)))
      INTO v_expired;
    IF v_facility_id IS NOT NULL AND NOT v_expired THEN
      SELECT a.* INTO v_prior
        FROM public.shift_applications a
        JOIN public.shifts s ON s.id = a.shift_id
       WHERE a.worker_id = NEW.worker_id
         AND s.facility_id = v_facility_id
         AND a.credential_review_status = 'facility_confirmed'
         AND a.id IS DISTINCT FROM NEW.id
       ORDER BY a.credential_confirmed_at DESC NULLS LAST
       LIMIT 1;
      IF FOUND THEN
        NEW.credential_review_status := 'facility_confirmed';
        NEW.credential_verification_method := COALESCE(v_prior.credential_verification_method, 'internal_hr_process');
        NEW.credential_confirmed_by := v_prior.credential_confirmed_by;
        NEW.credential_confirmed_at := v_prior.credential_confirmed_at;
      ELSIF EXISTS (SELECT 1 FROM public.facility_staff fs
                     WHERE fs.facility_id = v_facility_id AND fs.worker_id = NEW.worker_id AND fs.status = 'active') THEN
        NEW.credential_review_status := 'facility_confirmed';
        NEW.credential_verification_method := 'internal_hr_process';
      END IF;
    END IF;
  ELSE
    NEW.credential_review_status := 'not_required';
  END IF;
  RETURN NEW;
END;
$$;

-- 트리거는 그대로(BEFORE INSERT OR UPDATE OF status). 함수만 바꿨으므로 다시 만들지 않는다.
-- 이미 '자격 확인 필요'로 대기 중인 지원은 건드리지 않는다 — 새로 지원하거나 다시 지원할 때부터 적용된다.
