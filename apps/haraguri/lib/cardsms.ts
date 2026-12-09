import type { Card } from './model';
import { categories } from './finance';
import { ParsedCardMessage, guessCategory as coreGuess, parseCardMessage as coreParse } from './cardsms.core';
export { describe, detectChannel, fingerprintOf } from './cardsms.core';
export type { ParsedCardMessage, Channel } from './cardsms.core';

export function guessCategory(merchant: string) {
  const label = coreGuess(merchant);
  return categories.includes(label) ? label : '기타';
}
export function parseCardMessage(raw: string, now = new Date()): ParsedCardMessage | null {
  const parsed = coreParse(raw, now);
  return parsed ? { ...parsed, category: guessCategory(parsed.merchant) } : null;
}

const NAMES_COMPANY = /카드|은행|뱅크|페이|국민|KB|신한|삼성|현대|롯데|우리|하나|농협|NH|BC|비씨|씨티|기업|IBK|새마을|MG|수협|토스|카카오|케이/i;
// Pick the family card the message belongs to: last four digits → issuer name → card type → the only card.
export function matchCard(parsed: ParsedCardMessage, cards: Card[]): string | null {
  if (parsed.channel === 'bank_transfer') return null;
  const text = (c: Card) => `${c.name} ${c.holder} ${c.benefit_note ?? ''}`;
  const typed = cards.filter(c => parsed.channel === 'unknown' || (c.card_type ?? 'credit') === (parsed.channel === 'debit' ? 'debit' : 'credit'));
  const pool = typed.length ? typed : cards;
  if (parsed.last4) { const hits = pool.filter(c => text(c).includes(parsed.last4!)); if (hits.length === 1) return hits[0].id; }
  if (parsed.issuer) { const hits = pool.filter(c => text(c).includes(parsed.issuer!)); if (hits.length === 1) return hits[0].id; }
  // The only card takes the payment unless the message names a different company: with just 신한 D+ registered, a 현대·농협
  // approval used to land on D+ and count toward its stamps (2026-12-09). A card whose name says no company still takes it.
  const only = pool.length === 1 ? pool[0] : null;
  return only && (!parsed.issuer || text(only).includes(parsed.issuer) || !NAMES_COMPANY.test(text(only))) ? only.id : null;
}
