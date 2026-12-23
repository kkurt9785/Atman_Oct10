import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 깎기 10(2026-12-23) — 동작은 그대로, 중복 카드·접힘·빈 줄·용어만 줄였다.
const read = (path: string) => readFileSync(new URL('../../../admin-web/' + path, import.meta.url), 'utf8');

describe('깎기 10 관리자', () => {
  const home = read('app/page.tsx');

  it('월초 정리할 일은 따로 카드가 아니라 처리할 일 머리글·줄 표시로(같은 목록 중복 없음)', () => {
    expect(home).not.toContain('{leftovers.map(');
    expect(home).toContain("leftovers.length > 0 ? '오늘 처리할 일 · 월초에 정리할 일이 있어요' : '오늘 처리할 일'");
    // 표시에 그 줄의 월초 건수(countLabel)를 함께 — '50건 이상' 상한 표기도 그대로
    expect(home).toContain('월초 정리 {monthStartRows.get(item.label)}</span>');
    expect(home).toContain("Record<(typeof leftovers)[number]['key'], string> = { missing: '출퇴근 확인', leave: '연차 신청', pay: '지급 대기' }");
    // 줄 이름이 처리할 일 목록에 실제로 있어야 표시가 붙는다
    for (const label of ["label:'출퇴근 확인'", "label:'연차 신청'", "label:'지급 대기'"]) expect(home).toContain(label);
    expect(home).toContain('data-month-start-row');
  });

  it('최저임금 점검은 3명 이하면 펼친 채로', () => {
    expect(home).toContain('open={wageCheck.length <= 3}');
  });

  it('채용 시트 확인 기록: 빈 값 줄을 그리지 않는다', () => {
    const card = read('app/applications/ApplicantCard.tsx');
    expect(card).not.toContain('기록된 시간 없음');
    expect(card).not.toContain('기록된 관리자 없음');
    expect(card).toContain('{applicant.credentialConfirmedAt && <p');
    expect(card).toContain('{applicant.credentialConfirmedBy && <details');
  });

  it('채용 시트 근무 일정: 밤샘 근무면 (익일)을 붙인다(지원 현황 목록과 같은 표시)', () => {
    const card = read('app/applications/ApplicantCard.tsx');
    expect(card).toContain("{endTime < startTime && ' (익일)'}");
    expect(read('app/applications/page.tsx')).toContain("{group.endTime < group.startTime && ' (익일)'}");
  });
});

describe('깎기 10 근무자', () => {
  it('가입 동의 화면: 받지 못한 항목까지 미리 채운다고 읽히지 않게', () => {
    const terms = readFileSync(new URL('../../components/onboarding/Terms.tsx', import.meta.url), 'utf8');
    expect(terms).toContain('카카오에서 받은 정보가 있으면 미리 채워요. 빈칸은 직접 입력해 주세요.');
    expect(terms).not.toContain('이름·휴대폰 번호·생년월일은 미리 채워요');
  });
});
