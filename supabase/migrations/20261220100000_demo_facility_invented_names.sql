-- 2026-12-20 공개 시연 사업장 이름을 지어낸 이름으로 (사용자 승인 12/20: "정리 작업부터 시작해")
-- 왜: 공개 시연은 로그인 없이 열리고 Play 스토어 심사자도 본다. 시연 사업장 50곳이 실제 병원 이름
--     (아주대학교병원·가톨릭대학교 성빈센트병원·W여성병원 등)이어서 실제 병원이 잇닿에 공고를 낸 것처럼 보였다.
--     약국 시연 '수원 온누리약국'도 실제 약국 체인 이름이라 같이 바꾼다.
-- 무엇: 시연 사업장(is_demo) 중 사업자번호 DEMO-TARGET-0001~0050 · DEMO-TARGET-PHARMACY 의 **이름만** 바꾼다.
--     id · 사업자번호 · 주소(구·동 단위) · 좌표 · 전화(가짜 010-88xx) · 직원 · 근태는 그대로.
--     단기 시연 '잇닿 팝업스토어'와 비공개 치과 시연은 건드리지 않는다. 실사용 사업장도 건드리지 않는다.
-- 이름 규칙: 전부 '잇닿 '으로 시작한다(실제 기관과 겹칠 수 없게). 입구가 있는 셋은 '잇닿 여성병원'·'잇닿 요양병원'·'잇닿 약국'.
-- 함께 하는 일: 이름으로 사업장을 찾는 DB 함수(W여성병원 등)와 시연 문구를 만드는 함수의 본문 속 옛 이름을 새 이름으로,
--     이미 쌓인 시연 공고 설명·대화·알림 속 옛 이름을 새 이름으로.
-- 여러 번 돌려도 같다(이미 새 이름이면 아무것도 안 바꿈).

CREATE TEMP TABLE _demo_facility_names(brn text PRIMARY KEY, new_name text NOT NULL UNIQUE);
INSERT INTO _demo_facility_names(brn, new_name) VALUES
  ('DEMO-TARGET-0001', '잇닿 여성병원'),
  ('DEMO-TARGET-0002', '잇닿 가람병원'),
  ('DEMO-TARGET-0003', '잇닿 가온병원'),
  ('DEMO-TARGET-0004', '잇닿 나래병원'),
  ('DEMO-TARGET-0005', '잇닿 나루병원'),
  ('DEMO-TARGET-0006', '잇닿 누리병원'),
  ('DEMO-TARGET-0007', '잇닿 다솜요양병원'),
  ('DEMO-TARGET-0008', '잇닿 다온요양병원'),
  ('DEMO-TARGET-0009', '잇닿 도담요양병원'),
  ('DEMO-TARGET-0010', '잇닿 라온요양병원'),
  ('DEMO-TARGET-0011', '잇닿 마루병원'),
  ('DEMO-TARGET-0012', '잇닿 미르요양병원'),
  ('DEMO-TARGET-0013', '잇닿 보람요양병원'),
  ('DEMO-TARGET-0014', '잇닿 새봄요양병원'),
  ('DEMO-TARGET-0015', '잇닿 새솔요양병원'),
  ('DEMO-TARGET-0016', '잇닿 소담요양병원'),
  ('DEMO-TARGET-0017', '잇닿 솔빛요양병원'),
  ('DEMO-TARGET-0018', '잇닿 슬기요양병원'),
  ('DEMO-TARGET-0019', '잇닿 아람병원'),
  ('DEMO-TARGET-0020', '잇닿 여울병원'),
  ('DEMO-TARGET-0021', '잇닿 이든병원'),
  ('DEMO-TARGET-0022', '잇닿 이룸요양병원'),
  ('DEMO-TARGET-0023', '잇닿 정담요양병원'),
  ('DEMO-TARGET-0024', '잇닿 초롱요양병원'),
  ('DEMO-TARGET-0025', '잇닿 푸름요양병원'),
  ('DEMO-TARGET-0026', '잇닿 요양병원'),
  ('DEMO-TARGET-0027', '잇닿 하늘한방병원'),
  ('DEMO-TARGET-0028', '잇닿 한결의원'),
  ('DEMO-TARGET-0029', '잇닿 한별소아청소년과의원'),
  ('DEMO-TARGET-0030', '잇닿 해담정형외과의원'),
  ('DEMO-TARGET-0031', '잇닿 해솔병원'),
  ('DEMO-TARGET-0032', '잇닿 햇살병원'),
  ('DEMO-TARGET-0033', '잇닿 늘봄병원'),
  ('DEMO-TARGET-0034', '잇닿 단비병원'),
  ('DEMO-TARGET-0035', '잇닿 두리요양병원'),
  ('DEMO-TARGET-0036', '잇닿 맑음요양병원'),
  ('DEMO-TARGET-0037', '잇닿 미소요양병원'),
  ('DEMO-TARGET-0038', '잇닿 별빛요양병원'),
  ('DEMO-TARGET-0039', '잇닿 봄날병원'),
  ('DEMO-TARGET-0040', '잇닿 샘물병원'),
  ('DEMO-TARGET-0041', '잇닿 은솔병원'),
  ('DEMO-TARGET-0042', '잇닿 참솔여성병원'),
  ('DEMO-TARGET-0043', '잇닿 큰숲재활병원'),
  ('DEMO-TARGET-0044', '잇닿 한울요양병원'),
  ('DEMO-TARGET-0045', '잇닿 해든요양병원'),
  ('DEMO-TARGET-0046', '잇닿 온유요양병원'),
  ('DEMO-TARGET-0047', '잇닿 예솔요양병원'),
  ('DEMO-TARGET-0048', '잇닿 바다요양병원'),
  ('DEMO-TARGET-0049', '잇닿 다원병원'),
  ('DEMO-TARGET-0050', '잇닿 도란내과의원'),
  ('DEMO-TARGET-PHARMACY', '잇닿 약국');

-- 옛 이름 → 새 이름 짝(문구 속 이름 바꾸기에 쓴다). 옛 이름이 같은 두 곳(수원요양병원: 0026·0048)은
-- 시연 입구가 있는 0026 의 새 이름을 쓴다 — 문구에 나오는 '수원요양병원'은 요양병원 시연을 가리킨다.
CREATE TEMP TABLE _demo_facility_renames(old_name text PRIMARY KEY, new_name text NOT NULL);
INSERT INTO _demo_facility_renames(old_name, new_name)
SELECT DISTINCT ON (f.name) f.name, n.new_name
FROM public.facilities f
JOIN _demo_facility_names n ON n.brn = f.business_registration_number
WHERE f.is_demo AND f.name IS DISTINCT FROM n.new_name AND NULLIF(btrim(f.name), '') IS NOT NULL
ORDER BY f.name, f.business_registration_number;

-- ── ① 시연 사업장 이름 ───────────────────────────────────────────────────────
DO $facility_names$
DECLARE v_n integer;
BEGIN
  UPDATE public.facilities f SET name = n.new_name
  FROM _demo_facility_names n
  WHERE f.business_registration_number = n.brn AND f.is_demo AND f.name IS DISTINCT FROM n.new_name;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'demo facility names: % renamed', v_n;
END $facility_names$;

-- ── ② 이미 쌓인 시연 문구 속 옛 이름 (시연 사업장·시연 계정만, 긴 이름부터 — '수원요양병원'이 '메디움수원요양병원' 안에 들어 있다) ──
DO $name_rows$
DECLARE r record;
BEGIN
  FOR r IN SELECT old_name, new_name FROM _demo_facility_renames ORDER BY char_length(old_name) DESC, old_name LOOP
    BEGIN
      UPDATE public.shifts s SET description = replace(s.description, r.old_name, r.new_name), notes = replace(s.notes, r.old_name, r.new_name)
      FROM public.facilities f
      WHERE f.id = s.facility_id AND f.is_demo AND (s.description LIKE '%' || r.old_name || '%' OR s.notes LIKE '%' || r.old_name || '%');
    EXCEPTION WHEN others THEN RAISE WARNING 'demo shift text rename skipped: %', SQLERRM;
    END;
    BEGIN
      UPDATE public.facility_workroom_messages m SET body = replace(m.body, r.old_name, r.new_name), sender_name = replace(m.sender_name, r.old_name, r.new_name)
      FROM public.facilities f
      WHERE f.id = m.facility_id AND f.is_demo AND (m.body LIKE '%' || r.old_name || '%' OR m.sender_name LIKE '%' || r.old_name || '%');
    EXCEPTION WHEN others THEN RAISE WARNING 'demo workroom text rename skipped: %', SQLERRM;
    END;
    BEGIN
      UPDATE public.notification_outbox n SET title = replace(n.title, r.old_name, r.new_name), body = replace(n.body, r.old_name, r.new_name)
      WHERE public.is_demo_account(n.worker_auth_user_id) AND (n.title LIKE '%' || r.old_name || '%' OR n.body LIKE '%' || r.old_name || '%');
    EXCEPTION WHEN others THEN RAISE WARNING 'demo notification text rename skipped: %', SQLERRM;
    END;
    BEGIN
      UPDATE public.chat_messages m SET body = replace(m.body, r.old_name, r.new_name)
      FROM public.shift_applications a, public.shifts s, public.facilities f
      WHERE m.application_id = a.id AND a.shift_id = s.id AND s.facility_id = f.id AND f.is_demo
        AND m.sender_type = 'system' AND m.body LIKE '%' || r.old_name || '%';
    EXCEPTION WHEN others THEN RAISE WARNING 'demo chat text rename skipped: %', SQLERRM;
    END;
  END LOOP;
END $name_rows$;

-- ── ③ 시연 함수 본문 속 옛 이름 ──────────────────────────────────────────────
-- 시연을 매일 다시 만드는 함수들이 사업장을 이름으로 찾거나(name = 'W여성병원', name LIKE 'W여성%') 문구에 이름을 넣는다.
-- 이름을 바꾸고 함수를 그대로 두면 다음 되살리기에서 사업장을 못 찾는다 → 본문의 옛 이름을 새 이름으로 바꿔 다시 만든다.
-- 실패하면 이 마이그레이션 전체가 되돌아간다(이름만 바뀌고 함수가 옛 이름을 찾는 상태로 남지 않게).
DO $functions$
DECLARE r record; v_def text; v_new text; v_n integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
      AND (p.prosrc LIKE '%W여성%' OR p.prosrc LIKE '%온누리약국%' OR p.prosrc LIKE '%수원요양병원%')
  LOOP
    v_def := pg_get_functiondef(r.oid);
    v_new := replace(v_def, 'W여성', '잇닿 여성');           -- 'W여성병원' · 'W여성%'
    v_new := replace(v_new, '수원 온누리약국', '잇닿 약국');
    v_new := replace(v_new, '온누리약국', '잇닿 약국');
    v_new := replace(v_new, '수원요양병원', '잇닿 요양병원');
    IF v_new IS DISTINCT FROM v_def THEN
      EXECUTE v_new;
      v_n := v_n + 1;
      RAISE NOTICE 'demo facility names: function % updated', r.proname;
    END IF;
  END LOOP;
  RAISE NOTICE 'demo facility names: % functions updated', v_n;
END $functions$;

-- ── ④ 확인 ───────────────────────────────────────────────────────────────────
DO $check$
DECLARE v_left integer; v_fn integer;
BEGIN
  SELECT count(*) INTO v_left FROM public.facilities f
  WHERE f.is_demo AND (f.business_registration_number LIKE 'DEMO-TARGET-%') AND f.name NOT LIKE '잇닿 %';
  IF v_left > 0 THEN RAISE EXCEPTION 'demo facility names: % 곳이 옛 이름으로 남았어요', v_left; END IF;
  SELECT count(*) INTO v_fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f'
    AND (p.prosrc LIKE '%W여성%' OR p.prosrc LIKE '%온누리약국%' OR p.prosrc LIKE '%수원요양병원%');
  IF v_fn > 0 THEN RAISE EXCEPTION 'demo facility names: 함수 % 개에 옛 이름이 남았어요', v_fn; END IF;
END $check$;

DROP TABLE IF EXISTS _demo_facility_renames;
DROP TABLE IF EXISTS _demo_facility_names;
