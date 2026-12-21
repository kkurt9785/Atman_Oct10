import { useState } from 'react';
import { attendanceLabel, recommendedModes, type AttendanceMode } from '@/lib/attendance-options';

type Props = { mode: AttendanceMode; fallback: boolean };

export function AttendanceOptions({ mode: initialMode, fallback: initialFallback }: Props) {
  const [mode, setMode] = useState(initialMode);
  const [fallback, setFallback] = useState(initialFallback);
  const canAdjust = mode === 'gps' || mode === 'gps_or_qr';
  const custom = !canAdjust || !fallback;

  return <>
    <input type="hidden" name="attendance_mode" value={mode}/>
    <fieldset className="mb-4">
      <legend className="text-base font-extrabold text-ink">추천 기본값</legend>
      <p className="mt-1 text-xs leading-5 text-sub">사업장에 맞는 방식을 골라 주세요. 저장하기 전까지 기존 설정은 그대로예요.</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {recommendedModes.map(option => {
          const selected = option.mode === mode && fallback;
          return <label key={option.mode} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${selected ? 'border-primary bg-blue-50' : 'border-line bg-white'}`}>
            <input type="radio" name="attendance_preset" value={option.mode} checked={selected}
              onChange={() => { setMode(option.mode); setFallback(true); }} className="mt-1 h-4 w-4 shrink-0 accent-primary"/>
            <span>
              <span className={`block text-xs font-bold ${selected ? 'text-primary' : 'text-sub'}`}>{option.context}</span>
              <b className="mt-1 block text-base text-ink">{option.title}</b>
              <span className="mt-1 block text-xs leading-5 text-sub">{option.text}</span>
            </span>
          </label>;
        })}
      </div>
    </fieldset>
    <details open={custom || undefined} className="mb-3 rounded-xl border border-line px-4 py-3">
      <summary className="cursor-pointer text-sm font-bold">세부 인증 방식 · {attendanceLabel(mode, fallback)}</summary>
      <label className="mt-3 block text-xs text-sub">인증 방식
        <select value={mode} onChange={e => setMode(e.target.value as AttendanceMode)} className="mt-1 h-12 w-full rounded-xl border border-line bg-white px-3 text-sm text-ink">
          <option value="gps_or_qr">위치 또는 동적 QR · 간편 인증</option>
          <option value="gps">GPS 위주</option>
          <option value="gps_qr">강화 인증 · 위치 + QR</option>
          <option value="qr">동적 QR만</option>
          <option value="network">등록 네트워크만</option>
          <option value="admin">관리자 처리</option>
        </select>
      </label>
      {canAdjust
        ? <label className="mt-3 flex items-center gap-2 text-xs font-bold"><input name="qr_fallback_enabled" type="checkbox" checked={fallback}
            onChange={e => setFallback(e.target.checked)} className="h-4 w-4 shrink-0 accent-primary"/>위치 오차가 크거나 반경 밖일 때도 동적 QR 허용</label>
        : fallback && <input type="hidden" name="qr_fallback_enabled" value="on"/>}
    </details>
    <p className="mb-4 rounded-xl bg-bg p-3 text-xs leading-5 text-sub" aria-live="polite">
      {mode === 'admin' ? '관리자가 실제 근무를 확인한 뒤 직접 출퇴근을 기록해요.'
        : mode === 'network' ? '등록한 네트워크에서만 인증해요. 공인 IP가 바뀌면 등록 정보를 확인해 주세요.'
        : mode === 'qr' ? '출퇴근 인증센터에 60초마다 바뀌는 QR을 띄워 주세요.'
        : <>{mode === 'gps_qr' ? '위치가 잡히면 반경 안에서 동적 QR도 찍어야 해요. '
          : mode === 'gps_or_qr' && fallback ? '출퇴근 인증센터에 QR을 띄워 주세요. QR 없이도 GPS로 인증할 수 있어요. '
          : '근무자가 출근과 퇴근 버튼을 누르면 위치를 확인해요. '}
          위치 동의를 철회했거나 위치가 잡히지 않으면 현장 동적 QR로 대신할 수 있어요.</>}
    </p>
  </>;
}
