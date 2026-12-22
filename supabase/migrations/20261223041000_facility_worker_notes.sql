-- 고리 2차 ② '함께한 근무자' 메모(2026-12-22 설계: ~/Downloads/20261222_잇닿_고리1차.md 3-2)
-- 사업장(owner·operator)만 함께 일한 근무자에 짧은 메모(200자)를 남긴다. 근무자 본인·영업(sales)·super·다른 사업장은 못 본다.
-- 개인정보 최소화: 메모 한 칸만 둔다(점수·태그·사진 없음). 함께 근무를 마친 사람(facility_worker_pool, 완료 1회 이상)에게만 쓸 수 있다.
--   근무자가 탈퇴(workers.deleted_at 또는 anonymized_at 이 채워짐)하면 그 근무자의 메모를 모든 사업장에서 지운다.
--   [확인 필요] 사람에 대한 평가 메모는 개인정보 — 근무자 열람·정정 청구 대상이 될 수 있다(변호사 확인 목록). 입력칸 안내는 '업무 사실만'.
-- 참고: facility_worker_pool.notes 칸이 이미 있지만 그 표는 sales 도 읽는다(facility_access_role IS NOT NULL). 그래서 표를 따로 둔다.
-- 되돌림: supabase/rollback/20261223041000_함께한근무자메모_되돌림.sql

CREATE TABLE IF NOT EXISTS public.facility_worker_notes (
  facility_id uuid NOT NULL REFERENCES public.facilities(id) ON DELETE CASCADE,
  worker_id uuid NOT NULL REFERENCES public.workers(id) ON DELETE CASCADE,
  note text NOT NULL CONSTRAINT facility_worker_notes_note_len CHECK (char_length(btrim(note)) BETWEEN 1 AND 200),
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (facility_id, worker_id)
);
COMMENT ON TABLE public.facility_worker_notes IS '사업장 내부 메모(근무자에게 안 보임). owner·operator 만. 업무 사실만 200자. 근무자 탈퇴 시 삭제.';

ALTER TABLE public.facility_worker_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.facility_worker_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.facility_worker_notes TO authenticated;
GRANT ALL ON TABLE public.facility_worker_notes TO service_role;

DROP POLICY IF EXISTS facility_worker_notes_select ON public.facility_worker_notes;
CREATE POLICY facility_worker_notes_select ON public.facility_worker_notes FOR SELECT TO authenticated
  USING (public.can_manage_facility(facility_id, ARRAY['owner','operator']::text[]));

DROP POLICY IF EXISTS facility_worker_notes_insert ON public.facility_worker_notes;
CREATE POLICY facility_worker_notes_insert ON public.facility_worker_notes FOR INSERT TO authenticated
  WITH CHECK (
    public.can_manage_facility(facility_id, ARRAY['owner','operator']::text[])
    AND EXISTS (SELECT 1 FROM public.facility_worker_pool p
                WHERE p.facility_id = facility_worker_notes.facility_id
                  AND p.worker_id = facility_worker_notes.worker_id
                  AND p.completed_shift_count > 0)
  );

DROP POLICY IF EXISTS facility_worker_notes_update ON public.facility_worker_notes;
CREATE POLICY facility_worker_notes_update ON public.facility_worker_notes FOR UPDATE TO authenticated
  USING (public.can_manage_facility(facility_id, ARRAY['owner','operator']::text[]))
  WITH CHECK (public.can_manage_facility(facility_id, ARRAY['owner','operator']::text[]));

DROP POLICY IF EXISTS facility_worker_notes_delete ON public.facility_worker_notes;
CREATE POLICY facility_worker_notes_delete ON public.facility_worker_notes FOR DELETE TO authenticated
  USING (public.can_manage_facility(facility_id, ARRAY['owner','operator']::text[]));

-- 쓴 사람·시각은 서버가 채운다. 사업장·근무자는 바꿀 수 없다(바꾸려면 지우고 새로).
CREATE OR REPLACE FUNCTION public.facility_worker_notes_stamp()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.facility_id IS DISTINCT FROM OLD.facility_id OR NEW.worker_id IS DISTINCT FROM OLD.worker_id) THEN
    RAISE EXCEPTION '메모의 사업장·근무자는 바꿀 수 없어요.' USING ERRCODE = '42501';
  END IF;
  NEW.note := btrim(NEW.note);
  NEW.updated_by := auth.uid();
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN NEW.created_at := now(); END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.facility_worker_notes_stamp() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_facility_worker_notes_stamp ON public.facility_worker_notes;
CREATE TRIGGER trg_facility_worker_notes_stamp
  BEFORE INSERT OR UPDATE ON public.facility_worker_notes
  FOR EACH ROW EXECUTE FUNCTION public.facility_worker_notes_stamp();

-- 근무자 탈퇴(삭제 표시·익명화) 때 메모를 지운다. 행을 실제로 지우면 FK CASCADE 가 지운다.
CREATE OR REPLACE FUNCTION public.facility_worker_notes_purge_on_withdraw()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  DELETE FROM public.facility_worker_notes WHERE worker_id = NEW.id;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.facility_worker_notes_purge_on_withdraw() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_workers_purge_facility_notes ON public.workers;
CREATE TRIGGER trg_workers_purge_facility_notes
  AFTER UPDATE OF deleted_at, anonymized_at ON public.workers
  FOR EACH ROW
  WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR (OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL))
  EXECUTE FUNCTION public.facility_worker_notes_purge_on_withdraw();
