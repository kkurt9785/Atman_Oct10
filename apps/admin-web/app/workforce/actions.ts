'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminContext } from '@/lib/admin-auth';
import { userClient } from '@/lib/supabase';
import { normalizeWorkerNote } from '@/lib/worker-note-text';

// 함께한 근무자 메모 저장 — 빈 칸이면 지운다. 권한·대상(함께 근무를 마친 사람)은 DB RLS 가 다시 확인한다.
export async function saveWorkerNote(workerId: string, rawNote: string): Promise<{ ok: boolean; note: string; message?: string }> {
  const context = await requireAdminContext(['owner', 'operator']);
  const sb = userClient(context.accessToken);
  if (!sb || !workerId) return { ok: false, note: '', message: '서버 설정을 확인해 주세요.' };
  const note = normalizeWorkerNote(String(rawNote ?? ''));
  const { error } = note
    ? await sb.from('facility_worker_notes').upsert({ facility_id: context.facilityId, worker_id: workerId, note }, { onConflict: 'facility_id,worker_id' })
    : await sb.from('facility_worker_notes').delete().eq('facility_id', context.facilityId).eq('worker_id', workerId);
  if (error) return { ok: false, note: '', message: '메모를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' };
  revalidatePath('/workforce');
  return { ok: true, note };
}
