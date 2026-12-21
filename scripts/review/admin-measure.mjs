// 잇닿 관리자 사용성 재측정 스크립트 (itdot-admin-audit, 2026-12-04 정리본)
// 운영 배포본 admin.itdot.co.kr 에 공개 시연 입구(?demo=care / ?demo=gigworker)로만 들어가 375×667 에서 과업 T1~T6 경로를 누르고
// 과업별 클릭·화면·입력 칸·스크린샷 경로를 JSON 으로 낸다.
// 쓰기 동작(등록·제출·승인·발송·삭제·취소)은 누르지 않는다. 마지막 저장 버튼은 '누를 버튼'으로만 세고(planned) 실제로 누르지 않는다.
// 실행: node scripts/review/admin-measure.mjs <결과 폴더>
//   예: node scripts/review/admin-measure.mjs docs/review/2026-12-05
//   결과 <결과 폴더>/admin-measure.json, 스크린샷 <결과 폴더>/shots/admin/. 결과 JSON 이 이미 있으면 멈춘다(지난 결과 = 기준값).
//   지난번과 비교: node scripts/review/measure-diff.mjs <지난 JSON> <이번 JSON>
//   playwright-core·실행 인자 규칙은 measure-common.mjs
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {loadChromium, resolveOut, closeAndExit} from './measure-common.mjs';
const chromium=loadChromium();
const {json:OUT,shots:SHOTS}=resolveOut('admin');
const BASE=process.env.ADMIN_BASE||'https://admin.itdot.co.kr';
const VIEW={width:375,height:667};
await mkdir(SHOTS,{recursive:true});

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const results={measuredAt:new Date().toISOString(),base:BASE,viewport:VIEW,shotsDir:SHOTS,tasks:{}};

async function session(demo){
 const ctx=await browser.newContext({viewport:VIEW,deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:'block',locale:'ko-KR',timezoneId:'Asia/Seoul'});
 const page=await ctx.newPage();page.on('dialog',d=>d.dismiss());
 if(demo){await page.goto(`${BASE}/login?demo=${demo}`);await page.waitForURL(u=>u.pathname==='/',{timeout:60000});await page.waitForLoadState('networkidle').catch(()=>{});}
 return {ctx,page};
}
function meter(task,page){
 const r={clicks:0,plannedClicks:0,inputs:0,screens:[],screenshots:[],steps:[],findings:{},ok:true};
 const where=()=>{const u=new URL(page.url());return u.pathname+u.search;};
 const screen=(label)=>{const k=label??where();if(r.screens.at(-1)!==k)r.screens.push(k);};
 // 화면이 '불러오는 중…'인 채로 세면 있는 것도 없다고 나온다(2026-12-04 재측정에서 T5 가 그렇게 틀렸다). 사라질 때까지 기다리고,
 // 3초 넘게 걸린 화면은 slowLoads 에 경로만 남긴다(그 자체가 사장님이 기다리는 화면이다).
 const settle=async()=>{
  await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
  const t=Date.now();
  await page.getByText('불러오는 중').first().waitFor({state:'hidden',timeout:30000}).catch(()=>{r.ok=false;r.error=`30초가 지나도 불러오는 중: ${where()}`;});
  if(Date.now()-t>3000){r.findings.slowLoads??=[];if(!r.findings.slowLoads.includes(where()))r.findings.slowLoads.push(where());}
  await page.waitForTimeout(300);screen();
 };
 return {r,screen,settle,
  async click(loc,label,{nav=true}={}){await loc.first().waitFor({state:'visible',timeout:20000});await loc.first().scrollIntoViewIfNeeded();const before=page.url();await loc.first().click();r.clicks++;r.steps.push(`클릭 ${label}`);if(nav){await page.waitForURL(u=>u.toString()!==before,{timeout:8000}).catch(()=>{});await settle();}},
  planned(label){r.plannedClicks++;r.steps.push(`(누를 버튼, 안 누름) ${label}`);},
  // shown: 잴 때마다 바뀌는 값(날짜)은 단계 이름에 그대로 넣지 않는다 — 넣으면 화면이 그대로여도 비교표에 '달라짐'으로 나온다(2026-12-07).
  async fill(loc,v,label,shown=v){await loc.first().scrollIntoViewIfNeeded();await loc.first().fill(v);r.inputs++;r.steps.push(`입력 ${label}=${shown}`);},
  async select(loc,v,label){await loc.first().selectOption(v);r.inputs++;r.steps.push(`선택 ${label}=${v}`);},
  async shot(name){const f=path.join(SHOTS,`${task}-${name}.png`);await page.screenshot({path:f});r.screenshots.push(f);},
  set(k,v){r.findings[k]=v;},
 };
}
const top=async(loc)=>{const b=await loc.first().boundingBox().catch(()=>null);return b?Math.round(b.y):null;};
async function run(task,demo,fn){
 const {ctx,page}=await session(demo);const m=meter(task,page);if(demo)m.screen();
 try{await fn(page,m);}catch(e){m.r.ok=false;m.r.error=e.message.split('\n')[0];await m.shot('error').catch(()=>{});}
 m.r.screenCount=m.r.screens.length;results.tasks[task]=m.r;await ctx.close();
 console.log(task,JSON.stringify({clicks:m.r.clicks,planned:m.r.plannedClicks,inputs:m.r.inputs,screens:m.r.screenCount,ok:m.r.ok}));
}

try{
 await run('T1',null,async(page,m)=>{
  await page.goto(`${BASE}/login`,{waitUntil:'networkidle'});m.screen();await m.shot('login');
  m.set('careButtonTop',await top(page.getByRole('button',{name:/요양병원/})));
  await m.click(page.getByRole('button',{name:/요양병원/}),'요양병원 시연',{nav:false});
  await page.waitForURL(u=>u.pathname==='/',{timeout:60000});await m.settle();await m.shot('home');
  const todo=page.getByText('확인이 필요한 업무',{exact:true});
  m.set('todoTitleTop',await top(todo));m.set('todoInFirstView',(await top(todo))<VIEW.height);
  const main=await page.locator('main').innerText();
  m.set('homeMentionsCredential',/(자격|면허)/.test(main));
  m.set('shortageCard',(main.match(/\d+명 부족[\s\S]{0,30}?명 중 등록 \d+명/)||[''])[0].replace(/\s+/g,' '));
  m.set('todoItems',(await page.locator('a').filter({hasText:/\d+건/}).allInnerTexts()).map(t=>t.replace(/\s+/g,' ')).filter(t=>t.length<90));
  await todo.scrollIntoViewIfNeeded();await m.shot('home-todo');
 });
 await run('T2',  'care',async(page,m)=>{
  await m.click(page.locator('nav a[href="/staff"]'),'하단 탭 직원');
  await m.click(page.locator('a[href="#staff-register"]'),'＋ 직원 등록',{nav:false});await page.waitForTimeout(700);
  if(!(await page.locator('details#staff-register').evaluate(d=>d.open)))await m.click(page.locator('details#staff-register > summary'),'등록 폼 펼치기',{nav:false});
  const form=page.locator('details#staff-register form');
  m.set('formHeightPx',await form.evaluate(f=>Math.round(f.getBoundingClientRect().height)));
  m.set('visibleFields',await form.evaluate(f=>[...f.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(e=>e.offsetParent!==null).length));
  await m.fill(form.locator('input[name="name"]'),'측정용','이름');
  await m.select(form.locator('select[name="role"]'),'na','직종');
  await m.select(form.locator('select[name="engagement_type"]'),'regular','근무 형태');
  const pay=form.locator('input[name="pay_rate"]');
  const deferred=!(await pay.count());
  m.set('payDeferred',deferred);
  if(deferred){
   await form.getByText('나중에 채우기',{exact:true}).waitFor({state:'visible'});
   await form.scrollIntoViewIfNeeded();await m.shot('staff-registration');
  }else{
   await m.fill(pay,'2800000','세전 월급');
   m.set('roundSalaryValid',await pay.evaluate(e=>e.checkValidity()));
   m.set('roundSalaryMessage',await pay.evaluate(e=>e.validationMessage));
   for(const v of ['3000000','2500000'])m.set(`salary${v}Valid`,await pay.evaluate((e,x)=>{e.value=x;return e.checkValidity();},v));
   await pay.scrollIntoViewIfNeeded();await m.shot('salary-validation');
  }
  if(!(await form.evaluate(f=>f.checkValidity())))throw new Error('직원 등록에 필요한 입력이 남았어요.');
  m.planned('직원 등록하기');m.planned(deferred?'등록 직후 카카오·메시지로 초대':'새 직원 카드의 초대 보내기');
  m.set('existingInviteCards',await page.getByRole('button',{name:'초대 보내기'}).count());
 });
 await run('T2B','gigworker',async(page,m)=>{
  await m.click(page.locator('nav a[href="/gig-work"]'),'하단 탭 근무');
  await m.click(page.locator('a[href^="/gig-work/2"]').first(),'근무 건');
  const batch=page.locator('form').filter({hasText:'새 사람 초대'});
  const names=batch.getByRole('textbox',{name:/^(?:\d+번째 사람 )?이름$/});
  await names.first().waitFor({state:'visible'});
  m.set('initialRows',await names.count());
  await m.fill(names.nth(0),'측정A','1번째 이름');
  if(await names.count()===1)await m.click(batch.getByRole('button',{name:'+ 한 명 더'}),'+ 한 명 더',{nav:false});
  await m.fill(names.nth(1),'측정B','2번째 이름');
  await batch.getByRole('button',{name:'2명 등록하고 초대 만들기'}).waitFor({state:'visible'});
  m.set('submitLabel',(await batch.locator('button').last().innerText()).trim());
  await batch.scrollIntoViewIfNeeded();await m.shot('batch-form');
  m.planned('2명 등록하고 초대 만들기');m.planned('첫 번째 초대 보내기');m.planned('두 번째 초대 보내기');
  m.set('capacity',(await page.goto(`${BASE}/staff`,{waitUntil:'networkidle'}).then(()=>page.getByText(/현장별 등록 한도/).first().innerText()).catch(()=>'')).trim());
 });
 await run('T3','care',async(page,m)=>{
  // 2026-12-09 부터 홈이 '자격 확인 필요 N건'을 확인할 사람이 있을 때만 세우고 그 목록으로 바로 연다(표시: 처리할 일 카드의 data-credential-check).
  // 새 홈이면 줄이 없을 때 확인할 사람이 없다는 뜻이라 필터를 찾아 누르지 않는다. 옛 홈이면 12/07 처럼 필터를 눌러 확인한다.
  const newHome=(await page.locator('[data-credential-check]').count())>0;
  const credLine=page.locator('a[href="/applications?filter=needs_check"]');
  m.set('newHome',newHome);m.set('homeCredentialLine',await credLine.count());
  if(newHome){
   if(await credLine.count())await m.click(credLine,'홈 자격 확인 필요');
   else await m.click(page.locator('a[href^="/applications"]').filter({hasText:'새 지원자'}),'홈 새 지원자');
   m.set('needsCheckEmpty',!(await credLine.count().catch(()=>0)));
   await m.shot('applications');
  }else{
   await m.click(page.locator('a[href^="/applications"]').filter({hasText:'새 지원자'}),'홈 새 지원자');
   await m.shot('applications');
   await m.click(page.getByRole('link',{name:'자격 확인 필요',exact:true}),'필터 자격 확인 필요');
   m.set('needsCheckEmpty',(await page.locator('main').innerText()).includes('이 조건에 맞는 지원자가 없어요'));
   await m.click(page.getByRole('link',{name:'전체',exact:true}).first(),'필터 전체');
  }
  const txt=await page.locator('main').innerText();
  m.set('verifiedBadges',(txt.match(/✓ 자격 확인/g)||[]).length);m.set('licensePhotoButtons',await page.getByRole('button',{name:/사진 보기/}).count());
  m.set('rejectButtons',await page.getByRole('button',{name:'거절',exact:true}).count());
  await m.click(page.locator('[data-demo-target="accept-application"]').first(),'수락(확인 시트)',{nav:false});
  await page.getByText('채용을 확정할까요?').waitFor();m.screen('수락 확인 시트');
  const sheet=page.locator('div.fixed.bottom-0');
  if(await sheet.getByText('사업장 확인 기록 보기').count()){await m.click(sheet.getByText('사업장 확인 기록 보기'),'사업장 확인 기록 보기',{nav:false});m.set('credentialRecord',(await sheet.locator('details').innerText()).replace(/\s+/g,' '));}
  m.set('credentialCheckboxes',await sheet.locator('input[type=checkbox]').count());
  await m.shot('accept-sheet');m.planned((await sheet.getByRole('button',{name:'자격 확인하고 채용 확정'}).count())?'자격 확인하고 채용 확정':'채용 확정하기');
  // 닫기는 세지 않는다 — 실제 사장님은 '채용 확정하기'를 누르고 시트가 그대로 닫힌다. 측정이 확정을 누르지 않아서 생기는 클릭이다(2026-12-09)
  await sheet.getByRole('button',{name:'닫기'}).click();m.r.steps.push('(세지 않음) 닫기 — 확정을 누르지 않아 생긴 클릭');
  await m.click(page.locator('nav a[href="/more"]'),'하단 탭 관리');
  await m.click(page.locator('a[href="/more/operations"]'),'인력 운영');
  await m.click(page.locator('a[href="/workforce"]'),'함께한 근무자 재요청');
  m.set('workforceCredential',((await page.locator('main').innerText()).match(/(서류 유효|30일 내 만료|만료 서류 확인|만료정보 없음|서류 확인 불가)/g)||[]));
  await m.shot('workforce');
  await page.goto(`${BASE}/staff`,{waitUntil:'networkidle'});m.set('licenseReviewSectionVisible',(await page.getByText('플랫폼 면허 심사').count())>0);
 });
 await run('T4','care',async(page,m)=>{
  await m.click(page.getByRole('link',{name:/근무자 모집/}).first(),'홈 ＋ 근무자 모집');
  await page.locator('input[name="shift_date"]').waitFor({timeout:20000});await page.waitForTimeout(500);
  const recent=page.getByRole('button',{name:/최근 공고 조건/});
  m.set('recentCopyButton',await recent.count());
  if(await recent.count())await m.click(recent,'최근 공고 조건 불러오기',{nav:false});
  const form=page.locator('form').filter({has:page.locator('input[name="shift_date"]')});
  await m.fill(form.locator('input[name="shift_date"]'),new Date(Date.now()+9*3600e3+2*86400e3).toISOString().slice(0,10),'근무 날짜','(모레)');
  m.set('submitEnabled',!(await form.locator('button[type=submit]').isDisabled()));
  // 새 판(2026-12-09): 폼이 지난 공고 조건으로 미리 채워지고, 올리면 바로 그 근무의 '사람 골라 요청' 화면으로 간다(표시: form[data-post-then-request])
  m.set('prefilledFromRecent',await page.getByText(/공고 조건으로 채웠어요/).count());
  const postThenRequest=(await page.locator('form[data-post-then-request]').count())>0;m.set('postThenRequest',postThenRequest);
  await m.shot('new-shift');m.planned('공고 올리기');if(!postThenRequest)m.planned('사람 골라 요청');m.planned('N명에게 요청 보내기');
  // 주간표 보기는 공고를 올리는 일과 따로 — 볼 때만 본다. 표에 공고 근무가 보이는지(weekFootnote)만 참고로 남기고 클릭은 세지 않는다(2026-12-09)
  await page.goto(`${BASE}/timesheet/week`,{waitUntil:'networkidle'});m.r.steps.push('(세지 않음) 주간표 — 참고로만 봄');
  m.set('weekRows',await page.$$eval('tbody th[scope=row]',t=>t.map(x=>x.innerText.split('\n')[0].trim())));
  m.set('weekFootnote',((await page.locator('main').innerText()).match(/공고로 온 근무자[^\n]*/)||[''])[0]);
  await m.shot('week');
  await page.goto(`${BASE}/workforce`,{waitUntil:'networkidle'});
  const rep=page.getByRole('link',{name:'반복근무 요청하기'});
  if(await rep.count()){await rep.first().click();await page.waitForLoadState('networkidle');m.set('repeatFormRecentCopyButton',await page.getByRole('button',{name:/최근 공고 조건/}).count());m.set('repeatFormRequired',await page.locator('form').first().evaluate(f=>[...f.querySelectorAll('[required]')].map(e=>e.name)));}
 });
 await run('T5','care',async(page,m)=>{
  await m.click(page.locator('a[href^="/timesheet"]').filter({hasText:'출퇴근 확인'}),'홈 출퇴근 확인');
  m.set('earlyCheckoutApproveButtons',await page.getByRole('button',{name:'퇴근 승인'}).count());
  await m.shot('timesheet');m.planned('퇴근 승인');
  // 새 판(2026-12-09): 퇴근 누락은 오늘 근태의 '퇴근 기록이 없는 근무' 카드에서 바로 — 예정 퇴근·사유를 미리 채운 퇴근 칸 + 저장(표시: main[data-inline-checkout]).
  // 퇴근 누락이 지금 없으면 코드 기준으로 센다(퇴근 칸 1 + 저장 1). 일반 기록 수정(근태 내역)은 줄이지 않았으므로 참고 값(historyEditPath)으로만 남긴다.
  if(await page.locator('main[data-inline-checkout]').count()){
   const inline=page.locator('#missing-checkout form');
   m.set('inlineMissingCheckoutForms',await inline.count());
   if(await inline.count()){
    m.set('inlineSuggestedCheckOut',await inline.first().locator('input[name="check_out"]').inputValue());
    m.set('inlineReason',await inline.first().locator('input[name="reason"]').inputValue());
    await inline.first().scrollIntoViewIfNeeded();await m.shot('inline-checkout');
   }else m.r.partial='퇴근 누락 건이 지금 없어 오늘 근태 카드의 바로 저장은 코드 기준으로 셌다(퇴근 칸 1 + 저장 1)';
   m.r.inputs++;m.r.steps.push('입력 퇴근시각(예정 퇴근으로 미리 채움 — 확인하고 다르면 고침)');m.planned('이 시각으로 저장');
   await page.goto(`${BASE}/attendance-history`,{waitUntil:'networkidle'});
   const hd=page.locator('details').filter({has:page.locator('summary',{hasText:'기록 수정'})});
   m.set('editableRows',await hd.count());
   if(await hd.count()){await hd.first().locator('summary').click();const f=hd.first().locator('form');m.set('editFields',await f.evaluate(x=>[...x.querySelectorAll('input:not([type=hidden]),select,textarea')].map(e=>`${e.name}${e.required?'*':''}`)));m.set('reasonPresets',await hd.first().getByRole('group',{name:'자주 쓰는 수정 사유'}).getByRole('button').count());}
   m.set('historyEditPath','오늘 근태 → 전체 근태 내역 1 · 기록 수정 펼치기 1 · 시각 1 · 사유(버튼으로 고름) 1 · 저장 1 = 5 — 줄이지 않음(사유를 버튼으로 고르게만 함)');
   return;
  }
  await m.click(page.locator('a[href="/attendance-history"]').first(),'전체 근태 내역');
  // 수정할 기록이 있는지는 시연 자료·잰 시각에 달렸다. 없으면 '클릭이 줄었다'가 아니라 '못 쟀다'로 남긴다(partial).
  const dets=page.locator('details').filter({has:page.locator('summary',{hasText:'기록 수정'})});
  m.set('editableRows',await dets.count());
  m.set('historyHead',(await page.locator('main').innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,160));
  await m.shot('history');
  const det=dets.first();
  if(!(await det.count()))m.r.partial='수정할 근태 기록이 화면에 없어 「기록 수정 펼치기 → 사유와 함께 수정」 단계를 못 쟀다(클릭이 준 것이 아님)';
  if(await det.count()){
   await m.click(det.locator('summary'),'기록 수정 펼치기',{nav:false});m.screen('기록 수정 폼');
   const f=det.locator('form');
   m.set('editFields',await f.evaluate(x=>[...x.querySelectorAll('input:not([type=hidden]),select,textarea')].map(e=>`${e.name}${e.required?'*':''}`)));
   const cin=await f.locator('input[name="check_in"]').inputValue();
   const row=await det.evaluate(d=>{let n=d;for(let k=0;k<6&&n;k++){n=n.parentElement;if(n&&/예정 \d\d:\d\d/.test(n.innerText))return n.innerText.match(/(\d+\/\d+) \(.\)[^\n]*예정 (\d\d:\d\d)/)?.slice(1)||[];}return [];});
   m.set('editPrefilledCheckIn',cin);m.set('editRowDateAndStart',row);
   m.set('checkInDateDiffersFromWorkDay',Boolean(row[0]&&cin&&`${Number(cin.slice(5,7))}/${Number(cin.slice(8,10))}`!==row[0]));
   await f.scrollIntoViewIfNeeded();await m.shot('edit-form');m.planned('사유와 함께 수정');
   // 옛 판: 필수인 시각 1칸·사유 1칸(12/07 에는 바닥값 파일의 +2 로 셌다)
   m.r.inputs+=2;m.r.steps.push('입력 인정 시각 1 · 수정 사유 5자 이상 1');
  }
 });
 await run('T6','care',async(page,m)=>{
  const todo=page.locator('a').filter({hasText:'지급 대기'}).first();
  m.set('homePayTodo',(await todo.innerText()).replace(/\s+/g,' '));
  await m.click(todo,'홈 지급 대기');
  // 2026-12-09 부터 홈 지급 대기가 지난달 급여로 바로 연다 — 이미 지난달이면 ‹ 지난달을 누르지 않는다
  const lastDate=new Date(Date.now()+9*3600e3);lastDate.setUTCDate(1);lastDate.setUTCMonth(lastDate.getUTCMonth()-1);const lastMonth=lastDate.toISOString().slice(0,7);
  m.set('homeOpenedMonth',new URL(page.url()).searchParams.get('month'));
  if(new URL(page.url()).searchParams.get('month')!==lastMonth){
   const prev=page.locator('a[href*="/payroll?month="]').filter({hasText:'‹'}).first();
   await prev.waitFor({timeout:20000});await m.click(prev,'‹ 지난달');
  }
  const main=await page.locator('main').innerText();
  m.set('month',new URL(page.url()).searchParams.get('month'));
  m.set('approveButtons',await page.getByRole('button',{name:/지급 승인/}).count());
  m.set('bulkButtons',await page.getByRole('button',{name:/모두|전체|한 번에|일괄/}).count());
  m.set('pendingSummary',(main.match(/지급 예정[\s\S]{0,80}?원[\s\S]{0,60}/)||[''])[0].replace(/\s+/g,' '));
  m.set('futureHireRowsWithoutStart',(main.match(/근태 기록 없음 · 확인 필요/g)||[]).length);
  // 새 흐름(2026-12-09) 표시: 급여 화면의 흐름 안내(접힌 칸이라 textContent 로 본다) — 근태 화면으로 넘어가기 전에 읽는다
  const newFlow=await page.locator('main').evaluate(el=>el.textContent.includes('마감 전 달이면 근태 마감을 겸함')).catch(()=>false);
  m.set('newPayFlow',newFlow);m.set('approveClosesMonthButtons',await page.getByRole('button',{name:'근태 마감하고 지급 승인'}).count());
  await m.shot('payroll-last-month');
  const hist=await page.goto(`${BASE}/attendance-history?month=${m.r.findings.month}`,{waitUntil:'networkidle'}).then(()=>page.locator('main').innerText());
  m.set('lastMonthClosed',hist.includes('이 달 근태를 마감했어요'));
  m.set('note',newFlow?'마감 전 달이면 지급 승인이 근태 마감을 겸한다(2026-12-09). 이 스크립트는 누르지 않는다':'지난달이 마감 전이면 지급 승인은 오류(근태 내역에서 해당 월을 먼저 마감) — 실측 2026-12-04 T6. 이 스크립트는 누르지 않는다');
  // 새 흐름(2026-12-09): 지급 승인이 마감을 겸하고 '이체 준비' 단계가 없다
  if(newFlow){m.planned('지급 승인(마감 전 달이면 근태 마감을 겸함)');m.planned('지급 완료 표시');m.planned('이체 확인했어요 · 지급 완료 확정');}
  else{
   // 옛 흐름: 마감 전 달이면 근태에서 마감하고 급여로 돌아온다(12/07 에는 이 사슬을 planned 1 + 바닥값 파일의 +7 로 셌다)
   if(!m.r.findings.lastMonthClosed)for(const s of ['하단 탭 근태','전체 근태 내역','‹ 지난달','마감 메모','이 달 근태 마감하기','하단 탭 관리','급여 지급','‹ 지난달'])m.planned(`${s} (마감 전일 때)`);
   m.planned('지급 승인');m.planned('이체 준비 완료 표시');m.planned('지급 완료 표시');
  }
 });
}catch(e){console.error('측정 중 오류:',e.message.split('\n')[0]);process.exitCode=1;}
// 결과를 먼저 쓰고 닫는다(이유는 measure-common.mjs closeAndExit)
await writeFile(OUT,JSON.stringify(results,null,1));
console.log('결과',OUT);
await closeAndExit(browser);
