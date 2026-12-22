import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMPANY } from '@/lib/company';
import { COMPANY as ADMIN_COMPANY } from '../../../admin-web/lib/company';

// 관리자(사업장) 이용약관과 법 표시(2026-12-22 v8 검토 위험 2).
// 직업정보제공사업 신고번호는 시행령 제28조 제5호 '알아보기 쉬운 곳에 표시' — 두 앱의 사업자 정보 줄에 넣는다.
const admin = (file: string) => readFileSync(new URL(`../../../admin-web/${file}`, import.meta.url), 'utf8');
const worker = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

describe('사업자 정보 — 두 앱 같은 값, 신고번호 줄', () => {
  it('관리자 앱과 근무자 앱의 사업자 정보가 같다(주소는 사업자등록증 224)', () => {
    expect(ADMIN_COMPANY).toEqual(COMPANY);
    expect(COMPANY.address).toBe('경기도 수원시 권선구 경수대로 224');
  });

  it('신고번호는 지어 적지 않는다 — 비었거나, 신고확인증 번호 형태(영문·숫자, 10자 이상)', () => {
    const no = COMPANY.jobInfoReportNo;
    if (no !== null) expect(no).toMatch(/^[A-Z0-9-]{10,}$/);
  });

  it('두 앱의 사업자 정보 줄이 신고번호를 표시한다(번호가 있을 때만)', () => {
    for (const src of [worker('components/legal/BusinessInfo.tsx'), admin('components/BusinessInfo.tsx')]) {
      expect(src).toContain('{COMPANY.jobInfoReportNo && <p>직업정보제공사업 신고번호 {COMPANY.jobInfoReportNo}</p>}');
      expect(src).toContain('사업자등록번호 {COMPANY.brn}');
    }
  });
});

describe('관리자 이용약관 /terms', () => {
  const terms = admin('app/terms/page.tsx');

  it('직업정보제공 지위·임금 직접 지급·환불·개인정보 위탁 조항이 있다', () => {
    for (const title of ['회사의 지위', '근로관계와 임금', '요금과 결제', '해지와 환불', '개인정보의 처리', '책임의 제한']) {
      expect(terms).toContain(`title: '${title}'`);
    }
    expect(terms).toContain('직업정보제공사업 형태로');
    expect(terms).toContain('채용 성사에 따른 수수료를 받지 않습니다');
    expect(terms).toContain('임금은 사업장이 근무자에게 직접 지급합니다');
    expect(terms).toContain('선불 충전금이나 예치금을 받지 않습니다');
    expect(terms).toContain('위치 좌표는 제공하지 않습니다');
  });

  it('직업정보제공과 부딪히는 말과 시행령 제28조 제3호 표현을 쓰지 않는다', () => {
    for (const word of ['매칭', '중개', '알선', '맞춰 드', '취업상담', '취업추천', '취업지원', '시프트']) {
      expect(terms, word).not.toContain(word);
    }
  });

  it('제10조 참조가 실제 \'해지와 환불\' 조항을 가리킨다', () => {
    const sections = terms.slice(terms.indexOf('const SECTIONS'));
    const titles = [...sections.matchAll(/title: '([^']+)'/g)].map((m) => m[1]);
    expect(titles[9]).toBe('해지와 환불');
    expect(terms).toContain('제10조에 따라 환불');
  });

  it('로그인 없이 열리고, 로그인·설정 화면에서 들어갈 수 있다', () => {
    expect(admin('components/Shell.tsx')).toContain("pathname === '/terms'");
    expect(admin('components/FacilityModeGuard.tsx')).toContain("'/terms'");
    const login = admin('app/login/page.tsx');
    expect(login).toContain('href="/terms"');
    expect(login).toContain('관리자 이용약관</a>에 동의하고');
    expect(login).toContain('<BusinessInfo');
    expect(admin('app/settings/page.tsx')).toContain('<Row href="/terms" title="관리자 이용약관"');
  });

  it('페이지 파일은 Next 가 허용하지 않는 이름을 내보내지 않는다', () => {
    const exported = [...terms.matchAll(/^export (?:const|function|default function) (\w+)/gm)].map((m) => m[1]);
    expect(exported.filter((name) => !['metadata', 'AdminTermsPage'].includes(name))).toEqual([]);
  });
});
