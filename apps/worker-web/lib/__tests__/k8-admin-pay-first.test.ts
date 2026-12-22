// 깎기 8 ①②(2026-12-22): 급여 첫 줄은 '검토할 급여'가 크게, 금액 칸은 쉼표·원 표시(보내는 값은 숫자만)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// 관리자 앱 부품은 관리자 앱에 설치된 React 로 그린다(두 앱의 React 가 다르다 — worker-journey-demo 와 같은 방식)
const require = createRequire(import.meta.url);
const React = require('../../../admin-web/node_modules/react');
const { renderToStaticMarkup } = require('../../../admin-web/node_modules/react-dom/server');
beforeAll(() => vi.stubGlobal('React', React));
afterAll(() => vi.unstubAllGlobals());
vi.mock('next/link', () => ({ default: 'a' }));
const { WonInput } = await import('../../../admin-web/components/WonInput');
const { PayrollSummaryCards } = await import('../../../admin-web/app/payroll/PayrollSummaryCards');
const read = (path: string) => readFileSync(new URL(`../../../admin-web/${path}`, import.meta.url), 'utf8');
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('② 금액 칸', () => {
  it('보이는 칸은 쉼표·원, 폼에는 숫자만 보낸다', () => {
    const html = renderToStaticMarkup(React.createElement(WonInput, { name: 'pay_rate', defaultValue: 2500000, min: 1, required: true, className: 'mt-1 h-11 w-full' }));
    expect(html).toContain('value="2,500,000"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toMatch(/<input type="hidden" name="pay_rate" value="2500000"\/>/);
    expect(html).toContain('>원</span>');
    // 보이는 칸에는 이름이 없다 — 쉼표 섞인 글자가 서버로 가지 않는다
    expect(html.match(/name="/g)).toHaveLength(1);
    // 바깥 여백은 감싼 칸으로 옮긴다
    expect(html).toMatch(/<span class="relative block mt-1">/);
  });
  it('빈 값이면 숨은 칸도 비어 있다(선택 입력은 예전처럼 비워 보낸다)', () => {
    const html = renderToStaticMarkup(React.createElement(WonInput, { name: 'pay_rate', className: 'h-12' }));
    expect(html).toMatch(/<input type="hidden" name="pay_rate" value=""\/>/);
    expect(html).toContain('value=""');
  });
  it('직원 급여 기준·직원 등록·최종 세전액 칸이 모두 WonInput 을 쓴다', () => {
    expect(read('app/staff/page.tsx')).toContain('<WonInput name="pay_rate" min={1} required');
    expect(read('app/staff/StaffRegistrationForm.tsx')).toContain('<WonInput name="pay_rate" min={0}');
    const form = read('app/payroll/PayrollActionForm.tsx');
    expect(form.match(/<WonInput name="final_gross_amount"/g)).toHaveLength(2);
    expect(form).not.toContain('name="final_gross_amount" type="number"');
  });
});

describe('① 급여 첫 줄', () => {
  const base = { pending: 0, unsettledCount: 1, previewCount: 4, previewAmount: 12053400, attendanceCheckCount: 0, completed: 0 };
  it('검토할 직원이 있으면 그 금액이 맨 위에 크게, 지급 예정은 그 아래 작게', () => {
    const html = renderToStaticMarkup(React.createElement(PayrollSummaryCards, { ...base, collecting: false, reviewHref: '/payroll?month=2026-11&tab=staff#pay-review' }));
    const text = plain(html);
    expect(text).toContain('검토할 급여 · 4명');
    expect(text.indexOf('12,053,400원')).toBeLessThan(text.indexOf('지급 예정'));
    expect(html).toMatch(/text-display font-extrabold[^"]*">12,053,400원/);
    expect(html).toContain('href="/payroll?month=2026-11&amp;tab=staff#pay-review"');
    expect(text).toContain('검토 시작');
    expect(text).toContain('금액 미정 1명 제외');
    expect(text).not.toContain('별도');
  });
  it('이번 달(집계 중)은 이번 달 예상으로 부르고, 승인 권한이 없으면 검토 버튼이 없다', () => {
    const text = plain(renderToStaticMarkup(React.createElement(PayrollSummaryCards, { ...base, collecting: true, reviewHref: null })));
    expect(text).toContain('이번 달 예상 · 4명');
    expect(text).not.toContain('검토 시작');
  });
  it('검토할 직원이 없으면 예전 두 칸(지급 예정·지급 완료) 그대로', () => {
    const text = plain(renderToStaticMarkup(React.createElement(PayrollSummaryCards, { ...base, previewCount: 0, previewAmount: 0, unsettledCount: 0, pending: 300000, completed: 100000, collecting: false, reviewHref: null })));
    expect(text).toContain('지급 예정 300,000원');
    expect(text).toContain('지급 완료 100,000원');
    expect(text).not.toContain('검토할 급여');
  });
  it('검토 시작은 승인 버튼이 보이는 첫 직원 카드로 간다(승인 버튼 조건과 같음)', () => {
    const page = read('app/payroll/page.tsx');
    expect(page).toContain("const firstReviewRow=canManage&&selectedMonth<currentMonth?staffRows.find(r=>r.canApprove&&r.status==='draft'):undefined;");
    expect(page).toContain("id={row===firstReviewRow?'pay-review':undefined}");
    expect(page).toContain("canManage&&row.canApprove&&row.status==='draft'&&selectedMonth<currentMonth&&");
  });
});
