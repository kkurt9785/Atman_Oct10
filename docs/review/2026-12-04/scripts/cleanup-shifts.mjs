// 정리: 요양병원 시연에서 이번 점검으로 만든 특정 날짜 공고를 '취소하기 → 취소 확정'으로 닫는다(시연에서 허용된 동작).
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);const {chromium}=require(process.argv[2]);
const md=process.argv[3]||'12/6';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const page=await browser.newPage({viewport:{width:375,height:667}});
 await page.goto('https://admin.itdot.co.kr/login?demo=care');await page.waitForURL(u=>u.pathname==='/',{timeout:60000});
 await page.goto('https://admin.itdot.co.kr/shifts',{waitUntil:'networkidle'});
 const dump=async()=>(await page.locator('main').innerText()).replace(/\s+/g,' ');
 console.log('BEFORE',(await dump()).slice(0,1500));
 for(let i=0;i<5;i++){
  const btns=page.getByRole('button',{name:'취소하기',exact:true});
  let done=false;
  for(let j=0;j<await btns.count();j++){
   const b=btns.nth(j);
   const cardText=await b.evaluate(el=>{let n=el;for(let k=0;k<8&&n;k++){n=n.parentElement;if(n&&/\d+\/\d+ \(/.test(n.innerText)&&n.innerText.length<600)return n.innerText;}return '';});
   if(cardText.includes(`${md} (`)){await b.scrollIntoViewIfNeeded();await b.click();await page.getByRole('button',{name:'취소 확정'}).first().click();await page.waitForTimeout(3500);await page.reload({waitUntil:'networkidle'});console.log('cancelled one:',cardText.replace(/\s+/g,' ').slice(0,120));done=true;break;}
  }
  if(!done)break;
 }
 console.log('AFTER',(await dump()).slice(0,1500));
}finally{await browser.close();}
