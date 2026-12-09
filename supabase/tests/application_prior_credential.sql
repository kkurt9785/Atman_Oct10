-- 지원할 때 자격 확인 상태(set_application_credential_review_status) 시험 — 같은 사업장이 이미 확인한 사람은 다시 묻지 않는다.
-- 실행: node scripts/qa-application-credential-pglite.mjs <@electric-sql/pglite 모듈 경로>  (메모리 Postgres, 운영 DB 에 닿지 않음)
-- 트리거가 읽는 칸만 있는 최소 표를 만들고, 표시 자리에 마이그레이션을 넣은 뒤 경우마다 결과를 확인한다.
CREATE TABLE public.workers(id uuid PRIMARY KEY, role text, verification_status text);
CREATE TABLE public.shifts(id uuid PRIMARY KEY, facility_id uuid);
CREATE TABLE public.facility_staff(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid, worker_id uuid, status text);
CREATE TABLE public.worker_credentials(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), worker_id uuid, credential_type text, expires_at date, verification_status text);
CREATE TABLE public.shift_applications(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shift_id uuid, worker_id uuid, status text,
  credential_review_status text NOT NULL DEFAULT 'not_required',
  credential_confirmed_by uuid, credential_confirmed_at timestamptz, credential_verification_method text
);

-- APPLY_MIGRATION

CREATE TRIGGER trg_application_credential_review_status
BEFORE INSERT OR UPDATE OF status ON public.shift_applications
FOR EACH ROW EXECUTE FUNCTION public.set_application_credential_review_status();

-- 사업장 F1(1…) · F2(2…), 근무자: 간호사 rn · 조무사 na(재직 직원) · 약사 · 플랫폼 승인 간호사 · 약국 사무
INSERT INTO public.workers VALUES
  ('00000000-0000-0000-0000-0000000000a1','rn','pending'),
  ('00000000-0000-0000-0000-0000000000a2','na','pending'),
  ('00000000-0000-0000-0000-0000000000a3','pharmacist','pending'),
  ('00000000-0000-0000-0000-0000000000a4','rn','approved'),
  ('00000000-0000-0000-0000-0000000000a5','pharmacy_staff','pending');
INSERT INTO public.shifts VALUES
  ('00000000-0000-0000-0000-0000000001a1','00000000-0000-0000-0000-000000000f01'),
  ('00000000-0000-0000-0000-0000000001a2','00000000-0000-0000-0000-000000000f01'),
  ('00000000-0000-0000-0000-0000000001a3','00000000-0000-0000-0000-000000000f01'),
  ('00000000-0000-0000-0000-0000000002a1','00000000-0000-0000-0000-000000000f02');
INSERT INTO public.facility_staff(facility_id,worker_id,status) VALUES
  ('00000000-0000-0000-0000-000000000f01','00000000-0000-0000-0000-0000000000a2','active');

DO $$
DECLARE r public.shift_applications%ROWTYPE;
  rn constant uuid := '00000000-0000-0000-0000-0000000000a1';
  f1a constant uuid := '00000000-0000-0000-0000-0000000001a1';
  f1b constant uuid := '00000000-0000-0000-0000-0000000001a2';
  f1c constant uuid := '00000000-0000-0000-0000-0000000001a3';
  f2a constant uuid := '00000000-0000-0000-0000-0000000002a1';
  admin constant uuid := '00000000-0000-0000-0000-00000000ad01';
BEGIN
  -- 1) 처음 지원: 확인 기록이 없으면 '자격 확인 필요'
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1a,rn,'applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'pending_facility_check' THEN RAISE EXCEPTION '1) 첫 지원 %', r.credential_review_status; END IF;

  -- 2) 사업장이 공식 조회로 확인하고 채용 확정(확인 칸 저장은 status 변경이 아니라 트리거가 안 돈다)
  UPDATE public.shift_applications SET credential_review_status='facility_confirmed', credential_verification_method='official_lookup',
    credential_confirmed_by=admin, credential_confirmed_at='2026-11-02 10:00+09' WHERE id=r.id;
  UPDATE public.shift_applications SET status='accepted' WHERE id=r.id RETURNING * INTO r;
  IF r.credential_review_status <> 'facility_confirmed' OR r.credential_confirmed_by <> admin THEN RAISE EXCEPTION '2) 확정 뒤 확인 기록이 지워짐'; END IF;

  -- 3) 같은 사업장 다른 근무에 지원: 이어받는다(방법·확인자·시각까지)
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1b,rn,'applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'facility_confirmed' OR r.credential_verification_method <> 'official_lookup'
     OR r.credential_confirmed_by IS DISTINCT FROM admin OR r.credential_confirmed_at <> '2026-11-02 10:00+09' THEN
    RAISE EXCEPTION '3) 같은 사업장 이어받기 % % % %', r.credential_review_status, r.credential_verification_method, r.credential_confirmed_by, r.credential_confirmed_at;
  END IF;

  -- 4) 다른 사업장: 다시 확인한다
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f2a,rn,'applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'pending_facility_check' OR r.credential_confirmed_by IS NOT NULL THEN RAISE EXCEPTION '4) 다른 사업장 %', r.credential_review_status; END IF;

  -- 5) 다른 사업장 지원을 취소했다가 다시 지원해도 그대로 '확인 필요'
  UPDATE public.shift_applications SET status='cancelled' WHERE id=r.id;
  UPDATE public.shift_applications SET status='applied' WHERE id=r.id RETURNING * INTO r;
  IF r.credential_review_status <> 'pending_facility_check' THEN RAISE EXCEPTION '5) 다시 지원 %', r.credential_review_status; END IF;

  -- 6) 그 사업장 재직 직원(조무사): 사업장 인사 절차로 확인된 것으로 본다(확인자·시각은 비움)
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1c,'00000000-0000-0000-0000-0000000000a2','applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'facility_confirmed' OR r.credential_verification_method <> 'internal_hr_process' OR r.credential_confirmed_by IS NOT NULL THEN
    RAISE EXCEPTION '6) 재직 직원 % %', r.credential_review_status, r.credential_verification_method;
  END IF;

  -- 7) 약사는 처음이면 확인 필요(직군 목록에 약사가 남아 있는지)
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1c,'00000000-0000-0000-0000-0000000000a3','applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'pending_facility_check' THEN RAISE EXCEPTION '7) 약사 %', r.credential_review_status; END IF;

  -- 8) 플랫폼 승인 · 9) 확인이 필요 없는 직군은 그대로
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1c,'00000000-0000-0000-0000-0000000000a4','applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'platform_verified' THEN RAISE EXCEPTION '8) 플랫폼 승인 %', r.credential_review_status; END IF;
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1c,'00000000-0000-0000-0000-0000000000a5','applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'not_required' THEN RAISE EXCEPTION '9) 약국 사무 %', r.credential_review_status; END IF;

  -- 11) 면허 서류가 만료됐으면 같은 사업장이어도 다시 확인한다(상태 expired · 만료일 지남 둘 다)
  INSERT INTO public.worker_credentials(worker_id,credential_type,expires_at,verification_status) VALUES (rn,'nursing_license','2020-01-01','approved');
  INSERT INTO public.shift_applications(shift_id,worker_id,status) VALUES (f1c,rn,'applied') RETURNING * INTO r;
  IF r.credential_review_status <> 'pending_facility_check' OR r.credential_confirmed_by IS NOT NULL THEN RAISE EXCEPTION '11) 만료일 지난 면허 %', r.credential_review_status; END IF;
  UPDATE public.worker_credentials SET expires_at = '2099-01-01', verification_status = 'expired' WHERE worker_id = rn;
  UPDATE public.shift_applications SET status = 'cancelled' WHERE id = r.id;
  UPDATE public.shift_applications SET status = 'applied' WHERE id = r.id RETURNING * INTO r;
  IF r.credential_review_status <> 'pending_facility_check' THEN RAISE EXCEPTION '11) 만료 상태 면허 %', r.credential_review_status; END IF;
  -- 12) 만료와 상관없는 서류(건강진단서)가 지난 것은 막지 않는다
  DELETE FROM public.worker_credentials WHERE worker_id = rn;
  INSERT INTO public.worker_credentials(worker_id,credential_type,expires_at,verification_status) VALUES (rn,'health_check','2020-01-01','approved');
  UPDATE public.shift_applications SET status = 'cancelled' WHERE id = r.id;
  UPDATE public.shift_applications SET status = 'applied' WHERE id = r.id RETURNING * INTO r;
  IF r.credential_review_status <> 'facility_confirmed' THEN RAISE EXCEPTION '12) 다른 서류 만료로 막힘 %', r.credential_review_status; END IF;

  -- 10) 확정·대타처럼 'accepted' 로 바로 쓰는 흐름은 트리거가 손대지 않는다(확인 칸을 그대로 둔다)
  INSERT INTO public.shift_applications(shift_id,worker_id,status,credential_review_status,credential_verification_method,credential_confirmed_by)
    VALUES (f2a,'00000000-0000-0000-0000-0000000000a3','accepted','facility_confirmed','original_document',admin) RETURNING * INTO r;
  IF r.credential_review_status <> 'facility_confirmed' OR r.credential_verification_method <> 'original_document' THEN RAISE EXCEPTION '10) accepted 직접 쓰기 %', r.credential_review_status; END IF;
END $$;

SELECT 'PASS application_prior_credential 12 cases' AS result;
