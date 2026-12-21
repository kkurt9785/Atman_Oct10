// 잇닿 T-GIG — 근무자 쪽 '올해 받은 돈' 정리와 종합소득세 안내 (순수 함수)
//
// 근거: 소득세법 [시행 2026. 7. 1.] [법률 제21221호] (국가법령정보센터 본문, 2026-12-20 확인)
//   제70조 제1항 종합소득이 있으면 다음 해 5월 1일~31일에 신고          https://www.law.go.kr/법령/소득세법/제70조
//   제14조 제3항 제2호 일용근로자의 근로소득은 종합소득에 넣지 않는다(분리과세)  https://www.law.go.kr/법령/소득세법/제14조
//   제129조 제1항 제3호 사업소득 3% 원천징수 — 떼인 세금은 신고할 때 이미 낸 세금으로 뺀다
//   국세기본법 제5조 제1항 기한이 토·일·공휴일이면 다음 날
// 하지 않는 것: 환급액 추정(경비율·공제는 사람마다 달라 지어내지 않는다), 다른 곳에서 받은 소득 합산.
// 가정: 지급 완료(paid)된 것만, 지급일(paid_at 의 한국 날짜)이 속한 해로 센다.

export type WorkerPayout = {
  /** 사업장 ID — 이름이 같은 다른 사업장을 따로 센다(facilities.name 은 유일하지 않다) */
  facilityId: string;
  facilityName: string;
  status: 'scheduled' | 'paid' | 'cancelled';
  paidAt: string | null;
  amount: number;
  withholdingRate: number;
  withholdingAmount: number;
  netAmount: number;
};

export type PayerLine = { facilityId: string; facilityName: string; kind: 'business' | 'daily_wage'; payouts: number; amount: number; withheld: number; net: number };

export type AnnualIncome = {
  year: number;
  lines: PayerLine[];
  business: { amount: number; withheld: number };
  dailyWage: { amount: number; withheld: number };
  net: number;
  filing: { needed: boolean; from: string | null; due: string | null; message: string };
};

const kst = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);

function nextWeekday(date: string): string {
  let t = Date.parse(`${date}T00:00:00Z`);
  for (;;) { const d = new Date(t); const w = d.getUTCDay(); if (w !== 0 && w !== 6) return d.toISOString().slice(0, 10); t += 86_400_000; }
}

export function annualIncome(payouts: WorkerPayout[], year: number): AnnualIncome {
  const map = new Map<string, PayerLine>();
  for (const p of payouts) {
    if (p.status !== 'paid' || !p.paidAt || Number(kst(p.paidAt).slice(0, 4)) !== year) continue;
    const kind: PayerLine['kind'] = Math.abs(p.withholdingRate - 0.033) < 1e-9 ? 'business' : 'daily_wage';
    // 집계 키는 사업장 ID + 소득 종류(이름으로 묶으면 동명 사업장이 한 줄로 합쳐진다 — 2판 GIG-LAW)
    const key = `${p.facilityId}\u0000${kind}`;
    const line = map.get(key) ?? { facilityId: p.facilityId, facilityName: p.facilityName, kind, payouts: 0, amount: 0, withheld: 0, net: 0 };
    line.payouts += 1; line.amount += p.amount; line.withheld += p.withholdingAmount; line.net += p.netAmount;
    map.set(key, line);
  }
  const lines = [...map.values()].sort((a, b) => b.amount - a.amount || a.facilityName.localeCompare(b.facilityName, 'ko') || a.facilityId.localeCompare(b.facilityId));
  const sum = (k: PayerLine['kind']) => lines.filter(l => l.kind === k).reduce((s, l) => ({ amount: s.amount + l.amount, withheld: s.withheld + l.withheld }), { amount: 0, withheld: 0 });
  const business = sum('business'), dailyWage = sum('daily_wage');
  const net = lines.reduce((s, l) => s + l.net, 0);
  const won = (v: number) => `${v.toLocaleString('ko-KR')}원`;
  let filing: AnnualIncome['filing'];
  const businessNet = lines.filter(l => l.kind === 'business').reduce((s, l) => s + l.net, 0);
  if (business.amount > 0) {
    const due = nextWeekday(`${year + 1}-05-31`);
    // 세전(떼기 전)과 실제로 받은 돈을 나눠 적는다(세전을 '떼고 받은 돈'으로 적던 것 — 2판 GIG-LAW)
    filing = { needed: true, from: `${year + 1}-05-01`, due,
      message: `3.3%를 떼는 소득(사업소득)이 떼기 전 ${won(business.amount)}이고, 그중 ${won(business.withheld)}을 떼고 ${won(businessNet)}을 받았어요. ${year + 1}년 5월 1일부터 ${Number(due.slice(5, 7))}월 ${Number(due.slice(8))}일까지 종합소득세를 신고해요(신고 금액은 떼기 전 ${won(business.amount)}). 이미 뗀 ${won(business.withheld)}은 낸 세금으로 빼요. 기한 날이 공휴일이면 다음 평일까지예요.` };
  } else if (dailyWage.amount > 0) {
    // 공제 없이 받은 돈을 모두 일용근로로 단정하지 않는다(사업장이 사업소득으로 신고했을 수 있다 — 가정이라 보수적으로)
    filing = { needed: false, from: null, due: null, message: '3.3%를 떼지 않고 받은 돈이에요. 일용근로로 지급됐다면 지급할 때 세금 정산이 끝나 따로 신고하지 않아도 돼요. 사업장이 사업소득으로 신고했다면 신고 대상일 수 있어 사업장에 확인해 주세요.' };
  } else {
    filing = { needed: false, from: null, due: null, message: `${year}년에 지급이 끝난 돈이 아직 없어요.` };
  }
  return { year, lines, business, dailyWage, net, filing };
}
