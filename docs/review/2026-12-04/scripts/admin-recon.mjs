// 관리자 사용성 검증 사전 정찰: 운영 배포본에 요양병원 시연으로 들어가 주요 화면의 글자만 읽는다. 저장·제출·발송 없음.
// 실행: node docs/review/2026-12-04/scripts/admin-recon.mjs <playwright-core 경로> [demo=care]
import {createRequire} from 'node:module';
import {writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.argv[2]||'playwright-core');
const demo=process.argv[3]||'care';
const out=path.resolve('docs/review/2026-12-04/scripts/out');await mkdir(out,{recursive:true});
const BASE='https://admin.itdot.co.kr';
const pages=(process.argv[4]||'/,/staff,/applications,/workforce,/more,/timesheet,/payroll,/shifts,/operations,/notifications,/leave,/attendance-history,/more/operations').split(',');
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const ctx=await browser.newContext({viewport:{width:375,height:667},serviceWorkers:'block',locale:'ko-KR',timezoneId:'Asia/Seoul'});
 const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`${BASE}/login?demo=${demo}`);
 await page.waitForURL(u=>u.pathname==='/',{timeout:60000});
 let dump='';
 for(const p of pages){
  await page.goto(BASE+p,{waitUntil:'networkidle',timeout:60000}).catch(e=>dump+=`\n[goto fail ${p}] ${e.message}\n`);
  const text=await page.locator('body').innerText().catch(()=>'');
  const links=await page.$$eval('a[href]',as=>as.map(a=>`${a.innerText.replace(/\s+/g,' ').trim().slice(0,40)} -> ${a.getAttribute('href')}`));
  const buttons=await page.$$eval('button,summary',bs=>bs.map(b=>b.innerText.replace(/\s+/g,' ').trim().slice(0,40)).filter(Boolean));
  dump+=`\n\n===== ${p} -> ${new URL(page.url()).pathname}${new URL(page.url()).search} =====\n${text}\n--- links ---\n${links.join('\n')}\n--- buttons ---\n${buttons.join(' | ')}\n`;
 }
 await writeFile(path.join(out,`recon-${demo}.txt`),dump+`\n\nERRORS: ${JSON.stringify(errors)}`);
 console.log('done',demo,errors.length);
}finally{await browser.close();}
