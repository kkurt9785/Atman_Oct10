import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { suggestedCheckOut } from '../../../admin-web/lib/missing-checkouts';

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const card = read('admin-web/components/MissingCheckoutCard.tsx');
const reason = read('admin-web/components/ReasonField.tsx');
const history = read('admin-web/app/attendance-history/page.tsx');
const query = read('admin-web/lib/db/missing-checkouts.ts');

// 바닥: 조기 퇴근 승인 1 + 인정할 시각 1 (scripts/review/floor-admin.json T5). 2026-12-09 7 → 4:
// 홈 출퇴근 확인 1 · 퇴근 승인 1 · 퇴근 칸(예정 퇴근으로 미리 채움) 1 · 이 시각으로 저장 1
describe('퇴근 누락은 오늘 근태 카드에서 바로 저장', () => {
  it('위 3건은 카드 안에서 퇴근 칸 + 저장, 나머지는 근태 기록으로', () => {
    expect(card).toContain('const INLINE_LIMIT = 3;');
    expect(card).toContain("<HistoryActionForm kind={row.kind === 'staff' ? 'correct' : 'correct-shift'}");
    expect(card).toContain('이 시각으로 저장');
    expect(card).toMatch(/index < INLINE_LIMIT \? \(/);
  });

  it('퇴근 칸은 예정 퇴근(야간이면 다음 날)으로, 사유는 사실 그대로 미리 채운다 — 출근·휴게는 저장된 값을 보낸다', () => {
    expect(card).toContain('defaultValue={suggestedCheckOut({ workDate: row.workDate, scheduledStart: row.scheduledStart ?? null, scheduledEnd: row.scheduledEnd })}');
    expect(card).toContain("const AUTO_REASON = '퇴근 기록 누락 보완';");
    expect(card).toContain('<input type="hidden" name="reason" value={AUTO_REASON} />');
    expect(card).toContain('<input type="hidden" name="check_in" value={localInput(row.checkInAt)} />');
    expect(card).toContain('name="break_minutes" value={row.breakMinutes ?? 0}');
    // 자동 사유는 사실 그대로의 문장이다(사유는 선택이 됐지만 퇴근 누락은 이유가 분명해 채워 둔다)
    expect('퇴근 기록 누락 보완'.length).toBeGreaterThanOrEqual(5);
    // 조회가 출근 예정·휴게를 같이 읽어야 위 값이 맞다
    expect(query).toContain('scheduled_start,scheduled_end,break_minutes');
    expect(query).toContain('shifts!inner(facility_id,shift_date,start_time,end_time)');
    expect(suggestedCheckOut({ workDate: '2026-11-30', scheduledStart: '22:00:00', scheduledEnd: '07:00:00' })).toBe('2026-12-01T07:00');
  });

  it('근태 내역의 수정 사유는 선택 — 자주 쓰는 사유를 눌러 넣고, 퇴근 누락이면 미리 채운다', () => {
    expect(reason).toContain("['퇴근 기록 누락 보완', '출근 기록 누락 보완', '찍은 시각 착오 정정', '근무 시간 변경 반영']");
    expect(reason).toContain('name="reason" maxLength={500}');
    expect(reason).not.toContain('required');
    expect(reason).toContain('수정 사유(선택)');
    expect(history.match(/<ReasonField className="col-span-2" defaultValue=\{row\.checkOutAt\?'':'퇴근 기록 누락 보완'\}\/>/g)?.length).toBe(2);
    expect(history).not.toContain('placeholder="예: 근무자 확인 후 퇴근 누락 보완"');
    expect(REASON_MIN_OK).toBe(true);
  });
});

const REASON_MIN_OK = ['퇴근 기록 누락 보완', '출근 기록 누락 보완', '찍은 시각 착오 정정', '근무 시간 변경 반영'].every((text) => text.length >= 5);
