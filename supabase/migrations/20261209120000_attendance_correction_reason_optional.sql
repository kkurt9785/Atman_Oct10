-- 2026-12-09 — 근태 기록 수정 사유를 선택으로(사용자 결정 12/09).
-- 근거: 관리자 정정에 사유를 필수로 받는 근태 서비스를 국내외에서 찾지 못했고(시프티 "사유를 자유롭게 입력", docs/review/2026-12-09-2/benchmark.md),
--       근로기준법도 정정 사유를 요구하지 않는다(임금 계산 서류 보존 의무만 — 같은 문서). 누가·언제·무엇을 바꿨는지는 그대로 남는다.
-- 바꾼 것: correct_staff_attendance · correct_shift_attendance 의 '사유 5자 이상' 검사를 '500자 이하'로 바꾸고,
--          사유를 비우면 기록에 '사유 없이 수정'을 남긴다(수정 이력 reason 칸은 비울 수 없다 — staff_attendance_change_logs.reason NOT NULL).
-- 방식: 함수 본문의 정해진 문구만 바꾼다(20260818120000 과 같은 방식). 문구를 못 찾으면 멈춘다 — 엉뚱한 곳을 바꾸지 않게.
-- 근태 마감·마감 풀기(set_attendance_period_state)의 메모는 그대로 필수다(급여 승인이 마감을 겸할 때는 앱이 메모를 자동으로 채운다).

DO $$
DECLARE def text; patched text; v_reason constant text := $r$coalesce(nullif(trim(coalesce(p_reason,'')),''),'사유 없이 수정')$r$;
BEGIN
  -- ① 직원 근태(20261209100000 판)
  SELECT pg_get_functiondef('public.correct_staff_attendance(uuid,uuid,date,timestamptz,timestamptz,integer,text)'::regprocedure) INTO def;
  IF strpos(def, '사유 없이 수정') > 0 THEN RAISE NOTICE '① already optional';
  ELSE
    patched := def;
    IF strpos(patched, $a$OR length(trim(coalesce(p_reason,'')))<5$a$) = 0 THEN RAISE EXCEPTION '① reason check anchor not found'; END IF;
    patched := replace(patched, $a$OR length(trim(coalesce(p_reason,'')))<5$a$, $a$OR length(coalesce(p_reason,''))>500$a$);
    patched := replace(patched, '수정 시간·휴게시간·사유를 확인해 주세요.', '수정 시간·휴게시간을 확인해 주세요.');
    IF strpos(patched, 'correction_reason=trim(p_reason)') = 0 OR strpos(patched, $a$'correct',trim(p_reason),$a$) = 0 THEN RAISE EXCEPTION '① reason use anchor not found'; END IF;
    patched := replace(patched, 'correction_reason=trim(p_reason)', 'correction_reason=' || v_reason);
    patched := replace(patched, $a$'correct',trim(p_reason),$a$, $a$'correct',$a$ || v_reason || ',');
    IF strpos(patched, 'trim(p_reason)') > 0 THEN RAISE EXCEPTION '① unexpected reason use left'; END IF;
    EXECUTE patched;
  END IF;

  -- ② 공고 근무 근태(20261113110000 판) — 이 함수가 없는 환경(시험용 DB)은 건너뛴다
  IF to_regprocedure('public.correct_shift_attendance(uuid,timestamptz,timestamptz,text)') IS NULL THEN
    RAISE NOTICE '② correct_shift_attendance 없음 — 건너뜀';
  ELSE
    SELECT pg_get_functiondef('public.correct_shift_attendance(uuid,timestamptz,timestamptz,text)'::regprocedure) INTO def;
    IF strpos(def, '사유 없이 수정') > 0 THEN RAISE NOTICE '② already optional';
    ELSE
      patched := def;
      IF strpos(patched, $a$IF length(trim(COALESCE(p_reason, ''))) < 5$a$) = 0 THEN RAISE EXCEPTION '② reason check anchor not found'; END IF;
      patched := replace(patched, $a$IF length(trim(COALESCE(p_reason, ''))) < 5$a$, $a$IF length(COALESCE(p_reason, '')) > 500$a$);
      patched := replace(patched, '출퇴근 시간과 사유(5자 이상)를 확인해 주세요.', '출퇴근 시간을 확인해 주세요.');
      IF strpos(patched, 'manual_override_reason = trim(p_reason)') = 0 OR strpos(patched, $a$'reason', trim(p_reason)$a$) = 0 THEN RAISE EXCEPTION '② reason use anchor not found'; END IF;
      patched := replace(patched, 'manual_override_reason = trim(p_reason)', 'manual_override_reason = ' || v_reason);
      patched := replace(patched, $a$'reason', trim(p_reason)$a$, $a$'reason', $a$ || v_reason);
      IF strpos(patched, 'trim(p_reason)') > 0 THEN RAISE EXCEPTION '② unexpected reason use left'; END IF;
      EXECUTE patched;
    END IF;
  END IF;
END $$;
