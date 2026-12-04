// 재현 2회차: 지난달(11월) 근태 마감 전 '지급 승인' → 서버 거절 문구 확인(거절되므로 저장 없음). 마감 상태가 '마감했어요'면 누르지 않고 끝낸다.
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);const {chromium}=require(process.argv[2]||process.env.PLAYWRIGHT_CORE);
const BASE='https://admin.itdot.co.kr';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const page=await browser.newPage({viewport:{width:375,height:667}});
 await page.goto(`${BASE}/login?demo=care`);await page.waitForURL(u=>u.pathname==='/',{timeout:60000});
 await page.goto(`${BASE}/attendance-history?month=2026-11`,{waitUntil:'networkidle'});
 if((await page.locator('main').innerText()).includes('이 달 근태를 마감했어요')){console.log('11월이 마감돼 있어 중단');process.exit(0);}
 await page.goto(`${BASE}/payroll?month=2026-11`,{waitUntil:'networkidle'});
 const row=page.locator('main div').filter({hasText:'이민준'}).filter({has:page.getByRole('button',{name:/지급 승인/})}).last();
 await row.getByRole('button',{name:/지급 승인/}).scrollIntoViewIfNeeded();await row.getByRole('button',{name:/지급 승인/}).click();await page.waitForTimeout(3500);
 console.log('결과:',(await row.locator('[role=alert]').allInnerTexts()).join('/'));
 await page.screenshot({path:'docs/review/2026-12-04/shots/admin/T6R-approve-before-close.png'});
}finally{await browser.close();}
