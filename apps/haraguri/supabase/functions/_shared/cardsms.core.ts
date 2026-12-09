// Pure parser for Korean card/bank payment messages. No imports: the same file is copied to
// supabase/functions/_shared/cardsms.core.ts for the ingest function (a test asserts both copies are identical).
// '투자' is money moved into stocks/funds: it carries kind 'transfer' (never counted as spending) but keeps its own label and icon.
export const CATEGORY_LABELS = ['식비','카페','생활','교육','교통','의료','여행','쇼핑','통신','보험','관리비','대출','세금','상품권','투자','기타'];
export type Channel = 'credit' | 'debit' | 'bank_transfer' | 'unknown';
export type ParsedCardMessage = {
  amount: number; date: string; time?: string; merchant: string; issuer?: string; last4?: string;
  cancel: boolean; installment?: string; category: string; channel: Channel; incoming: boolean;
};

const ISSUERS: [RegExp, string][] = [
  [/KB\s*국민|국민|KB\s*Pay|KBPay/i, '국민'], [/신한|SOL\s*페이|쏠페이|슈퍼\s*SOL|SOL\s*뱅크/i, '신한'], [/삼성/, '삼성'], [/현대/, '현대'], [/롯데/, '롯데'], [/우리/, '우리'], [/하나/, '하나'],
  [/MG\s*체크|새마을금고/i, '새마을'], [/NH\s*농협|농협/, '농협'], [/\bBC\b|비씨/, 'BC'], [/씨티|시티/, '씨티'], [/IBK\s*기업|기업/, '기업'], [/카카오뱅크/, '카카오뱅크'], [/토스뱅크/, '토스뱅크'], [/케이뱅크/, '케이뱅크'],
  [/카카오페이/, '카카오페이'], [/토스/, '토스'], [/네이버페이/, '네이버페이'], [/페이코/, '페이코'], [/새마을/, '새마을'], [/수협/, '수협'],
];
const CATEGORY_RULES: [RegExp, string][] = [
  // 대출 (2026-11-16): loan repayments and interest. First, so 아파트 담보대출 is not 관리비, 보험계약대출 not 보험, 한국투자캐피탈 not 투자.
  // Bare 이자 and 상환 stay out: 이자카야 is a restaurant, 무이자 an installment plan, and 김상환·이자영 are people a remittance may name.
  [/대출|원리금|이자\s*납[입부]|보금자리론|주택금융공사|주택도시기금|캐피탈|카드론/, '대출'],
  [/증권|키움|미래에셋|NH투자|한국투자|삼성증권|KB증권|신한투자|대신증권|유안타|토스증권|카카오페이증권|업비트|빗썸|코인원|주식(?!회)|펀드|ETF|적립식/i, '투자'], // 주식회사 is a company suffix, not a trade — and card companies cut it short ("나이스인프라 주식회", 2026-11-11)
  // 카페 is split out of 식비 (2026-11-04): coffee is the family's most frequent small spend and was invisible inside 식비.
  [/카페|커피|coffee|cafe|스타벅스|투썸|빽다방|바나프레소|메가커피|컴포즈|이디야|할리스|폴바셋|텐퍼센트|파스쿠찌|공차|던킨|배스킨|설빙|베이커리|빵|파리바게뜨|뚜레쥬르|와플|디저트|케이크|도넛|마카롱|빙수/i, '카페'],
  [/마트|식자재|편의점|GS25|CU|세븐일레븐|이마트|홈플러스|코스트코|쿠팡이츠|배달|배민|요기요|식당|음식점|치킨|피자|맥도날드|버거킹|롯데리아|맘스터치|서브웨이|교촌|BBQ|BHC|도미노|푸라닭|김밥|분식|국밥|냉면|초밥|스시|족발|보쌈|횟집|정육|과일|반찬|추어정|추어탕|고기|삼겹|갈비|한식|중식|일식|포차|술집|호프|맥주|소주/i, '식비'],
  [/약국|병원|의원|치과|한의원|소아과|청소년과|내과|외과|피부과|안과|이비인후과|정형외과|산부인과|가정의학과|보건소|메디|클리닉/, '의료'],
  [/주유|주유소|석유|오일뱅크|SK에너지|GS칼텍스|S-?OIL|충전소|택시|버스|지하철|코레일|SRT|주차|파킹|parking|톨게이트|하이패스|카카오T|쏘카|그린카/i, '교통'],
  [/다이소|세탁|빨래|미용|헤어|이발|목욕|사우나|찜질|꽃집|철물|세차|생활용품|무인양품|이케아|IKEA|한샘/i, '생활'],
  [/쿠팡|네이버|11번가|지마켓|G마켓|옥션|SSG|무신사|올리브영|알리|테무|아마존|amazon|백화점|아울렛/i, '쇼핑'],
  [/SKT|SK텔레콤|KT\b|LG\s*U|유플러스|통신|알뜰폰/i, '통신'],
  [/학원|교육|문구|서점|교보|예스24|알라딘|학습지|어린이집|유치원/i, '교육'],
  [/보험/, '보험'], [/관리비|아파트|도시가스|한전|전기요금|수도/, '관리비'], [/세금|국세|지방세|위택스|홈택스/, '세금'],
  [/호텔|항공|대한항공|아시아나|제주항공|진에어|여행|펜션|리조트|에어비앤비|야놀자|여기어때/i, '여행'],
  [/상품권|기프트/, '상품권'],
];

export function guessCategory(merchant: string) {
  const hit = CATEGORY_RULES.find(([re]) => re.test(merchant));
  return hit ? hit[1] : '기타';
}
const pad = (n: number) => String(n).padStart(2, '0');
const WON_AMOUNT = /(\d{1,3}(?:,\d{3})+|\d+)\s*원(?!\s*당)/;
const CURRENCY_AMOUNT = /(?:₩|KRW)\s*(\d{1,3}(?:,\d{3})+|\d+)/;
const PAYMENT_AMOUNT = `(?:${WON_AMOUNT.source}|${CURRENCY_AMOUNT.source})`;
const PAID_AMOUNT = new RegExp(`${PAYMENT_AMOUNT}\\s*(?:[이가을를]\\s*)?(?:결제|승인(?:취소)?|출금|입금|이체|송금)(?=\\s*(?:[.!。\\n]|$|(?:가|이)?\\s*(?:완료|취소|되었|됐|하였|했)|\\d{1,2}[/:.]|\\())`, 'i');
const SERVICE_FOOTER = /\[?\s*고객\s*센터\s*\]?\s*[:：]?\s*\d{2,4}-\d{3,4}(?:-\d{4})?/g;
const TRANSFER_AMOUNT = new RegExp(`(?:출금|입금|이체|송금|승인취소)\\s*[:：]?\\s*${PAYMENT_AMOUNT}`, 'i');
const COMPLETED_AMOUNT = new RegExp(`(?:결제|구매|사용|출금|입금|이체|송금)(?:가|이)?\\s*완료\\s*[:：]?\\s*${PAYMENT_AMOUNT}`, 'i');

// Channel rules agreed with the family: 계좌이체·출금 → 계좌, '잔액' → 체크카드, '누적' → 신용카드.
export function detectChannel(text: string): Channel {
  if (/체크카드|체크\s*승인|체크\s*[,)]|원\s*체크\s*(?:\n|$)/.test(text)) return 'debit'; // NH 알림톡 writes "200,000원 체크" on its own line
  if (/신용카드|할부|\d{1,2}개월/.test(text)) return 'credit';
  if (/누적/.test(text)) return 'credit';
  // A bank's own "[출금] …" line is an account movement whoever it names: "[출금] 삼성카드(주)" pays a card bill from the account
  // (2026-11-13: the 카드 in the counterparty's name made it a 체크카드 purchase).
  if (/\[(?:출금|입금)\]/.test(text)) return 'bank_transfer';
  if (/잔액/.test(text) && !/카드/.test(text) && /이체|출금|송금|자동이체|계좌/.test(text)) return 'bank_transfer';
  if (/잔액/.test(text)) return 'debit';
  if (/이체|송금|출금|자동이체|계좌/.test(text) && !/카드/.test(text)) return 'bank_transfer';
  if (/카드/.test(text)) return 'credit';
  return 'unknown';
}

// 카카오톡 carries the card companies' 알림톡 ("NH농협카드 … 승인") next to every private conversation, and the phone forwards them
// all. A conversation is none of the ledger's business, so the collector drops it before anything is stored (2026-11-16: 230 chat
// notifications sat in hg_inbox beside 3 card approvals). Two things are kept: a notification whose sender line (the first line)
// is a card company, bank or pay service by name, and — whoever sent it — a text carrying a transaction's own marks (a masked
// card number with 승인, or "[출금]") together with an amount. The sender must match as a whole line: a chat room called
// "신한카드 쓰는 사람들" or a contact saved as "보험 …" is still a conversation.
const CHAT_APP = /카카오톡|kakao[.\s]*talk/i;
const FINANCE_SENDER = /^\[?\s*(?:(?:NH\s*농협|농협|NH|KB\s*국민|국민|KB|신한|삼성|현대|롯데|우리|하나|BC|비씨|씨티|IBK\s*기업|IBK|기업|수협|카카오|토스|케이|네이버|SSG|스마일)\s*(?:카드|은행|뱅크|페이|pay)|(?:MG\s*)?새마을금고|신협|토스|페이코|PAYCO)\s*\]?$/i;
const TRANSACTION_MARK = /카드\s*\(?[\d*]{2,12}\)?\s*(?:해외\s*)?승인|\[(?:출금|입금|승인(?:취소)?|결제(?:취소)?)\]/;
export function privateChat(app: string, raw: string): boolean {
  if (!CHAT_APP.test(app)) return false;
  const text = raw.normalize('NFKC').replace(/\r/g, '').trim();
  if (FINANCE_SENDER.test(text.split('\n')[0].trim())) return false;
  return !(TRANSACTION_MARK.test(text) && (WON_AMOUNT.test(text) || CURRENCY_AMOUNT.test(text)));
}

// Benefit messages quote amounts and even "승인" (e.g. a merger approval).
// Keep genuine payments with reward footnotes, but never turn a reward notice into an expense.
export function nonTransactionReason(raw: string): string | null {
  raw = raw.normalize('NFKC'); // NFKC also folds full-width letters (Ａｍａｚｏｎ) and ㈜ so later rules see plain text
  // Anything a sender labels as an advertisement (토스오더 coupons, card promotions) is never a transaction, whatever amounts it quotes.
  if (/[(\[]\s*광고\s*[)\]]/.test(raw)) return '광고 안내';
  // A colleague's comment relayed by a work tool (Flow web push "김*영님의 댓글 등록 업무명 : … 신한6877카드 - 127,000원 결제완료")
  // quotes the company's payment, not the family's (2026-11-10: three of these were saved as 신한카드 spending).
  if (/님의\s*(?:댓글|답글|글)\s*등록|업무명\s*[:：]|\bflow\.team\b/.test(raw)) return '업무 도구 알림';
  const benefit = /마일리지|포인트|적립률|적립\s*기준|적립금|캐시백|혜택/.test(raw);
  const rewardOffer = /(?:퀴즈|이벤트|출석|미션|응모|정답|참여)[\s\S]*(?:받아가|받으세요|받아요|받을\s*수|드려요|드립니다|당첨|추첨|증정)/.test(raw) // 받아요: "신용 OX퀴즈 정답 맞히면 5원 받아요" was saved as a 5원 payment (2026-11-13)
    || /친구가\s*떠나기\s*전에\s*눌러보세요|출석\s*티켓이\s*충전|복권\s*응모장|럭키볼\s*뽑기|동전\s*미션[\s\S]*동전을\s*모아보세요|클릭\s*한번에\s*응모하세요|카드로\s*커피값도\s*아낄\s*수\s*있어요/.test(raw);
  // 토스 머니알림 "지금 누르면 최대 20원 받아요" and the like: a button offering money is not a payment (2026-12-02, saved as 20원).
  const tapOffer = /최대\s*[\d,]+\s*원\s*(?:받|드려|드립|적립|캐시백)|(?:누르면|눌러\s*보면|탭하면|들어오면)[\s\S]{0,30}[\d,]+\s*원[\s\S]{0,10}(?:받아요|받으세요|받을\s*수|드려요|드립니다)/.test(raw);
  // 토스쇼핑 "1위 상품을 9090원에 만날 수 있어요": a price in an advert (2026-12-03, saved as a 9,090원 expense).
  const shoppingAd = /[\d,]+\s*원에\s*(?:만날\s*수|만나\s*보세요|만나요|득템|모셔\s*가세요|살\s*수\s*있어요)/.test(raw);
  const receivedReward = /[\d,]+\s*원\s*(?:받았어요|받았습니다|적립(?:됐어요|되었습니다)?(?:\s|$))/.test(raw)
    || /[\d,]+\s*원[을를]?[\s\S]*통장[\s\S]*넣어드렸어요/.test(raw);
  const priceNotice = /[\d,]+\s*원에서\s*[\d,]+\s*원으로\s*내렸어요/.test(raw);
  const serviceNotice = /날씨\s*체크\s*알림|납부\s*기한이\s*\d+일\s*남았어요/.test(raw);
  // Statements, scheduled debits and limit changes quote big amounts but no money has moved yet (golden set 2026-11-05:
  // 결제예정금액 1,234,560원 · 한도 5,000,000원 상향 · 자동납부 예정 65,000원 were all being saved as spending).
  // "카드값 안내 · 내일 296,868원이 나갈 예정이에요" (토스, 2026-11-12) is the same kind of notice in spoken form: the withdrawal
  // itself arrives the next day as a bank push, so saving the notice counted the card bill twice.
  const scheduleNotice = /결제\s*예정\s*(?:금액|액)|청구\s*(?:예정\s*)?금액|(?:자동\s*납부|자동\s*이체|출금|납부|결제)\s*예정\s*(?:안내|일|금액)?|(?:나갈|빠져나갈|출금될|결제될|이체될|납부될|청구될)\s*예정|명세서|(?:이용\s*)?한도[가를이는]?\s*(?:[\d,]+\s*원?\s*(?:으로|로)?\s*)?(?:상향|하향|변경|조정|증액|감액|안내)/.test(raw);
  if (!benefit && !rewardOffer && !tapOffer && !shoppingAd && !receivedReward && !serviceNotice && !priceNotice && !scheduleNotice) return null;
  const text = raw.replace(/(누적|잔액|잔여|한도|가용|포인트|적립)\s*[:：]?\s*[\d,]+\s*원?/g, ' ');
  const hasAmount = WON_AMOUNT.test(text) || CURRENCY_AMOUNT.test(text);
  const cardApproval = /(?:카드|페이|Pay)\s*(?:\(?[\d*]{2,12}\)?\s*)?(?:해외\s*)?승인(?:취소)?/i.test(text);
  const markedTransaction = /\[(?:출금|입금|승인(?:취소)?|결제(?:취소)?)\]/.test(text);
  if (hasAmount && (cardApproval || markedTransaction || PAID_AMOUNT.test(text) || TRANSFER_AMOUNT.test(text) || COMPLETED_AMOUNT.test(text))) return null;
  return benefit ? '마일리지·포인트 혜택 안내' : rewardOffer || tapOffer ? '이벤트·리워드 안내' : shoppingAd ? '쇼핑 광고' : receivedReward ? '입금·리워드 안내' : priceNotice ? '가격 인하 안내' : scheduleNotice ? '결제 예정·한도 안내' : '생활·납부 예정 안내';
}

export function parseCardMessage(raw: string, now = new Date()): ParsedCardMessage | null {
  const text = raw.normalize('NFKC').replace(/\r/g, '').replace(/\[?\s*Web발신\s*\]?/gi, ' ').trim();
  if (!text || nonTransactionReason(text)) return null;
  // A [입금] marker counts wherever it sits: WON bank pushes lead with "입출금알림", whose 출금 must not override it.
  // Money someone sent the family ("김*한님이 30,000원을 보냈어요", "…원을 받았어요") is income, not a purchase.
  const flow = text.replace(/입출금/g, ' '); // 슈퍼SOL names the account "입출금(4870)" in deposits too
  const incoming = /\[입금\]/.test(text) || (/입금/.test(flow) && !/출금|승인|결제/.test(flow))
    || (/님이\s*(?:송금한\s*)?[\d,]+\s*원[을를]?\s*(?:보냈|송금했|입금했)|[\d,]+\s*원[을를]\s*받았/.test(text) && !/승인|결제/.test(text));
  // Running totals and balances are not the transaction amount.
  const cleaned = text.split('\n').filter(line => !nonTransactionReason(line)).join('\n').replace(/(누적|잔액|잔여|한도|가용|포인트|적립)\s*[:：]?\s*[\d,]+\s*원?/g, ' ');
  const amountMatch = cleaned.match(WON_AMOUNT) ?? cleaned.match(CURRENCY_AMOUNT); // Per-won reward rates are not transaction amounts.
  if (!amountMatch) return null;
  const amount = Number(amountMatch[1].replace(/,/g, ''));
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const cancel = /취소/.test(cleaned);

  let date: string | null = null;
  const full = cleaned.match(/(20\d{2})[.\-/]\s?(\d{1,2})[.\-/]\s?(\d{1,2})/);
  const short = cleaned.match(/(?:^|[^\d:])(\d{1,2})[/.](\d{1,2})(?=\s|\(|일|$|[^\d/.:])/);
  const korean = cleaned.match(/(\d{1,2})월\s*(\d{1,2})일/);
  const pick = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31) ? `${y}-${pad(m)}-${pad(d)}` : null;
  if (full) date = pick(Number(full[1]), Number(full[2]), Number(full[3]));
  else {
    const m = short ? Number(short[1]) : korean ? Number(korean[1]) : null;
    const d = short ? Number(short[2]) : korean ? Number(korean[2]) : null;
    if (m && d) {
      let year = now.getFullYear();
      if (m > now.getMonth() + 1 || (m === now.getMonth() + 1 && d > now.getDate())) year -= 1; // last December's message pasted in January
      date = pick(year, m, d);
    }
  }
  if (!date) date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timeMatch = cleaned.match(/(\d{1,2}):(\d{2})/);
  const time = timeMatch ? `${pad(Number(timeMatch[1]))}:${timeMatch[2]}` : undefined;
  // An explicit NH card header outranks a merchant such as 현대해상, also behind an app name (the 알림톡 arrives as "카카오톡 NH농협카드 …").
  // A bank push names its bank before the [출금] marker; what follows is the counterparty (삼성카드(주), 현대아울렛), never the issuer.
  const nhApproval = /NH\s*(?:농협)?\s*카드[\d*]*\s*(?:승인|취소)/i.test(cleaned);
  const marker = cleaned.search(/\[(?:출금|입금)\]/);
  const issuerScope = marker >= 0 ? cleaned.slice(0, marker) : cleaned;
  const issuer = /^MG\s*체크/i.test(cleaned) ? '새마을' : nhApproval || /^\[?NH\s*(?:농협)?\s*카드/i.test(cleaned) ? '농협' : ISSUERS.find(([re]) => re.test(issuerScope))?.[1];
  const last4 = cleaned.match(/\((\d{4})\)|(\d{4})\s*(?:승인|사용|결제|취소)|끝\s*(\d{4})|\*+(\d{4})/)?.slice(1).find(Boolean);
  const installment = cleaned.match(/일시불|\d{1,2}개월/)?.[0];
  const channel = detectChannel(text);

  // Whatever is left after removing the known tokens is the merchant; the last surviving fragment wins.
  const stripped = cleaned
    .replace(SERVICE_FOOTER, ' ') // "[고객센터]1588-1600" closes an NH 알림톡; as the last line it used to become the merchant (2026-11-14)
    .replace(amountMatch[0], ' ').replace(/(?:₩|KRW)\s*[\d,]+/g, ' ')
    .replace(/(20\d{2})[.\-/]\s?\d{1,2}[.\-/]\s?\d{1,2}/g, ' ').replace(/(?:^|[^\d:])\d{1,2}[/.]\d{1,2}(?=\s|\(|일|$|[^\d/.:])/g, ' ').replace(/\d{1,2}월\s*\d{1,2}일/g, ' ')
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ')
    // Bank push messages put a masked account after the merchant. It is metadata,
    // and must not become the last surviving merchant fragment.
    .replace(/(?:계좌(?:번호)?\s*[:：]?\s*)?(?:[\d*]+-){2,}[\d*]+(?:\s*계좌(?:번호)?)?/g, ' ')
    .replace(/\(\d{4}\)|\*+\d{4}|\d{4}(?=\s*(?:승인|사용|결제|취소))|끝\s*\d{4}/g, ' ')
    .replace(/[가-힣]\*+[가-힣]*\s*님?|고객님|님/g, ' ')
    .replace(/(KB\s*국민|KB\s*Pay|KBPay|SOL\s*페이|쏠페이|NH\s*농협|IBK\s*기업|카카오뱅크|토스뱅크|카카오페이|네이버페이|케이뱅크|국민|신한|삼성|현대(?!해상)|롯데|우리|하나|농협|비씨|BC|씨티|시티|기업|토스|페이코|새마을|수협)\s*(체크|신용)?\s*(카드|은행|페이|Pay)?/gi, ' ')
    // "(주)" is part of a company name (현대해상화재보험(주)), so only other brackets are removed.
    .replace(/해외승인|승인취소|결제취소|승인|취소|환불|일시불|\d{1,2}개월|할부|체크|신용|카드|결제|완료|사용|출금|자동이체|이체|송금|입금|알림|안내|\[|\]|\((?!주\))|(?<!\(주)\)|【|】/g, ' ')
    .replace(/되었습니다|됐습니다|되었어요|됐어요|하였습니다|했습니다|했어요|되었음|감사합니다|입니다|에서|으로|님의/g, ' ') // push-notification sentence endings
    .replace(/[|·•▶►>]/g, ' ');
  const fragments = stripped.split(/\n/).flatMap(line => line.split(/\s{2,}/)).map(s => s.replace(/\s+/g, ' ').trim()).filter(s => /[가-힣A-Za-z0-9]{2,}/.test(s));
  // Bank and MG notices place their merchant after the timestamp. Preserve it
  // before issuer removal (현대아울렛 and 네이버페이 are merchant names here).
  const timestampMerchant = /^(?:MG\s*새마을금고\s*)?(?:\[(?:출금|입금)\]|MG\s*체크)/i.test(cleaned)
    ? cleaned.match(/\d{1,2}:\d{2}(?::\d{2})?\s+([^\n]+)$/)?.[1]?.trim() : undefined;
  // WON bank pushes put the counterparty right after [출금] ("[출금] 카카오페이 44,000원"), before the amount and the masked account.
  // Read it there, before provider names (카카오페이·네이버페이) get stripped below as issuer words.
  const bankMerchant = cleaned.match(/\[(?:출금|입금)\]\s*([^\d\n]{2,}?)\s*[\d,]+\s*원/)?.[1]?.trim();
  // 슈퍼SOL (신한은행) pushes: "출금\n1,000원 토스페이 입출금(4870)\n12.01 09:26". Without this the app name became the title.
  const solMerchant = cleaned.match(/[\d,]+\s*원\s+([^\n]+?)\s+(?:입출금|저축예금|보통예금|예금)\s*\(\d{4}\)/)?.[1]?.trim();
  const facepayMerchant = cleaned.match(/페이스페이\s*\([^)]*\)\s*[·•]\s*([^\n]+)/)?.[1]?.trim();
  // Shinhan approvals name the merchant explicitly ("가맹점명: 롯데마트 [신한카드 1544-7000]"); without this the trailing phone number won.
  const namedMerchant = cleaned.match(/가맹점(?:명)?\s*[:：]\s*([^\[\]\n]+?)\s*(?=\[|\n|$)/)?.[1]?.trim();
  // NH농협카드 approvals are one field per line: header, name, amount, "11/14 12:20", merchant, then the footer. Read the merchant on
  // the line after the date-time, before provider names are stripped as issuer words (the merchant can be 네이버페이).
  const nhMerchant = nhApproval ? cleaned.match(/\d{1,2}[/.]\d{1,2}\s+\d{1,2}:\d{2}[^\n]*\n([^\n]+)/)?.[1]?.replace(SERVICE_FOOTER, ' ').trim() : undefined;
  const merchant = (namedMerchant || bankMerchant || solMerchant || facepayMerchant || timestampMerchant || nhMerchant || fragments[fragments.length - 1] || '').replace(/^(?!\(주\))[^가-힣A-Za-z0-9]+|[^가-힣A-Za-z0-9)]+$/g, '').replace(/\s[가이은는을를의로에]$/, '').slice(0, 60)
    || (channel === 'bank_transfer' ? '계좌이체' : '카드 결제');
  return { amount: cancel ? -amount : amount, date, time, merchant, issuer, last4, cancel, installment, category: guessCategory(merchant), channel, incoming };
}

// Stable key for de-duplicating the same message delivered twice (SMS + KakaoTalk notification, or a retry).
// Source-agnostic: the same purchase arriving as SMS, app push, KakaoTalk alert or Mac relay collides on one key.
export function fingerprintOf(parsed: ParsedCardMessage) {
  return `pay:${parsed.date}:${parsed.time ?? ''}:${parsed.amount}:${parsed.merchant.replace(/\s+/g, '').toLowerCase().slice(0, 4)}`;
}

export function describe(parsed: ParsedCardMessage) {
  const where = parsed.channel === 'bank_transfer' ? (parsed.issuer ? `${parsed.issuer}은행 이체` : '계좌이체') : parsed.issuer ? `${parsed.issuer}${parsed.channel === 'debit' ? '체크' : ''}카드${parsed.last4 ? `(${parsed.last4})` : ''}` : parsed.channel === 'debit' ? '체크카드' : '';
  return [where, `${Math.abs(parsed.amount).toLocaleString('ko-KR')}원${parsed.cancel ? ' 취소' : ''}`, parsed.date.slice(5).replace('-', '/') + (parsed.time ? ` ${parsed.time}` : ''), parsed.merchant].filter(Boolean).join(' · ');
}

// A bank withdrawal through a pay wallet ("[출금] 토스 임환소 2,000원") prints the wallet and the person the money went to.
// Sent to a family member's own name (top-up, own account at another bank) it is money moved between pockets; sent to
// anyone else it is spending. Without known names fall back to "surname + 1–2 syllables"; longer words are merchants (토스 수원아이…).
const SURNAMES = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구라진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용';
export type WalletTransfer = { wallet: string; to: string; own: boolean };
export function walletTransfer(raw: string, ownNames: readonly string[] = []): WalletTransfer | null {
  const m = raw.normalize('NFKC').match(/\[출금\]\s*(토스|카카오페이|네이버페이|페이코|카카오뱅크|토스뱅크|케이뱅크)\s*([가-힣]{2,3})\s+[\d,]+\s*원/);
  if (!m) return null;
  const to = m[2];
  const names = ownNames.map(n => n.normalize('NFKC').replace(/\s+/g, '')).filter(Boolean);
  return { wallet: m[1], to, own: names.length ? names.includes(to) : SURNAMES.includes(to[0]) };
}

// Paying a card bill: a bank withdrawal whose counterparty is a card company ("[출금] 삼성카드(주) 296,868원", 2026-11-13).
// Whether it is spending depends on the ledger: when that card's purchases are already collected one by one, the bill is the
// same money a second time and belongs with transfers; when they are not, the bill is the only trace of that spending.
const CARD_COMPANY = /^(KB국민|케이비국민|KB|국민|신한|삼성|현대|롯데|우리|하나|NH농협|농협|NH|BC|비씨|씨티|IBK기업|기업|수협)카드(?:결제|이용)?(?:대금)?$/i;
export type CardBill = { issuer: string; title: string };
export function cardBill(parsed: Pick<ParsedCardMessage, 'merchant' | 'channel' | 'incoming' | 'cancel'>): CardBill | null {
  if (parsed.channel !== 'bank_transfer' || parsed.incoming || parsed.cancel) return null;
  const company = parsed.merchant.normalize('NFKC').replace(/\(주\)|주식회사|\s+/g, '').match(CARD_COMPANY)?.[1];
  if (!company) return null;
  const issuer = ISSUERS.find(([re]) => re.test(company))?.[1] ?? (/^NH$/i.test(company) ? '농협' : /^KB$/i.test(company) ? '국민' : null);
  return issuer ? { issuer, title: `${issuer}카드 대금` } : null;
}
// True when the family's collected messages include a purchase approved on that issuer's card. Deliberately strict, because a
// wrong "yes" hides real spending: the card must be named before the word 승인 ("[신한카드(2987)승인]", "현대 네이버 승인"), so a
// merchant further down (삼성디지털프라자, 롯데마트) never counts; and it must be a credit approval, because a 체크카드 purchase leaves
// the account at once and is never billed (우리카드(6322)체크승인 says nothing about a 우리카드 bill).
const CARD_NAME: Record<string, RegExp> = { 국민: /KB|국민/i, 농협: /NH|농협/i, BC: /BC|비씨/i, 기업: /IBK|기업/i, 씨티: /씨티|시티/ };
export function collectsCard(issuer: string, rawTexts: readonly (string | null | undefined)[]): boolean {
  const name = CARD_NAME[issuer] ?? new RegExp(issuer);
  return rawTexts.some(raw => {
    if (!raw) return false;
    const text = raw.normalize('NFKC'), at = text.indexOf('승인');
    if (at < 0 || !name.test(text.slice(0, at))) return false;
    const p = parseCardMessage(raw);
    return !!p && p.channel === 'credit' && !p.incoming;
  });
}

// Family-taught rules: the longest keyword contained in the merchant name wins.
export function matchRule<T extends { keyword: string; category: string; scope?: string | null }>(merchant: string, rules: T[] | null | undefined): T | null {
  const m = merchant.replace(/\s+/g, '').toLowerCase();
  let best: T | null = null;
  for (const r of rules ?? []) { const k = r.keyword.replace(/\s+/g, '').toLowerCase(); if (k && m.includes(k) && (!best || k.length > best.keyword.replace(/\s+/g, '').length)) best = r; }
  return best;
}
