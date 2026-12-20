-- 2026-12-21 시연 근무자 '최근 근무지'의 실제 기관 이름을 지어낸 이름으로 (QA 12/20 D-01)
-- 왜: 12/20 마이그레이션(20261220100000_demo_facility_invented_names)이 시연 사업장 이름과 쌓인 문구를 '잇닿 …'으로
--     바꿨지만 workers.last_workplace 는 대상에서 빠졌다. 그래서 약국 시연 → 공고 모집 → 지원자 카드에
--     '5~10년 · 수원 온누리약국'처럼 실제 약국 체인 이름이 그대로 보인다(관리자 화면이 이 열을 그대로 보여 준다).
-- 무엇: 시연 근무자(workers.is_demo) 가운데 last_workplace 가 아래 '실제 이름 목록'과 **정확히 같은** 행만 바꾼다.
--     실사용 근무자는 이름이 같아도 건드리지 않는다. 비공개 치과 시연(광교본치과의원)은 12/20 과 같이 범위 밖이다.
--     약국 이름은 지원하는 시연 약국('잇닿 약국')과 다른 지어낸 이름을 쓴다(지원자 경력이 지원하는 곳과 같아 보이지 않게).
--     병원 이름 둘은 12/20 마이그레이션의 새 이름과 맞춘다.
-- 심사 값은 그대로: 기존 트리거 trg_auto_approve_pharmacy_staff_profile(20260729100000)이 last_workplace 갱신에
--     반응해, 프로필이 다 찬 약국 전산 직원(pharmacy_staff)을 승인으로 바꾼다(심사 중·반려도). 그래서 행마다
--     바꾸기 전 verification_status·verified_at·rejection_reason 을 보관하고, 이름을 바꾼 뒤 달라졌으면 그 세 열만
--     되돌린다(되돌리는 UPDATE 는 트리거의 열 목록에 없는 열만 써서 트리거가 다시 돌지 않는다). 끝에 세 값이
--     바꾸기 전과 같은지 다시 보고, 다르면 예외로 마이그레이션 전체를 되돌린다.
-- 이름 규칙: 12/20 과 같이 전부 '잇닿 '으로 시작한다(실제 기관과 겹칠 수 없게).
-- 여러 번 돌려도 같다(이미 바뀐 행은 목록과 일치하지 않아 다시 바뀌지 않는다).

DO $demo_last_workplace$
DECLARE
  r record;
  v_n integer := 0;
  v_restored integer := 0;
  v_rows integer;
  v_left integer;
BEGIN
  FOR r IN
    WITH names(old_name, new_name) AS (
      VALUES
        ('수원 온누리 데모약국', '잇닿 한빛약국'),
        ('수원 온누리약국',      '잇닿 한빛약국'),
        ('온누리약국',           '잇닿 한빛약국'),
        ('W여성병원',            '잇닿 여성병원'),
        ('수원요양병원',         '잇닿 요양병원')
    )
    SELECT w.id, n.new_name, w.verification_status, w.verified_at, w.rejection_reason
    FROM public.workers w
    JOIN names n ON btrim(w.last_workplace) = n.old_name
    WHERE w.is_demo
    FOR UPDATE OF w
  LOOP
    UPDATE public.workers
    SET last_workplace = r.new_name
    WHERE id = r.id;
    v_n := v_n + 1;

    -- 심사 값 되돌리기(자동 승인 트리거가 바꾼 경우만).
    UPDATE public.workers
    SET verification_status = r.verification_status,
        verified_at = r.verified_at,
        rejection_reason = r.rejection_reason
    WHERE id = r.id
      AND (verification_status IS DISTINCT FROM r.verification_status
        OR verified_at IS DISTINCT FROM r.verified_at
        OR rejection_reason IS DISTINCT FROM r.rejection_reason);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_restored := v_restored + v_rows;

    -- 확인: 심사 값 세 개가 바꾸기 전과 같다.
    PERFORM 1 FROM public.workers w
    WHERE w.id = r.id
      AND (w.verification_status IS DISTINCT FROM r.verification_status
        OR w.verified_at IS DISTINCT FROM r.verified_at
        OR w.rejection_reason IS DISTINCT FROM r.rejection_reason);
    IF FOUND THEN
      RAISE EXCEPTION 'demo worker last_workplace: 근무자 % 의 심사 값이 바뀌었어요', r.id;
    END IF;
  END LOOP;
  RAISE NOTICE 'demo worker last_workplace: % renamed, % review values restored', v_n, v_restored;

  -- 확인: 시연 근무자에 목록의 이름이 남지 않았다.
  SELECT count(*) INTO v_left
  FROM public.workers w
  WHERE w.is_demo
    AND btrim(w.last_workplace) IN ('수원 온누리 데모약국', '수원 온누리약국', '온누리약국', 'W여성병원', '수원요양병원');
  IF v_left > 0 THEN
    RAISE EXCEPTION 'demo worker last_workplace: % 명에 실제 이름이 남았어요', v_left;
  END IF;
END $demo_last_workplace$;
