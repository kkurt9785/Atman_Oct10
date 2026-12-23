-- 승인한 휴가 취소 되돌림 — 마이그레이션 폴더 밖이라 `supabase db push` 가 적용하지 않는다. 실행은 사용자·배포 담당이 직접.
-- 대상: migrations/20261223130000_staff_leave_cancel_approved.sql
-- 주의
--   · 이미 취소된 휴가(status='cancelled')와 되돌린 잔여는 그대로 남는다(이 파일은 기능만 끈다). 상태를 되돌리지 않는다.
--   · 취소 사유·취소 요청 칸을 지우면 그 기록이 사라진다. audit_logs(action 'staff_leave.cancel_*')에는 남는다.
--     칸을 남기려면 맨 아래 ALTER TABLE 블록을 빼고 실행한다.
--   · 먼저 백업: cd ~/atman && scripts/db-backup.sh
-- 앱도 함께: 새 함수가 없으면 관리자 '승인 취소'·근무자 '취소 요청'은 "아직 쓸 수 없어요" 안내만 보인다(PGRST202 처리).
-- 다시 올리려면: supabase migration repair --status reverted 20261223130000 --linked
BEGIN;
DROP FUNCTION IF EXISTS public.decline_staff_leave_cancel_request(uuid, timestamptz, text);
DROP FUNCTION IF EXISTS public.cancel_approved_staff_leave(uuid, text, text);
DROP FUNCTION IF EXISTS public.request_staff_leave_cancel(uuid, text);
DROP FUNCTION IF EXISTS private.notify_staff_leave_worker(public.staff_leave_requests, text, text, text, text);
DROP FUNCTION IF EXISTS private.staff_leave_title(public.staff_leave_requests);
DROP FUNCTION IF EXISTS private.staff_leave_cancel_lock_error(uuid, uuid, date, date, boolean);
ALTER TABLE public.staff_leave_requests
  DROP CONSTRAINT IF EXISTS staff_leave_requests_cancel_business_reason_check,
  DROP CONSTRAINT IF EXISTS staff_leave_requests_cancel_reason_code_check,
  DROP CONSTRAINT IF EXISTS staff_leave_requests_cancel_request_status_check,
  DROP COLUMN IF EXISTS cancelled_at,
  DROP COLUMN IF EXISTS cancelled_by,
  DROP COLUMN IF EXISTS cancel_reason,
  DROP COLUMN IF EXISTS cancel_reason_code,
  DROP COLUMN IF EXISTS cancel_request_note,
  DROP COLUMN IF EXISTS cancel_requested_at,
  DROP COLUMN IF EXISTS cancel_request_status;
COMMIT;
