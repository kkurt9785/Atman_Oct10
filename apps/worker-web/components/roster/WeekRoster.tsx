'use client';

import { ROSTER_SLOTS, SLOT_LABEL, cellKey, type RosterCells, type RosterDay, type RosterSlot } from '@/lib/roster';

// 이번 주 근무표 (7일 × D·E·N). 진한 칸 = 확정 근무, 연한 칸 = 지원 중, +숫자 = 그 시간대에 갈 수 있는 근무 수.
// 칸을 누르면 onSelect — 그 시간대의 근무 목록이 아래에 열린다.
// slotNames: 간호 근무표(D·E·N)가 낯선 직군(약국)은 칸 이름을 오전·오후·야간으로 바꿔 보여 준다.
export function WeekRoster({ week, cells, selected, onSelect, compact = false, slotNames }: {
  week: RosterDay[];
  cells: RosterCells;
  selected?: { date: string; slot: RosterSlot } | null;
  onSelect?: (date: string, slot: RosterSlot) => void;
  compact?: boolean;
  slotNames?: Record<RosterSlot, string>;
}) {
  // 390px 화면에서 (390 - 바깥 32 - 안쪽 12 - 이름 38) / 7 = 44px.
  // 390px보다 좁은 폰(375 등)은 칸이 42px로 줄었다 — 근무 찾기의 접는 칸이 바깥 여백을 8px씩 당겨 쓰고(shifts/page.tsx) 여기 안쪽은 4px로 줄인다 → (375 - 16 - 8 - 38) / 7 ≈ 44.7px.
  // 칸 사이 여백도 버튼 안에 두어 누르는 영역이 끊기지 않게 한다.
  const cellHeight = compact ? 'min-h-9' : 'min-h-11';
  return (
    <div className={`rounded-2xl bg-bg px-1.5 py-3 ${compact ? '' : 'max-[389px]:px-1'}`}>
      <div className="grid" style={{ gridTemplateColumns: `${compact ? 30 : 38}px repeat(7, minmax(0, 1fr))` }}>
        <span />
        {week.map((day) => (
          <span key={day.date} className={`text-center text-[12px] font-bold leading-tight ${day.isToday ? 'text-primary' : day.isWeekend ? 'font-extrabold text-sub' : 'text-sub'}`}>
            {day.weekday}
            {!compact && <b className={`mt-0.5 text-[13px] ${day.isToday ? 'mx-auto flex aspect-square w-[1.5em] min-w-6 items-center justify-center rounded-full bg-primary text-white' : 'block text-ink'}`}>{day.dayNumber}</b>}
          </span>
        ))}
        {ROSTER_SLOTS.map((slot) => (
          <RosterRow key={slot} slot={slot} week={week} cells={cells} selected={selected} onSelect={onSelect} compact={compact} cellHeight={cellHeight} slotName={slotNames?.[slot]} />
        ))}
      </div>
    </div>
  );
}

function RosterRow({ slot, week, cells, selected, onSelect, compact, cellHeight, slotName }: {
  slot: RosterSlot; week: RosterDay[]; cells: RosterCells;
  selected?: { date: string; slot: RosterSlot } | null; onSelect?: (date: string, slot: RosterSlot) => void; compact: boolean; cellHeight: string; slotName?: string;
}) {
  return (
    <>
      <span className="text-[12px] font-extrabold leading-tight text-sub">
        {slotName ?? slot}
        {!compact && !slotName && <span className="block font-medium text-sub [overflow-wrap:anywhere]">{SLOT_LABEL[slot]}</span>}
      </span>
      {week.map((day) => {
        const cell = cells[cellKey(day.date, slot)];
        const confirmed = cell?.state === 'confirmed';
        const applied = cell?.state === 'applied';
        const count = cell?.count ?? 0;
        const selectable = count > 0 && !!onSelect;
        const isSelected = selectable && selected?.date === day.date && selected?.slot === slot;
        // v2.2 두 앱 공통 표(Q10): 확정 = 초록, 지원함(사업장 확인 중) = 호박
        const tone = confirmed
          ? 'bg-success-light text-success'
          : applied
            ? 'bg-warning-light text-warning'
            : isSelected
              ? 'bg-ink text-white shadow-btn'
              : count > 0
                ? 'bg-white text-primary'
                : 'bg-white text-line';
        // 확정 칸은 ●만(그 시간엔 더 갈 수 없다). 지원 중이어도 같은 시간대에 갈 수 있는 근무 수는 숨기지 않는다.
        const label = confirmed ? '●' : applied ? (count > 0 ? `○+${count}` : '○') : count > 0 ? `+${count}` : '·';
        const aria = `${day.weekday} ${slotName ?? slot} ${confirmed ? '채용 확정' : applied ? `사업장 확인 중${count > 0 ? ` · 갈 수 있는 근무 ${count}건` : ''}` : count > 0 ? `근무 ${count}건` : '근무 없음'}`;
        const tile = (
          <span aria-hidden="true" className={`flex min-w-0 flex-1 items-center justify-center rounded-[10px] ${applied && count > 0 ? 'text-[12px] tracking-tight' : 'text-[12px]'} font-extrabold ${tone} ${(confirmed || applied) && isSelected ? 'ring-2 ring-ink ring-offset-2 ring-offset-bg' : ''} ${day.isToday && !isSelected && !confirmed ? 'ring-1 ring-primary/30' : ''}`}>
            {label}
          </span>
        );
        const className = `flex min-w-0 p-0.5 ${cellHeight}`;
        if (!selectable) {
          return (
            <span key={day.date} className={className}>
              <span className="sr-only">{aria}</span>
              {tile}
            </span>
          );
        }
        return (
          <button key={day.date} type="button" aria-label={aria} aria-pressed={isSelected}
            onClick={() => onSelect(day.date, slot)} className={className}>
            {tile}
          </button>
        );
      })}
    </>
  );
}
