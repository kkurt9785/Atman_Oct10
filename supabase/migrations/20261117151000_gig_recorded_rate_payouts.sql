ALTER TABLE public.gig_payouts ADD COLUMN IF NOT EXISTS calculation_items jsonb NOT NULL DEFAULT '[]'::jsonb;
GRANT SELECT (calculation_items) ON public.gig_payouts TO authenticated;

-- Same grouping, rounding and millisecond precision as packages/gig-pay/recorded-pay.ts.
-- Only the payout trigger may use this private calculator; access and coverage are checked there.
CREATE OR REPLACE FUNCTION public.gig_recorded_pay_items(p_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH work AS (
    SELECT work_date,pay_basis_snapshot basis,pay_rate_snapshot rate,
      greatest(0,round(extract(epoch FROM (date_trunc('milliseconds',check_out_at)-date_trunc('milliseconds',check_in_at)))/60)::integer
        -greatest(0,coalesce(break_minutes,0))) minutes
    FROM public.staff_attendances WHERE id=ANY(p_ids)
  ), grouped AS (
    SELECT basis,rate,sum(minutes)::integer minutes,count(DISTINCT work_date)::integer days
    FROM work GROUP BY basis,rate
  ), items AS (
    SELECT basis,rate,minutes,days,
      CASE WHEN basis='hourly' THEN round(minutes::numeric*rate/60)::integer ELSE days*rate END amount
    FROM grouped
  ) SELECT jsonb_build_object(
    'amount',coalesce(sum(amount),0),
    'items',coalesce(jsonb_agg(jsonb_build_object('payBasis',basis,'payRate',rate,
      'workedMinutes',minutes,'workedDays',days,'amount',amount) ORDER BY basis COLLATE "C",rate),'[]'::jsonb)
  ) FROM items;
$$;
REVOKE ALL ON FUNCTION public.gig_recorded_pay_items(uuid[]) FROM PUBLIC,anon,authenticated;

DO $patch$
DECLARE
  fn regprocedure:=to_regprocedure('public.guard_gig_payout_attendances()');
  def text;needle text;
BEGIN
  IF fn IS NULL THEN RAISE EXCEPTION 'Payout attendance guard not found';END IF;
  def:=pg_get_functiondef(fn);
  IF position('gig_recorded_pay_items' IN def)>0 THEN RETURN;END IF;
  def:=replace(def,'  v_staff public.facility_staff%ROWTYPE;',E'  v_staff public.facility_staff%ROWTYPE;\n  v_calculation jsonb;');
  def:=replace(def,E'    RETURN NEW;\n  END IF;',E'    IF OLD.status=\'scheduled\' AND NEW.status=\'paid\' AND jsonb_array_length(OLD.calculation_items)=0 THEN\n      RAISE EXCEPTION \'이전 지급 예정은 취소한 뒤 근무별 급여 기준을 확인하고 다시 기록해 주세요.\';\n    END IF;\n    RETURN NEW;\n  END IF;');
  needle:='  v_amount := CASE NEW.pay_basis WHEN ''hourly'' THEN round(v_minutes::numeric * v_staff.pay_rate / 60)::integer ELSE v_days * v_staff.pay_rate END;';
  IF position(needle IN def)=0 THEN RAISE EXCEPTION 'Payout amount formula changed';END IF;
  def:=replace(def,needle,$calculation$  IF EXISTS(SELECT 1 FROM public.staff_attendances WHERE id=ANY(NEW.attendance_ids)
    AND (pay_basis_snapshot IS NULL OR pay_basis_snapshot NOT IN ('hourly','daily') OR pay_rate_snapshot IS NULL OR pay_rate_snapshot<=0)) THEN
    RAISE EXCEPTION '급여 기준 확인이 필요한 근무가 있어요. 근태 내역에서 확인한 뒤 지급해 주세요.';
  END IF;
  v_calculation:=public.gig_recorded_pay_items(NEW.attendance_ids);
  v_amount:=(v_calculation->>'amount')::integer;
  -- The DB, not the browser, freezes each rate group's calculation into the ledger.
  NEW.calculation_items:=v_calculation->'items';$calculation$);
  def:=replace(def,'NEW.pay_basis IS DISTINCT FROM v_staff.pay_basis OR NEW.pay_rate IS DISTINCT FROM v_staff.pay_rate',
    'NEW.pay_basis IS DISTINCT FROM (v_calculation->''items''->0->>''payBasis'') OR NEW.pay_rate IS DISTINCT FROM (v_calculation->''items''->0->>''payRate'')::integer');
  def:=replace(def,'extract(epoch FROM (check_out_at - check_in_at))',
    'extract(epoch FROM (date_trunc(''milliseconds'',check_out_at) - date_trunc(''milliseconds'',check_in_at)))');
  def:=replace(def,'IF NEW.pay_basis = ''daily'' AND EXISTS (',
    'IF EXISTS(SELECT 1 FROM public.staff_attendances WHERE id=ANY(NEW.attendance_ids) AND pay_basis_snapshot=''daily'') AND EXISTS (');
  IF position('v_staff.pay_rate' IN def)>0 OR position('v_staff.pay_basis' IN def)>0 THEN RAISE EXCEPTION 'A payout still uses current staff rates';END IF;
  EXECUTE def;
END;
$patch$;
NOTIFY pgrst,'reload schema';
