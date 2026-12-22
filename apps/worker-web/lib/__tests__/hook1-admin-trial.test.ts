import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { trialNotice } from '../../../admin-web/lib/trial-notice';

describe('고리 1차 ③ 사업장 홈 체험 끝 안내', () => {
  const row = (trial_ends_at: string | null, extra: Record<string, unknown> = {}) => ({ status: 'active', trial_ends_at, trial_converted_at: null, ...extra });
  it('끝 7일 전부터 보인다 · 남은 날은 /membership 과 같은 셈(오늘 포함)', () => {
    expect(trialNotice(row('2026-12-29'), '2026-12-22')).toBeNull(); // 8일 남음
    expect(trialNotice(row('2026-12-28'), '2026-12-22')).toMatchObject({ daysLeft: 7, headline: '무료 체험이 7일 남았어요', endLabel: '12월 28일' });
    expect(trialNotice(row('2026-12-23'), '2026-12-22')).toMatchObject({ daysLeft: 2, headline: '무료 체험이 2일 남았어요' });
    expect(trialNotice(row('2026-12-22'), '2026-12-22')).toMatchObject({ daysLeft: 1, headline: '무료 체험이 오늘까지예요' });
    expect(trialNotice(row('2026-12-21'), '2026-12-22')).toBeNull(); // 끝남(체험 종료 화면이 따로 있다)
  });
  it('유료 전환·체험 아님·해지·이상한 값이면 보이지 않는다', () => {
    expect(trialNotice(row('2026-12-25', { trial_converted_at: '2026-12-20T00:00:00Z' }), '2026-12-22')).toBeNull();
    expect(trialNotice(row(null), '2026-12-22')).toBeNull();
    expect(trialNotice(row('2026-12-25', { status: 'cancelled' }), '2026-12-22')).toBeNull();
    expect(trialNotice(row('12/25'), '2026-12-22')).toBeNull();
    expect(trialNotice(null, '2026-12-22')).toBeNull();
  });
  it('월이 바뀌어도 날 수가 맞다', () => {
    expect(trialNotice(row('2027-01-02'), '2026-12-28')).toMatchObject({ daysLeft: 6, endLabel: '1월 2일' });
  });
  it('압박 문구를 쓰지 않는다', () => {
    const t = trialNotice(row('2026-12-23'), '2026-12-22')!;
    expect(t.headline).not.toMatch(/마감|서두|놓치|할인|지금 바로|곧 사라/);
  });
});

describe('고리 1차 소스 확인(화면 컴포넌트는 node 시험 밖이라 글자로 확인)', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
  it('사업장 홈: 체험 조회는 다른 조회와 같은 Promise.all 안에서 한다(따로 await 하지 않는다)', () => {
    const page = read('../../../admin-web/app/page.tsx');
    const all = page.slice(page.indexOf('await Promise.all(['), page.indexOf(']);', page.indexOf('await Promise.all([')));
    expect(all).toContain('getTrialNotice(');
    expect(page).not.toMatch(/await getTrialNotice\(/);
  });
  it('알림함: 갈래가 비었는데 이전 알림이 남았으면 단정하지 않고 더 보기로 이어 준다 · 빈 문구에 대타 포함', () => {
    const list = read('../../components/notifications/NoticeList.tsx');
    expect(list).toContain("아래 '이전 알림 더 보기'로 더 찾아볼 수 있어요.");
    expect(list).toContain('새 공고나 대타 요청 알림이 아직 없어요.');
  });
  it('달력 버튼: 누르기 전부터 고쳐 달라는 안내가 보인다', () => {
    const button = read('../../components/shifts/ShiftCalendarButton.tsx');
    expect(button).toMatch(/<p className="[^"]*">근무가 바뀌거나 취소되면 달력도 고쳐 주세요\.<\/p>/);
  });
});
