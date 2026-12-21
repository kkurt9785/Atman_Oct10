import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 출퇴근 인증 ATT-C (2026-12-20): ① 위치 없이 동적 QR 로 통과(F-04) ② network 모드 IP 바뀜 표시
// ③ 의심 신호 표시(막지 않음). 좌표·IP·기기 표식은 관리자에게 주지 않는다(패치 13 유지).
// DB 동작 시나리오는 out/2판/출퇴근인증/ATT-C-scenario.sql 로 로컬 PostgreSQL 에서 돌렸다.
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const sql = readFileSync(
  join(root, 'supabase/migrations/20261222233000_attendance_qr_path_and_review_signals.sql'),
  'utf8',
);

describe('① 위치 동의 철회 근무자의 QR 대체 길', () => {
  it('위치 방식 사업장에서 위치가 없고 유효한 QR 이면 QR_FALLBACK 으로 통과시킨다', () => {
    expect(sql).toContain("IF v_setting.authentication_mode IN ('gps','gps_qr','gps_or_qr')");
    expect(sql).toContain('AND p_lat IS NULL AND p_lng IS NULL AND v_point IS NULL AND v_qr_valid THEN');
    expect(sql).toContain("v_method:='QR_FALLBACK';");
  });

  it('인증 방식 분기 한 곳만 교체하고 기존 일정·시간 실패를 덮지 않는다', () => {
    expect(sql).toContain("needle text := $old$  IF v_setting.authentication_mode='network' THEN$old$;");
    expect(sql).toMatch(/<> 1 THEN\s+RAISE EXCEPTION '인증 방식 판정 위치를 하나로 찾지 못했습니다/);
    expect(sql).toContain("IF position(replacement in def) > 0 THEN RETURN; END IF;");
    expect(sql).not.toMatch(/v_failure\s*:=\s*NULL/i);
  });

  it('위치가 온 경우(반경 밖)는 건드리지 않는다 — gps_qr 는 여전히 둘 다 필요', () => {
    expect(sql).not.toMatch(/v_point IS NOT NULL AND v_qr_valid/);
  });
});

describe('②③ 확인 필요 사유 — 막지 않고 기록만', () => {
  const codes = ['NETWORK_IP_CHANGED', 'SHARED_DEVICE', 'GPS_ACCURACY_ODD', 'IMPOSSIBLE_TRAVEL'];

  it('네 사유 코드를 계산한다', () => {
    for (const code of codes) expect(sql).toContain(`'${code}'`);
    expect(sql).toMatch(/v_mode = 'network' AND NEW\.client_ip IS NOT NULL/);
  });

  it('인증 기록이 들어갈 때 계산하고, 실패해도 기록은 그대로 들어간다', () => {
    expect(sql).toMatch(/BEFORE INSERT ON public\.attendance_auth_logs/);
    expect(sql).toMatch(/EXCEPTION WHEN others THEN\s+RAISE WARNING 'attendance_auth_log_review 건너뜀/);
    expect(sql).not.toMatch(/RAISE EXCEPTION '[^']*'.*\n.*RETURN NEW/);
  });

  it('성공 기록이면 근태 행에도 합친다', () => {
    expect(sql).toMatch(/UPDATE public\.staff_attendances a\s+SET review_reasons/);
    expect(sql).toMatch(/UPDATE public\.shift_attendances a\s+SET review_reasons/);
  });
});

describe('패치 13 유지 — 관리자에게 좌표·IP·기기 표식을 주지 않는다', () => {
  it('새 열 중 사유 코드만 로그인 사용자에게 열고 IP·기기 표식은 닫는다', () => {
    for (const table of ['attendance_auth_logs', 'staff_attendances', 'shift_attendances']) {
      expect(sql).toContain(`GRANT SELECT (review_reasons) ON public.${table} TO authenticated;`);
    }
    expect(sql).toContain('REVOKE SELECT (client_ip, device_hash) ON public.attendance_auth_logs FROM anon, authenticated;');
    expect(sql).not.toMatch(/GRANT SELECT ON public\./);
    expect(sql).not.toMatch(/GRANT SELECT \([^)]*(latitude|longitude|location|client_ip|device_hash)/);
  });

  it('사유 계산 함수는 SECURITY DEFINER 이고 누구에게도 직접 호출을 열지 않는다', () => {
    expect(sql).toMatch(/attendance_auth_log_review\(\)\s+RETURNS trigger\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path TO ''/);
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.attendance_auth_log_review() FROM PUBLIC, anon, authenticated;');
  });
});
