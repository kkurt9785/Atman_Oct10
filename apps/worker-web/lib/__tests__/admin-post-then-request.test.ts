import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const form = read('admin-web/app/shifts/new/NewShiftForm.tsx');
const action = read('admin-web/lib/actions/shifts.ts');
const vacancy = read('admin-web/app/vacancy/page.tsx');

// 바닥: 근무 날짜 1 · 공고 올리기 1 · 누구에게 요청할지 정함 1 (scripts/review/floor-admin.json T4).
// 2026-12-09 6 → 4: 홈 ＋ 근무자 모집 1 · 날짜 1 · 공고 올리기 1 · N명에게 요청 보내기 1
describe('공고 — 지난 조건으로 미리 채우고, 올리면 바로 사람에게 요청', () => {
  it('폼은 지난 공고 조건으로 처음부터 채워지고, 처음부터 새로 쓸 수 있다', () => {
    expect(form).toContain("useEffect(()=>{if(recentShift&&!new URLSearchParams(window.location.search).get('workerId'))applyRecentShift();},[copiedShift]);");
    expect(form).toContain('지난 공고 조건으로 채웠어요');
    expect(form).toContain('onClick={startBlank}');
    expect(form).not.toContain("'최근 공고 조건 불러오기'");
    // 날짜는 채우지 않는다 — 새로 고르는 칸
    expect(form).not.toMatch(/setShiftDate\(recentShift/);
  });

  it('직군이 같으면 불러오는 중 표시를 남기지 않는다(다음 직군 변경 때 기본값이 빠지지 않게)', () => {
    expect(form).toContain('if(recentShift.required_role!==role&&roles.some(item=>item.value===recentShift.required_role)){loadingRecent.current=true;setRole(recentShift.required_role);}');
  });

  it('공개 공고는 올린 뒤 그 근무의 요청 화면으로, 반복근무 요청은 목록으로', () => {
    expect(action).toContain("redirect(invitedWorker ? '/shifts' : `/vacancy?shift=${shiftId}&posted=1`);");
    expect(vacancy).toContain('공고를 올렸어요. 근처 근무자에게 알림이 갔어요.');
    expect(vacancy).toContain('{params.posted ? <ManageBackLink href="/shifts" label="공고 목록" />');
  });
});
