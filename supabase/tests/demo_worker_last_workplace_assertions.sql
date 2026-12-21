-- 20261221060000_demo_worker_last_workplace_invented_names 확인 (QA 12/20 D-01).
-- 마이그레이션을 전부 적용한 일회용/로컬 DB 에서만 돌린다. 운영 DB 에서 돌리지 않는다.
-- 실행: node scripts/qa-demo-worker-last-workplace-sql.mjs > /tmp/x.sql 로 아래 'APPLY_MIGRATION' 표시 두 곳에
--       실제 마이그레이션 파일을 그대로 넣은 SQL 을 만들어 로컬 DB 에 넣는다.
-- 한 트랜잭션 안에서 시험 자료를 만들고 끝에 전부 되돌린다(ROLLBACK).
-- 실패하면 예외가 나고, 다 통과하면 마지막 줄에 PASS 가 나온다.
BEGIN;

-- 1) 시험 자료.
--    시연 약사(실제 이름), 시연 간호사(앞뒤 공백), 같은 실제 이름의 실사용 약사,
--    프로필이 다 찬 시연 약국 전산 직원 4명(심사 대기·심사 중·반려·승인), 같은 실제 이름의 실사용 전산 직원(심사 대기).
INSERT INTO public.workers (kakao_id, name, phone, birth_date, role, verification_status, verified_at,
  experience_years, last_workplace, department_tags, is_demo)
VALUES
  ('qa_d01_demo_ph', '시험약사', '01099990601', '1990-01-01', 'pharmacist', 'approved', now(), '5년', '수원 온누리약국', ARRAY['조제'], true),
  ('qa_d01_demo_rn', '시험간호사', '01099990602', '1990-01-02', 'rn', 'approved', now(), '3년', ' W여성병원 ', ARRAY['일반병동'], true),
  ('qa_d01_real', '실사용근무자', '01099990603', '1990-01-03', 'pharmacist', 'approved', now(), '5년', '수원 온누리약국', ARRAY['조제'], false),
  ('qa_d01_staff_pending', '시험전산1', '01099990604', '1990-01-04', 'pharmacy_staff', 'pending', NULL, '5~10년', '수원 온누리약국', ARRAY['전산'], true),
  ('qa_d01_staff_reviewing', '시험전산2', '01099990605', '1990-01-05', 'pharmacy_staff', 'pending', NULL, '5~10년', '수원 온누리 데모약국', ARRAY['전산'], true),
  ('qa_d01_staff_rejected', '시험전산3', '01099990606', '1990-01-06', 'pharmacy_staff', 'pending', NULL, '5~10년', '온누리약국', ARRAY['전산'], true),
  ('qa_d01_staff_approved', '시험전산4', '01099990607', '1990-01-07', 'pharmacy_staff', 'pending', NULL, '5~10년', '수원 온누리약국', ARRAY['전산'], true),
  ('qa_d01_staff_real', '실사용전산', '01099990608', '1990-01-08', 'pharmacy_staff', 'pending', NULL, '5~10년', '수원 온누리약국', ARRAY['전산'], false);

-- 넣을 때 자동 승인 트리거가 전산 직원을 승인하므로, 심사 열만 따로 고쳐 원하는 상태로 둔다
-- (심사 열만 쓰는 UPDATE 는 그 트리거를 다시 돌리지 않는다).
UPDATE public.workers SET verification_status = 'pending', verified_at = NULL, rejection_reason = NULL
WHERE kakao_id IN ('qa_d01_staff_pending', 'qa_d01_staff_real');
UPDATE public.workers SET verification_status = 'reviewing', verified_at = NULL, rejection_reason = NULL
WHERE kakao_id = 'qa_d01_staff_reviewing';
UPDATE public.workers SET verification_status = 'rejected', verified_at = NULL, rejection_reason = 'QA06 반려'
WHERE kakao_id = 'qa_d01_staff_rejected';
UPDATE public.workers SET verification_status = 'approved', verified_at = '2026-12-01 09:00:00+09', rejection_reason = NULL
WHERE kakao_id = 'qa_d01_staff_approved';

DO $$
DECLARE v text;
BEGIN
  SELECT verification_status INTO v FROM public.workers WHERE kakao_id = 'qa_d01_staff_rejected';
  IF v IS DISTINCT FROM 'rejected' THEN RAISE EXCEPTION '시험 준비 실패: 반려 전산 직원이 % 이다', v; END IF;
END $$;

-- 2) 바꾸기 전 모든 근무자의 심사 값·최근 근무지를 보관한다.
CREATE TEMP TABLE qa_d01_before ON COMMIT DROP AS
SELECT id, kakao_id, is_demo, last_workplace, verification_status, verified_at, verified_by, rejection_reason
FROM public.workers;

-- 3) 실제 마이그레이션 파일을 적용한다.
-- APPLY_MIGRATION

-- 두 번째 적용에서 바뀌는 행이 없는지 보려고 행 위치(ctid, 고치면 바뀐다)를 보관한다.
CREATE TEMP TABLE qa_d01_after1 ON COMMIT DROP AS SELECT id, ctid::text AS loc FROM public.workers;

-- APPLY_MIGRATION

-- 4) 확인.
DO $$
DECLARE v text; v_n integer;
BEGIN
  -- 시연 근무자에 실제 이름 0건
  SELECT count(*) INTO v_n FROM public.workers w
  WHERE w.is_demo AND btrim(w.last_workplace) IN ('수원 온누리 데모약국', '수원 온누리약국', '온누리약국', 'W여성병원', '수원요양병원');
  IF v_n > 0 THEN RAISE EXCEPTION '시연 근무자 % 명의 최근 근무지에 실제 이름이 있다', v_n; END IF;

  -- 이름 바뀜
  SELECT last_workplace INTO v FROM public.workers WHERE kakao_id = 'qa_d01_demo_ph';
  IF v IS DISTINCT FROM '잇닿 한빛약국' THEN RAISE EXCEPTION '시연 약사 최근 근무지가 % 이다', v; END IF;
  SELECT last_workplace INTO v FROM public.workers WHERE kakao_id = 'qa_d01_demo_rn';
  IF v IS DISTINCT FROM '잇닿 여성병원' THEN RAISE EXCEPTION '시연 간호사 최근 근무지가 % 이다', v; END IF;
  SELECT count(*) INTO v_n FROM public.workers
  WHERE kakao_id IN ('qa_d01_staff_pending', 'qa_d01_staff_reviewing', 'qa_d01_staff_rejected', 'qa_d01_staff_approved')
    AND last_workplace = '잇닿 한빛약국';
  IF v_n <> 4 THEN RAISE EXCEPTION '시연 전산 직원 4명 중 % 명만 이름이 바뀌었다', v_n; END IF;

  -- 실사용 근무자는 최근 근무지가 그대로
  SELECT count(*) INTO v_n FROM public.workers w JOIN qa_d01_before b USING (id)
  WHERE NOT b.is_demo AND w.last_workplace IS DISTINCT FROM b.last_workplace;
  IF v_n > 0 THEN RAISE EXCEPTION '실사용 근무자 % 명의 최근 근무지가 바뀌었다', v_n; END IF;

  -- 심사 값 세 개(+심사자)가 모든 근무자에서 바꾸기 전과 같다 — 특히 심사 대기·심사 중·반려 시연 전산 직원
  SELECT string_agg(format('%s: %s/%s/%s → %s/%s/%s', w.kakao_id, b.verification_status, b.verified_at, b.rejection_reason,
                           w.verification_status, w.verified_at, w.rejection_reason), '; '), count(*)
  INTO v, v_n
  FROM public.workers w JOIN qa_d01_before b USING (id)
  WHERE w.verification_status IS DISTINCT FROM b.verification_status
     OR w.verified_at IS DISTINCT FROM b.verified_at
     OR w.rejection_reason IS DISTINCT FROM b.rejection_reason
     OR w.verified_by IS DISTINCT FROM b.verified_by;
  IF v_n > 0 THEN RAISE EXCEPTION '근무자 % 명의 심사 값이 바뀌었다: %', v_n, v; END IF;

  SELECT verification_status || '/' || COALESCE(rejection_reason, '∅') INTO v FROM public.workers WHERE kakao_id = 'qa_d01_staff_rejected';
  IF v IS DISTINCT FROM 'rejected/QA06 반려' THEN RAISE EXCEPTION '반려 전산 직원이 % 이다', v; END IF;
  SELECT verification_status INTO v FROM public.workers WHERE kakao_id = 'qa_d01_staff_pending';
  IF v IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION '심사 대기 전산 직원이 % 이다', v; END IF;
  SELECT verification_status INTO v FROM public.workers WHERE kakao_id = 'qa_d01_staff_reviewing';
  IF v IS DISTINCT FROM 'reviewing' THEN RAISE EXCEPTION '심사 중 전산 직원이 % 이다', v; END IF;

  -- 두 번째 적용은 아무 행도 고치지 않았다
  SELECT count(*) INTO v_n FROM public.workers w JOIN qa_d01_after1 a USING (id) WHERE w.ctid::text <> a.loc;
  IF v_n > 0 THEN RAISE EXCEPTION '두 번째 적용에서 % 행이 고쳐졌다', v_n; END IF;
END $$;

SELECT 'PASS demo_worker_last_workplace_assertions' AS result;
ROLLBACK;
