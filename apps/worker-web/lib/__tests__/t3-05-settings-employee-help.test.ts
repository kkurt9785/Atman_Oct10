import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const form = readFileSync(new URL('../../../admin-web/app/settings/FacilityProfileForm.tsx', import.meta.url), 'utf8');

describe('T3-05 관리자 설정 상시 근로자 수 법령 산정 안내 접힘', () => {
  it('필수 입력 속성과 핵심 가산 안내는 유지하고 4줄 법령 산정식은 ? details 안에 접어 둔다', () => {
    const helpMatch = form.match(/<p id="employee_count_help"[^>]*>([\s\S]*?)<\/p>/);
    expect(helpMatch).not.toBeNull();
    expect(helpMatch![1]).toContain('입력 전에는 5인 이상으로 보고 가산해요.');
    expect(helpMatch![1]).not.toContain('시행령 제7조의2');

    const detailsMatch = form.match(/<details\b([^>]*)>([\s\S]*?시행령 제7조의2[\s\S]*?)<\/details>/);
    expect(detailsMatch).not.toBeNull();
    expect(detailsMatch![1]).not.toMatch(/\bopen\b/);
    expect(detailsMatch![2]).toContain('<summary');
    expect(detailsMatch![2]).toContain('? 상시 근로자 수 산정 기준 보기');
    expect(detailsMatch![2]).toContain('min-h-11');
    expect(detailsMatch![2]).toContain('hidden pb-2 text-tertiary group-open:block');
    expect(form).not.toContain('하세요.');
    expect(form).not.toContain('매칭');
  });
});
