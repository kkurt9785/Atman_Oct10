import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { attendanceStartEntry, attendanceStartNotice, homeInlineQrRow } from '../attendance-feedback';

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) }, rpc: vi.fn() }, recordAttendance: vi.fn() }));
vi.mock('@/lib/consents', () => ({ getMyConsents: vi.fn() }));
vi.mock('@/lib/demo-session', () => ({ useDemoSession: () => null }));
vi.stubGlobal('React', React);
afterAll(() => vi.unstubAllGlobals());
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');

// LOCOFF — 위치 동의가 꺼진 첫 휴대폰(근무 중)에서 홈 '오늘 출퇴근' 카드가 [안내 문단]·[QR로 퇴근하기]·[퇴근하기] 세 줄로 쌓여 221px 이 됐고,
// 375×667 에서 첫 '공고 상세' 버튼이 시연 띠·아래 '소식' 탭에 가렸다. 홈(compact) 카드 + 위치 동의 꺼짐(noConsent)에서만 두 버튼을 한 줄에 같은 너비로 두고 안내 문단은 화면에서 뺀다.
// v2: QR 우선(qr·gps_qr)·QR 선택(gps_or_qr + qrFallback) 사업장은 위치 동의를 켠 근무자에게 운영(6차)과 같은 파란 안내 상자를 그대로 보인다.
const button = readFileSync(new URL('../../components/attendance/AttendanceActionButton.tsx', import.meta.url), 'utf8');
const qr = readFileSync(new URL('../../components/attendance/AttendanceQr.tsx', import.meta.url), 'utf8');
const agenda = readFileSync(new URL('../../components/worker/WorkAgenda.tsx', import.meta.url), 'utf8');

// 운영(6차) 첫 화면 문구 — 바뀌면 안 된다
const LIVE_NOTICE = {
  noConsent: '위치 동의가 꺼져 있어요. 현장 동적 QR을 찍어 주세요.',
  optional: '현장 QR을 찍거나 아래 버튼으로 위치를 확인해 주세요.',
  scan: '현장 동적 QR을 먼저 찍어 주세요.',
} as const;
const BLUE_BOX = '<div class="mb-4 w-full rounded-xl bg-blue-50 p-3 text-center text-[13px] font-bold leading-5 text-ink">';

async function startMarkup(row: boolean, notice: string) {
  const { AttendanceQrStart } = await import('@/components/attendance/AttendanceActionButton');
  const { AttendanceQr } = await import('@/components/attendance/AttendanceQr');
  return renderToStaticMarkup(createElement(AttendanceQrStart, { row, notice, children: createElement(AttendanceQr, { action: 'check_out', gig: false, onScan: () => undefined, inline: row }) }));
}

describe('LOCOFF 홈 오늘 출퇴근 카드: 위치 동의 꺼짐에서만 한 줄 두 버튼', () => {
  it('홈 카드(WorkAgenda, compact 전용)만 inlineQr 를 켠다', () => {
    const uses = [...agenda.matchAll(/<AttendanceActionButton[^>]*>/g)].map(m => m[0]);
    expect(uses.length).toBe(1);
    expect(uses[0]).toContain('inlineQr');
    expect(uses[0]).toContain('hideModeHint');
    // 이 카드는 compact(홈)에서만 그려진다
    expect(agenda).toContain("const shiftTarget = compact && attendanceTarget");
  });

  it('정책·동의 → 첫 화면 분류는 운영과 같다(동의 꺼짐이 정책보다 먼저)', () => {
    expect(attendanceStartEntry('gps_or_qr', false, false)).toBe('noConsent');
    expect(attendanceStartEntry('gps_qr', false, false)).toBe('noConsent');
    expect(attendanceStartEntry('gps', false, false)).toBe('noConsent');
    expect(attendanceStartEntry('qr', false, undefined)).toBe('scan'); // qr 정책은 동의를 읽지 않는다
    expect(attendanceStartEntry('gps_qr', false, true)).toBe('scan');
    expect(attendanceStartEntry('gps_or_qr', true, true)).toBe('optional');
    expect(attendanceStartEntry('gps_or_qr', false, true)).toBeNull();
    expect(attendanceStartEntry('gps', true, true)).toBeNull();
    for (const entry of ['noConsent', 'optional', 'scan'] as const) expect(attendanceStartNotice(entry)).toBe(LIVE_NOTICE[entry]);
  });

  it('한 줄 배치는 홈 + noConsent 일 때만', () => {
    expect(homeInlineQrRow('noConsent', true)).toBe(true);
    expect(homeInlineQrRow('scan', true)).toBe(false);
    expect(homeInlineQrRow('optional', true)).toBe(false);
    expect(homeInlineQrRow(null, true)).toBe(false);
    expect(homeInlineQrRow('noConsent', false)).toBe(false);
    expect(button).toContain('const row=first&&homeInlineQrRow(entry,inlineQr);');
    expect(button).toContain('onScan={onScan} inline={row}/>');
  });

  it.each([
    ['qr', false, undefined],
    ['gps_qr', false, true],
    ['gps_or_qr', true, true],
  ] as const)('%s 정책(위치 동의 켬)은 홈에서도 운영과 같은 파란 상자 + 안내 문단', async (mode, fallback, location) => {
    const entry = attendanceStartEntry(mode, fallback, location);
    const row = homeInlineQrRow(entry, true);
    expect(row).toBe(false);
    const home = await startMarkup(row, attendanceStartNotice(entry));
    // 다른 화면(inlineQr 없음)과 똑같은 모양
    expect(home).toBe(await startMarkup(homeInlineQrRow(entry, false), attendanceStartNotice(entry)));
    expect(home.startsWith(BLUE_BOX + LIVE_NOTICE[entry as 'scan' | 'optional'])).toBe(true);
    // 운영(6차) AttendanceQr 버튼과 글자 하나까지 같은 class
    expect(home).toContain('<div class="mt-3"><button type="button" aria-expanded="false" class="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink px-3 text-[15px] font-extrabold text-white">');
    expect(home).not.toMatch(/sr-only|whitespace-nowrap|min-\[360px\]|shrink-0/);
    if (mode !== 'gps_or_qr') expect(home).toContain('현장 동적 QR을 먼저 찍어 주세요.');
  });

  it('noConsent 홈: 안내 문단은 화면 낭독기 전용, QR 버튼은 칸(contents) 안 한 줄용', async () => {
    const entry = attendanceStartEntry('gps_or_qr', false, false);
    const html = await startMarkup(homeInlineQrRow(entry, true), attendanceStartNotice(entry));
    expect(html.startsWith(`<span class="sr-only">${LIVE_NOTICE.noConsent}</span><div class="contents">`)).toBe(true);
    expect(html).not.toContain('bg-blue-50');
    expect(html).toContain('whitespace-nowrap px-2 text-[14px]');
  });

  it('한 줄: grid-cols-2 안에 QR(왼쪽)과 기록 버튼(오른쪽 col-start-2 row-start-1), 둘 다 48px(h-12 / min-h-12)', () => {
    expect(button).toContain('<div className="grid grid-cols-2 gap-2" data-attendance-row="1">{qrStart}{main}</div>');
    expect(button).toContain("${row?' col-start-2 row-start-1':''}");
    expect(button).toContain('const main=<button onClick={()=>void run()} disabled={loading} className={`h-12 w-full');
    expect(qr).toContain("inline ? 'contents' : 'mt-3'");
    expect(qr).toContain("rounded-xl bg-ink ${inline ? 'whitespace-nowrap px-2 text-[14px]' : 'px-3 text-[15px]'} font-extrabold text-white");
    // 열린 QR 안내는 두 칸 너비로 아래에 펼친다
    expect(qr).toContain("${inline ? 'col-span-2' : 'mt-2'}");
  });

  it('320px: 한 줄 QR 아이콘은 줄지 않고(shrink-0) 360px 미만에서는 숨긴다 · 다른 화면 아이콘은 그대로', async () => {
    const entry = attendanceStartEntry('gps_or_qr', false, false);
    const inline = await startMarkup(true, attendanceStartNotice(entry));
    expect(inline).toMatch(/<svg aria-hidden="true" width="19" height="19"[^>]*class="hidden shrink-0 min-\[360px\]:block"/);
    const box = await startMarkup(false, LIVE_NOTICE.scan);
    expect(box).toMatch(/<svg aria-hidden="true" width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path/);
  });
});
