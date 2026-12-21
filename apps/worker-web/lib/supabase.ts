import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(url, key);

const deviceKey = 'itdot.attendance.device.v1';

// 로그인 계정과 무관한 브라우저별 난수다. 저장소를 쓸 수 없으면 표식 없이 기록한다.
function attendanceDevice(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const storage = window.localStorage;
    const saved = storage.getItem(deviceKey);
    if (saved && /^[0-9a-f]{32}$/.test(saved)) return saved;
    const bytes = window.crypto.getRandomValues(new Uint8Array(16));
    const value = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    storage.setItem(deviceKey, value);
    return value;
  } catch {
    return null;
  }
}

// 출퇴근 기록 RPC에만 붙인다. 인증·조회·파일 요청에는 기기 표식을 보내지 않는다.
export function recordAttendance(
  name: 'record_unified_attendance' | 'record_unified_attendance_v2',
  args: Record<string, unknown>,
) {
  const request = supabase.rpc(name, args);
  const device = attendanceDevice();
  return device ? request.setHeader('x-itdot-device', device) : request;
}
