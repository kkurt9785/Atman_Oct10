import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 깎기11 ⑦ (사용자 12/23 승인): 초대를 아직 수락하지 않은 직원(worker_id 없음)은 미출근 경고에서 뺀다.
const src = readFileSync(resolve(__dirname, '../../../admin-web/lib/db/operations.ts'), 'utf8');

describe('K11-07 초대 수락 전 직원은 미출근 경고 제외', () => {
  it('facility_staff 조회에 worker_id 를 읽는다', () => {
    expect(src).toContain("contract_start,contract_end,status,worker_id')");
  });
  it('worker_id 없는 직원은 경고 계산 전에 건너뛴다', () => {
    const i = src.indexOf('if (!person.worker_id) continue;');
    const j = src.indexOf("kind: 'no_show', replacementEligible: false, shiftDate: today");
    expect(i).toBeGreaterThan(0);
    expect(j).toBeGreaterThan(i);
  });
});
