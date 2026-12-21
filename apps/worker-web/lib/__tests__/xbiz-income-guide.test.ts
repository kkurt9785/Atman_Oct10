import { describe, expect, it } from 'vitest';
import { incomeGuide, businessDeduction, dailyWageDeduction } from '../../../../packages/gig-pay/income-guide';
import { withholding } from '../../../admin-web/lib/withholding';

// [날짜별 지급액, 계약, 시간·장소 사업장, 판정, 일용(소득세+지방세, 고용보험, 실수령), 3.3%(공제, 실수령)]
const cases: [number[], 'employee' | 'freelance', boolean, string, [number, number, number], [number, number]][] = [
  [[82560], 'employee', true, 'daily_wage', [0, 743, 81817], [2710, 79850]],
  [[100000], 'freelance', true, 'check_needed', [0, 900, 99100], [3300, 96700]],
  [[150000], 'employee', true, 'daily_wage', [0, 1350, 148650], [4950, 145050]],
  [[160000], 'employee', true, 'daily_wage', [0, 1440, 158560], [5280, 154720]],
  [[187000], 'employee', true, 'daily_wage', [0, 1683, 185317], [6170, 180830]],
  [[200000], 'freelance', true, 'check_needed', [1480, 1800, 196720], [6600, 193400]],
  [[250000], 'employee', true, 'daily_wage', [2970, 2250, 244780], [8250, 241750]],
  [[300000], 'freelance', false, 'business', [4450, 2700, 292850], [9900, 290100]],
  [[200000, 200000, 200000], 'employee', true, 'daily_wage', [4450, 5400, 590150], [19800, 580200]],
  [[82560, 82560, 82560, 82560, 82560], 'freelance', true, 'check_needed', [0, 3715, 409085], [13610, 399190]],
  [[1000000], 'freelance', true, 'check_needed', [25240, 9000, 965760], [33000, 967000]],
];

describe('3.3%·일용근로 자동 안내 (소득세법 제47조·제59조·제129조·제86조, 고용보험료징수법 제13조)', () => {
  it.each(cases)('%j %s', (pays, contract, sets, kind, daily, business) => {
    const guide = incomeGuide({ dailyPays: pays, contract, facilitySetsTimeAndPlace: sets, monthWorkDays: pays.length, monthWorkHours: pays.length * 8, continuousDays: 1 });
    expect(guide.kind).toBe(kind);
    expect([guide.dailyWage.incomeTax + guide.dailyWage.localTax, guide.dailyWage.employmentInsurance, guide.dailyWage.net]).toEqual(daily);
    expect([guide.business.total, guide.business.net]).toEqual(business);
  });
  it('3.3% 값은 지금 관리자 앱 계산(withholding.ts)과 같다', () => {
    for (const amount of [1, 9999, 82560, 100000, 187000, 1234567]) expect(businessDeduction([amount]).total).toBe(withholding(amount).total);
  });
  it('일용근로 소득세가 1천원 미만이면 떼지 않는다(소액부징수)', () => {
    expect(dailyWageDeduction([187000]).incomeTax).toBe(0);
    expect(dailyWageDeduction([190000]).incomeTax).toBe(1080);
  });
  it('반려1 반례: 계속 30일째는 가입 안내 없음, 31일째부터 안내(30일 초과)', () => {
    const at = (days: number) => incomeGuide({ dailyPays: Array(8).fill(82560), contract: 'employee', facilitySetsTimeAndPlace: true, monthWorkDays: 8, monthWorkHours: 64, continuousDays: days });
    expect([at(29).pension, at(29).health]).toEqual(['not_applicable', 'not_applicable']);
    expect([at(30).pension, at(30).health]).toEqual(['not_applicable', 'not_applicable']);
    expect(at(30).lines.some(l => l.includes('가입'))).toBe(false);
    expect([at(31).pension, at(31).health]).toEqual(['enroll', 'enroll_check']);
    expect(at(31).lines.some(l => l.includes('30일 넘게'))).toBe(true);
    expect(at(31).lines.some(l => l.includes('한 달 넘게'))).toBe(false);
  });
  it('반려2 반례: 프리랜서·시간·장소 자율(business)이면 일용근로자 가입 안내를 하지 않는다', () => {
    const g = incomeGuide({ dailyPays: Array(8).fill(82560), contract: 'freelance', facilitySetsTimeAndPlace: false, monthWorkDays: 8, monthWorkHours: 64, continuousDays: 35 });
    expect(g.kind).toBe('business');
    expect([g.pension, g.health]).toEqual(['not_applicable', 'not_applicable']);
    expect(g.lines.some(l => l.includes('국민연금') || l.includes('건강보험'))).toBe(false);
    // 판정이 애매한 check_needed 는 조건부 문구로만 안내한다(단정하지 않음)
    const c = incomeGuide({ dailyPays: Array(8).fill(82560), contract: 'freelance', facilitySetsTimeAndPlace: true, monthWorkDays: 8, monthWorkHours: 64, continuousDays: 35 });
    expect(c.kind).toBe('check_needed');
    expect(c.lines.filter(l => l.includes('국민연금') || l.includes('건강보험')).every(l => l.startsWith('근로자로 본다면'))).toBe(true);
    // employee 는 그대로 단정 안내
    const e = incomeGuide({ dailyPays: Array(8).fill(82560), contract: 'employee', facilitySetsTimeAndPlace: true, monthWorkDays: 8, monthWorkHours: 64, continuousDays: 35 });
    expect(e.lines.some(l => l.startsWith('같은 곳에서 30일 넘게'))).toBe(true);
  });
  it('한 달 넘게 월 8일 이상이면 국민연금 가입 대상, 1개월 미만이면 건강보험 제외', () => {
    const long = incomeGuide({ dailyPays: Array(8).fill(82560), contract: 'employee', facilitySetsTimeAndPlace: true, monthWorkDays: 8, monthWorkHours: 64, continuousDays: 35 });
    expect([long.pension, long.health]).toEqual(['enroll', 'enroll_check']);
    const short = incomeGuide({ dailyPays: Array(8).fill(82560), contract: 'employee', facilitySetsTimeAndPlace: true, monthWorkDays: 8, monthWorkHours: 64, continuousDays: 20 });
    expect([short.pension, short.health]).toEqual(['not_applicable', 'not_applicable']);
  });
  it('보류고침 XBIZ-B-05: 판정 한 줄(headline)이 근로 구분·실수령·3.3% 차액을 105자 이내로 함께 표시한다', () => {
    const check = incomeGuide({ dailyPays: [100000], contract: 'freelance', facilitySetsTimeAndPlace: true, monthWorkDays: 1, monthWorkHours: 8, continuousDays: 1 });
    expect(check.headline).toBe('근로자로 볼 수 있어요 · 일용근로로 99,100원 (3.3%면 2,400원 덜 받아요)');
    expect([...check.headline].length).toBeLessThanOrEqual(105);
    // 100만원은 일용 실수령이 더 적으므로 '덜 받아요' 문구를 넣지 않는다
    const high = incomeGuide({ dailyPays: [1000000], contract: 'freelance', facilitySetsTimeAndPlace: true, monthWorkDays: 1, monthWorkHours: 8, continuousDays: 1 });
    expect(high.headline).toBe('근로자로 볼 수 있어요 · 일용근로로 965,760원');
    expect(high.headline).not.toContain('덜 받아요');
    const daily = incomeGuide({ dailyPays: [82560], contract: 'employee', facilitySetsTimeAndPlace: true, monthWorkDays: 1, monthWorkHours: 8, continuousDays: 1 });
    expect(daily.headline).toBe('일용근로 · 743원 떼고 81,817원 보내요');
    const biz = incomeGuide({ dailyPays: [300000], contract: 'freelance', facilitySetsTimeAndPlace: false, monthWorkDays: 1, monthWorkHours: 8, continuousDays: 1 });
    expect(biz.headline).toBe('프리랜서 3.3% · 9,900원 떼고 290,100원 보내요');
  });
});
