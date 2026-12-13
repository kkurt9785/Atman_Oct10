-- 할 일·일정은 같은 모임 가족이면 누구나 지울 수 있다(사용자 결정 2026-12-13).
-- 지금까지는 만든 사람만(own_delete) 지울 수 있어 다른 가족이 만든 일은 화면에 삭제 버튼조차 없었다.
-- 지출·대화·첨부의 삭제 규칙(own_delete)은 그대로 둔다. 사진·지출·공유 대화가 연결된 일은 화면이 미리 막고,
-- 첨부가 있는 일은 hg_entry_delete_guard 트리거가 계속 막는다. 일을 지우면 그 방의 대화·확인 기록은 FK cascade 로 함께 지워진다.
drop policy if exists own_delete on public.hg_entries;
create policy family_delete on public.hg_entries for delete to authenticated using (public.hg_is_member(family_id));
