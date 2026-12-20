-- 시연 계정 쓰기 막기 — 통합 B-02(P0)·B-04·B-12
--
-- 시연 계정(@demo.atman.co.kr, workers.is_demo)은 '써보기'로 누구나 같이 쓴다.
-- 지금은 그 계정으로
--   ① 계좌를 저장(upsert_my_bank_account)·전달(share_my_gig_bank_account)하면 다음 방문자가 연
--      관리자 단기 시연 지급 화면에 전체 번호·예금주가 나오고(B-02),
--   ② 공용 시연 관리자로 시연 아닌 실제 사업장을 만들 수 있고(register_facility_self·
--      submit_facility_registration_request, B-04),
--   ③ 면허번호·이름·전화·최근 근무지를 바꿔 다음 방문자에게 남길 수 있다(update_my_worker_profile·
--      complete_worker_onboarding, B-12).
-- 바뀐 뒤: 위 함수는 시연 계정이면 '시연에서는 …할 수 없어요' 오류. 계좌 전달은 시연용 가상 계좌
-- (앱 밖에서 심은 verified 계좌)일 때만 그대로 되고, 방문자가 넣은 계좌면 막는다.
-- 방문자가 이미 넣은 계좌는 지금 한 번, 그리고 초대 근무 시연을 되살릴 때마다 번호·예금주를 지우고
-- 시연용 가상 계좌를 다시 주 계좌로 돌린다.
--
-- 여러 번 돌려도 같다: 함수 본문은 표시(demo_write_guard_20261221)가 없을 때만 고치고,
-- 지우기는 이미 다 지운 행(대체 번호·0000·내림·삭제·전달 없음)을 다시 세지 않는다. 기존 마이그레이션 파일은 고치지 않는다.
-- 함수마다 여러 마이그레이션이 본문을 글자 바꾸기로 고쳐 왔으므로(20260916180000·20261110100000 등)
-- 통째로 다시 쓰지 않고 지금 정의(pg_get_functiondef)의 맨 앞 BEGIN 뒤에 검사 한 줄을 끼운다.

-- ── 1. 방문자가 넣은 시연 계좌 지우기 ─────────────────────────────────────────
-- 앱에서 저장한 계좌는 upsert_my_bank_account 가 항상 verification_status='sent'·one_won_sent_at 을 남긴다.
-- 시연용 가상 계좌(20260804110000·20260928113000)는 'verified'·one_won_sent_at 없음이라 이 둘로 가른다.
CREATE OR REPLACE FUNCTION public.scrub_demo_visitor_bank_accounts(p_worker_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_workers uuid[];
  v_count integer := 0;
BEGIN
  SELECT array_agg(b.id), array_agg(DISTINCT b.worker_id) INTO v_ids, v_workers
  FROM public.worker_bank_accounts b
  JOIN public.workers w ON w.id = b.worker_id
  WHERE (w.is_demo OR public.is_demo_account(w.auth_user_id))
    AND (p_worker_id IS NULL OR w.id = p_worker_id)
    AND (b.one_won_sent_at IS NOT NULL OR b.verification_status IS DISTINCT FROM 'verified')
    -- 이미 지운 행만 건너뛴다. 예금주 글자만으로는 판정하지 않는다(방문자가 그 글자를 예금주로 넣었을 수 있다):
    -- 대체 암호문·끝 4자리·예금주·주 계좌 내림·삭제 표시가 모두 맞고 전달 기록도 없어야 '지움 끝'.
    AND NOT (
      b.account_number_encrypted IS NOT DISTINCT FROM decode(md5('DEMO-REMOVED-' || b.id::text), 'hex')
      AND b.account_number_last4 IS NOT DISTINCT FROM '0000'
      AND b.account_holder_name IS NOT DISTINCT FROM '시연 입력 삭제'
      AND b.is_primary IS NOT TRUE
      AND b.deleted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.gig_bank_account_shares g WHERE g.bank_account_id = b.id)
    );
  IF v_ids IS NULL THEN RETURN 0; END IF;

  -- 지급 담당자에게 전달된 기록부터 끊는다(전달 표는 계좌를 RESTRICT 로 잡고 있다).
  DELETE FROM public.gig_bank_account_shares WHERE bank_account_id = ANY (v_ids);

  -- 행은 지급 지시서 등이 가리킬 수 있어 지우지 않고, 번호·예금주를 덮어쓰고 내린다.
  UPDATE public.worker_bank_accounts
  SET account_number_encrypted = decode(md5('DEMO-REMOVED-' || id::text), 'hex'),
      account_number_last4 = '0000',
      account_holder_name = '시연 입력 삭제',
      is_primary = false,
      deleted_at = COALESCE(deleted_at, now())
  WHERE id = ANY (v_ids);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  -- 방문자 계좌에 밀려 내려간 시연용 가상 계좌를 다시 주 계좌로 돌린다(주 계좌가 비어 있을 때만).
  UPDATE public.worker_bank_accounts b
  SET is_primary = true, deleted_at = NULL
  WHERE b.id IN (
    SELECT DISTINCT ON (s.worker_id) s.id
    FROM public.worker_bank_accounts s
    WHERE s.worker_id = ANY (v_workers)
      AND s.one_won_sent_at IS NULL
      AND s.verification_status = 'verified'
    ORDER BY s.worker_id, s.created_at DESC
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.worker_bank_accounts p
    WHERE p.worker_id = b.worker_id AND p.is_primary AND p.deleted_at IS NULL
  );

  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.scrub_demo_visitor_bank_accounts(uuid) FROM PUBLIC, anon, authenticated;

SELECT public.scrub_demo_visitor_bank_accounts() AS demo_visitor_bank_accounts_scrubbed;

-- ── 2. 함수마다 맨 앞에 시연 검사 끼우기 ──────────────────────────────────────
DO $patch$
DECLARE
  r record;
  v_def text;
  v_at integer;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.upsert_my_bank_account(text,text,text,text)',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정에서는 계좌를 저장할 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;'),
      -- 전달은 시연용 가상 계좌일 때만 둔다(초대 근무 시연의 '계좌 전달됨'·관리자 단기 시연 지급 화면이 그대로 보이게).
      ('public.share_my_gig_bank_account(uuid)',
       'IF public.is_demo_account(auth.uid()) AND EXISTS (SELECT 1 FROM public.worker_bank_accounts b WHERE b.worker_id = public.current_worker_id() AND b.is_primary AND b.deleted_at IS NULL AND (b.one_won_sent_at IS NOT NULL OR b.verification_status IS DISTINCT FROM ''verified'')) THEN RAISE EXCEPTION ''시연에서는 입력한 계좌를 전달할 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;'),
      ('public.register_facility_self(text,text,text,double precision,double precision,text,text,text,integer,text)',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정으로는 사업장을 등록할 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;'),
      ('public.submit_facility_registration_request(text,text,text,text,text,text)',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정으로는 사업장 등록을 요청할 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;'),
      ('public.update_my_worker_profile(text,text,text,text,text[])',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정에서는 프로필을 바꿀 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;'),
      ('public.complete_worker_onboarding(text,text,text,date,jsonb,text,text,text,text,text,jsonb)',
       'IF public.is_demo_account(auth.uid()) THEN RAISE EXCEPTION ''시연 계정에서는 가입 정보를 바꿀 수 없어요. 시연을 끝내고 내 계정으로 시작해 주세요''; END IF;')
    ) AS t(fn, guard)
  LOOP
    v_def := pg_get_functiondef(r.fn::regprocedure);
    CONTINUE WHEN v_def LIKE '%demo_write_guard_20261221%';
    -- 본문 맨 앞 BEGIN(들여쓰기 없는 줄). 안쪽 BEGIN … EXCEPTION 블록은 들여쓰기돼 있어 걸리지 않는다.
    v_at := strpos(v_def, E'\nBEGIN\n');
    IF v_at = 0 OR v_at < strpos(v_def, '$function$') THEN
      RAISE EXCEPTION 'demo_account_write_guards: % 본문 시작을 찾지 못했습니다', r.fn;
    END IF;
    v_def := left(v_def, v_at + 6)
      || E'  -- demo_write_guard_20261221: 공용 시연 계정은 다음 방문자에게 남는 값을 쓰지 않는다\n  '
      || r.guard || E'\n'
      || substr(v_def, v_at + 7);
    EXECUTE v_def;
  END LOOP;
END
$patch$;

-- ── 3. 초대 근무 시연 되살리기에 계좌 지우기 더하기 ──────────────────────────
DO $patch$
DECLARE
  v_def text;
  v_new text;
  v_anchor constant text := 'DELETE FROM public.gig_bank_account_shares WHERE staff_id=v_staff;';
BEGIN
  v_def := pg_get_functiondef('public.reset_gigworker_invite_demo_internal()'::regprocedure);
  IF v_def NOT LIKE '%scrub_demo_visitor_bank_accounts%' THEN
    v_new := replace(v_def, v_anchor,
      v_anchor || E'\n  PERFORM public.scrub_demo_visitor_bank_accounts(v_worker.id); -- demo_write_guard_20261221');
    IF v_new = v_def THEN
      RAISE EXCEPTION 'demo_account_write_guards: reset_gigworker_invite_demo_internal source drifted';
    END IF;
    EXECUTE v_new;
  END IF;
END
$patch$;

-- 확인(적용 직후 모두 true)
SELECT
  bool_and(pg_get_functiondef(fn::regprocedure) LIKE '%demo_write_guard_20261221%') AS guards_ok
FROM unnest(ARRAY[
  'public.upsert_my_bank_account(text,text,text,text)',
  'public.share_my_gig_bank_account(uuid)',
  'public.register_facility_self(text,text,text,double precision,double precision,text,text,text,integer,text)',
  'public.submit_facility_registration_request(text,text,text,text,text,text)',
  'public.update_my_worker_profile(text,text,text,text,text[])',
  'public.complete_worker_onboarding(text,text,text,date,jsonb,text,text,text,text,text,jsonb)',
  'public.reset_gigworker_invite_demo_internal()'
]) AS fn;
