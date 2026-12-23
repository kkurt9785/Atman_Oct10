'use client';
import { useState } from 'react';

// 근태 수정 사유 칸 — 선택(2026-12-09 사용자 결정). 자주 쓰는 사유를 눌러 넣거나 직접 적고, 비워 두면 수정 이력에 '사유 없이 수정'으로 남는다
// (DB correct_staff_attendance · correct_shift_attendance, 20261209120000). 누가·언제·무엇을 바꿨는지는 사유와 상관없이 남는다.
// 퇴근 누락처럼 사실이 정해진 경우는 그 사실을 기본값으로 채워 둔다(관리자가 손대지 않아도 저장된다).
export const REASON_PRESETS = ['퇴근 기록 누락 보완', '출근 기록 누락 보완', '찍은 시각 착오 정정', '근무 시간 변경 반영'] as const;

export function ReasonField({ defaultValue = '', className = '' }: { defaultValue?: string; className?: string }) {
  const [value, setValue] = useState(defaultValue);
  return <div className={className}>
    <label className="block text-[0.8125rem] text-sub">수정 사유(선택)
      <input name="reason" maxLength={500} value={value} onChange={(event) => setValue(event.target.value)} placeholder="비워 두면 ‘사유 없이 수정’으로 남아요" className="mt-1 h-11 w-full rounded-lg border border-line px-3" />
    </label>
    <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="자주 쓰는 수정 사유">
      {REASON_PRESETS.map((preset) => <button key={preset} type="button" onClick={() => setValue(value === preset ? '' : preset)} aria-pressed={value === preset} className={`min-h-11 rounded-full px-2.5 text-[0.8125rem] font-bold ${value === preset ?'bg-primary-light text-primary-dark ring-1 ring-inset ring-primary' : 'bg-bg text-sub'}`}>{preset}</button>)}
    </div>
  </div>;
}
