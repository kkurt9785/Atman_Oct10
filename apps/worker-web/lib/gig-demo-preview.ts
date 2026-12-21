import type { ArchiveEntry, ArchiveSite } from './gig-archive';
import type { GigReturnTerms } from './gig-return';

// 초대 근무 시연의 읽기 전용 예시(화면 전용). 사업장 이름은 지어낸 이름이고, 어떤 행도 DB 에 없다.
// 날짜는 오늘(KST) 기준으로 굴려서 언제 열어도 '다음 하루 근무'와 '지난 지급'으로 보이게 한다.
const DAY = 86_400_000;
const kst = (ms: number) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const shift = (date: string, days: number) => kst(Date.parse(`${date}T00:00:00+09:00`) + days * DAY);

export function demoGigPreview(today = kst(Date.now())) {
  const reply: GigReturnTerms = {
    id: 'demo-preview-reply', staffId: 'demo-preview-popup', facilityId: 'demo-preview', site: '잇닿 팝업스토어',
    title: '주말 팝업 행사 운영', date: shift(today, 6), start: '11:00:00', end: '19:00:00', breakMinutes: 60,
    basis: 'hourly', rate: 12000, revision: 'demo',
  };
  const sites: ArchiveSite[] = [
    { staffId: 'demo-preview-popup', facilityId: null, name: '잇닿 팝업스토어', active: true,
      snapshot: { acceptedAt: `${shift(today, -21)}T10:00:00+09:00`, startTime: '11:00:00', endTime: '19:00:00', breakMinutes: 60,
        payRate: 12000, payBasis: 'hourly', contractStart: shift(today, -21), contractEnd: shift(today, 60) } },
    { staffId: 'demo-preview-hall', facilityId: null, name: '잇닿 행사장', active: false,
      snapshot: { acceptedAt: `${shift(today, -45)}T09:00:00+09:00`, startTime: '09:00:00', endTime: '18:00:00', breakMinutes: 60,
        payRate: 130000, payBasis: 'daily', contractStart: shift(today, -44), contractEnd: shift(today, -42) } },
  ];
  const paid = (id: string, staffId: string, facilityName: string, start: string, end: string, days: number, minutes: number,
    basis: 'hourly' | 'daily', rate: number, amount: number, paidOn: string, confirmation: ArchiveEntry['confirmation']): ArchiveEntry => ({
    id, staffId, confirmation,
    statement: {
      facilityName, workerName: '시연 근무자', periodStart: start, periodEnd: end, workedDays: days, workedMinutes: minutes,
      payBasis: basis, payRate: rate, amount, withholdingAmount: 0, netAmount: amount,
      calculationItems: [{ payBasis: basis, payRate: rate, workedMinutes: minutes, workedDays: days, amount }],
      status: 'paid', payAt: paidOn, paidAt: `${paidOn}T18:00:00+09:00`,
    },
  });
  const entries: ArchiveEntry[] = [
    paid('demo-preview-pay-1', 'demo-preview-popup', '잇닿 팝업스토어', shift(today, -8), shift(today, -7), 2, 840, 'hourly', 12000, 168000, shift(today, -5), 'received'),
    paid('demo-preview-pay-2', 'demo-preview-popup', '잇닿 팝업스토어', shift(today, -15), shift(today, -14), 2, 840, 'hourly', 12000, 168000, shift(today, -12), 'received'),
    paid('demo-preview-pay-3', 'demo-preview-hall', '잇닿 행사장', shift(today, -44), shift(today, -42), 3, 1440, 'daily', 130000, 390000, shift(today, -40), 'received'),
  ];
  return { reply, sites, entries };
}
