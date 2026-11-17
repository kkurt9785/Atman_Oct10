// 근태 기록 수정 — 조회와 무관한 계산만 둔다(시험: worker-web/lib/__tests__/attendance-correction-actions.test.ts).

/** 저장된 시각 → 수정 폼(datetime-local)에 넣는 값. 한국 시간, 분까지 */
export function localInput(iso:string|null){if(!iso)return '';const d=new Date(new Date(iso).getTime()+9*3600000);return d.toISOString().slice(0,16);}

/**
 * 수정 폼은 분까지만 보낸다. 보내 온 값이 저장된 값과 한국 시간으로 분까지 같으면(손대지 않은 칸) 저장된 값을 초까지 그대로 쓰고, 다르면 보내 온 값(00초)을 쓴다.
 * 보낸 대로 저장하면 출근 칸만 고쳐도 퇴근 11:29:42 가 11:29:00 이 돼 인정 분이 1분 달라졌다(2026-11-17 단기 근로 QA M1).
 * 돌려주는 값은 저장할 시각, 보내 온 값이 시각이 아니면 null.
 */
export function correctedInstant(submitted:string,stored:string|null):string|null{
  if(stored&&localInput(stored)===submitted)return stored;
  const sent=new Date(`${submitted}:00+09:00`);
  return Number.isFinite(sent.getTime())?sent.toISOString():null;
}
