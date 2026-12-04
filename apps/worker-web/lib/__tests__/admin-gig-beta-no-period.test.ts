import { describe, expect, it } from 'vitest';
import { getGigBetaStatus } from '../../../admin-web/lib/billing-gates';

// 2026-12-04 결정: 단기·행사 무료 베타는 관리 대상 10명까지 기간 제한 없이 무료다.
// 11/05 의 '한 달 뒤 잠금'이 되살아나면(첫 잠금일이 12/05 였다) 이 시험이 먼저 알린다.
function fakeSb(facility: unknown, subscription: unknown, error: unknown = null) {
  const query = (result: unknown) => {
    const q: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'in', 'order', 'limit']) q[name] = () => q;
    q.maybeSingle = async () => result;
    return q;
  };
  return { from: (table: string) => query(table === 'facilities' ? { data: facility } : { data: subscription, error }) } as never;
}
const oldTrial = {
  plan_code: 'gigworker_trial', current_period_start: '2026-09-01', created_at: '2026-09-01T00:00:00Z',
  // 운영 DB 에 옛 기간 값이 남아 있어도(마이그레이션을 아직 안 올렸어도) 잠기지 않아야 한다
  service_plans: { features: { beta_days: 30, beta_lock_from: '2026-11-05' } },
};

describe('단기·행사 무료 베타 — 기간 잠금 없음', () => {
  it('시작한 지 한 달이 넘은 현장도 잠기지 않는다', async () => {
    expect(await getGigBetaStatus(fakeSb({ is_demo: false }, oldTrial), 'site'))
      .toEqual({ inBeta: true, locked: false, lockDate: null, lastDay: null, daysLeft: null });
  });

  it('시연 사업장과 다른 요금제는 베타로 치지 않는다', async () => {
    expect((await getGigBetaStatus(fakeSb({ is_demo: true }, oldTrial), 'demo')).inBeta).toBe(false);
    expect((await getGigBetaStatus(fakeSb({ is_demo: false }, { plan_code: 'clinic' }), 'clinic')).inBeta).toBe(false);
    expect((await getGigBetaStatus(fakeSb({ is_demo: false }, null), 'none')).inBeta).toBe(false);
  });

  it('구독을 읽지 못하면 조용히 넘어가지 않는다', async () => {
    await expect(getGigBetaStatus(fakeSb({ is_demo: false }, null, { message: 'boom' }), 'site')).rejects.toThrow('구독 정보를 확인하지 못했어요.');
  });
});
