import { describe, expect, it } from 'vitest';
import { normalizeWorkerNote, WORKER_NOTE_HINT, WORKER_NOTE_MAX } from '../../../admin-web/lib/worker-note-text';

// 2026-12-22 고리 2차 ② 함께한 근무자 메모 — DB 규칙(앞뒤 공백 뗀 뒤 1~200자)과 같게 다듬는다
describe('함께한 근무자 메모 글자 규칙', () => {
  it('앞뒤 공백을 떼고 줄바꿈·연속 공백은 한 칸으로', () => {
    expect(normalizeWorkerNote('  3병동 경험\n\n야간   선호  ')).toBe('3병동 경험 야간 선호');
  });
  it('빈 칸·공백만이면 빈 문자열(= 메모 지우기)', () => {
    expect(normalizeWorkerNote('   \n ')).toBe('');
  });
  it('200자에서 자른다', () => {
    expect(WORKER_NOTE_MAX).toBe(200);
    expect(normalizeWorkerNote('가'.repeat(250))).toHaveLength(200);
  });
  it('안내는 업무 사실만·근무자에게 안 보임을 함께 말한다', () => {
    expect(WORKER_NOTE_HINT).toContain('업무 사실만');
    expect(WORKER_NOTE_HINT).toContain('근무자에게는 보이지 않아요');
    expect(WORKER_NOTE_HINT).not.toMatch(/매칭|추천/);
  });
});
