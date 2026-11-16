begin;
-- hg_expenses is updated through column-level grants. kind (202611060001) and note / scope / regret (202611070001)
-- were added later without one, so the edit form, which sends every field in one update, and the 투자 chip failed
-- with 42501 "permission denied for table hg_expenses". Which rows may change is still decided by own_expense_update
-- (a member edits only what they recorded); source, raw_text, fingerprint, cancels and canceled_by stay server-only.
grant update (kind, note, scope, regret) on public.hg_expenses to authenticated;
commit;
