-- 2026-12-08 전반 QA 3인(docs/QA_2026-12-08_전반_3인.md) 후속 — DB 쪽 두 가지.
--
-- ① 시연 월간 근태: 병원·약국 시연 자료가 퇴근까지 찍힌 행을 'late' 로 남겨 급여(완료만 집계)에서 빠졌다
--    (병원 시급 직원 근태 요약 169h57m ↔ 급여 154h13m). 실제 퇴근(record_unified_attendance)은 정시·지각 모두 'completed',
--    조기퇴근만 'checkout_pending' 이다. 11/05 ⑩ 은 요양병원 함수만 고쳤고, 병원·약국은 시드 함수가 여럿이라
--    시드를 고치는 대신 시드 뒤에 '퇴근까지 찍힌 시연 지각 행 → completed(지각 분은 그대로)'로 맞추는 정리를 매시간 돌린다.
--    마감된 달·승인된 급여에 걸린 행은 건드리지 않는다(행마다 예외를 삼킨다).
--
-- ② 출석 확인 알림 문구: '앱에서 확인 버튼을 눌러 주세요' — 알림 카드에는 버튼이 없고, 눌러서 대화방으로 가야 확인 버튼이 있다.
--    알림을 만드는 함수(실제·시연) 본문의 그 문구만 바꾼다.

CREATE OR REPLACE FUNCTION public.normalize_demo_completed_late_rows()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; v_count integer := 0;
BEGIN
  FOR r IN
    SELECT sa.id FROM public.staff_attendances sa
    JOIN public.facilities f ON f.id = sa.facility_id
    WHERE f.is_demo AND sa.status = 'late' AND sa.check_in_at IS NOT NULL AND sa.check_out_at IS NOT NULL
  LOOP
    BEGIN
      UPDATE public.staff_attendances SET status = 'completed', updated_at = now() WHERE id = r.id;
      v_count := v_count + 1;
    EXCEPTION WHEN others THEN
      -- 마감된 달·승인된 급여 등으로 막힌 행은 그대로 둔다
      NULL;
    END;
  END LOOP;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.normalize_demo_completed_late_rows() FROM PUBLIC, anon, authenticated;

SELECT public.normalize_demo_completed_late_rows();
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'demo-normalize-completed-late-hourly';
SELECT cron.schedule('demo-normalize-completed-late-hourly', '5 * * * *', 'SELECT public.normalize_demo_completed_late_rows();');

DO $copy$
DECLARE r record; v_def text; v_new text;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosrc LIKE '%앱에서 확인 버튼을 눌러 주세요%'
  LOOP
    BEGIN
      v_def := pg_get_functiondef(r.oid);
      v_new := replace(v_def, '앱에서 확인 버튼을 눌러 주세요', '눌러서 대화방에서 확인해 주세요');
      IF v_new <> v_def THEN EXECUTE v_new; END IF;
    EXCEPTION WHEN others THEN
      RAISE NOTICE 'qa_1208: % 알림 문구 바꾸기 건너뜀 — %', r.proname, SQLERRM;
    END;
  END LOOP;
END $copy$;
