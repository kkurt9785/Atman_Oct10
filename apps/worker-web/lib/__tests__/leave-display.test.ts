import { describe, expect, it } from 'vitest';
import { formatLeaveAmount, leaveRequestLine, leaveTypeLabel, splitLeaveChoice } from '@/lib/leave-display';

describe('formatLeaveAmount — 휴가는 시간으로 먼저, 8시간 기준 일수는 괄호로(2026-12-23 결정 1B)', () => {
  it('하루 이상이고 2시간 단위면 8시간 기준 일수를 덧붙인다', () => {
    expect(formatLeaveAmount(7200)).toBe('120시간 (8시간 기준 15일)');
    expect(formatLeaveAmount(480)).toBe('8시간 (8시간 기준 1일)');
    expect(formatLeaveAmount(960)).toBe('16시간 (8시간 기준 2일)');
    expect(formatLeaveAmount(7080)).toBe('118시간 (8시간 기준 14.75일)');
  });
  it('하루 미만(반차·반반차·단시간 직원의 연차 하루)은 시간만', () => {
    expect(formatLeaveAmount(240)).toBe('4시간');
    expect(formatLeaveAmount(120)).toBe('2시간');
    expect(formatLeaveAmount(60)).toBe('1시간');
    expect(formatLeaveAmount(90)).toBe('1시간 30분');
  });
  it('2시간 단위로 안 떨어지면 시간만', () => {
    expect(formatLeaveAmount(6780)).toBe('113시간');
  });
  it('없는 값·음수는 0시간', () => {
    expect(formatLeaveAmount(null)).toBe('0시간');
    expect(formatLeaveAmount(undefined)).toBe('0시간');
    expect(formatLeaveAmount(-30)).toBe('0시간');
  });
});

describe('leaveRequestLine — 신청 내역 한 줄에 휴가 종류가 보인다', () => {
  it('여러 날 연차는 기간과 일수', () => {
    expect(leaveRequestLine({ leave_type: 'annual', start_date: '2026-11-11', end_date: '2026-11-12', requested_minutes: 960 })).toBe('연차 · 2026-11-11~11-12 · 16시간 (8시간 기준 2일)');
  });
  it('하루짜리는 날짜 하나만', () => {
    expect(leaveRequestLine({ leave_type: 'half_day', start_date: '2026-11-11', end_date: '2026-11-11', requested_minutes: 240 })).toBe('반차 · 2026-11-11 · 4시간');
  });
  it('반차는 오전·오후가 붙고, 시간대 없는 예전 기록은 그냥 반차', () => {
    expect(leaveRequestLine({ leave_type: 'half_day', start_date: '2026-11-11', end_date: '2026-11-11', requested_minutes: 240, half_day_period: 'am' })).toBe('오전 반차 · 2026-11-11 · 4시간');
    expect(leaveTypeLabel('half_day', 'pm')).toBe('오후 반차');
    expect(leaveTypeLabel('half_day:pm')).toBe('오후 반차');
    expect(leaveTypeLabel('half_day', null)).toBe('반차');
    expect(leaveTypeLabel('annual', 'am')).toBe('연차');
    expect(splitLeaveChoice('half_day:am')).toEqual({ type: 'half_day', period: 'am' });
    expect(splitLeaveChoice('half_day:night')).toEqual({ type: 'half_day', period: null });
    expect(splitLeaveChoice('annual')).toEqual({ type: 'annual', period: null });
  });
  it('모르는 종류는 그냥 휴가', () => {
    expect(leaveTypeLabel('sick')).toBe('병가');
    expect(leaveTypeLabel('maternity')).toBe('휴가');
    expect(leaveTypeLabel(null)).toBe('휴가');
  });
});
