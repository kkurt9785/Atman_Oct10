// 잇닿 T-GIG — 지급 기록(gig_payouts)에서 월별 '간이지급명세서 / 일용근로소득 지급명세서' 제출 자료를 만든다 (순수 함수)
//
// 근거: 소득세법 [시행 2026. 7. 1.] [법률 제21221호] (국가법령정보센터 본문, 2026-12-20 확인)
//   제129조 제1항 제3호 원천징수대상 사업소득 100분의 3            https://www.law.go.kr/법령/소득세법/제129조
//   제128조 제1항 원천징수세액은 징수한 달의 다음 달 10일까지 납부     https://www.law.go.kr/법령/소득세법/제128조
//   제164조의3 제1항 제2호 원천징수대상 사업소득 간이지급명세서 = 지급일이 속하는 달의 다음 달 말일   https://www.law.go.kr/법령/소득세법/제164조의3
//   제164조 제1항 단서 일용근로자의 근로소득 지급명세서 = 지급일이 속하는 달의 다음 달 말일            https://www.law.go.kr/법령/소득세법/제164조
//   제164조 제7항 사업소득 간이지급명세서를 내면 그 부분은 지급명세서를 낸 것으로 본다
//   제81조의11 제1항 제1호 가산세: 간이지급명세서·일용근로 지급명세서 미제출분 지급액의 1만분의 25(기한 뒤 1개월 안 10만분의 125)
//   국세기본법 제5조 제1항 기한이 토요일·일요일·공휴일이면 그다음 날   https://www.law.go.kr/법령/국세기본법/제5조
// 가정: ① 공휴일은 날짜가 고정된 것만 넣었다(설·추석·대체공휴일·선거일 없음) ② 가산세 원 미만 버림
//       ③ 지급일 = paid_at 의 한국 날짜 ④ 주민등록번호는 잇닿에 없다 — 사업장이 홈택스에서 직접 넣는다
// 이 표는 홈택스 '직접작성'에 옮겨 적기 위한 정리표다. 국세청 전산매체 파일 형식이 아니다.
import { csvCell } from '../csv';
import { withholding } from '../withholding';

export type PayoutRecord = {
  id: string;
  staffId: string;
  workerName: string;
  status: 'scheduled' | 'paid' | 'cancelled';
  /** timestamptz (UTC ISO) */
  paidAt: string | null;
  amount: number;
  withholdingRate: number;
  withholdingAmount: number;
  workedDays: number;
};

export type IncomeKind = 'business' | 'daily_wage';

export type StatementRow = {
  staffId: string; workerName: string; payouts: number; workedDays: number;
  amount: number; incomeTax: number; localTax: number;
  /** 확인이 필요한 것 */
  checks: string[];
};

export type MonthlyStatement = {
  kind: IncomeKind;
  title: string;
  paidMonth: string; // YYYY-MM (지급연월 = 귀속연월로 둔다)
  rows: StatementRow[];
  totals: { payouts: number; amount: number; incomeTax: number; localTax: number };
  dueDate: string;        // 명세서 제출 기한
  taxDueDate: string | null; // 원천세 납부 기한(떼는 세금이 있을 때)
  missing: string[];
  basis: string;
};

const FIXED_HOLIDAYS = ['01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25'];

/** UTC ISO 시각 → 한국 날짜(YYYY-MM-DD) */
export function kstDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) throw new Error(`날짜가 아니에요: ${iso}`);
  return new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
}

function ymd(y: number, m: number, d: number) { return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }

/** 국세기본법 제5조: 토·일·(고정)공휴일이면 다음 날로 */
export function nextBusinessDay(date: string): string {
  let t = Date.parse(`${date}T00:00:00Z`);
  for (;;) {
    const d = new Date(t);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !FIXED_HOLIDAYS.includes(d.toISOString().slice(5, 10))) return d.toISOString().slice(0, 10);
    t += 86_400_000;
  }
}

/** 지급한 달(YYYY-MM)의 다음 달 말일 / 다음 달 10일 */
export function statementDueDate(paidMonth: string): string {
  const [y, m] = paidMonth.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return nextBusinessDay(ymd(ny, nm, last));
}
export function taxPaymentDueDate(paidMonth: string): string {
  const [y, m] = paidMonth.split('-').map(Number);
  return nextBusinessDay(ymd(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 10));
}

export function incomeKindOf(p: Pick<PayoutRecord, 'withholdingRate'>): IncomeKind {
  return Math.abs(p.withholdingRate - 0.033) < 1e-9 ? 'business' : 'daily_wage';
}

/** 한 달에 지급 완료한 기록으로 명세서 2종 자료를 만든다. 예정·취소 기록은 넣지 않는다. */
export function buildMonthlyStatements(payouts: PayoutRecord[], paidMonth: string): MonthlyStatement[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(paidMonth)) throw new Error(`YYYY-MM 이 아니에요: ${paidMonth}`);
  const inMonth = payouts.filter(p => p.status === 'paid' && p.paidAt && kstDate(p.paidAt).slice(0, 7) === paidMonth);
  const out: MonthlyStatement[] = [];
  for (const kind of ['business', 'daily_wage'] as IncomeKind[]) {
    const list = inMonth.filter(p => incomeKindOf(p) === kind);
    if (!list.length) continue;
    const byStaff = new Map<string, StatementRow>();
    for (const p of list) {
      const row = byStaff.get(p.staffId) ?? { staffId: p.staffId, workerName: p.workerName, payouts: 0, workedDays: 0, amount: 0, incomeTax: 0, localTax: 0, checks: [] };
      row.payouts += 1; row.workedDays += p.workedDays; row.amount += p.amount;
      if (kind === 'business') {
        const t = withholding(p.amount);
        row.incomeTax += t.incomeTax; row.localTax += t.localTax;
        if (t.total !== p.withholdingAmount) row.checks.push(`지급 ${p.id}: 기록된 공제 ${p.withholdingAmount}원 ≠ 계산 ${t.total}원`);
      } else if (p.workedDays > 0 && p.amount / p.workedDays > 150_000 && p.withholdingAmount === 0) {
        // 소득세법 제47조 제2항: 일용근로 근로소득공제 하루 15만원 — 넘는 날이 있으면 소득세를 떼야 할 수 있다
        row.checks.push(`지급 ${p.id}: 하루 평균 ${Math.round(p.amount / p.workedDays).toLocaleString('ko-KR')}원 — 15만원 넘는 날의 소득세를 뗐는지 확인해 주세요`);
      }
      byStaff.set(p.staffId, row);
    }
    const rows = [...byStaff.values()].sort((a, b) => a.workerName.localeCompare(b.workerName, 'ko'));
    const totals = rows.reduce((s, r) => ({ payouts: s.payouts + r.payouts, amount: s.amount + r.amount, incomeTax: s.incomeTax + r.incomeTax, localTax: s.localTax + r.localTax }), { payouts: 0, amount: 0, incomeTax: 0, localTax: 0 });
    out.push({
      kind,
      title: kind === 'business' ? '간이지급명세서(거주자의 사업소득)' : '일용근로소득 지급명세서',
      paidMonth, rows, totals,
      dueDate: statementDueDate(paidMonth),
      taxDueDate: totals.incomeTax > 0 ? taxPaymentDueDate(paidMonth) : null,
      missing: ['주민등록번호(잇닿에 없어요 — 홈택스에서 직접 넣어요)', ...(kind === 'business' ? ['업종 코드(인적용역 — 사업장이 골라요)'] : [])],
      basis: kind === 'business' ? '소득세법 제164조의3 제1항 제2호 · 제128조 제1항' : '소득세법 제164조 제1항 단서 · 제128조 제1항',
    });
  }
  return out;
}

/**
 * 기한 다음 날부터 1개월이 끝나는 날(민법 제157조·제160조 — 국세기본법 제4조로 준용, 가정: 조문 본문 미열람): 다음 달 같은 날, 그날이 없으면 그 달 말일.
 * 8월 31일 기한 → 9월 30일(9월 31일을 10월 1일로 넘기지 않는다 — 2판 GIG-LAW). 1월 31일 → 2월 28일(윤년 29일).
 * 끝나는 날이 휴일이어도 늘리지 않는다(감면 기간이라 보수적으로 — 가정).
 */
export function oneMonthAfter(dueDate: string): string {
  const [y, m, d] = dueDate.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return ymd(ny, nm, Math.min(d, last));
}

/** 늦게 내면 붙는 가산세 미리 보기 — 제81조의11 제1항 제1호(간이지급명세서·일용근로 지급명세서 같은 율) */
export function lateSubmissionPenalty(amount: number, dueDate: string, submittedOn: string): { rate: number; penalty: number; label: string } {
  for (const d of [dueDate, submittedOn]) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || kstDate(`${d}T00:00:00+09:00`) !== d) throw new Error(`날짜가 아니에요: ${d}`);
  if (submittedOn <= dueDate) return { rate: 0, penalty: 0, label: '기한 안에 내면 가산세가 없어요' };
  const oneMonth = oneMonthAfter(dueDate);
  const within = submittedOn <= oneMonth;
  const rate = within ? 0.00125 : 0.0025;
  const penalty = Math.floor((amount * (within ? 125 : 250)) / 100_000);
  return { rate, penalty, label: within ? '기한 뒤 1개월 안이라 지급액의 0.125%' : '지급액의 0.25%' };
}

/** 홈택스 직접작성에 옮겨 적기 좋은 표(쉼표 구분). 주민등록번호 칸은 비워 둔다. */
export function statementCsv(s: MonthlyStatement): string {
  // 칸마다 lib/csv.ts 의 csvCell(모든 칸 따옴표 · = + - @ 탭 CR 로 시작하면 ' 붙임) — 이름 속 CR·줄바꿈이 행을 나누거나 '+가병원'이 수식이 되지 않게(재도전 GIG-LAW)
  const head = ['귀속·지급연월', '소득자', '주민등록번호', '지급 건수', '근무일', '지급액', '소득세', '지방소득세', '확인할 것'];
  const lines = s.rows.map(r => [s.paidMonth, r.workerName, '', r.payouts, r.workedDays, r.amount, r.incomeTax, r.localTax, r.checks.join(' / ')].map(csvCell).join(','));
  return [head.map(csvCell).join(','), ...lines].join('\r\n');
}
