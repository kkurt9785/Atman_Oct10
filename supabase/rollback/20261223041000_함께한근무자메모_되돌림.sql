-- 고리 2차 ② 되돌림 — 마이그레이션 폴더 밖이라 `supabase db push` 가 적용하지 않는다. 실행은 사용자·배포 담당이 직접.
-- 대상: migrations/20261223041000_facility_worker_notes.sql
-- 주의: 표를 지우면 사업장이 쓴 메모가 모두 사라진다. 남기려면 먼저 scripts/db-backup.sh 로 백업한다.
-- 앱도 함께: admin-web /workforce 메모·/shifts/new 메모 줄은 표가 없으면 자동으로 숨는다(읽기 실패 = 메모 기능 끔). 저장 버튼은 보이지 않는다.
-- 다시 올리려면: supabase migration repair --status reverted 20261223041000 --linked
BEGIN;
DROP TRIGGER IF EXISTS trg_workers_purge_facility_notes ON public.workers;
DROP FUNCTION IF EXISTS public.facility_worker_notes_purge_on_withdraw();
DROP TABLE IF EXISTS public.facility_worker_notes;
DROP FUNCTION IF EXISTS public.facility_worker_notes_stamp();
COMMIT;
