import { afterEach, describe, expect, it, vi } from 'vitest';
import { isActive, isEndedWithoutRecord } from '../application-activity';

const shift = { shift_date: '2026-12-20', start_time: '08:00', end_time: '16:00', is_overnight: false };
const scheduled = { status: 'accepted', checked_in_at: null, checked_out_at: null, shift };
const working = { ...scheduled, checked_in_at: '2026-12-20T08:44:00+09:00' };
const now = (time: string) => vi.useFakeTimers().setSystemTime(new Date(`2026-12-20T${time}:00+09:00`));

describe('내 근무 진행 중 필터', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('예정 종료 뒤 출근만 기록된 확정 근무는 건수와 목록에 남는다', () => {
    now('18:40');
    const apps = [scheduled, working, { ...working, status: 'completed' }, { ...working, status: 'cancelled' },
      { ...working, shift: { ...shift, status: 'cancelled' } }];
    expect(apps.some(isActive)).toBe(true);
    expect(apps.filter(isActive)).toEqual([working]);
    expect(isEndedWithoutRecord(working)).toBe(false);
  });

  it('조기 퇴근 기록은 상태가 아직 확정이어도 진행 중에서 뺀다', () => {
    now('15:00');
    expect(isActive({ ...working, checked_out_at: '2026-12-20T14:59:00+09:00' })).toBe(false);
    expect(isActive(scheduled)).toBe(true);
  });

  it('미출근은 종료 정각부터 제외하고 야간 근무는 익일 종료를 적용한다', () => {
    now('16:00');
    expect(isActive(scheduled)).toBe(false);
    expect(isEndedWithoutRecord(scheduled)).toBe(true);
    expect(isActive(working)).toBe(true);
    const night = { ...scheduled, shift: { ...shift, start_time: '23:00', end_time: '07:00', is_overnight: true } };
    expect(isActive(night)).toBe(true);
    vi.setSystemTime(new Date('2026-12-21T07:00:00+09:00'));
    expect(isActive(night)).toBe(false);
  });

  it('시작 전 지원과 초대의 기존 표시 기준을 유지한다', () => {
    now('07:59');
    const applied = { ...scheduled, status: 'applied' };
    expect(isActive(applied)).toBe(true);
    expect(isActive({ ...scheduled, status: 'invited' })).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(isActive(applied)).toBe(false);
  });
});
