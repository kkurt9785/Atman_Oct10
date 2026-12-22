'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useDemoSession } from '@/lib/demo-session';
import { DEMO_SAVE_NOTICE, saveErrorMessage } from '@/lib/demo-save-notice';

// 새 공고 알림만 끄기(2026-12-22 고리 2차 ①). 기기 알림 스위치(위 카드)는 이 기기로 받을지, 이 스위치는 새 공고를 보낼지다.
// 끄면 공개 공고·결원·긴급 대체 공고 알림(get_shift_notification_recipients)에서만 빠진다.
// 반복근무 요청·확정·출근·지급·채팅 알림과 동료의 대타 요청 알림(request_shift_cover → shift.cover_requested)은 그대로 온다.
// 값은 worker_preferences.notify_new_shifts(행 없음 = 켬). 저장은 본인 행만 바꾸는 RPC set_my_new_shift_notify.
export function NewShiftNotifyRow() {
  const demo = useDemoSession();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data: worker } = await supabase.from('workers').select('id').eq('auth_user_id', user.id).is('deleted_at', null).maybeSingle();
      if (!worker?.id) return;
      const { data } = await supabase.from('worker_preferences').select('notify_new_shifts').eq('worker_id', worker.id).maybeSingle();
      if (alive) setEnabled(data?.notify_new_shifts !== false);
    })().catch(() => { if (alive) setEnabled(true); });
    return () => { alive = false; };
  }, []);

  if (enabled === null) return null;

  async function toggle() {
    if (saving || enabled === null) return;
    if (demo) { setMessage(DEMO_SAVE_NOTICE); return; }
    const next = !enabled;
    setSaving(true); setMessage('');
    const { error } = await supabase.rpc('set_my_new_shift_notify', { p_enabled: next });
    setSaving(false);
    if (error) { setMessage(saveErrorMessage(error, '알림 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', Boolean(demo))); return; }
    setEnabled(next);
  }

  return <section aria-label="새 공고 알림 받기" className="mb-4 rounded-2xl bg-white p-5 shadow-sm">
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      onClick={toggle}
      disabled={saving}
      className="flex w-full items-center justify-between text-left active:opacity-80 disabled:opacity-60"
    >
      <div>
        <p className="text-[15px] font-bold text-ink">새 공고 알림 받기</p>
        <p className="mt-0.5 text-[13px] text-tertiary">{enabled ? '내 직군·활동 지역의 새 공고를 알려 드려요' : '새 공고 알림은 보내지 않아요'}</p>
        <p className="mt-1 text-[13px] leading-5 text-sub">꺼도 확정·출근·지급 알림과 대타 요청 알림은 그대로 와요</p>
      </div>
      <div className={`ml-3 flex h-7 w-12 flex-shrink-0 items-center rounded-full px-1 transition-colors ${enabled ? 'bg-primary' : 'bg-line'}`}>
        <div className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0'}`} />
      </div>
    </button>
    {message && <p role="status" className="mt-2 text-[13px] font-bold text-sub">{message}</p>}
  </section>;
}
