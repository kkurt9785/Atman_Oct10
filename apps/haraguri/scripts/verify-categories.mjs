// Demo-mode check of the ledger categories (2026-11-16: 대출 next to 관리비) and of editing a transfer into an expense.
// Safe against production: it only uses "로그인 없이 미리보기" (local state) and aborts every non-read request to Supabase.
//   node scripts/verify-categories.mjs <playwright-core path> [base url] [screenshot dir]
//   e.g. node scripts/verify-categories.mjs /Users/kihankim/lumenix/main/node_modules/playwright-core https://haraguri.vercel.app
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const [, , pw = 'playwright-core', base = 'http://127.0.0.1:3004', shots = ''] = process.argv;
const { chromium } = require(pw);
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const errors = []; const blocked = [];
const step = m => console.log(`PASS: ${m}`);
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.route(/supabase\.co\//, r => { const m = r.request().method(); if (['GET', 'HEAD', 'OPTIONS'].includes(m)) return r.continue(); blocked.push(`${m} ${new URL(r.request().url()).pathname}`); return r.abort(); });
  await page.goto(base);
  await page.getByRole('button', { name: '로그인 없이 미리보기' }).click();
  await page.getByRole('heading', { name: '우리의 하루를 함께.' }).waitFor();
  const dialog = page.getByRole('dialog');
  const chips = () => dialog.getByRole('group', { name: '분류', exact: true });
  const save = () => dialog.getByRole('button', { name: '저장하기' }).click();
  const row = title => page.locator('.finance-expense').filter({ hasText: title });
  await page.getByRole('navigation', { name: '모바일 메뉴' }).getByRole('button', { name: '가계부' }).click();

  // 1) The expense form offers 관리비 and 대출 side by side.
  await page.getByRole('button', { name: '지출 기록', exact: true }).click();
  const names = (await chips().getByRole('button').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
  const bare = names.map(n => n.split(' ').pop());
  assert.ok(bare.includes('관리비') && bare.includes('대출'), 'both chips exist');
  assert.equal(bare.indexOf('대출'), bare.indexOf('관리비') + 1, '대출 sits right after 관리비');
  assert.ok(names.find(n => n.endsWith('대출')).startsWith('🏦'), '대출 has its icon');
  step(`form shows ${names.length} chips: ${names.join(' | ')}`);

  // 2) A loan repayment saved under 대출 shows the tag in the feed.
  await dialog.getByLabel('금액 (원)', { exact: true }).fill('850000');
  await dialog.getByLabel('사용처·내용').fill('주택담보대출 이자');
  await chips().getByRole('button', { name: /대출/ }).click();
  if (shots) await dialog.screenshot({ path: `${shots}/categories-1-form.png` });
  await save();
  await row('주택담보대출 이자').getByRole('button', { name: /🏦\s*대출/ }).waitFor();
  step('saved a 대출 expense; feed row shows 🏦 대출');

  // 3) 관리비 works the same way.
  await page.getByRole('button', { name: '지출 기록', exact: true }).click();
  await dialog.getByLabel('금액 (원)', { exact: true }).fill('182000');
  await dialog.getByLabel('사용처·내용').fill('11월 관리비');
  await chips().getByRole('button', { name: /관리비/ }).click();
  await save();
  await row('11월 관리비').getByRole('button', { name: /🏠\s*관리비/ }).waitFor();
  step('saved a 관리비 expense; feed row shows 🏠 관리비');

  // 4) The 2026-11-15 case: a transfer to one's own name ("토스 이체 · 김기한"), then edited into a 대출 expense.
  await page.getByRole('button', { name: '지출 기록', exact: true }).click();
  await dialog.getByRole('group', { name: '종류' }).getByRole('button', { name: '자금 이동', exact: true }).click();
  await dialog.getByLabel('금액 (원)', { exact: true }).fill('1530000');
  await dialog.getByLabel('사용처·내용').fill('토스 이체 · 김기한');
  await save();
  await row('토스 이체 · 김기한').getByText('자금 이동 · 집계 제외', { exact: true }).waitFor();
  await page.getByRole('button', { name: '토스 이체 · 김기한 수정' }).click();
  await dialog.getByRole('group', { name: '종류' }).getByRole('button', { name: '지출', exact: true }).click();
  await chips().getByRole('button', { name: /대출/ }).click();
  await save();
  await row('토스 이체 · 김기한').getByRole('button', { name: /🏦\s*대출/ }).waitFor();
  assert.equal(await row('토스 이체 · 김기한').getByText('자금 이동 · 집계 제외', { exact: true }).count(), 0, 'no longer a transfer');
  step('transfer row edited into a 대출 expense');

  // 5) That edit taught no rule from the person's name; a normal merchant title still teaches one.
  await page.getByRole('button', { name: '지출 기록', exact: true }).click();
  const loanPressed = () => chips().getByRole('button', { name: /대출/ }).getAttribute('aria-pressed');
  await dialog.getByLabel('사용처·내용').fill('김기한');
  assert.equal(await loanPressed(), 'false', '김기한 does not jump to 대출');
  await dialog.getByLabel('사용처·내용').fill('토스 이체 · 김기한');
  assert.equal(await loanPressed(), 'false', 'the wallet title does not jump to 대출');
  await dialog.getByLabel('사용처·내용').fill('주택담보대출 원금');
  assert.equal(await loanPressed(), 'true', 'the learned merchant word selects 대출');
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  step('no rule learned from the own-name transfer; merchant rule still learned');
  if (shots) await page.screenshot({ path: `${shots}/categories-2-feed.png`, fullPage: true });

  // 6) Monthly card: 대출 has its own bar and counts as a fixed cost.
  const views = page.getByRole('group', { name: '가계부 보기' });
  const more = views.getByRole('button', { name: '더 보기 ▾' }); if (await more.count()) await more.click();
  await views.getByRole('button', { name: '리포트', exact: true }).click();
  await page.getByRole('list', { name: '분류별 지출' }).getByText('대출', { exact: false }).first().waitFor();
  const cardText = (await page.locator('.month-card').first().innerText()).replace(/\s+/g, ' ');
  const man = cardText.match(/고정비 ([\d.,]+)만 빼면 생활비/); // the card speaks in 만 원
  assert.ok(man, 'fixed-cost sentence present');
  const fixed = Math.round(Number(man[1].replace(/,/g, '')) * 10000);
  assert.ok(fixed >= 850000 + 1530000 + 182000 - 5000, `fixed costs include the loan and maintenance rows (${fixed})`);
  if (shots) await page.screenshot({ path: `${shots}/categories-3-report.png`, fullPage: true });
  step(`monthly card shows a 대출 bar; fixed costs ${fixed.toLocaleString('ko-KR')}원 include it`);

  // 7) Budget form has a line for each.
  await page.locator('.month-card .big-three button').click(); // the card's 예산 cell opens the form whether or not a budget exists
  await dialog.getByRole('heading', { name: '예산 설정' }).waitFor();
  for (const c of ['대출', '관리비']) assert.equal(await dialog.locator(`input[name="budget_${c}"]`).count(), 1, `budget input for ${c}`);
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  step('budget form lists 대출 and 관리비');

  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal overflow');
  assert.deepEqual(errors, [], 'no page errors');
  assert.deepEqual(blocked, [], 'demo mode sent no write to the server');
  console.log(`ALL PASS (${base}) · page errors 0 · server writes 0`);
} finally {
  await browser.close();
}
