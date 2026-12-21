import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readAdmin = (rel: string) =>
  readFileSync(new URL('../../../admin-web/' + rel, import.meta.url), 'utf8');

describe('A2-04: 급여 월 이동 탭 유지 및 관리자 주요 터치 영역 44px 보정', () => {
  it('급여 월 이동 이전·다음 달 링크는 현재 tab 파라미터를 유지하고 44px(h-11 w-11) 터치 영역을 쓴다', () => {
    const payroll = readAdmin('app/payroll/page.tsx');
    expect(payroll).toContain('href={`/payroll?month=${moveMonth(selectedMonth,-1)}&tab=${tab}`}');
    expect(payroll).toContain('href={`/payroll?month=${moveMonth(selectedMonth,1)}&tab=${tab}`}');
    expect(payroll).not.toContain('flex h-8 w-8 items-center justify-center rounded-lg text-lg');
    expect(payroll.match(/flex h-11 w-11 items-center justify-center/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('근태 내역 월 이동 화살표·필터 칩, 지원자 필터 칩, ManageBackLink, 공고 취소 버튼 모두 44px 터치 영역을 충족한다', () => {
    const history = readAdmin('app/attendance-history/page.tsx');
    expect(history).toContain('aria-label="이전 달" className="flex h-11 w-11 items-center justify-center');
    expect(history).toContain('aria-label="다음 달" className="flex h-11 w-11 items-center justify-center');
    expect(history).toContain('inline-flex min-h-11 shrink-0 items-center rounded-full');
    expect(history).not.toContain('flex h-9 w-9');

    expect(readAdmin('app/applications/page.tsx')).toContain('inline-flex min-h-11 shrink-0 items-center rounded-full');
    expect(readAdmin('components/ManageBackLink.tsx')).toContain('inline-flex min-h-11 items-center');

    const cancel = readAdmin('app/shifts/CancelButton.tsx');
    expect(cancel.match(/inline-flex min-h-11 items-center/g)).toHaveLength(3);
  });
});
