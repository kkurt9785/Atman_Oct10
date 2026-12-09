'use client';
import { useEffect, useState } from 'react';
import { Card, Expense, today } from '../lib/model';
import { addMonths, benefitBoard, nowHint, planTier, tierLabel, type Board } from '../lib/benefits.core';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const man = (n: number) => (Math.abs(n) >= 10000 ? `${Math.floor(n / 1000) / 10}만` : won(n)); // 314,000 → 31.4만

// One board per card that has a benefit plan. The discount caps fill by count, so the board shows stamps ("3번 남음") rather
// than won, plus one line on what the card pays for right now. Everything is an estimate from the payments the app collected.
export function BenefitBoards({ cards, expenses, month }: { cards: Card[]; expenses: Expense[]; month: string }) {
  const [now, setNow] = useState<Date | null>(null); // set after mount: the server render has no clock of the family's phone
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);
  const planned = cards.filter(c => c.benefit_plan);
  if (!planned.length) return null;
  const current = month === today().slice(0, 7);
  return <>{planned.map(card => {
    const board = benefitBoard(card, expenses, month, today());
    return board && <BoardView key={card.id} card={card} board={board} now={current ? now : null}/>;
  })}</>;
}

function BoardView({ card, board, now }: { card: Card; board: Board; now: Date | null }) {
  const { plan, month } = board;
  const hint = now ? nowHint(board, now) : null;
  const next = plan.thresholds.find(t => board.amount < t);
  const nextTier = planTier(plan, board.amount, addMonths(month, 1), card.plan_start_month);
  const m = Number(month.slice(5));
  return <section className="panel benefit-board" aria-label={`${plan.short} 도장판`}>
    <div className="benefit-head"><h2>{plan.short} 도장판</h2><small className="muted">{m}월 · {tierLabel(plan, board.tier)}{board.newCard ? ' (새 카드 기간)' : ''}</small></div>
    {hint && <p className="benefit-now" role="status">{hint}</p>}
    {board.tier ? <ul className="benefit-groups">
      {board.groups.map(g => <li key={g.id} className={g.full ? 'full' : ''}>
        <div className="benefit-row">
          <span className="benefit-label">{g.label}</span>
          {g.unit && <span className="stamps" aria-hidden="true">{Array.from({ length: g.stamps }, (_, i) => <i key={i} className={i < g.stamps - g.left ? 'on' : ''}/>)}</span>}
          {/* Autopay needs no action, so it reads as money received rather than stamps to chase. */}
          <b>{!g.unit ? `${won(g.used)} 받음 · 한도 ${won(g.cap)}` : g.full ? '다 찼어요 → 다른 카드로' : `${g.left}번 남음`}</b>
        </div>
        <small className="muted">{g.hint}</small>
      </li>)}
      <li>
        <div className="benefit-row"><span className="benefit-label">{plan.cashback.label}</span><b>{board.cashback.done ? `✓ ${board.cashback.date!.slice(5).replace('-', '/')} ${board.cashback.title}` : '아직 안 씀'}</b></div>
        <small className="muted">{plan.cashback.hint}</small>
      </li>
    </ul> : <p className="benefit-none">지난달 인정 실적이 {man(board.previousAmount)}이라 이번 달은 할인이 없어요. 이번 달 {man(plan.thresholds[0])}을 채우면 다음 달부터 다시 받아요.</p>}
    <p className="benefit-perf">{m}월 실적 {man(board.amount)}{next ? ` · ${man(next)}까지 ${man(next - board.amount)} 남음` : ''} → {m === 12 ? 1 : m + 1}월 {tierLabel(plan, nextTier)}</p>
    <small className="muted">하라구리에 들어온 ‘{card.name}’ 결제로 센 추정이에요. 가족 결제가 빠졌으면 카드사 앱의 ‘이번달 혜택’이 정답이에요.</small>
  </section>;
}
