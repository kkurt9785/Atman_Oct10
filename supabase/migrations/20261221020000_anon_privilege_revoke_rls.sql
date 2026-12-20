-- 로그인 안 한 사용자(anon)가 부르던 내부 함수·표를 닫는다 (QA 12/20 B-01·B-06·B-09).
--
-- 왜: Supabase 는 public 에 새로 만든 함수·표에 anon·authenticated 권한을 기본으로 준다.
--   예전 마이그레이션은 `REVOKE … FROM PUBLIC` 만 해서 anon 직접 권한이 남았다.
--   ① bank_encryption_key() — 계좌 암호화 키를 그대로 돌려준다(M20260710230000:246,275).
--   ② 정보성 SECURITY DEFINER 5개 — 사업장 알림 받는 사람·근무 겹침·대타 가능·이전 자격·
--      근무자 풀 다시 계산(M20261002100000:170 외).
--   ③ RLS 가 꺼진 표 4개 — job_categories·worker_jobs·attendance_audit(출퇴근 시각·거리·세전
--      금액)·demo_worker_location_slots(시드에서 만들어짐, supabase/seed_demo_workers.sql:19).
--
-- 동작은 그대로다: 앱(apps/*)은 이 함수·표를 직접 부르지 않는다. 이 함수·표를 쓰는 곳은 전부
-- postgres 소유 SECURITY DEFINER 함수(upsert_my_bank_account·get_gig_shared_bank_accounts·
-- consume_attendance_qr·대타 함수들·근무자 풀 트리거)이거나 cron(postgres)이라 권한 회수의
-- 영향을 받지 않는다. 표 주인(postgres)은 RLS 를 건너뛰므로 SECURITY DEFINER 함수의 읽기·쓰기도 그대로다.
-- 로그인한 사용자(authenticated)의 정보 함수 5개 권한은 남긴다(이 패치 범위 밖).
--
-- 여러 번 돌려도 같은 결과다(REVOKE·ENABLE RLS 는 반복해도 같고, 시드 표는 있을 때만).

-- ① 계좌 암호화 키: 아무도 직접 부르지 못하게(service_role·postgres 만 남김)
REVOKE EXECUTE ON FUNCTION public.bank_encryption_key() FROM PUBLIC, anon, authenticated;

-- ② 정보성 SECURITY DEFINER 5개: anon 만 회수. recompute_facility_worker_pool 은 PUBLIC 권한도
--    있어 PUBLIC 도 회수한다(authenticated·service_role 의 직접 권한은 그대로 남는다).
REVOKE EXECUTE ON FUNCTION public.facility_notification_recipients(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.has_overlapping_accepted_shift(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_cover_shift(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.prior_facility_credential(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.recompute_facility_worker_pool(uuid, uuid) FROM PUBLIC, anon;

-- ③ RLS 꺼진 표 4개: RLS 켜기 + anon·authenticated 권한 회수(정책은 만들지 않는다 = 직접 접근 0)
ALTER TABLE public.job_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.job_categories FROM anon, authenticated;
REVOKE ALL ON TABLE public.worker_jobs FROM anon, authenticated;
REVOKE ALL ON TABLE public.attendance_audit FROM anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.demo_worker_location_slots') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.demo_worker_location_slots ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.demo_worker_location_slots FROM anon, authenticated';
  END IF;
END
$$;
