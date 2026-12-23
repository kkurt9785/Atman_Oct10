-- 승인한 휴가 취소 (돈 P0 ③ B · 결정 카드 4 '권장안 A+', 2026-12-23 사용자 승인)
-- 지금: 승인된 휴가는 누구도 되돌리지 못함(근무자 cancel_staff_leave_request·관리자 decide_staff_leave_request 는 pending 만).
-- 바뀐 뒤:
--   · 근무자: 승인된 휴가에 '취소 요청'만 보낸다(시작 전·후 모두) → request_staff_leave_cancel
--   · 관리자: 사유 3개 중 하나를 골라 취소한다 → cancel_approved_staff_leave
--       worker_request ① 근무자 요청·동의
--       worked         ② 그날 실제로 근무함 — 이미 시작한 휴가에서만
--       business       ③ 사업장 사정(시기 변경) — 시작 전 휴가에서만, 사유 글 5자 이상 필수. 근로기준법 제60조(연차 시기 변경 단서): 근로자 동의 없는
--                        변경은 '사업 운영에 막대한 지장'이 있을 때만(화면이 경고를 띄운다). 항 번호는 2027-06-10 개정으로 바뀌어 적지 않는다.
--   · 관리자: 근무자의 취소 요청을 반려할 수 있다 → decline_staff_leave_cancel_request
--   · 공통 잠금: 휴가가 걸친 달에 근태 마감(closed)이 있거나 그 직원 급여가 승인 이상(approved·exported·paid)이면 거절.
--     연차 4종(annual·half_day·quarter_day·hourly)은 잔여(used_minutes)를 그 행에 기록된 차감 분(requested_minutes)만큼 되돌린다
--     — 새 산식으로 다시 계산하지 않는다(옛 480 행은 480). 0 아래로는 내리지 않는다.
--     행을 FOR UPDATE 로 잠근 뒤 approved 일 때만 cancelled 로 바꾸므로 두 번 보내거나 관리자 둘이 동시에 눌러도 한 번만 복원된다.
--     감사 로그(audit_logs)를 남기고 근무자에게 알린다.
-- 기존 함수(cancel_staff_leave_request·decide_staff_leave_request·create_approved_staff_leave*)는 바꾸지 않는다.
-- 잠금 순서: 월 권고 잠금(1판 키 'attendance-period:<사업장>:<월>', 오름차순) → 급여 행 → 휴가 행 → 잔여 행.
--   급여 승인(transition_staff_wage_payment)의 '월 → 직원 → 지급 → 근태' 순서와 같은 방향이다.
-- 근무자의 취소 요청·관리자의 요청 반려는 updated_at 을 바꾸지 않는다(돈 계산과 무관 — 급여 화면 토큰이 휴가 행 updated_at 을 쓰면
--   요청만으로 '새로고침'이 뜨지 않게). 실제 취소는 updated_at 을 바꾼다.
-- 되돌림: supabase/rollback/20261223130000_승인휴가취소_되돌림.sql

-- 1. 기록 칸 — 취소 요청(근무자)과 취소 사유(관리자)
ALTER TABLE public.staff_leave_requests
  ADD COLUMN IF NOT EXISTS cancel_request_status text,
  ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_request_note text,
  ADD COLUMN IF NOT EXISTS cancel_reason_code text,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_cancel_request_status_check;
ALTER TABLE public.staff_leave_requests ADD CONSTRAINT staff_leave_requests_cancel_request_status_check
  CHECK (cancel_request_status IS NULL OR cancel_request_status IN ('pending','declined','accepted'));
ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_cancel_reason_code_check;
ALTER TABLE public.staff_leave_requests ADD CONSTRAINT staff_leave_requests_cancel_reason_code_check
  CHECK (cancel_reason_code IS NULL OR (status = 'cancelled' AND cancel_reason_code IN ('worker_request','worked','business')));
ALTER TABLE public.staff_leave_requests DROP CONSTRAINT IF EXISTS staff_leave_requests_cancel_business_reason_check;
ALTER TABLE public.staff_leave_requests ADD CONSTRAINT staff_leave_requests_cancel_business_reason_check
  CHECK (cancel_reason_code IS DISTINCT FROM 'business' OR char_length(regexp_replace(coalesce(cancel_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g')) >= 5);

COMMENT ON COLUMN public.staff_leave_requests.cancel_request_status IS
  '승인 휴가에 근무자가 보낸 취소 요청: pending(대기)·declined(관리자 반려)·accepted(관리자가 취소함). 요청이 없으면 NULL';
COMMENT ON COLUMN public.staff_leave_requests.cancel_reason_code IS
  '승인 휴가를 관리자가 취소한 사유: worker_request(근무자 요청·동의)·worked(그날 실제로 근무함)·business(사업장 사정 = 시기 변경)';

-- 2. 공통 잠금 판정 — 휴가가 걸친 달 중 하나라도 급여 승인 이상이거나 근태 마감이면 안내 문장, 아니면 NULL
CREATE OR REPLACE FUNCTION private.staff_leave_cancel_lock_error(p_facility_id uuid, p_staff_id uuid, p_start date, p_end date,
  p_for_worker boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE v_month date;
BEGIN
  SELECT p.period_month INTO v_month FROM public.staff_wage_payments p
  WHERE p.staff_id = p_staff_id
    AND p.period_month BETWEEN date_trunc('month', p_start)::date AND date_trunc('month', p_end)::date
    AND p.status IN ('approved','exported','paid')
  ORDER BY p.period_month LIMIT 1;
  IF FOUND THEN
    RETURN CASE WHEN p_for_worker
      THEN format('%s월 급여가 이미 확정돼 앱에서 취소를 요청할 수 없어요. 관리자에게 직접 말해 주세요.', extract(month FROM v_month)::int)
      ELSE format('%s월 급여가 이미 승인돼 이 휴가는 취소할 수 없어요. 차이는 다음 달 급여에서 따로 맞춰 주세요.', extract(month FROM v_month)::int) END;
  END IF;
  SELECT c.period_month INTO v_month FROM public.attendance_period_closures c
  WHERE c.facility_id = p_facility_id
    AND c.period_month BETWEEN date_trunc('month', p_start)::date AND date_trunc('month', p_end)::date
    AND c.status = 'closed'
  ORDER BY c.period_month LIMIT 1;
  IF FOUND THEN
    RETURN CASE WHEN p_for_worker
      THEN format('%s월 근태가 마감돼 앱에서 취소를 요청할 수 없어요. 관리자에게 직접 말해 주세요.', extract(month FROM v_month)::int)
      ELSE format('%s월 근태가 마감돼 이 휴가는 취소할 수 없어요. 근태 내역에서 그 달 마감을 먼저 풀어 주세요.', extract(month FROM v_month)::int) END;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.staff_leave_cancel_lock_error(uuid, uuid, date, date, boolean) FROM PUBLIC;

-- 휴가 한 줄 이름: '12/28 연차', '12/28~12/30 연차', '12/28 오전 반차'
CREATE OR REPLACE FUNCTION private.staff_leave_title(p_row public.staff_leave_requests)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT to_char(p_row.start_date, 'FMMM/FMDD')
    || CASE WHEN p_row.end_date <> p_row.start_date THEN '~' || to_char(p_row.end_date, 'FMMM/FMDD') ELSE '' END
    || ' ' || CASE p_row.leave_type
      WHEN 'annual' THEN '연차'
      WHEN 'half_day' THEN CASE p_row.half_day_period WHEN 'am' THEN '오전 반차' WHEN 'pm' THEN '오후 반차' ELSE '반차' END
      WHEN 'quarter_day' THEN '반반차'
      WHEN 'hourly' THEN '시간차'
      WHEN 'sick' THEN '병가'
      ELSE '기타 휴가' END;
$$;
REVOKE ALL ON FUNCTION private.staff_leave_title(public.staff_leave_requests) FROM PUBLIC;

-- 근무자 본인에게 알림(근무자 앱 '내 직장 > 연차 신청'으로 연다). 근무자 계정이 없으면 건너뛴다.
CREATE OR REPLACE FUNCTION private.notify_staff_leave_worker(p_row public.staff_leave_requests, p_dedupe text, p_title text,
  p_body text, p_decision text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE v_auth uuid;
BEGIN
  SELECT w.auth_user_id INTO v_auth FROM public.facility_staff s JOIN public.workers w ON w.id = s.worker_id
  WHERE s.id = p_row.staff_id AND w.deleted_at IS NULL;
  IF v_auth IS NULL THEN RETURN; END IF;
  INSERT INTO public.notification_outbox(worker_auth_user_id, event_type, dedupe_key, title, body, data)
  VALUES (v_auth, 'leave.decided', p_dedupe, p_title, p_body,
    jsonb_build_object('url', '/workplace?staffId=' || p_row.staff_id::text || '&tab=leave', 'kind', 'leave.decided',
      'decision', p_decision, 'staff_id', p_row.staff_id, 'leaveRequestId', p_row.id))
  ON CONFLICT (dedupe_key) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION private.notify_staff_leave_worker(public.staff_leave_requests, text, text, text, text) FROM PUBLIC;

-- 3. 근무자: 승인된 휴가에 취소 요청
CREATE OR REPLACE FUNCTION public.request_staff_leave_cancel(p_request_id uuid, p_note text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_row public.staff_leave_requests%ROWTYPE;
  v_worker uuid;
  v_note text := nullif(regexp_replace(coalesce(p_note, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_err text;
  v_is_demo boolean;
  v_name text;
  v_title text;
  v_recipient uuid;
  v_stamp text;
BEGIN
  v_worker := public.current_worker_id();
  IF auth.uid() IS NULL OR v_worker IS NULL THEN RAISE EXCEPTION '로그인이 필요해요.'; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 200 THEN RAISE EXCEPTION '요청 메모는 200자까지 적을 수 있어요.'; END IF;
  SELECT r.* INTO v_row FROM public.staff_leave_requests r JOIN public.facility_staff s ON s.id = r.staff_id
  WHERE r.id = p_request_id AND s.worker_id = v_worker
  FOR UPDATE OF r;
  IF NOT FOUND THEN RAISE EXCEPTION '취소를 요청할 휴가를 찾지 못했어요.'; END IF;
  IF v_row.status <> 'approved' THEN
    RAISE EXCEPTION '승인된 휴가만 취소를 요청할 수 있어요. 대기 중인 신청은 바로 취소할 수 있어요.';
  END IF;
  IF v_row.cancel_request_status = 'pending' THEN
    RAISE EXCEPTION '이미 취소를 요청했어요. 관리자가 확인하고 있어요.';
  END IF;
  v_err := private.staff_leave_cancel_lock_error(v_row.facility_id, v_row.staff_id, v_row.start_date, v_row.end_date, true);
  IF v_err IS NOT NULL THEN RAISE EXCEPTION '%', v_err; END IF;

  -- updated_at 은 그대로 둔다(돈과 무관한 기록)
  UPDATE public.staff_leave_requests
  SET cancel_request_status = 'pending', cancel_requested_at = now(), cancel_request_note = v_note
  WHERE id = v_row.id;

  INSERT INTO public.audit_logs(actor_type, actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ('worker', v_worker, 'staff_leave.cancel_requested', 'staff_leave_request', v_row.id,
    jsonb_build_object('status', v_row.status, 'cancel_request_status', v_row.cancel_request_status),
    jsonb_build_object('status', v_row.status, 'cancel_request_status', 'pending', 'note', v_note,
      'staff_id', v_row.staff_id, 'facility_id', v_row.facility_id));

  -- 관리자 알림(신청 알림 trg_admin_leave_request 와 같은 수신자·시연 제외 규칙)
  SELECT coalesce(f.is_demo, false) INTO v_is_demo FROM public.facilities f WHERE f.id = v_row.facility_id;
  IF NOT coalesce(v_is_demo, true) THEN
    SELECT s.name INTO v_name FROM public.facility_staff s WHERE s.id = v_row.staff_id;
    v_title := private.staff_leave_title(v_row);
    v_stamp := to_char(now(), 'YYYYMMDDHH24MISSUS');
    FOR v_recipient IN
      SELECT f.admin_user_id FROM public.facilities f WHERE f.id = v_row.facility_id AND f.admin_user_id IS NOT NULL
      UNION
      SELECT fa.user_id FROM public.facility_admin_access fa
      WHERE fa.facility_id = v_row.facility_id AND fa.access_role IN ('owner','operator','super')
    LOOP
      INSERT INTO public.notification_outbox(worker_auth_user_id, event_type, dedupe_key, title, body, data)
      VALUES (v_recipient, 'leave.cancel_requested',
        'leave.cancel_requested:' || v_row.id::text || ':' || v_stamp || ':' || v_recipient::text,
        '휴가 취소 요청이 들어왔어요',
        format('%s님이 승인된 %s 취소를 요청했어요. 사유를 골라 취소하거나 반려해 주세요.', coalesce(v_name, '직원'), v_title),
        jsonb_build_object('url', '/leave', 'kind', 'leave.cancel_requested', 'facilityId', v_row.facility_id, 'leaveRequestId', v_row.id))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END LOOP;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.request_staff_leave_cancel(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_staff_leave_cancel(uuid, text) TO authenticated;

-- 4. 관리자: 승인된 휴가 취소(사유 3개 중 하나)
CREATE OR REPLACE FUNCTION public.cancel_approved_staff_leave(p_request_id uuid, p_reason_code text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_row public.staff_leave_requests%ROWTYPE;
  -- 앞뒤 공백(스페이스·탭·줄바꿈)을 모두 빼고 본다 — ③ 5자 판정이 공백으로 채워지지 않게
  v_reason text := nullif(regexp_replace(coalesce(p_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_month date;
  v_err text;
  v_deduct boolean;
  v_balance public.staff_leave_balances%ROWTYPE;
  v_has_balance boolean := false;
  -- numeric: 분은 소수(예: 반반차 97.5분)일 수 있다 — integer 로 받으면 반올림돼 잔여가 어긋난다(연차수당 패치의 numeric(10,2) 칸)
  v_restored numeric := 0;
  v_title text;
  v_reason_label text;
  v_body text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '휴가 관리 권한이 없어요.'; END IF;
  IF p_reason_code IS NULL OR p_reason_code NOT IN ('worker_request','worked','business') THEN
    RAISE EXCEPTION '취소 사유를 골라 주세요.';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN RAISE EXCEPTION '취소 사유는 300자까지 적을 수 있어요.'; END IF;
  -- 권한은 행을 잠그기 전에 본다(남의 사업장 휴가는 있는지조차 알려 주지 않는다)
  SELECT * INTO v_row FROM public.staff_leave_requests WHERE id = p_request_id;
  IF NOT FOUND OR public.can_manage_facility(v_row.facility_id, ARRAY['owner','operator','super']) IS NOT TRUE THEN
    RAISE EXCEPTION '휴가 관리 권한이 없어요.';
  END IF;
  IF p_reason_code = 'worked' AND v_row.start_date > v_today THEN
    RAISE EXCEPTION '''그날 실제로 근무함''은 이미 시작한 휴가에서만 고를 수 있어요.';
  END IF;
  -- ③ 시기 변경은 아직 쓰지 않은 휴가에만 의미가 있다 — 이미 시작한 휴가는 ①·② 만
  IF p_reason_code = 'business' AND v_row.start_date <= v_today THEN
    RAISE EXCEPTION '''사업장 사정''은 시작 전 휴가에서만 고를 수 있어요. 이미 시작한 휴가는 근무자 요청·동의나 그날 실제로 근무함으로 골라 주세요.';
  END IF;
  IF p_reason_code = 'business' AND (v_reason IS NULL OR char_length(v_reason) < 5) THEN
    RAISE EXCEPTION '사업장 사정으로 취소할 때는 사유를 5자 이상 적어 주세요.';
  END IF;

  -- 잠금: 월(오름차순) → 급여 행 → 휴가 행 → 잔여 행
  FOR v_month IN
    SELECT generate_series(date_trunc('month', v_row.start_date), date_trunc('month', v_row.end_date), interval '1 month')::date
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('attendance-period:' || v_row.facility_id::text || ':' || v_month::text, 0));
  END LOOP;
  PERFORM 1 FROM public.staff_wage_payments p
  WHERE p.staff_id = v_row.staff_id
    AND p.period_month BETWEEN date_trunc('month', v_row.start_date)::date AND date_trunc('month', v_row.end_date)::date
  ORDER BY p.period_month FOR UPDATE;
  SELECT * INTO v_row FROM public.staff_leave_requests WHERE id = p_request_id FOR UPDATE;
  IF v_row.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION '승인된 휴가만 취소할 수 있어요. 새로고침 후 확인해 주세요.';
  END IF;
  v_err := private.staff_leave_cancel_lock_error(v_row.facility_id, v_row.staff_id, v_row.start_date, v_row.end_date, false);
  IF v_err IS NOT NULL THEN RAISE EXCEPTION '%', v_err; END IF;

  -- 연차 4종만 잔여를 되돌린다. 승인 때 뺀 분(requested_minutes)만큼, 0 아래로는 내리지 않는다.
  v_deduct := v_row.leave_type IN ('annual','half_day','quarter_day','hourly');
  IF v_deduct THEN
    SELECT * INTO v_balance FROM public.staff_leave_balances
    WHERE staff_id = v_row.staff_id AND leave_year = extract(year FROM v_row.start_date)::integer FOR UPDATE;
    v_has_balance := FOUND;
    IF v_has_balance THEN
      v_restored := least(v_row.requested_minutes, greatest(v_balance.used_minutes, 0));
      UPDATE public.staff_leave_balances SET used_minutes = greatest(used_minutes - v_restored, 0), updated_at = now()
      WHERE id = v_balance.id;
    END IF;
  END IF;

  UPDATE public.staff_leave_requests SET
    status = 'cancelled', cancel_reason_code = p_reason_code, cancel_reason = v_reason,
    cancelled_by = auth.uid(), cancelled_at = now(), updated_at = now(),
    cancel_request_status = CASE WHEN cancel_request_status = 'pending' THEN 'accepted' ELSE cancel_request_status END
  WHERE id = v_row.id;

  INSERT INTO public.audit_logs(actor_type, actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ('admin', auth.uid(), 'staff_leave.cancel_approved', 'staff_leave_request', v_row.id,
    jsonb_build_object('status', v_row.status, 'leave_type', v_row.leave_type, 'start_date', v_row.start_date,
      'end_date', v_row.end_date, 'requested_minutes', v_row.requested_minutes,
      'used_minutes', CASE WHEN v_has_balance THEN v_balance.used_minutes END,
      'cancel_request_status', v_row.cancel_request_status),
    jsonb_build_object('status', 'cancelled', 'reason_code', p_reason_code, 'reason', v_reason,
      'restored_minutes', v_restored, 'used_minutes', CASE WHEN v_has_balance THEN v_balance.used_minutes - v_restored END,
      'clamped', v_deduct AND v_has_balance AND v_restored < v_row.requested_minutes,
      'staff_id', v_row.staff_id, 'facility_id', v_row.facility_id));

  v_title := private.staff_leave_title(v_row);
  v_reason_label := CASE p_reason_code
    WHEN 'worker_request' THEN '근무자 요청·동의'
    WHEN 'worked' THEN '그날 실제로 근무함'
    ELSE '사업장 사정(시기 변경)' END;
  v_body := format('%s를 관리자가 취소했어요. 사유: %s', v_title, v_reason_label)
    || CASE WHEN v_reason IS NOT NULL THEN ' — ' || v_reason ELSE '' END
    || CASE WHEN v_restored > 0 THEN format('. 남은 연차에 %s시간을 돌려놨어요.',
         trim_scale(round(v_restored / 60.0, 1))::text)
            ELSE '.' END
    || CASE WHEN p_reason_code = 'business' THEN ' 다른 날로 다시 신청할 수 있어요.' ELSE '' END;
  PERFORM private.notify_staff_leave_worker(v_row, 'leave.decided:' || v_row.id::text || ':cancelled',
    v_title || '가 취소됐어요', v_body, 'cancelled');

  RETURN jsonb_build_object('status', 'cancelled', 'request_id', v_row.id, 'staff_id', v_row.staff_id,
    'reason_code', p_reason_code, 'leave_type', v_row.leave_type, 'requested_minutes', v_row.requested_minutes,
    'restored_minutes', v_restored, 'deducts_balance', v_deduct,
    'clamped', v_deduct AND v_restored < v_row.requested_minutes);
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_approved_staff_leave(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_approved_staff_leave(uuid, text, text) TO authenticated;

-- 5. 관리자: 근무자의 취소 요청 반려(휴가는 그대로)
-- p_requested_at: 화면이 본 요청 시각(cancel_requested_at). 그사이 근무자가 새로 요청했으면 반려하지 않는다(낡은 화면 보호).
CREATE OR REPLACE FUNCTION public.decline_staff_leave_cancel_request(p_request_id uuid, p_requested_at timestamptz, p_note text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_row public.staff_leave_requests%ROWTYPE;
  v_note text := nullif(regexp_replace(coalesce(p_note, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_title text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION '휴가 관리 권한이 없어요.'; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 200 THEN RAISE EXCEPTION '반려 메모는 200자까지 적을 수 있어요.'; END IF;
  SELECT * INTO v_row FROM public.staff_leave_requests WHERE id = p_request_id;
  IF NOT FOUND OR public.can_manage_facility(v_row.facility_id, ARRAY['owner','operator','super']) IS NOT TRUE THEN
    RAISE EXCEPTION '휴가 관리 권한이 없어요.';
  END IF;
  SELECT * INTO v_row FROM public.staff_leave_requests WHERE id = p_request_id FOR UPDATE;
  IF v_row.status IS DISTINCT FROM 'approved' OR v_row.cancel_request_status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION '처리할 취소 요청이 없어요. 새로고침 후 확인해 주세요.';
  END IF;
  IF p_requested_at IS NULL OR v_row.cancel_requested_at IS DISTINCT FROM p_requested_at THEN
    RAISE EXCEPTION '근무자가 취소 요청을 새로 보냈어요. 새로고침 후 다시 확인해 주세요.';
  END IF;
  -- updated_at 은 그대로 둔다(휴가는 바뀌지 않음)
  UPDATE public.staff_leave_requests SET cancel_request_status = 'declined' WHERE id = v_row.id;
  INSERT INTO public.audit_logs(actor_type, actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES ('admin', auth.uid(), 'staff_leave.cancel_request_declined', 'staff_leave_request', v_row.id,
    jsonb_build_object('cancel_request_status', 'pending'),
    jsonb_build_object('cancel_request_status', 'declined', 'note', v_note, 'staff_id', v_row.staff_id, 'facility_id', v_row.facility_id));
  v_title := private.staff_leave_title(v_row);
  PERFORM private.notify_staff_leave_worker(v_row,
    'leave.decided:' || v_row.id::text || ':cancel_declined:' || to_char(v_row.cancel_requested_at, 'YYYYMMDDHH24MISSUS'),
    '휴가 취소 요청이 반려됐어요',
    format('%s는 그대로 쉬는 날이에요.', v_title) || CASE WHEN v_note IS NOT NULL THEN ' 관리자 메모: ' || v_note ELSE ' 궁금한 점은 관리자에게 물어봐 주세요.' END,
    'cancel_declined');
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.decline_staff_leave_cancel_request(uuid, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_staff_leave_cancel_request(uuid, timestamptz, text) TO authenticated;
