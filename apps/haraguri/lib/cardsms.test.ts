import { describe as suite, expect, it } from 'vitest';
import { guessCategory, matchCard, parseCardMessage } from './cardsms';
import type { Card } from './model';

const now = new Date(2026, 9, 27, 12, 0, 0); // 2026-10-27
const card = (id: string, name: string, holder = ''): Card => ({ id, family_id: 'f', name, holder, budget: 0, credit_limit: 0 });

suite('weekend notification regressions', () => {
  it.each(['3원 적립', '2원 적립', '5원 적립', '105원을 토스뱅크 아이 통장에 쏙! 넣어드렸어요. (토스뱅크 알림)', '69,900원에서 10,640원으로 내렸어요'])('does not save a reward or price notice: %s', text => {
    expect(parseCardMessage(text, now)).toBeNull();
  });
  it('keeps a marked deposit as incoming even if the merchant contains 결제', () => {
    expect(parseCardMessage('[입금] 5,800원 9002-000-000*** 잔액 8,656원 11/02 04:45 간편결제할인', now)?.incoming).toBe(true);
  });
  it('preserves merchant names shared with payment providers and issuer names', () => {
    const mg = parseCardMessage('MG체크카드(1*6*) 29,000원 승인 10/27 19:10 네이버페이', now)!;
    const bank = parseCardMessage('[출금] 29,000원 9002-000-000*** 잔액 2,856원 10/27 19:10 네이버페이', now)!;
    expect(mg).toMatchObject({ issuer: '새마을', merchant: '네이버페이', channel: 'debit' });
    expect(fingerprintOf(mg)).toBe(fingerprintOf(bank));
    expect(parseCardMessage('[출금] 31,300원 9002-000-000*** 잔액 11,856원 10/27 17:57 현대아울렛 스페', now)?.merchant).toBe('현대아울렛 스페');
  });
  it('reads a FacePay payment when the amount is in the notification title', () => {
    expect(parseCardMessage('38,300원 결제\n페이스페이 (올바른POINT체크, 일시불) · 와플 베르비에', now)).toMatchObject({ amount: 38300, merchant: '와플 베르비에', category: '카페', channel: 'debit' });
  });
});

// Real formats from the 2026-11-03 ledger audit (REVIEW_LEDGER_2026-11-03.md): these were saved as 기타 or as false positives.
suite('ledger audit regressions (2026-11-03)', () => {
  it('reads the Shinhan approval merchant from 가맹점명 instead of the trailing phone number', () => {
    const p = parseCardMessage('[신한카드(2987)승인] 김*한 - 승인금액: 13,000원(일시불) - 승인일시: 11/02 15:13 - 가맹점명: 롯데쇼핑(주)롯데마트 [신한카드 1544-7000]', new Date(2026, 10, 3, 12))!;
    expect(p).toMatchObject({ amount: 13000, date: '2026-11-02', time: '15:13', merchant: '롯데쇼핑(주)롯데마트', issuer: '신한', last4: '2987', category: '식비' });
  });
  it.each([
    ['삼성드림소아청소년과', '의료'], ['아이파킹 주식회사', '교통'], ['바나프레소 영등포문', '카페'], ['무지개약국', '의료'], ['나이스 카페인 클럽 코오롱타워점', '카페'], ['지에스더프레시 양평', '기타'], ['다이소 양평점', '생활'],
  ])('categorizes the Shinhan merchant %s as %s', (merchant, category) => {
    expect(parseCardMessage(`[신한카드(2987)승인] 김*한 - 승인금액: 4,900원(일시불) - 승인일시: 11/03 11:00 - 가맹점명: ${merchant} [신한카드 1544-7000]`, now)).toMatchObject({ merchant, category, issuer: '신한' });
  });
  it('folds full-width letters so a WON bank withdrawal keeps its merchant', () => {
    expect(parseCardMessage('우리WON뱅킹 입출금알림 [출금] Ａｍａｚｏｎ＿Ａ 148원 1002-331-728***계좌 잔액 2,203,542원 11/02 10:14:10', now)).toMatchObject({ amount: 148, merchant: 'Amazon_A', category: '쇼핑', channel: 'bank_transfer', incoming: false });
  });
  it('keeps a pay-provider counterparty in WON bank and MG card pushes instead of a bank-word leftover', () => {
    expect(parseCardMessage('우리WON뱅킹 입출금알림 [출금] 카카오페이 44,000원 1002-331-728***계좌 잔액 2,016,950원 11/03 23:14:34', now)).toMatchObject({ amount: 44000, merchant: '카카오페이', channel: 'bank_transfer' });
    expect(parseCardMessage('MG새마을금고 MG체크카드(1*6*) 60,000원 승인 11/03 15:01 네이버페이', now)).toMatchObject({ amount: 60000, merchant: '네이버페이', issuer: '새마을', category: '쇼핑' });
  });
  it('treats a [입금] marker as incoming even after a 입출금알림 header', () => {
    expect(parseCardMessage('우리WON뱅킹 입출금알림 [입금] 체크할인캐시백 8원 1002-331-728***계좌 잔액 2,165,550원 11/03 11:18:22', now)?.incoming).toBe(true);
  });
  it('files a fuel station under 교통 whether it comes as an MG card or an MG bank push', () => {
    expect(parseCardMessage('MG새마을금고 [출금] 30,000원 9003-2867-****-8 잔액 8,656원 11/02 21:12 경일석유(주)덕', now)).toMatchObject({ amount: 30000, category: '교통' });
    expect(parseCardMessage('MG체크카드(1*6*) 29,000원 승인 10/31 12:10 경일석유(주)덕', now)).toMatchObject({ amount: 29000, merchant: '경일석유(주)덕', category: '교통', issuer: '새마을' });
  });
  it('never saves an advertisement, even one quoting a card and an amount', () => {
    const ad = '토스오더 (광고)[고미베이커 수원아이파크시티점] 고객 감사 할인 쿠폰 15,000원 이상 결제 시 휴대폰으로 11/10까지 씨티카드';
    expect(nonTransactionReason(ad)).toBe('광고 안내');
    expect(parseCardMessage(ad, now)).toBeNull();
    expect(nonTransactionReason('[광고] 현대카드 롯데백화점 혜택 안내')).toBe('광고 안내');
  });
  it('tells a pay-wallet transfer to a family member (own pockets) from one sent to someone else', () => {
    const own = ['김기한', '김정은'];
    expect(walletTransfer('우리WON뱅킹 입출금알림 [출금] 토스 김기한 30,000원 1002-331-728***계좌 잔액 2,165,542원 11/02 21:11:23', own)).toEqual({ wallet: '토스', to: '김기한', own: true });
    expect(walletTransfer('[출금] 토스　임환소　　　　 2,000원 1002-331-728***계좌 잔액 1,915,006원 11/05 17:23:25', own)).toEqual({ wallet: '토스', to: '임환소', own: false });
    expect(walletTransfer('우리WON뱅킹 입출금알림 [출금] 토스 김기한 30,000원 1002-331-728***계좌 잔액 2,165,542원 11/02 21:11:23')).toEqual({ wallet: '토스', to: '김기한', own: true }); // no names known: surname fallback
    expect(walletTransfer('우리WON뱅킹 입출금알림 [출금] 토스 수원아이 289,510원 1002-331-728***계좌 잔액 1,876,032원 10/30 09:00:00', own)).toBeNull();
    expect(walletTransfer('우리WON뱅킹 입출금알림 [출금] 우지커피 구로한 8,000원 1002-331-728***계좌 잔액 2,195,542원 11/02 10:33:51', own)).toBeNull();
  });
});

suite('card approval message parsing', () => {
  it('reads the KB multi-line format', () => {
    const p = parseCardMessage('[Web발신]\nKB국민카드 1234승인\n김*한\n48,300원 일시불\n10/27 11:21\n동네마트\n누적1,234,567원', now)!;
    expect(p).toMatchObject({ amount: 48300, date: '2026-10-27', time: '11:21', merchant: '동네마트', issuer: '국민', last4: '1234', cancel: false, installment: '일시불', category: '식비' });
  });
  it('reads a one-line Shinhan format with the running total removed', () => {
    const p = parseCardMessage('신한카드(5678)승인 김*한 220,000원(일시불)10/01 09:10 행복학원 누적2,000,000원', now)!;
    expect(p).toMatchObject({ amount: 220000, date: '2026-10-01', merchant: '행복학원', issuer: '신한', last4: '5678', category: '교육' });
  });
  it('reads Samsung and Hyundai orderings', () => {
    expect(parseCardMessage('[삼성카드]김*한님 10/27 11:21 15,900원 일시불 승인 스타벅스 역삼점', now)).toMatchObject({ amount: 15900, merchant: '스타벅스 역삼점', issuer: '삼성', category: '카페' });
    expect(parseCardMessage('현대카드 승인 김*한 64,000원 3개월 10/26 18:02 올리브영 강남', now)).toMatchObject({ amount: 64000, installment: '3개월', merchant: '올리브영 강남', category: '쇼핑', date: '2026-10-26' });
  });
  it('turns cancellations into refunds and keeps the merchant', () => {
    const p = parseCardMessage('[Web발신]\n롯데카드 승인취소\n김*한\n12,000원\n10/20 13:00\n약국', now)!;
    expect(p.cancel).toBe(true); expect(p.amount).toBe(-12000); expect(p.merchant).toBe('약국'); expect(p.category).toBe('의료');
  });
  it('assigns last year to a date later than today and defaults to today when no date is present', () => {
    expect(parseCardMessage('하나카드 승인 30,000원 12/24 19:30 치킨집', now)!.date).toBe('2025-12-24');
    expect(parseCardMessage('카카오페이 9,500원 결제 완료 카페온', now)!.date).toBe('2026-10-27');
    expect(parseCardMessage('농협카드 2026.09.30 승인 50,000원 주유소', now)).toMatchObject({ date: '2026-09-30', category: '교통', issuer: '농협' });
  });
  it('rejects text without an amount', () => {
    expect(parseCardMessage('오늘 저녁 뭐 먹을까요?', now)).toBeNull();
    expect(parseCardMessage('', now)).toBeNull();
  });
  it('matches the family card by last four digits, then issuer, then the only card', () => {
    const cards = [card('a', '국민 생활비', '끝 1234'), card('b', '신한 쇼핑', '5678')];
    const kb = parseCardMessage('KB국민카드 1234승인 1,000원 10/27 마트', now)!;
    expect(matchCard(kb, cards)).toBe('a');
    expect(matchCard(parseCardMessage('신한카드 승인 1,000원 10/27 마트', now)!, cards)).toBe('b');
    expect(matchCard(parseCardMessage('현대카드 승인 1,000원 10/27 마트', now)!, cards)).toBeNull();
    // 2026-12-09: the only card no longer takes another company's approval (현대 → 국민 card), but a card named without a company does.
    expect(matchCard(parseCardMessage('현대카드 승인 1,000원 10/27 마트', now)!, [cards[0]])).toBeNull();
    expect(matchCard(parseCardMessage('현대카드 승인 1,000원 10/27 마트', now)!, [card('x', '생활비')])).toBe('x');
    expect(matchCard(parseCardMessage('마트 1,000원 결제 10/27', now)!, [cards[0]])).toBe('a');
  });
  it('guesses categories only from the allowed list', () => {
    expect(guessCategory('GS25 수원점')).toBe('식비');
    expect(guessCategory('알 수 없는 가맹점')).toBe('기타');
  });
  it('files loan repayments under 대출, ahead of 관리비·보험·투자 words (2026-11-16)', () => {
    for (const m of ['대출이자', '주택담보대출 원리금', '한빛아파트 담보대출', '보험계약대출 이자', '한국투자캐피탈', '이자납입', '보금자리론', '주택도시기금']) expect(guessCategory(m)).toBe('대출');
    // 이자카야 is a restaurant, 무이자 an installment plan, 김상환·이자영 are people a remittance may name.
    for (const m of ['이자카야 하루', '무이자 6개월', '토스 김상환', '토스 이자영']) expect(guessCategory(m)).not.toBe('대출');
    expect(guessCategory('아파트아이 관리비')).toBe('관리비');
  });
  it('reads a loan interest withdrawal from a bank push (assumed wording, in the layout of real WON pushes)', () => {
    const p = parseCardMessage('우리WON뱅킹 입출금알림 [출금] 대출이자 152,340원 1002-000-000***계좌 잔액 99,999원 11/15 09:00:02', new Date(2026, 10, 16, 10, 0, 0))!;
    expect(p).toMatchObject({ amount: 152340, date: '2026-11-15', time: '09:00', merchant: '대출이자', category: '대출', channel: 'bank_transfer', incoming: false });
  });
});

import { readFileSync } from 'node:fs';
import { cardBill, collectsCard, detectChannel, fingerprintOf, nonTransactionReason, privateChat, walletTransfer } from './cardsms.core';

suite('reward promotion notifications', () => {
  it('uses the NH card header instead of the insurer name as the issuer', () => {
    const raw = '[Web발신]\nNH카드8*6*승인\r\n김*한\r\n25,580원 (일시불)\r\n10/28 17:06\r\n현대해상화재보험(주)';
    const parsed = parseCardMessage(raw, now)!;
    expect(parsed).toMatchObject({ amount: 25580, issuer: '농협', merchant: '현대해상화재보험(주)', category: '보험' });
    expect(matchCard(parsed, [card('nh', '농협카드'), card('hyundai', '현대카드')])).toBe('nh');
  });
  it.each([
    '오늘도 퀴즈 맞히고 최대 10원 받아가세요.',
    '이벤트 참여하고 1,000원 받으세요.',
    '출석 미션을 완료하면 최대 500원을 드려요.',
  ])('does not turn a reward offer into a payment: %s', raw => {
    expect(nonTransactionReason(raw)).toBe('이벤트·리워드 안내');
    expect(parseCardMessage(raw)).toBeNull();
  });
  it('keeps a real payment with a quiz promotion footer', () => {
    const raw = '신한카드(5678)승인 22,000원 일시불 10/30 11:21 동네마트\n퀴즈 맞히고 최대 10원 받아가세요.';
    expect(nonTransactionReason(raw)).toBeNull();
    expect(parseCardMessage(raw)?.amount).toBe(22000);
  });
  it('keeps a marked bank withdrawal with a reward footer', () => {
    const raw = '[출금] 커피앤메이트 1,700원\n1002-000-000***계좌 잔액 99,999원\n퀴즈 맞히고 최대 10원 받아가세요.';
    expect(nonTransactionReason(raw)).toBeNull();
    expect(parseCardMessage(raw)?.amount).toBe(1700);
  });
  it.each([
    '발견했어요. 친구가 떠나기 전에 눌러보세요.',
    '출석 티켓이 충전됐어요. (날씨 체크 알림)',
    '순금 복권 응모장 1장이 생겼어요\n오늘 응모하지 않으면 사라져요. (토스뱅크 알림)',
    '네이버페이 럭키볼 뽑기\n당첨 확률이 올라갔어요. 새로운 럭키볼 뽑으러 가기',
    '오늘 새로 열린 동전 미션 9개\n금요일 동전을 모아보세요. (토스뱅크 알림)',
  ])('classifies observed non-payment engagement notices: %s', raw => {
    expect(nonTransactionReason(raw)).toBe('이벤트·리워드 안내');
    expect(parseCardMessage(raw)).toBeNull();
  });
  it('recognizes decomposed Hangul in an observed point reward', () => {
    const raw = '포인트 도착 🎉\n1원 받았어요'.normalize('NFD');
    expect(nonTransactionReason(raw)).toBe('마일리지·포인트 혜택 안내');
    expect(parseCardMessage(raw)).toBeNull();
  });
  it('reads an actual payment with decomposed Hangul', () => {
    expect(parseCardMessage('신한카드 승인 12,000원 10/30 12:30 동네마트'.normalize('NFD'))).toMatchObject({ amount: 12000, issuer: '신한', merchant: '동네마트' });
  });
  it.each([
    '8원 받았어요'.normalize('NFD'),
    '클릭 한번에 응모하세요!🎵\n수신변경 : 전체메뉴>환경설정>푸시알림설정',
    '구름이 많고 흐린 날씨예요. (날씨 체크 알림)',
    '부가세 예정고지 납부 기한이 3일 남았어요. (토스인컴 알림)',
    '카드로 커피값도 아낄 수 있어요.',
  ])('skips later observed rewards and service notices: %s', raw => {
    expect(nonTransactionReason(raw)).not.toBeNull();
    expect(parseCardMessage(raw)).toBeNull();
  });
  it('keeps a payment when a small reward was also received', () => {
    const raw = '신한카드 승인 12,000원 10/30 12:30 동네마트\n8원 받았어요';
    expect(nonTransactionReason(raw)).toBeNull();
    expect(parseCardMessage(raw)?.amount).toBe(12000);
  });
});
suite('channel rules and the shared copy', () => {
  it('reads a WON bank withdrawal without confusing the masked account or balance with the merchant or amount', () => {
    const raw = '[출금] 커피앤메이트 1,700원\n1002-000-000***계좌 잔액\n99,999원 10/30 12:48:42';
    expect(parseCardMessage(raw, new Date('2026-10-30T13:00:00+09:00'))).toMatchObject({ amount: 1700, merchant: '커피앤메이트', channel: 'bank_transfer', category: '카페', date: '2026-10-30', time: '12:48' });
  });
  it('uses a bank fallback when a withdrawal contains only account metadata', () => {
    expect(parseCardMessage('[출금] 1,700원\n1002-000-000***계좌 잔액 99,999원', now)).toMatchObject({ amount: 1700, merchant: '계좌이체' });
  });
  it('preserves a merchant with a short numeric hyphen', () => {
    expect(parseCardMessage('[출금] 24-7카페 1,700원\n1002-000-000***계좌 잔액 99,999원', now)).toMatchObject({ amount: 1700, merchant: '24-7카페' });
  });
  it('maps 계좌이체 / 잔액 / 누적 to bank, debit and credit', () => {
    expect(detectChannel('우리은행 출금 50,000원 잔액 1,234,567원 자동이체 관리비')).toBe('bank_transfer');
    expect(detectChannel('신한카드 승인 12,000원 잔액 300,000원 동네마트')).toBe('debit');
    expect(detectChannel('KB국민카드 승인 48,300원 누적 1,234,567원')).toBe('credit');
    expect(parseCardMessage('[Web발신] 우리은행 10/27 11:21 출금 350,000원 월세 잔액 1,200,000원', now)).toMatchObject({ channel: 'bank_transfer', amount: 350000, merchant: '월세' });
    expect(parseCardMessage('[Web발신] 우리은행 입금 1,000,000원 급여 잔액 2,000,000원', now)!.incoming).toBe(true);
  });
  it('prefers a card of the detected type when matching', () => {
    const cards = [card('credit', '국민 신용'), { ...card('debit', '국민 체크'), card_type: 'debit' as const }];
    expect(matchCard(parseCardMessage('KB국민카드 승인 1,000원 10/27 마트 누적 50,000원', now)!, cards)).toBe('credit');
    expect(matchCard(parseCardMessage('KB국민체크카드 승인 1,000원 10/27 마트 잔액 50,000원', now)!, cards)).toBe('debit');
  });
  it('fingerprints the same transaction identically regardless of whitespace', () => {
    const a = parseCardMessage('신한카드 승인 1,000원 10/27 11:21 동네 마트', now)!, b = parseCardMessage('신한카드  승인 1,000원  10/27 11:21 동네마트', now)!;
    expect(fingerprintOf(a)).toBe(fingerprintOf(b));
  });
  it('keeps the Deno copy of the parser identical to lib/cardsms.core.ts', () => {
    expect(readFileSync(new URL('../supabase/functions/_shared/cardsms.core.ts', import.meta.url), 'utf8')).toBe(readFileSync(new URL('./cardsms.core.ts', import.meta.url), 'utf8'));
  });
});

suite('Apple Pay transaction trigger text', () => {
  it('reads ₩ and KRW amounts without 원', () => {
    expect(parseCardMessage('거래 ₩12,000 GS25 수원점 현대카드', now)).toMatchObject({ amount: 12000, merchant: 'GS25 수원점', issuer: '현대', category: '식비' });
    expect(parseCardMessage('KRW 48,300 스타벅스 역삼점 10/26 09:10', now)).toMatchObject({ amount: 48300, merchant: '스타벅스 역삼점', date: '2026-10-26' });
  });
});

suite('benefit notices are not payments', () => {
  // Anonymized from a real false positive: the first amount is an accrual rate,
  // and "승인" refers to a corporate merger, not a card transaction.
  const mileageNotice = `[Web발신]
[신한카드] 아시아나항공 마일리지 적립 기준 변경 안내
안녕하세요, 고객님. 신한카드를 이용해 주셔서 감사합니다.
공정거래위원회의 대한항공-아시아나항공 기업결합 승인에 따라,
아시아나 마일리지 제도가 아래와 같이 변경될 예정입니다.
[변경 내용]
▶ 적용 대상 : 아시아나항공 제휴 신한카드 보유 고객
▶ 적용 일자 : 2026년 12월 17일 이용 건부터 적용
▶ 변경 사항 : 카드 이용 마일리지 적립 기준 변경
· 변경 사유 : 공정위 승인 마일리지 전환 비율(1:0.82) 반영
[적용 예시]
· 1,000원당 1.5마일 → 1,000원당 1.23 대한항공 마일리지
· 2,500원당 1.0마일 → 2,500원당 0.82 대한항공 마일리지
궁금하신 사항은 신한카드 고객센터로 문의해 주시기 바랍니다.`;

  it('rejects the Shinhan mileage policy notice that was saved as a 1,000-won expense', () => {
    expect(nonTransactionReason(mileageNotice)).toBe('마일리지·포인트 혜택 안내');
    expect(parseCardMessage(mileageNotice, now)).toBeNull();
  });

  it.each([
    '[신한카드] 마이신한포인트 적립 안내\n이번 달 포인트는 1,000원 상당입니다. 결제 시 사용할 수 있습니다.',
    '[현대카드] M포인트 소멸 예정 안내\n보유 포인트는 1,000원 상당입니다.',
    '[토스] 30,000원 이상 결제 시 1,000원 캐시백을 드려요. 이벤트에 참여해 보세요.',
    '[신한카드] 포인트 1,000원 적립되었습니다.',
    '[신한카드] 10/27까지 이벤트 참여 시 1,000원 결제 할인 혜택을 드립니다.',
    '[신한카드] 포인트 결제가 가능합니다. 1,000원부터 사용하세요.',
    '[신한카드] 1,000원 결제를 하면 포인트를 드려요.',
    '[신한카드] 적립 안내\n지난달 결제 완료 고객에게 1,000원 포인트 지급 예정',
  ])('rejects a reward notification without a completed payment: %s', text => {
    expect(parseCardMessage(text, now)).toBeNull();
    expect(nonTransactionReason(text)).toBe('마일리지·포인트 혜택 안내');
  });

  it('does not use a rate per won as a transaction amount, even outside a reward notice', () => {
    expect(parseCardMessage('적용 예시: 1,000원당 1회 제공', now)).toBeNull();
    expect(parseCardMessage('1,000 원 당 1회 제공', now)).toBeNull();
  });

  it('keeps real approvals with reward footnotes, regardless of message length', () => {
    const text = '[Web발신]\n신한카드(5678)승인\n김*한\n22,000원 일시불\n10/27 11:21\n동네마트\n마일리지 적립 기준 안내: 1,000원당 1마일\n' + '이용 상세 내역은 카드 앱에서 확인하실 수 있습니다.\n'.repeat(30);
    expect(nonTransactionReason(text)).toBeNull();
    expect(parseCardMessage(text, now)).toMatchObject({ amount: 22000, issuer: '신한', cancel: false });
  });

  it('finds the actual payment when a reward rate appears first', () => {
    const text = '마일리지 적립 기준: 1,000원당 1마일\n신한카드 승인 22,000원 10/27 11:21 동네마트';
    expect(parseCardMessage(text, now)).toMatchObject({ amount: 22000 });
  });

  it.each([
    ['토스 스타벅스에서 10,000원 결제되었어요.\n포인트 적립 안내: 100점', 10000],
    ['KB Pay 스타벅스 10,000원 결제\n포인트 적립 예정: 100점', 10000],
    ['카카오페이 결제 완료 10,000원 스타벅스\n포인트 적립 안내: 100점', 10000],
    ['신한카드 승인취소 22,000원 10/27 동네마트\n적립 포인트도 취소됩니다.', -22000],
    ['우리은행 10/27 11:30 출금 50,000원 월세 잔액 100,000원\n포인트 혜택 안내는 앱에서 확인하세요.', 50000],
  ])('keeps a completed payment with a reward mention: %s', (text, amount) => {
    expect(nonTransactionReason(text)).toBeNull();
    expect(parseCardMessage(text, now)).toMatchObject({ amount });
  });
});

// 2026-11-10: the Mac relay forwarded Chrome web pushes from the company work tool (Flow) and three were saved as 신한카드 spending.
suite('work-tool comment notifications', () => {
  it.each([
    'com.google.chrome 현장안전관리 acme.flow.team 김*영님의 댓글 등록 업무명 : 방한용품 구매 내용 : 11/10 신한6877카드 - 127,000원 결제완료 (이미지)',
    'com.google.chrome 현장안전관리 flow.team 김*영님의 댓글 등록 업무명 : 방한용품 구매 내용 : 11/10 신한6877 - 436,800원 쿠팡 결제완료 (이미지)',
    '[실행] ○○센터 김*영님의 댓글 등록 업무명 : 자재 구매 내용 : 11/10 신한 - 3,959,500원 입금완료 (전자결재 승인완료)',
  ])('never saves a quoted company payment: %s', text => {
    expect(nonTransactionReason(text)).toBe('업무 도구 알림');
    expect(parseCardMessage(text, now)).toBeNull();
  });
  it('still reads a real card approval that only shares the words 등록 or 업무', () => {
    expect(parseCardMessage('신한카드 승인 홍*동 4,500원 일시불 10/27 08:15 업무용품마트', now)).toMatchObject({ amount: 4500 });
    expect(parseCardMessage('KB국민카드 홍*동님 10/27 12:34 차량등록사업소 10,000원 승인되었습니다', now)).toMatchObject({ amount: 10000 });
  });
});

// Card-app push notifications (iOS 27 Shortcuts "알림" trigger / Mac relay / Galaxy) arrive as title + body joined by the ingest function.
// The company name sits in the title and the body is a sentence, so these differ from SMS layouts.
suite('card-app push notification parsing', () => {
  it('reads KB Pay style: name, date, merchant, then amount with a sentence ending', () => {
    const p = parseCardMessage('KB국민카드 홍*동님 10/27 12:34 스타벅스 10,000원 승인되었습니다', now)!;
    expect(p).toMatchObject({ amount: 10000, date: '2026-10-27', time: '12:34', merchant: '스타벅스', issuer: '국민', cancel: false, category: '카페' });
  });
  it('reads Shinhan SOL style with installment and a two-word merchant', () => {
    const p = parseCardMessage('신한카드 승인 홍*동 4,500원 일시불 10/27 08:15 스타벅스 역삼점', now)!;
    expect(p).toMatchObject({ amount: 4500, merchant: '스타벅스 역삼점', issuer: '신한', installment: '일시불' });
  });
  it('reads Toss / KakaoPay / NaverPay sentences ("…에서 N원 결제되었어요")', () => {
    expect(parseCardMessage('토스 스타벅스에서 10,000원 결제되었어요', now)).toMatchObject({ amount: 10000, merchant: '스타벅스', issuer: '토스', channel: 'unknown' });
    expect(parseCardMessage('카카오페이 결제 완료 스타벅스 10,000원 결제', now)).toMatchObject({ merchant: '스타벅스', issuer: '카카오페이' });
    expect(parseCardMessage('네이버페이 결제완료 10,000원 스타벅스 결제가 완료되었습니다', now)).toMatchObject({ merchant: '스타벅스', issuer: '네이버페이' });
  });
  it('reads Hyundai / Samsung / Lotte orderings', () => {
    expect(parseCardMessage('현대카드 승인 12,000원 (일시불) 올리브영 10/27 19:02', now)).toMatchObject({ amount: 12000, merchant: '올리브영', issuer: '현대', category: '쇼핑', time: '19:02' });
    expect(parseCardMessage('삼성카드 홍*동님 10/27 13:10 7,900원 승인 GS25 서초점', now)).toMatchObject({ amount: 7900, merchant: 'GS25 서초점', issuer: '삼성', category: '식비' });
    expect(parseCardMessage('[롯데카드] 승인 홍*동 25,000원 10/27 18:40 쿠팡', now)).toMatchObject({ amount: 25000, merchant: '쿠팡', issuer: '롯데', category: '쇼핑' });
  });
  it('drops the app name even when it leads the merchant (KB Pay, SOL페이)', () => {
    expect(parseCardMessage('KB Pay 스타벅스 10,000원 결제', now)).toMatchObject({ merchant: '스타벅스', issuer: '국민' });
    expect(parseCardMessage('SOL페이 승인 3,000원 메가커피', now)).toMatchObject({ merchant: '메가커피', issuer: '신한' });
  });
  it('treats a push cancellation as a refund', () => {
    expect(parseCardMessage('KB국민카드 승인취소 10,000원 10/27 12:40 스타벅스', now)).toMatchObject({ amount: -10000, cancel: true, merchant: '스타벅스' });
  });
  it('fingerprints the same purchase identically whether it came as SMS or as an app push', () => {
    const sms = parseCardMessage('[Web발신]\nKB국민카드 1234승인\n김*한\n10,000원 일시불\n10/27 12:34\n스타벅스\n누적1,234,567원', now)!;
    const push = parseCardMessage('KB국민카드 홍*동님 10/27 12:34 스타벅스 10,000원 승인되었습니다', now)!;
    expect(fingerprintOf(sms)).toBe(fingerprintOf(push));
  });
});

// Real layouts from the family's collected notifications (2026-11-12 ~ 11-15); names, merchants and amounts changed.
suite('2026-11-16 audit: NH 알림톡 merchant, notices saved as payments, card bills', () => {
  const nov = new Date(2026, 10, 16, 11, 0, 0);
  const nh = (amount: string, when: string, merchant: string) => `NH농협카드\nNH농협카드8*6*승인\n김*한\n${amount}\n${when}\n${merchant}\n[고객센터]1588-1600`;
  const bank = (line: string) => `우리WON뱅킹 우리WON뱅킹 입출금알림\n${line} 1002-000-000***계좌 잔액 43,046원 11/13 16:39:41`;

  it('reads the merchant line of an NH 알림톡, not the customer-centre footer', () => {
    expect(parseCardMessage(nh('150,000원 체크', '11/14 12:20', '한빛치과'), nov)).toMatchObject({ amount: 150000, date: '2026-11-14', time: '12:20', merchant: '한빛치과', issuer: '농협', category: '의료', channel: 'debit' });
    expect(parseCardMessage(`카카오톡 ${nh('104,800원 체크', '11/14 17:42', '주식회사 한빛상사')}`, nov)).toMatchObject({ merchant: '주식회사 한빛상사', issuer: '농협', channel: 'debit' });
  });
  it('keeps a pay provider or an issuer-like company as the NH merchant', () => {
    expect(parseCardMessage(`카카오톡 ${nh('61,200원 할부4개월', '11/15 19:15', '네이버페이')}`, nov)).toMatchObject({ amount: 61200, merchant: '네이버페이', issuer: '농협', category: '쇼핑', channel: 'credit', installment: '4개월' });
    expect(parseCardMessage(`카카오톡 ${nh('25,580원 일시불', '11/15 09:10', '현대해상화재보험(주)')}`, nov)).toMatchObject({ merchant: '현대해상화재보험(주)', issuer: '농협', category: '보험' });
  });
  it('drops a customer-centre footer from other card messages too', () => {
    expect(parseCardMessage('KB국민카드 1234승인\n홍*동\n10,000원 일시불\n11/15 12:34\n스타벅스\n고객센터 1588-1688', nov)).toMatchObject({ merchant: '스타벅스', issuer: '국민' });
  });
  it.each([
    ['토스 카드값 안내\n내일 123,450원이 나갈 예정이에요.', '결제 예정·한도 안내'],
    ['토스 신용 OX퀴즈\n정답 맞히면 5원 받아요.', '이벤트·리워드 안내'],
  ])('does not save a notice as a payment: %s', (raw, reason) => {
    expect(nonTransactionReason(raw)).toBe(reason);
    expect(parseCardMessage(raw, nov)).toBeNull();
  });
  it('reads a withdrawal to a card company as an account movement from the bank, and as that card\'s bill', () => {
    const p = parseCardMessage(bank('[출금] 삼성카드(주) 123,450원'), nov)!;
    expect(p).toMatchObject({ amount: 123450, date: '2026-11-13', time: '16:39', merchant: '삼성카드(주)', issuer: '우리', channel: 'bank_transfer', incoming: false });
    expect(cardBill(p)).toEqual({ issuer: '삼성', title: '삼성카드 대금' });
    expect(matchCard(p, [card('s', '삼성카드')])).toBeNull(); // an account movement is never matched to a card
  });
  it.each([['신한카드', '신한'], ['케이비국민카드', '국민'], ['KB카드', '국민'], ['NH카드', '농협'], ['비씨카드', 'BC'], ['현대카드 주식회사', '현대'], ['롯데카드결제대금', '롯데']])('names the bill of %s', (merchant, issuer) => {
    expect(cardBill({ merchant, channel: 'bank_transfer', incoming: false, cancel: false })).toEqual({ issuer, title: `${issuer}카드 대금` });
  });
  it('does not call these a card bill', () => {
    expect(cardBill(parseCardMessage(bank('[입금] 삼성카드(주) 12,000원'), nov)!)).toBeNull();                      // money back from the card company
    expect(cardBill(parseCardMessage(bank('[출금] 커피앤메이트 1,700원'), nov)!)).toBeNull();                        // an ordinary merchant
    expect(cardBill(parseCardMessage('삼성카드 홍*동님 11/13 13:10 7,900원 승인 GS25 서초점', nov)!)).toBeNull();   // a purchase on the card
    for (const merchant of ['현대아울렛', '삼성카드 포인트몰', '카카오페이', '카드']) expect(cardBill({ merchant, channel: 'bank_transfer', incoming: false, cancel: false })).toBeNull();
  });
  it('knows whether a card\'s purchases are collected one by one', () => {
    const collected = [nh('61,200원 할부4개월', '11/15 19:15', '네이버페이'), '김기한 님, 현대 네이버 승인 \r\n76,000원 일시불, 11/14 12:53 \r\n한빛에프앤씨 \r\n누적861,226원', bank('[출금] 삼성카드(주) 123,450원'), null];
    expect(collectsCard('농협', collected)).toBe(true);
    expect(collectsCard('현대', collected)).toBe(true);
    expect(collectsCard('삼성', collected)).toBe(false); // only its bill was seen: that withdrawal is the spending
    expect(collectsCard('신한', [])).toBe(false);
    expect(collectsCard('신한', ['[신한카드(2987)승인] 김*한\n12,300원(일시불)11/05 12:30\n가맹점명: 한빛마트 [신한카드 1544-7000]'])).toBe(true);
    expect(collectsCard('농협', ['[Web발신]\nNH카드8*6*승인\n김*한\n25,580원 (일시불)\n10/28 17:06\n한빛보험(주)'])).toBe(true);
  });
  it('does not take a merchant name for a collected card (a wrong yes would hide the bill as a transfer)', () => {
    const hyundaiAtSamsungShop = '김기한 님, 현대 네이버 승인 \r\n76,000원 일시불, 11/14 12:53 \r\n삼성디지털프라자 \r\n누적861,226원';
    const tossAtLotteMart = '12,000원 결제\n페이스페이 (올바른POINT체크, 일시불) · 롯데마트 수원점';
    expect(collectsCard('삼성', [hyundaiAtSamsungShop])).toBe(false);
    expect(collectsCard('현대', [hyundaiAtSamsungShop])).toBe(true);
    expect(collectsCard('롯데', [tossAtLotteMart])).toBe(false);
  });
  it('does not take a 체크카드 purchase for a billed card', () => {
    expect(collectsCard('우리', ['[Web발신]\n우리카드(6322)체크승인\n김*한님\n148원 \n11/02 10:14\n지급가능액2,203,542원\nAmazon_AWS'])).toBe(false);
    expect(collectsCard('농협', [nh('150,000원 체크', '11/14 12:20', '한빛치과')])).toBe(false);
    expect(collectsCard('농협', [nh('150,000원 체크', '11/14 12:20', '한빛치과'), nh('61,200원 할부4개월', '11/15 19:15', '네이버페이')])).toBe(true);
  });
});

// 카카오톡 is a collected app only because card companies send their 알림톡 through it; a conversation must not be stored at all.
// Names and texts are made up; the layouts follow the family's inbox (2026-11-11 ~ 11-16: 230 conversations beside 3 approvals).
suite('2026-11-16: KakaoTalk keeps card-company notifications only', () => {
  const nhTalk = 'NH농협카드\nNH농협카드8*6*승인\n김*한\n150,000원 체크\n11/14 12:20\n한빛치과\n[고객센터]1588-1600';
  it('keeps a card company, bank or pay service 알림톡', () => {
    expect(privateChat('카카오톡', nhTalk)).toBe(false);
    for (const sender of ['NH농협카드', '신한카드', 'KB국민카드', '현대카드', '삼성카드', '롯데카드', '우리카드', '하나카드', 'BC카드', '카카오페이', '네이버페이', '카카오뱅크', '토스뱅크', '토스', 'MG새마을금고', '[NH농협카드]'])
      expect(privateChat('카카오톡', `${sender}\n이번 달 결제 예정 금액을 확인하세요.`), sender).toBe(false);
  });
  it.each([
    ['a one-to-one chat', '홍길동\n오늘 저녁 뭐 먹을까'],
    ['a chat that mentions money', '홍길동\n어제 밥값 30,000원 보냈어'],
    ['a chat that talks about a payment', '홍길동\n카드 결제 50,000원 했어 승인 문자 왔지?'],
    ['a group chat', '가족방\n홍길동\n사진 3장을 보냈습니다.'],
    ['a room named after a card', '신한카드 쓰는 사람들\n홍길동\n이번 달 혜택 뭐 있어요?'],
    ['a contact filed under an insurer', '보험 김설계 지점장\n고객님 갱신 안내드립니다 월 35,000원입니다'],
    ['a delivery notice', '우체국\n(우체국 배달예정) 오늘 14~16시 배달 예정입니다.'],
    ['an order service advertisement', '토스오더\n(광고)[한빛베이커리] 3,000원 쿠폰이 도착했어요'],
  ])('drops %s', (_label, text) => {
    expect(privateChat('카카오톡', text)).toBe(true);
  });
  it('keeps a text with a transaction\'s own marks whoever sent it', () => {
    expect(privateChat('카카오톡', '홍길동\n[신한카드(1234)승인] 김*한\n12,300원(일시불)11/05 12:30\n한빛마트')).toBe(false); // a forwarded approval
    expect(privateChat('com.kakao.kakaotalkmac', 'NH농협카드 NH농협카드8*6*승인 김*한 150,000원 체크 11/14 12:20 한빛치과 [고객센터]1588-1600')).toBe(false); // the Mac relay joins the lines
    expect(privateChat('카카오톡', '홍길동\n[출금] 얘기 들었어?')).toBe(true); // a mark without an amount is talk
  });
  it('recognises the chat app under its other names and leaves every other app alone', () => {
    for (const app of ['카카오톡', 'KakaoTalk', 'com.kakao.talk', 'com.kakao.kakaotalkmac']) expect(privateChat(app, '홍길동\n안녕'), app).toBe(true);
    for (const app of ['', '토스', '현대카드', '우리WON뱅킹', '카카오페이', '카카오뱅크']) expect(privateChat(app, '홍길동\n안녕'), app).toBe(false);
  });
  it('does not file a company whose name was cut at 주식회 under 투자', () => {
    const cut = parseCardMessage('신한카드 [신한카드(2987)승인] 김*한\n- 승인금액: 1,000원(일시불)\n- 승인일시: 11/11 15:02\n- 가맹점명: 한빛인프라 주식회\n\n[신한카드 1544-7000]', new Date(2026, 10, 16, 11, 0, 0));
    expect(cut).toMatchObject({ amount: 1000, merchant: '한빛인프라 주식회', issuer: '신한' });
    expect(cut!.category).not.toBe('투자');
    expect(guessCategory('주식회사 한빛상사')).not.toBe('투자');
    expect(guessCategory('토스증권 해외주식')).toBe('투자');
  });
});

suite('December 2026 notifications', () => {
  const dec = new Date(2026, 11, 9, 12, 0, 0);
  it.each(['머니알림\n지금 누르면 최대 20원 받아요.', '실시간 1위\n토스쇼핑 1위 상품을 9090원에 만날 수 있어요'])('a 토스 advert is not a payment: %s', text => {
    expect(parseCardMessage(`토스 ${text}`, dec)).toBeNull();
  });
  it('슈퍼SOL withdrawals are titled by the counterparty, not the app', () => {
    expect(parseCardMessage('슈퍼SOL 출금\n1,000원 토스페이 입출금(4870)\r\n12.01 09:26', dec)).toMatchObject({ merchant: '토스페이', amount: 1000, date: '2026-12-01', time: '09:26', issuer: '신한', channel: 'bank_transfer', incoming: false });
  });
  it('a 슈퍼SOL deposit stays incoming although the account is called 입출금', () => {
    expect(parseCardMessage('슈퍼SOL 입금\n30,000원 김기한 입출금(4870)\n12.05 10:00', dec)).toMatchObject({ incoming: true, merchant: '김기한' });
  });
  it('keeps a real approval that mentions an offer', () => {
    expect(parseCardMessage('신한카드(0351)승인 김*한 12,000원(일시불)12/09 12:30 백청우칼국수 누적 120,000원 최대 5,000원 받는 이벤트', dec)).toMatchObject({ amount: 12000 });
  });
});
