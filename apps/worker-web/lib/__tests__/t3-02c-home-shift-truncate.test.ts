import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// T3-02c — 홈 '오늘 출퇴근' 카드의 긴 사업장 이름은 한 줄로 자른다(…). 두 줄이 되면 375×667 에서 첫 '공고 상세' 버튼이 시연 띠에 약 11px 가렸다.
// 홈(compact)만 바꾸고 /applications(비 compact)는 예전처럼 줄바꿈한다. 전체 이름은 title 로 남긴다.
const agenda = readFileSync(new URL('../../components/worker/WorkAgenda.tsx', import.meta.url), 'utf8');

describe('T3-02c 홈 오늘 출퇴근 카드 사업장 이름 한 줄 자르기', () => {
  it('compact 머리 줄: flex 부모 min-w-0, 이름 칸 min-w-0 truncate + title 전체 이름, 시간은 shrink-0', () => {
    const head = agenda.match(/<p className="flex min-w-0 items-baseline gap-1 text-sm font-bold leading-snug" data-shift-head="1">.*?<\/p>/)?.[0] ?? '';
    expect(head).not.toBe('');
    expect(head).toContain('<span className="min-w-0 truncate" title={shiftTarget.facility}>');
    expect(head).toContain('{shiftTarget.facility}</span>');
    expect(head).toContain('<span className="shrink-0 font-normal text-sub">{agendaTime(shiftTarget)}</span>');
    expect(head).not.toContain('break-words');
  });

  it('홈(compact)일 때만 자르고, 다른 화면은 예전 줄바꿈 머리를 그대로 쓴다', () => {
    expect(agenda).toMatch(/\{compact\s*\n\s*\? <p className="flex min-w-0 items-baseline[^\n]*\n\s*: <p className="break-words text-sm font-bold leading-snug">/);
    // 카드 컨테이너(role=group "오늘 출퇴근")는 하나뿐
    expect(agenda.match(/aria-label="오늘 출퇴근"/g)?.length).toBe(1);
  });
});
