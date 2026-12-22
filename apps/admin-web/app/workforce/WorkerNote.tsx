'use client';

import { useState, useTransition } from 'react';
import { saveWorkerNote } from './actions';
import { WORKER_NOTE_HINT, WORKER_NOTE_MAX } from '@/lib/worker-note-text';

// 함께한 근무자 카드의 '메모' 한 줄 + 연필 버튼(고리 2차 ②). 사업장 안에서만 보인다.
export function WorkerNote({ workerId, workerName, initialNote }: { workerId: string; workerName: string; initialNote: string }) {
  const [note, setNote] = useState(initialNote);
  const [draft, setDraft] = useState(initialNote);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();

  function save() {
    setMessage('');
    startTransition(async () => {
      const result = await saveWorkerNote(workerId, draft).catch(() => ({ ok: false, note: '', message: '메모를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' }));
      if (!result.ok) { setMessage(result.message ?? '메모를 저장하지 못했어요.'); return; }
      setNote(result.note); setDraft(result.note); setEditing(false);
    });
  }

  if (editing) {
    return <div className="mt-3 rounded-xl bg-bg p-3">
      <label htmlFor={`note-${workerId}`} className="text-[0.8125rem] font-bold text-sub">{workerName}님 메모</label>
      <textarea
        id={`note-${workerId}`}
        value={draft}
        maxLength={WORKER_NOTE_MAX}
        rows={2}
        onChange={(event) => setDraft(event.target.value)}
        className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-label text-ink"
      />
      <p className="mt-1 text-[0.8125rem] leading-5 text-sub">{WORKER_NOTE_HINT} {draft.length}/{WORKER_NOTE_MAX}</p>
      {message && <p role="alert" className="mt-1 text-[0.8125rem] font-bold text-danger">{message}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={() => { setDraft(note); setEditing(false); setMessage(''); }} className="h-11 flex-1 rounded-xl border border-line bg-white text-label font-bold text-sub">취소</button>
        <button type="button" onClick={save} disabled={pending} className="h-11 flex-1 rounded-xl bg-primary text-label font-bold text-white disabled:opacity-60">{pending ? '저장 중…' : '저장'}</button>
      </div>
    </div>;
  }

  return <button
    type="button"
    onClick={() => setEditing(true)}
    aria-label={`${workerName}님 메모 ${note ? '고치기' : '쓰기'}`}
    className="mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-bg px-3 py-2 text-left"
  >
    <span className={`min-w-0 truncate text-label ${note ? 'text-ink' : 'text-sub'}`}><b className="mr-1 text-sub">메모</b>{note || '우리만 보는 메모를 남겨요'}</span>
    <span aria-hidden="true" className="shrink-0 text-sub">✎</span>
  </button>;
}
