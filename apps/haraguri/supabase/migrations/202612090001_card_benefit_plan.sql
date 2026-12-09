-- Card benefit stamp boards (2026-12-09). benefit_plan names the product whose discount rules the app counts (only 신한카드
-- Discount Plan+ for now, rules in lib/benefits.core.ts). plan_start_month is the month the card was first registered for use:
-- that month and the next run on the new-card tier whatever the previous month's spending was.
alter table public.hg_cards
  add column benefit_plan text check (benefit_plan in ('shinhan-dplus')),
  add column plan_start_month date check (plan_start_month is null or extract(day from plan_start_month) = 1);
-- hg_cards uses column-level UPDATE grants: a new column left out here makes every card edit fail with 42501 (2026-11-16 lesson).
grant update (benefit_plan, plan_start_month) on public.hg_cards to authenticated;
