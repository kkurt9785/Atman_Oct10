// 되돌리기 시도(화면 동작만): ① 요양병원 11월 근태 '마감 풀기' ② 단기 시연 근무 건에서 점검A·점검B '빼기' ③ 요양병원 '점검용 직원' 퇴사 처리 펼치기만(시연 차단 여부 확인)
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);const {chromium}=require(process.argv[2]||process.env.PLAYWRIGHT_CORE);
const BASE='https://admin.itdot.co.kr';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const enter=async(demo)=>{const ctx=await browser.newContext({viewport:{width:375,height:667}});const p=await ctx.newPage();p.on('dialog',d=>d.accept());await p.goto(`${BASE}/login?demo=${demo}`);await p.waitForURL(u=>u.pathname==='/',{timeout:60000});return p;};
try{
 let p=await enter('care');
 await p.goto(`${BASE}/attendance-history?month=2026-11`,{waitUntil:'networkidle'});
 const f=p.locator('form').filter({has:p.locator('input[name="action"][value="reopen"]')});
 if(await f.count()){await f.locator('input[name="reason"]').fill('점검 후 원래대로 되돌림');await f.getByRole('button',{name:'마감 풀기'}).click();await p.waitForTimeout(3500);console.log('마감 풀기:',(await f.locator('[role=status],[role=alert]').allInnerTexts()).join('/'));}
 await p.reload({waitUntil:'networkidle'});console.log('11월 마감 상태:',(await p.locator('main').innerText()).match(/이 달 근태를 마감했어요|마감하지 않은 근태예요|마감할 수 있어요/)?.[0]);
 p=await enter('gigworker');
 await p.goto(`${BASE}/gig-work/20261112-0000-4000-8000-0000000000a3`,{waitUntil:'networkidle'});
 for(const name of ['점검A','점검B']){const li=p.locator('li').filter({hasText:name}).first();if(!(await li.count()))continue;await li.getByRole('button',{name:'빼기'}).click();await p.waitForTimeout(3000);console.log(name,'빼기:',(await p.locator('[role=status],[role=alert]').allInnerTexts()).join('/').slice(0,120));}
 await p.reload({waitUntil:'networkidle'});console.log('참여자:',(await p.locator('main').innerText()).match(/참여자 \d+명/)?.[0],'점검A 남음:',await p.getByText('점검A').count()>0);
}finally{await browser.close();}
