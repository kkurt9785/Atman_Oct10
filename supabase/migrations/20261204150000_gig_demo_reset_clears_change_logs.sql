-- 2026-12-04 단기 시연 입구(/gig/demo '시연 계정으로 시작') 503 수정
--
-- 증상: 버튼을 누르면 "시연 초대를 준비하지 못했어요. 잠시 뒤 다시 시도해 주세요."(503)
-- 실패 문장(운영에서 같은 함수를 직접 불러 받은 것):
--   23503 update or delete on table "staff_attendances" violates foreign key constraint
--   "staff_attendance_change_logs_attendance_id_fkey" on table "staff_attendance_change_logs"
-- 원인: 11/17 고정 시연 근무자의 근태를 사장님 화면에서 한 번 정정했다(사유 'QA 시연: 출근 시각 정정').
--       정정 이력은 근태 삭제를 막는다(attendance_id … ON DELETE RESTRICT, 20260728100000).
--       초기화(reset_gigworker_invite_demo_internal)는 이력을 두고 근태부터 지워서 실패했고,
--       초기화가 성공해야 바뀌는 '마지막 시연 시각'이 그대로라 그 뒤 모든 방문자가 같은 실패를 만났다.
-- 고침: 단기 시연 사업장의 정정 이력을 근태보다 먼저 지운다 — 치과 시연 초기화(20261113120000)와 같은 방식.
--       고정 근무자 근태(직접 삭제)와 방문자가 만든 근무자 근태(cleanup_gig_demo_facility 의 CASCADE) 둘 다 풀린다.
-- 런타임 패치: 원문 20260928113000 → 20261014200000 에서 _internal 로 이름 변경 → 20261014140000·20261106180000 패치.

DO $patch$
DECLARE r record; v_def text; v_new text; v_hit boolean := false;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'reset_gigworker_invite_demo_internal' LOOP
    v_def := pg_get_functiondef(r.oid);
    IF v_def LIKE '%staff_attendance_change_logs%' THEN v_hit := true; CONTINUE; END IF;  -- 이미 패치됨
    v_new := replace(v_def,
      E'DELETE FROM public.staff_attendances WHERE staff_id=v_staff;',
      E'DELETE FROM public.staff_attendance_change_logs WHERE facility_id=v_facility;\n  DELETE FROM public.staff_attendances WHERE staff_id=v_staff;');
    IF v_new <> v_def THEN EXECUTE v_new; v_hit := true; END IF;
  END LOOP;
  -- 앵커가 없으면 조용히 넘어가지 않는다(고쳐지지 않은 채 '적용됨'으로 남는 것을 막는다).
  IF NOT v_hit THEN RAISE EXCEPTION 'gig_demo_reset_change_logs: reset_gigworker_invite_demo_internal source drifted'; END IF;
END
$patch$;

-- 확인: true 여야 한다
SELECT position('staff_attendance_change_logs' in pg_get_functiondef('public.reset_gigworker_invite_demo_internal()'::regprocedure)) > 0
  AS gig_reset_clears_change_logs;
