// Card benefit stamp boards. Pure, no imports: the same file is copied to supabase/functions/_shared/benefits.core.ts for the
// ingest function (the "stamps are full" alert) and the push function (the 25th reminder); a test asserts both copies are identical.
// One plan today: 신한카드 Discount Plan+. Terms were read on 2026-12-09 from a comparison site (ajd.co.kr/card/detail/875), not
// from Shinhan's own product sheet, and the family checks them against the card app's '카드 상세정보'.
// Every discount is capped per transaction, so a month's benefit fills by COUNT rather than by amount: on the 40~80만 tier five
// lunches of 1만 원 use up the Time Plan and three 5만 원 shops the Daily Plan. The board shows those counts as stamps.

export type PlanId = 'shinhan-dplus';
export type GroupId = 'time' | 'daily' | 'monthly';
export type BenefitTx = {
  id: string; date: string; amount: number; title: string; category: string; card_id?: string | null; kind?: string | null;
  raw_text?: string | null; created_at?: string | null; source?: string | null; canceled_by?: string | null;
  qualifying_amount?: number | null; performance_month?: string | null;
};
export type PlanCard = {
  id: string; benefit_plan?: string | null; plan_start_month?: string | null; excluded_categories?: string[] | null;
  perf_override_month?: string | null; perf_override_amount?: number | null; perf_override_date?: string | null;
};
type Tx = { name: string; category: string };
type Area = { id: string; label: string; group: GroupId; rate: number; base: number; hours?: [number, number]; perDay?: boolean; perMonth?: number; test: (t: Tx) => boolean };
type Group = { id: GroupId; label: string; caps: number[]; unit: number | null; hint: string };
export type Plan = {
  id: PlanId; name: string; short: string; thresholds: number[]; groups: Group[]; areas: Area[];
  defaults: { thresholds: number[]; excluded: string[] };
  cashback: { label: string; hint: string; min: number; test: (t: Tx) => boolean };
};

// Merchant words are matched with spaces removed ("스타벅스 강남점" → "스타벅스강남점").
const CAFE = /스타벅스|starbucks|투썸|twosome|폴바셋|paulbassett|커피빈|coffeebean|메가(?:엠지씨)?커피|megamgc|이디야|ediya/i;
const CVS = /^(?:cu|씨유)|[^a-z]cu(?:[^a-z]|$)|gs25|지에스25|세븐일레븐|7-?eleven|코리아세븐|이마트24|emart24|비지에프리테일|bgf리테일/i;
const DELIVERY = /배달의민족|배민|우아한형제|요기요|위대한상상|쿠팡이츠/;
const MART = /이마트(?!24|에브리)|트레이더스|롯데마트/;
// 식비 also holds groceries, convenience stores and delivery; a restaurant is what is left. Department-store food courts are
// tenant shops, which the card excludes.
const NOT_RESTAURANT = /마트|식자재|슈퍼|마켓|편의점|정육|과일|반찬|청과|수산|하나로|더프레시|홈플러스|코스트코|트레이더스|쿠팡|배달|베이커리|빵|떡|와인|주류|백화점|푸드코트/;
const SUBSCRIPTION = /넷플릭스|netflix|유튜브|youtube|티빙|tving|디즈니|disney|밀리의서재|네이버플러스멤버십|쿠팡와우|와우멤버십/i;
const ONLINE = /쿠팡(?!이츠)|coupang|ssg\.?com|에스에스지닷컴|무신사|musinsa|29cm|네이버플러스스토어/i;
const OUTLET = /(?:신세계|사이먼|현대|롯데)\S*아울렛|프리미엄아울렛|시티아울렛/;
const TELECOM = /skt|sk텔레콤|에스케이텔레콤|케이티|lgu|lg유플러스|엘지유플러스|유플러스/i;

const DPLUS: Plan = {
  id: 'shinhan-dplus', name: '신한카드 Discount Plan+', short: '신한 D+',
  thresholds: [400000, 800000, 1200000, 1800000],
  defaults: { thresholds: [400000, 800000, 1200000, 1800000], excluded: ['관리비', '세금', '상품권'] },
  groups: [
    { id: 'time', label: '점심·카페·편의점·배달', caps: [5000, 10000, 15000, 20000], unit: 1000, hint: '건당 1만 원까지 10%(최대 1,000원) · 07~15시 음식점·카페 6곳 / 18~22시 편의점·배달앱' },
    { id: 'daily', label: '마트·온라인·올리브영', caps: [15000, 25000, 35000, 50000], unit: 5000, hint: '건당 5만 원까지 10%(최대 5,000원) · 이마트·롯데마트·쿠팡·올리브영·다이소 (주유·병원은 5%)' },
    { id: 'monthly', label: '자동납부·구독', caps: [5000, 10000, 15000, 20000], unit: null, hint: '가스·통신 자동납부 10% · 넷플릭스 등 구독 20%' },
  ],
  // The first area whose merchant test passes decides; its hours and counts then apply (a 스타벅스 at 16시 earns nothing,
  // it does not fall through to another area). 음식점 is the catch-all for 식비, so it comes last.
  areas: [
    { id: 'subscription', label: '구독', group: 'monthly', rate: 0.2, base: 10000, test: t => SUBSCRIPTION.test(t.name) },
    { id: 'telecom', label: '통신 자동납부', group: 'monthly', rate: 0.1, base: 50000, perMonth: 1, test: t => (t.category === '통신' || TELECOM.test(t.name)) && !/알뜰|선불/.test(t.name) },
    { id: 'utility', label: '공과금 자동납부', group: 'monthly', rate: 0.1, base: 50000, test: t => t.category === '관리비' && !/수도/.test(t.name) },
    { id: 'fitness', label: '피트니스', group: 'monthly', rate: 0.05, base: 100000, perDay: true, test: t => /스포츠센터|피트니스|fitness|헬스|수영장|테니스|골프/i.test(t.name) },
    { id: 'cafe', label: '카페', group: 'time', rate: 0.1, base: 10000, hours: [7, 15], perDay: true, test: t => CAFE.test(t.name) },
    { id: 'cvs', label: '편의점', group: 'time', rate: 0.1, base: 10000, hours: [18, 22], perDay: true, test: t => CVS.test(t.name) },
    { id: 'delivery', label: '배달앱', group: 'time', rate: 0.1, base: 10000, hours: [18, 22], perDay: true, test: t => DELIVERY.test(t.name) },
    { id: 'mart', label: '마트', group: 'daily', rate: 0.1, base: 50000, perDay: true, perMonth: 5, test: t => MART.test(t.name) },
    { id: 'online', label: '온라인쇼핑', group: 'daily', rate: 0.1, base: 50000, perDay: true, perMonth: 5, test: t => ONLINE.test(t.name) },
    { id: 'outlet', label: '아울렛', group: 'daily', rate: 0.1, base: 50000, perDay: true, perMonth: 5, test: t => OUTLET.test(t.name) },
    { id: 'beauty', label: '올리브영·다이소', group: 'daily', rate: 0.1, base: 50000, perDay: true, perMonth: 5, test: t => /올리브영|oliveyoung|다이소|daiso/i.test(t.name) },
    { id: 'fuel', label: '주유', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => /sk에너지|gs칼텍스|오일뱅크|s-?oil|에쓰오일|에스오일|주유/i.test(t.name) },
    { id: 'socar', label: '쏘카', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => /쏘카|socar/i.test(t.name) },
    { id: 'parking', label: '주차', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => /주차|파킹|parking/i.test(t.name) },
    { id: 'taxi', label: '택시', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => /택시|카카오t|kakaot/i.test(t.name) },
    { id: 'clinic', label: '병원·약국', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => t.category === '의료' },
    { id: 'hair', label: '미용실', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => /미용|헤어|hair|이발|바버|barber|살롱/i.test(t.name) },
    { id: 'book', label: '온라인서점', group: 'daily', rate: 0.05, base: 50000, perDay: true, perMonth: 5, test: t => /교보문고|yes24|예스24/i.test(t.name) },
    { id: 'restaurant', label: '음식점', group: 'time', rate: 0.1, base: 10000, hours: [7, 15], perDay: true, test: t => t.category === '식비' && !NOT_RESTAURANT.test(t.name) && !MART.test(t.name) },
  ],
  cashback: { label: '장보기 3만 원 캐시백', hint: '이마트·트레이더스·롯데마트에서 3만 원 이상 1번 (첫해 · 본인카드 기준이라 가족카드 결제는 확인 필요)', min: 30000, test: t => MART.test(t.name) },
};
export const PLANS: Record<PlanId, Plan> = { 'shinhan-dplus': DPLUS };
export const PLAN_OPTIONS: [PlanId, string][] = [['shinhan-dplus', DPLUS.name]];
export const planOf = (id?: string | null): Plan | null => (id && id in PLANS ? PLANS[id as PlanId] : null);

export function addMonths(month: string, offset: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

// The card company counts last month's spending, minus what it excludes. Same rule as the app's cardProgress (a test keeps them
// equal): a figure typed from the card app for that month ("카드사 실적 보정") replaces everything up to its date.
export function performanceAmount(card: PlanCard, txs: BenefitTx[], month: string) {
  const override = card.perf_override_month?.slice(0, 7) === month && card.perf_override_amount != null
    ? { amount: Number(card.perf_override_amount), date: card.perf_override_date || `${month}-01` } : null;
  return (override?.amount ?? 0) + txs
    .filter(e => e.kind !== 'income' && e.kind !== 'transfer' && e.card_id === card.id && (e.performance_month || e.date).slice(0, 7) === month && (!override || e.date > override.date))
    .reduce((sum, e) => sum + (e.qualifying_amount != null ? Number(e.qualifying_amount) : card.excluded_categories?.includes(e.category) ? 0 : Number(e.amount)), 0);
}

// 0 = below the first threshold (no discounts this month). A newly issued card runs on the first tier in the month it was
// registered and the month after, or on a higher one if it already reached it.
export function planTier(plan: Plan, previousAmount: number, month: string, startMonth?: string | null) {
  const computed = plan.thresholds.filter(t => previousAmount >= t).length;
  const start = startMonth?.slice(0, 7);
  return start && month >= start && month <= addMonths(start, 1) ? Math.max(1, computed) : computed;
}
export function tierLabel(plan: Plan, tier: number) {
  const man = (n: number) => `${n / 10000}만`;
  if (tier <= 0) return `전월 ${man(plan.thresholds[0])} 원 미만 · 할인 없음`;
  const lo = plan.thresholds[tier - 1], hi = plan.thresholds[tier];
  return hi ? `${man(lo)}~${man(hi)} 구간` : `${man(lo)} 이상 구간`;
}

// Minutes after midnight of the approval: the time printed in the message, or for a collected push the moment it arrived.
// A hand-typed record has no time, and then the time-of-day areas cannot be judged.
export function minuteOf(t: BenefitTx): number | null {
  const m = t.raw_text?.match(/(?:^|[^\d])(\d{1,2}):(\d{2})(?!\d)/);
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return Number(m[1]) * 60 + Number(m[2]);
  if (t.created_at && (t.source === 'push' || t.source === 'sms')) {
    const k = new Date(new Date(t.created_at).getTime() + 9 * 3600 * 1000);
    if (!Number.isNaN(k.getTime())) return k.getUTCHours() * 60 + k.getUTCMinutes();
  }
  return null;
}

export type GroupState = { id: GroupId; label: string; hint: string; cap: number; used: number; remaining: number; unit: number | null; stamps: number; left: number; full: boolean };
export type Hit = { id: string; date: string; area: string; group: GroupId; discount: number };
export type Board = {
  plan: Plan; month: string; tier: number; newCard: boolean; previousAmount: number; amount: number; groups: GroupState[]; hits: Hit[];
  usedToday: Set<string>; cashback: { done: boolean; date?: string; title?: string };
};

// Walk the month's payments on this card in approval order and spend each group's cap the way the card company does:
// per-transaction ceiling, once a day per area, five times a month per Daily area, doubled first discounts on the 1st (Plan Day).
export function benefitBoard(card: PlanCard, allTxs: BenefitTx[], month: string, today?: string): Board | null {
  const plan = planOf(card.benefit_plan);
  if (!plan) return null;
  const txs = allTxs.filter(t => t.card_id === card.id);
  const previousAmount = performanceAmount(card, txs, addMonths(month, -1));
  const tier = planTier(plan, previousAmount, month, card.plan_start_month);
  const start = card.plan_start_month?.slice(0, 7);
  const newCard = !!start && month >= start && month <= addMonths(start, 1);
  const cap = (g: Group) => (tier ? g.caps[Math.min(tier, g.caps.length) - 1] : 0);
  const used: Record<GroupId, number> = { time: 0, daily: 0, monthly: 0 };
  const perDay = new Set<string>(), perMonth = new Map<string, number>(), planDay = new Set<GroupId>(), hits: Hit[] = [];
  // Interest-free installments are excluded from every discount; a canceled purchase gives its count and cap back.
  const live = (t: BenefitTx) => t.kind !== 'income' && t.kind !== 'transfer' && Number(t.amount) > 0 && !t.canceled_by && !/무이자/.test(t.raw_text ?? '');
  const rows = txs.filter(t => t.date.startsWith(month) && live(t))
    .map(t => ({ t, minute: minuteOf(t) }))
    .sort((a, b) => a.t.date.localeCompare(b.t.date) || (a.minute ?? 0) - (b.minute ?? 0));
  for (const { t, minute } of rows) {
    const area = plan.areas.find(a => a.test({ name: norm(t.title), category: t.category }));
    if (!area) continue;
    if (area.hours && (minute == null || minute < area.hours[0] * 60 || minute > area.hours[1] * 60)) continue;
    const dayKey = `${area.id}|${t.date}`;
    if (area.perDay && perDay.has(dayKey)) continue;
    if (area.perMonth && (perMonth.get(area.id) ?? 0) >= area.perMonth) continue;
    const group = plan.groups.find(g => g.id === area.group)!;
    const double = t.date.endsWith('-01') && area.group !== 'monthly' && !planDay.has(area.group);
    const discount = Math.min(Math.floor(Math.min(Number(t.amount), area.base) * area.rate * (double ? 2 : 1)), cap(group) - used[area.group]);
    if (discount <= 0) continue;
    used[area.group] += discount;
    perDay.add(dayKey);
    perMonth.set(area.id, (perMonth.get(area.id) ?? 0) + 1);
    if (double) planDay.add(area.group);
    hits.push({ id: t.id, date: t.date, area: area.label, group: area.group, discount });
  }
  const groups = plan.groups.map(g => {
    const c = cap(g), remaining = Math.max(0, c - used[g.id]);
    const stamps = g.unit ? Math.round(c / g.unit) : 0, left = g.unit ? Math.ceil(remaining / g.unit) : 0;
    return { id: g.id, label: g.label, hint: g.hint, cap: c, used: used[g.id], remaining, unit: g.unit, stamps, left, full: c > 0 && remaining === 0 };
  });
  const cycleStart = start ?? month;
  const bought = txs.filter(t => live(t) && t.date.slice(0, 7) >= cycleStart && t.date.slice(0, 7) <= month && t.date.slice(0, 7) < addMonths(cycleStart, 12)
    && Number(t.amount) >= plan.cashback.min && plan.cashback.test({ name: norm(t.title), category: t.category }))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const usedToday = new Set(hits.filter(h => h.date === today).map(h => h.area));
  return {
    plan, month, tier, newCard, previousAmount, amount: performanceAmount(card, txs, month), groups, hits, usedToday,
    cashback: bought ? { done: true, date: bought.date, title: bought.title } : { done: false },
  };
}

// Groups this payment filled up: the moment to tell the family to switch cards for the rest of the month.
export function newlyFull(before: Board | null, after: Board | null) {
  if (!after) return [];
  return after.groups.filter(g => g.full && g.unit && !before?.groups.find(b => b.id === g.id)?.full);
}
export function fullAlert(board: Board, full: GroupState[]) {
  const names = full.map(g => g.label).join(' · ');
  return {
    title: `${board.plan.short} ${names} 도장 다 찼어요`,
    body: `이번 달 할인 한도를 다 썼어요 (${full.map(g => g.cap.toLocaleString('ko-KR') + '원').join(' · ')}). 남은 달은 다른 카드로 결제하세요. 하라구리에 들어온 결제로 센 추정이에요.`,
  };
}
// The 25th: stamps still open are money the card company will not carry over.
export function monthEndAlert(board: Board, today: string) {
  const open = board.groups.filter(g => g.unit && g.left > 0);
  if (!board.tier || !open.length) return null;
  const [y, m] = board.month.split('-').map(Number);
  const daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - Number(today.slice(8)) + 1;
  return {
    title: `${board.plan.short} 도장이 남았어요`,
    body: `${open.map(g => `${g.label} ${g.left}번`).join(' · ')} · 남은 ${daysLeft}일 안에 ${board.plan.short}로 결제하면 ${open.reduce((s, g) => s + g.remaining, 0).toLocaleString('ko-KR')}원 더 받아요.`,
  };
}
// One line for the board header while the app is open: which kind of payment D+ pays for right now.
export function nowHint(board: Board, at: Date) {
  if (!board.tier) return null;
  const time = board.groups.find(g => g.id === 'time');
  const minute = at.getHours() * 60 + at.getMinutes(), hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const day1 = at.getDate() === 1 ? ' · 오늘 1일은 첫 할인 2배' : '';
  if (time?.full) return `점심·카페·편의점·배달 도장은 다 찼어요 → 그쪽은 다른 카드로${day1}`;
  const free = (areas: string[]) => areas.filter(a => !board.usedToday.has(a));
  if (minute >= 7 * 60 && minute <= 15 * 60) {
    const open = free(['음식점', '카페']);
    if (open.length) return `지금 ${hhmm} · 15시까지 ${open.join('·')}는 ${board.plan.short}로 (1만 원 이상이면 1,000원)${day1}`;
  }
  if (minute >= 18 * 60 && minute <= 22 * 60) {
    const open = free(['편의점', '배달앱']);
    if (open.length) return `지금 ${hhmm} · 22시까지 ${open.join('·')}은 ${board.plan.short}로 (1만 원 이상이면 1,000원)${day1}`;
  }
  return day1 ? `오늘 1일 · 점심과 마트 첫 할인이 2배예요` : null;
}
