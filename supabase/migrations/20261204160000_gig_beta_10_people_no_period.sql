-- 2026-12-04 사용자 결정: 단기·행사 무료 베타 = 현장별 관리 대상 10명까지 기간 제한 없이 무료
--
-- 11/05 의 '10명 · 한 달 뒤 기능 잠금'(20261105160000)에서 기간만 없앤다. 그대로 두면 11/05 이전에 시작한
-- 현장이 12/05 에 잠긴다(근무 만들기·근무자 등록·초대 차단).
--
-- 잠금을 실제로 없애는 것은 앱이다: admin-web lib/billing-gates.ts getGigBetaStatus 가 더는 기간을 읽지 않는다.
-- 이 파일은 DB 에 남은 기간 값만 지운다. 옛 앱은 값이 없으면 기본값(30일·11/05)으로 같은 계산을 하므로
-- 이 파일만 올려서는 잠금이 풀리지 않는다 — admin-web 배포가 있어야 한다. 올리는 순서는 상관없다.
-- 한도 10명(included_attendance_slots·included_active_workers)은 건드리지 않는다.

UPDATE public.service_plans
SET features = COALESCE(features, '{}'::jsonb) - 'beta_days' - 'beta_lock_from'
WHERE code = 'gigworker_trial';

-- 확인: 한도는 10, 기간 값은 없어야 한다(true)
SELECT included_attendance_slots AS gig_beta_slots,
       NOT (COALESCE(features, '{}'::jsonb) ? 'beta_days' OR COALESCE(features, '{}'::jsonb) ? 'beta_lock_from') AS gig_beta_period_removed
FROM public.service_plans
WHERE code = 'gigworker_trial';
