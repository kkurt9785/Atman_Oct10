import { describe, expect, it } from 'vitest';
import { birthDigits, formatBirthInput, toBirthDate } from '../birth-date';

// 가입 약관 화면의 생년월일 한 칸(2026-12-09). 세 칸(연·월·일)이던 때와 같은 날짜·같은 나이 범위를 내야 한다.
const TODAY = new Date('2026-12-09T03:00:00Z');

describe('생년월일 한 칸 — 입력 정리', () => {
  it('숫자만 8자리까지 남긴다(붙여 넣은 구분 기호는 버린다)', () => {
    expect(birthDigits('1990-01-01')).toBe('19900101');
    expect(birthDigits('1990.01.01')).toBe('19900101');
    expect(birthDigits('1990년 1월')).toBe('19901');
    expect(birthDigits('199001019999')).toBe('19900101');
    expect(birthDigits('')).toBe('');
  });
  it('입력 중에는 점으로 끊어 보여 준다', () => {
    expect(formatBirthInput('')).toBe('');
    expect(formatBirthInput('1990')).toBe('1990');
    expect(formatBirthInput('19900')).toBe('1990.0');
    expect(formatBirthInput('199001')).toBe('1990.01');
    expect(formatBirthInput('1990010')).toBe('1990.01.0');
    expect(formatBirthInput('19900101')).toBe('1990.01.01');
  });
  it('보여 준 값을 다시 정리하면 같은 숫자가 된다(지우기·고치기가 꼬이지 않는다)', () => {
    for (const digits of ['1', '1990', '19900', '199001', '1990010', '19900101']) {
      expect(birthDigits(formatBirthInput(digits))).toBe(digits);
    }
  });
});

describe('생년월일 한 칸 — 서버로 보낼 날짜', () => {
  it('8자리가 맞는 날짜면 YYYY-MM-DD 로 바꾼다', () => {
    expect(toBirthDate('19900101', TODAY)).toBe('1990-01-01');
    expect(toBirthDate('20000229', TODAY)).toBe('2000-02-29');
  });
  it('8자리가 아니면 날짜가 아니다', () => {
    expect(toBirthDate('', TODAY)).toBeNull();
    expect(toBirthDate('1990010', TODAY)).toBeNull();
    expect(toBirthDate('1990-01-01', TODAY)).toBeNull();
  });
  it('없는 날짜는 받지 않는다', () => {
    expect(toBirthDate('19900230', TODAY)).toBeNull();
    expect(toBirthDate('19901301', TODAY)).toBeNull();
    expect(toBirthDate('19900100', TODAY)).toBeNull();
    expect(toBirthDate('19990229', TODAY)).toBeNull();
  });
  it('만 18세가 되는 날부터 받는다', () => {
    expect(toBirthDate('20081209', TODAY)).toBe('2008-12-09'); // 오늘이 18번째 생일
    expect(toBirthDate('20081210', TODAY)).toBeNull(); // 내일이 생일 → 아직 만 17세
    expect(toBirthDate('20090101', TODAY)).toBeNull();
  });
  it('만 100세까지만 받는다(잘못 적은 연도 걸러내기)', () => {
    expect(toBirthDate('19261209', TODAY)).toBe('1926-12-09'); // 오늘 만 100세
    expect(toBirthDate('19261210', TODAY)).toBe('1926-12-10'); // 아직 만 99세
    expect(toBirthDate('19251209', TODAY)).toBeNull(); // 만 101세
    expect(toBirthDate('19001231', TODAY)).toBeNull();
  });
  it('앞날은 받지 않는다', () => {
    expect(toBirthDate('20301231', TODAY)).toBeNull();
  });
});
