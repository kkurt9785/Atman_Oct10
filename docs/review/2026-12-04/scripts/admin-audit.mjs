// 잇닿 관리자 사용성 실측 (2026-12-04). 운영 배포본 admin.itdot.co.kr 에 공개 시연 입구로만 들어가 375×667 로 실제로 누르고 센다.
// 하지 않는 것: 실제 계정·카카오 로그인, 실제 전화번호 입력·발송, 사업장 등록 제출, 탈퇴, 결제·요금제 변경, 시연 사업장 삭제/닫기.
// 시연 데이터에 남는 쓰기(직원 1명 등록·공고 1건 등)는 매일 08:30 시연 재생성 때 사라지며, 남긴 것은 out/writes.log 에 적는다.
// 실행: node docs/review/2026-12-04/scripts/admin-audit.mjs <playwright-core 경로> <T1|T2|T2B|T3|T4|T5|T6>
import {createRequire} from 'node:module';
import {writeFile, appendFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.argv[2]||'playwright-core');
const TASK=process.argv[3]||'T1';
const BASE='https://admin.itdot.co.kr';
const ROOT=path.resolve('docs/review/2026-12-04');
const SHOTS=path.join(ROOT,'shots/admin');
const OUT=path.join(ROOT,'scripts/out');
await mkdir(SHOTS,{recursive:true});await mkdir(OUT,{recursive:true});
const VIEW={width:375,height:667};

function meter(page,task){
  const m={task,clicks:0,inputs:0,scrolls:0,screens:[],steps:[],notes:[],t0:Date.now()};
  const where=()=>{const u=new URL(page.url());return u.pathname+u.search;};
  m.screen=(label)=>{const key=label??where();if(m.screens.at(-1)!==key){m.screens.push(key);m.steps.push(`  [화면] ${key}`);}};
  m.settle=async()=>{await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});await page.waitForTimeout(400);m.screen();};
  // 누르기 전에 첫 화면(뷰포트) 밖이면 스크롤 1회로 센다
  m.ensure=async(loc)=>{await loc.first().waitFor({state:'visible',timeout:20000});const box=await loc.first().boundingBox();if(!box||box.y<56||box.y+box.height>VIEW.height-64){m.scrolls++;m.steps.push('  (스크롤)');await loc.first().scrollIntoViewIfNeeded();}};
  m.click=async(loc,label,{settle=true}={})=>{await m.ensure(loc);await loc.first().click();m.clicks++;m.steps.push(`클릭${m.clicks}: ${label}`);if(settle)await m.settle();};
  m.fill=async(loc,value,label)=>{await m.ensure(loc);await loc.first().fill(value);m.inputs++;m.steps.push(`입력${m.inputs}: ${label} = ${value}`);};
  m.select=async(loc,value,label)=>{await m.ensure(loc);await loc.first().selectOption(value);m.inputs++;m.steps.push(`선택${m.inputs}: ${label} = ${value}`);};
  m.check=async(loc,label)=>{await m.ensure(loc);await loc.first().check();m.clicks++;m.steps.push(`클릭${m.clicks}(체크): ${label}`);};
  m.note=(text)=>{m.notes.push(text);m.steps.push(`  * ${text}`);};
  m.shot=async(name,{full=false}={})=>{const file=path.join(SHOTS,`${task}-${name}.png`);await page.screenshot({path:file,fullPage:full});m.steps.push(`  [스크린샷] ${path.relative(ROOT,file)}`);};
  m.report=async(extra='')=>{const body=`# ${task} 실측 ${new Date().toISOString()}\n클릭 ${m.clicks} · 입력 칸 ${m.inputs} · 스크롤 ${m.scrolls} · 화면 ${m.screens.length}개\n화면: ${m.screens.join(' → ')}\n\n${m.steps.join('\n')}\n\n메모:\n${m.notes.map(n=>'- '+n).join('\n')}\n${extra}\n`;await writeFile(path.join(OUT,`${task}.txt`),body);console.log(body);};
  return m;
}
const writeLog=(text)=>appendFile(path.join(OUT,'writes.log'),`${new Date().toISOString()} ${TASK} ${text}\n`);

async function enterDemo(page,demo){
  await page.goto(`${BASE}/login?demo=${demo}`);
  await page.waitForURL(u=>u.pathname==='/',{timeout:60000});
  await page.waitForLoadState('networkidle').catch(()=>{});
}
const inView=async(page,loc)=>{const box=await loc.first().boundingBox().catch(()=>null);return box?{top:Math.round(box.y),visible:box.y>=0&&box.y+box.height<=VIEW.height}:null;};

const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const ctx=await browser.newContext({viewport:VIEW,deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:'block',locale:'ko-KR',timezoneId:'Asia/Seoul',permissions:['clipboard-read','clipboard-write'],userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'});
// 공유 시트 대신 클립보드 복사 경로를 타게 한다(실제 발송 없음)
await ctx.addInitScript(()=>{try{Object.defineProperty(navigator,'share',{value:undefined,configurable:true});}catch{}});
const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
page.on('dialog',d=>{console.log('DIALOG',d.message());d.accept();});
const m=meter(page,TASK);
try{
 if(TASK==='T1'){
  // 첫 진입: 로그인 화면 → 요양병원 시연 → 홈에서 '오늘 처리할 일' 파악
  await page.goto(`${BASE}/login`,{waitUntil:'networkidle'});m.screen();
  await m.shot('1-login');
  const loginText=await page.locator('body').innerText();
  m.note(`로그인 화면 버튼: ${(await page.$$eval('button',bs=>bs.map(b=>b.innerText.replace(/\s+/g,' ').trim()).filter(Boolean))).join(' | ')}`);
  const careBtn=page.getByRole('button',{name:/요양병원/});
  m.note(`요양병원 시연 버튼 첫 화면 위치: ${JSON.stringify(await inView(page,careBtn))}`);
  await m.click(careBtn,'요양병원 시연 버튼',{settle:false});
  await page.waitForURL(u=>u.pathname==='/',{timeout:60000});await m.settle();
  await m.shot('2-home-first-view');
  const todo=page.getByText('확인이 필요한 업무',{exact:true});
  const pos=await inView(page,todo);
  m.note(`'오늘 처리할 일' 제목 위치(첫 화면 667px 기준): ${JSON.stringify(pos)}`);
  const demoBar=await page.locator('[aria-label="시연 안내"]').boundingBox().catch(()=>null);
  m.note(`하단 시연 띠 높이: ${demoBar?Math.round(demoBar.height):'없음'}px · 위치 y=${demoBar?Math.round(demoBar.y):'-'}`);
  const nav=await page.locator('nav').last().boundingBox().catch(()=>null);
  m.note(`하단 탭 높이: ${nav?Math.round(nav.height):'-'}px`);
  // 첫 화면에 보이는 글자
  const firstView=await page.evaluate(()=>{const out=[];const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(walker.nextNode()){const n=walker.currentNode;const t=n.textContent.trim();if(!t)continue;const r=n.parentElement.getBoundingClientRect();if(r.bottom>0&&r.top<window.innerHeight&&r.width>0)out.push(t);}return out.join(' / ');});
  m.note(`첫 화면 글자: ${firstView}`);
  await todo.scrollIntoViewIfNeeded();m.scrolls++;
  await m.shot('3-home-todo');
  const items=await page.$$eval('a[href]',as=>as.filter(a=>/건/.test(a.innerText)&&a.closest('section,div')).map(a=>a.innerText.replace(/\s+/g,' ').trim()).filter(t=>t.length<80));
  m.note(`처리할 일 항목: ${items.join(' | ')}`);
  await m.shot('4-home-full',{full:true});
  m.note(`로그인 화면 글자 일부: ${loginText.replace(/\s+/g,' ').slice(0,400)}`);
 }
 else if(TASK==='T2'){
  // 직원 1명 등록 + 초대 링크 복사 (요양병원). 전화번호는 넣지 않는다.
  await enterDemo(page,'care');m.screen();
  const t0=Date.now();
  await m.click(page.locator('nav a[href="/staff"]'),'하단 탭 직원');
  await m.shot('1-staff');
  await m.click(page.locator('a[href="#staff-register"]'),'＋ 직원 등록');
  const open=await page.locator('details#staff-register').evaluate(d=>d.open);
  m.note(`'＋ 직원 등록' 누른 뒤 등록 폼 펼침: ${open}`);
  if(!open)await m.click(page.locator('details#staff-register > summary'),'＋ 기존 직원 직접 등록(펼치기)');
  await m.shot('2-register-form');
  const form=page.locator('details#staff-register form');
  const fieldCount=await form.evaluate(f=>[...f.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(e=>e.offsetParent!==null||e.type==='checkbox').length);
  const required=await form.evaluate(f=>[...f.querySelectorAll('[required]')].map(e=>e.name).join(','));
  m.note(`등록 폼 입력 요소(보이는 것): ${fieldCount}개 · 필수: ${required}`);
  await m.fill(form.locator('input[name="name"]'),'점검용 직원','이름');
  await m.select(form.locator('select[name="role"]'),'na','직종(간호조무사)');
  await m.select(form.locator('select[name="engagement_type"]'),'regular','근무 형태');
  const formHeight=await form.evaluate(f=>Math.round(f.getBoundingClientRect().height));
  m.note(`등록 폼 높이: ${formHeight}px (화면 ${VIEW.height}px의 ${(formHeight/VIEW.height).toFixed(1)}배)`);
  await m.fill(form.locator('input[name="pay_rate"]'),'2800000','세전 월급');
  await m.click(form.getByRole('button',{name:'직원 등록하기'}),'직원 등록하기',{settle:false});
  await page.waitForTimeout(800);
  const invalid=await form.locator('input[name="pay_rate"]').evaluate(e=>e.validity.valid?'':e.validationMessage);
  if(invalid){
   m.note(`막힘: 세전 월급 2,800,000 입력 → 브라우저 검증 실패 "${invalid}" (min=1·step=10000 이라 1, 10001 … 2,800,001 만 통과)`);
   await m.shot('2b-salary-step-error');
   await m.fill(form.locator('input[name="pay_rate"]'),'2800001','세전 월급(브라우저가 제안한 2,800,001로 우회)');
   await m.click(form.getByRole('button',{name:'직원 등록하기'}),'직원 등록하기(다시)',{settle:false});
  }
  const status=form.locator('[role="status"],[role="alert"]');
  await status.first().waitFor({timeout:30000});
  m.note(`등록 결과: ${(await status.first().innerText()).trim()}`);
  await writeLog('요양병원 시연에 직원 "점검용 직원" 등록(초대 링크 1개 생성)');
  await m.settle();
  await m.shot('3-registered');
  const card=page.locator('#staff-list div.px-5.py-4').filter({hasText:'점검용 직원'}).first();
  await card.waitFor({timeout:30000});
  const cardPos=await inView(page,card);m.note(`새 직원 카드 위치(등록 직후 스크롤 위치 기준): ${JSON.stringify(cardPos)}`);
  await m.click(card.getByRole('button',{name:'초대 보내기'}),'새 직원 카드의 초대 보내기',{settle:false});
  await page.waitForTimeout(300);
  const clip=await page.evaluate(()=>navigator.clipboard.readText()).catch(e=>'읽기 실패 '+e.message);
  m.note(`복사된 내용: ${clip.replace(/token=[^\s]+/,'token=…').replace(/\n/g,' ⏎ ')}`);
  m.note(`카드 상태 문구: ${(await card.innerText()).replace(/\s+/g,' ').slice(0,200)}`);
  await card.scrollIntoViewIfNeeded();
  await m.shot('4-invite-copied');
  m.note(`소요 ${Math.round((Date.now()-t0)/1000)}초(자동 실행 기준)`);
 }
 else if(TASK==='T2B'){
  // 일괄 초대: 단기·행사 시연의 근무 건에서 2명 한 번에 등록 → 링크 복사. 끝나면 두 사람을 근무에서 빼고 종료해 한도를 되돌린다.
  await enterDemo(page,'gigworker');m.screen();
  await m.shot('1-gig-home');
  await m.click(page.locator('nav a[href="/gig-work"]'),'하단 탭 근무');
  await m.click(page.locator('a[href^="/gig-work/"]').filter({hasText:'행사장 설치'}),'근무 건: 행사장 설치·철수');
  const batch=page.locator('form').filter({hasText:'새 사람 초대'});
  await batch.scrollIntoViewIfNeeded();
  await m.shot('2-batch-form');
  await m.fill(batch.locator('input[placeholder="이름"]'),'점검A','1번째 이름');
  await m.click(batch.getByRole('button',{name:'+ 한 명 더'}),'+ 한 명 더',{settle:false});
  await m.fill(batch.locator('input[aria-label="2번째 사람 이름"]'),'점검B','2번째 이름');
  await m.click(batch.getByRole('button',{name:/2명 등록하고 초대 만들기/}),'2명 등록하고 초대 만들기',{settle:false});
  const result=batch.locator('[role="status"],[role="alert"]').filter({hasNotText:'처리 중'});
  await batch.locator('ul[aria-label="방금 등록한 사람"],[role="alert"]').first().waitFor({timeout:40000});
  m.note(`결과: ${(await batch.locator('[aria-live="polite"]').innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,300)}`);
  await writeLog('단기·행사 시연 근무 건 "행사장 설치·철수"에 점검A·점검B 일괄 등록(초대 링크 2개)');
  await m.click(batch.locator('ul[aria-label="방금 등록한 사람"] button',{hasText:'초대 보내기'}).first(),'점검A 초대 보내기',{settle:false});
  await page.waitForTimeout(300);
  const clip=await page.evaluate(()=>navigator.clipboard.readText()).catch(e=>'읽기 실패 '+e.message);
  m.note(`복사된 내용: ${clip.replace(/token=[^\s]+/,'token=…').replace(/\n/g,' ⏎ ')}`);
  await batch.locator('[aria-live="polite"]').scrollIntoViewIfNeeded();
  await m.shot('3-batch-done');
  m.note('--- 이하 정리(측정 제외) ---');
  // 정리: 근무자 관리에서 두 사람 종료(한도 회복)
  await page.goto(`${BASE}/staff`,{waitUntil:'networkidle'});
  for(const name of ['점검A','점검B']){
   const row=page.locator('#staff-list div.px-5.py-4').filter({hasText:name}).first();
   if(!(await row.count())){m.note(`정리: ${name} 카드 못 찾음`);continue;}
   await row.locator('summary',{hasText:'근무 종료·교체'}).click();
   await row.getByRole('button',{name:'이 근무자 종료하기'}).click();
   await row.locator('[role="status"],[role="alert"]').first().waitFor({timeout:30000}).catch(()=>{});
   m.note(`정리: ${name} → ${(await row.locator('[role="status"],[role="alert"]').first().innerText().catch(()=>'결과 없음')).trim()}`);
   await page.waitForTimeout(800);
  }
  await writeLog('정리: 점검A·점검B 근무 종료 처리');
  const cap=await page.getByText(/현장별 등록 한도/).first().innerText().catch(()=>'');m.note(`정리 후 ${cap}`);
 }
 else if(TASK==='T3'){
  // 자격(면허)·신원 확인: 확인할 사람이 어디서 보이나 → 서류 보기 → 수락 시트의 확인 칸 → 만료 확인
  await enterDemo(page,'care');m.screen();
  const homeText=await page.locator('main').innerText();
  m.note(`홈에 '자격/면허' 단어: ${/(자격|면허)/.test(homeText)?'있음':'없음'}`);
  await m.click(page.locator('a[href="/applications"]').filter({hasText:'새 지원자'}),'홈 오늘 처리할 일: 새 지원자');
  await m.shot('1-applications');
  await m.click(page.getByRole('link',{name:'자격 확인 필요',exact:true}),'필터: 자격 확인 필요');
  m.note(`자격 확인 필요 필터 결과: ${(await page.locator('main').innerText()).includes('이 조건에 맞는 지원자가 없어요')?'0명':'있음'}`);
  await m.shot('2-filter-needs-check');
  await m.click(page.getByRole('link',{name:'전체',exact:true}).first(),'필터: 전체');
  const firstCard=page.locator('[data-demo-target="accept-application"]').first();
  const cardText=await page.locator('main').innerText();
  m.note(`지원자 카드에서 보이는 자격 정보: ${(cardText.match(/면허증\s*\n?\s*[A-Z\-0-9]+/g)||[]).join(', ')} · 배지 '✓ 자격 확인' ${(cardText.match(/✓ 자격 확인/g)||[]).length}개 · 사진 보기 버튼 ${await page.getByRole('button',{name:/사진 보기/}).count()}개`);
  await m.click(firstCard,'첫 지원자 수락(확인 시트 열기)',{settle:false});
  await page.getByText('채용을 확정할까요?').waitFor();m.screen('수락 확인 시트');
  await m.shot('3-accept-sheet');
  const sheet=page.locator('div.fixed.bottom-0');
  const hasRecord=await sheet.getByText('사업장 확인 기록 보기').count();
  if(hasRecord){await m.click(sheet.getByText('사업장 확인 기록 보기'),'사업장 확인 기록 보기',{settle:false});m.note(`확인 기록 내용: ${(await sheet.locator('details').innerText()).replace(/\s+/g,' ')}`);await m.shot('4-credential-record');}
  m.note(`시트의 자격 확인 체크 칸: ${await sheet.locator('input[type=checkbox]').count()}개`);
  await m.click(sheet.getByRole('button',{name:'닫기'}),'닫기(채용 확정은 T4/T3에서 하지 않음)',{settle:false});
  // 만료·재확인: 함께한 근무자
  await m.click(page.locator('nav a[href="/more"]'),'하단 탭 관리');
  await m.click(page.locator('a[href="/more/operations"]'),'인력 운영');
  await m.click(page.locator('a[href="/workforce"]'),'함께한 근무자 재요청');
  await m.shot('5-workforce-credential');
  m.note(`함께한 근무자 화면: ${(await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,300)}`);
  // 직원 화면에 면허 심사 섹션이 있는지(시연에서는 숨김)
  await page.goto(`${BASE}/staff`,{waitUntil:'networkidle'});
  m.note(`직원 화면 '플랫폼 면허 심사' 섹션: ${(await page.getByText('플랫폼 면허 심사').count())?'보임':'안 보임(시연 사업장)'}`);
  await page.goto(`${BASE}/operations`,{waitUntil:'networkidle'});
  m.note(`인력 운영 화면 '만료되는 자격' 항목: ${(await page.getByText(/만료되는 자격/).count())?'보임':'안 보임(0건이면 숨김)'}`);
 }
 else if(TASK==='T4'){
  // 근무 1건 만들기(공고) + 근무자 넣기(사람 골라 요청) + 주간 근무표 보기 (요양병원)
  await enterDemo(page,'care');m.screen();
  await m.click(page.getByRole('link',{name:/근무자 모집/}).first(),'홈 ＋ 근무자 모집');
  await m.shot('1-new-shift');
  const form=page.locator('form').filter({has:page.locator('input[name="shift_date"]')});
  const fields=await form.evaluate(f=>[...f.querySelectorAll('input:not([type=hidden]),select,textarea')].map(e=>`${e.name||e.type}${e.required?'*':''}`).join(','));
  m.note(`공고 폼 입력 요소: ${fields}`);
  const roleButtons=await form.locator('button[type=button]').allInnerTexts();
  m.note(`공고 폼 버튼들: ${roleButtons.map(t=>t.replace(/\s+/g,' ').trim()).join(' | ').slice(0,500)}`);
  // 최근 공고 불러오기 버튼이 있으면 그걸로(가장 짧은 길)
  const recent=page.getByRole('button',{name:/최근|불러오기|같은 조건/});
  if(await recent.count()){await m.click(recent.first(),`최근 공고 조건 불러오기: ${(await recent.first().innerText()).replace(/\s+/g,' ').slice(0,60)}`,{settle:false});}
  const date=form.locator('input[name="shift_date"]');
  const tomorrow=new Date(Date.now()+9*3600e3+2*86400e3).toISOString().slice(0,10);
  await m.fill(date,tomorrow,'근무 날짜(모레)');
  const vals=await form.evaluate(f=>Object.fromEntries([...new FormData(f).entries()].filter(([k])=>typeof k==='string').map(([k,v])=>[k,String(v).slice(0,40)])));
  m.note(`제출 직전 값: ${JSON.stringify(vals)}`);
  await m.shot('2-new-shift-filled',{full:true});
  const submit=form.locator('button[type=submit]');
  m.note(`제출 버튼: ${(await submit.innerText()).trim()} · disabled=${await submit.isDisabled()}`);
  await m.click(submit,'공고 올리기',{settle:false});
  await page.waitForURL(u=>u.pathname!=='/shifts/new',{timeout:30000}).catch(async()=>{m.note(`제출 후 이동 없음: ${(await page.locator('[role=alert]').allInnerTexts()).join(' / ')}`);});
  await m.settle();
  await writeLog(`요양병원 시연에 공고 1건(${tomorrow}) 등록`);
  await m.shot('3-after-post');
  m.note(`제출 후 화면: ${new URL(page.url()).pathname} · ${(await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,300)}`);
  if(new URL(page.url()).pathname!=='/shifts'){await m.click(page.locator('nav a[href="/more"]'),'하단 탭 관리');await m.click(page.locator('a[href="/more/recruit"]'),'공고 모집');const toShifts=page.locator('a[href="/shifts"]').first();if(await toShifts.count())await m.click(toShifts,'공고 목록');}
  const md=`${Number(tomorrow.slice(5,7))}/${Number(tomorrow.slice(8,10))}`;
  const myCard=page.locator('main div,main article,main li').filter({hasText:md}).filter({has:page.getByRole('link',{name:'사람 골라 요청'})}).last();
  if(await myCard.count()){
   await m.click(myCard.getByRole('link',{name:'사람 골라 요청'}),'새 공고의 사람 골라 요청');
   await m.shot('4-vacancy');
   m.note(`사람 골라 요청 화면: ${(await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,500)}`);
   const picks=page.locator('main input[name="worker_id"]');
   m.note(`후보 칸: ${await picks.count()}개 · 선택 가능 ${await page.locator('main input[name="worker_id"]:not([disabled])').count()}개 · 미리 체크 ${await page.locator('main input[name="worker_id"]:checked').count()}개`);
   const send=page.getByRole('button',{name:/명에게 요청 보내기/}).first();
   if(await send.count()&&!(await send.isDisabled())){
    if(!(await page.locator('main input[name="worker_id"]:checked').count())){const p=page.locator('main input[name="worker_id"]:not([disabled])').first();if(await p.count())await m.check(p,'후보 1명 선택');}
    await m.click(send,`요청 보내기: ${(await send.innerText()).trim()}`);await writeLog('새 공고에 함께한 근무자에게 요청 보냄(시연 근무자)');m.note(`요청 결과: ${(await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ')}`);await m.shot('5-requested');
   } else m.note(`요청 보내기 버튼 없음/비활성: ${await send.count()?(await send.innerText()):'-'}`);
  } else m.note(`새 공고 카드(${md})에 '사람 골라 요청' 없음`);
  await m.click(page.locator('nav a[href="/timesheet"]'),'하단 탭 근태');
  await m.click(page.locator('a[href="/timesheet/week"]').first(),'주간 탭');
  await m.shot('6-week');
  const weekText=await page.locator('main').innerText();
  m.note(`주간 근무표에 새 공고(${md}) 보임: ${weekText.includes('요양병동')||weekText.includes('공고')?'문구 있음(확인 필요)':'없음'} · 안내: ${(weekText.match(/공고로 온 근무자[^\n]*/)||[''])[0]}`);
  // 반복근무 요청(함께한 근무자) 경로 — 버튼이 켜져 있는데 서버가 막는지 확인
  await page.goto(`${BASE}/workforce`,{waitUntil:'networkidle'});m.screen();
  const repeat=page.getByRole('link',{name:'반복근무 요청하기'}).first();
  if(await repeat.count()){
   await m.click(repeat,'함께한 근무자: 반복근무 요청하기(경로 B)');
   await m.shot('7-repeat-form');
   const f2=page.locator('form').filter({has:page.locator('input[name="shift_date"]')});
   await m.fill(f2.locator('input[name="shift_date"]'),tomorrow,'근무 날짜');
   const s2=f2.locator('button[type=submit]');
   m.note(`반복근무 제출 버튼: ${(await s2.innerText()).trim()}`);
   await m.click(s2,'반복근무 요청 보내기',{settle:false});
   await page.waitForTimeout(4000);
   const alerts=(await page.locator('[role=alert]').allInnerTexts()).join(' / ');
   m.note(`반복근무 요청 결과: url=${new URL(page.url()).pathname} · 알림: ${alerts||'없음'}`);
   if(!alerts)await writeLog(`요양병원 시연에서 함께한 근무자에게 반복근무 요청 1건(${tomorrow})`);
   await m.shot('8-repeat-result');
  }
  // 정리(측정 제외): 이번에 만든 모레 공고를 취소해 공용 시연 목록을 되돌린다
  m.note('--- 이하 정리(측정 제외) ---');
  await page.goto(`${BASE}/shifts`,{waitUntil:'networkidle'});
  for(let i=0;i<3;i++){
   const card=page.locator('main div').filter({hasText:`${md} (`}).filter({has:page.getByRole('button',{name:'취소하기'})}).last();
   if(!(await card.count()))break;
   await card.getByRole('button',{name:'취소하기'}).click();
   await card.getByRole('button',{name:'취소 확정'}).click();
   await page.waitForTimeout(3000);await page.reload({waitUntil:'networkidle'});
   m.note(`정리: ${md} 공고 1건 취소`);await writeLog(`정리: ${md} 공고 취소`);
  }
 }
 else if(TASK==='T4B'){
  // T4 이어서: 방금 올린 모레(12/6) 공고에 근무자 넣기 → 주간 근무표 → 반복근무 요청 경로 → 정리(공고 취소)
  await enterDemo(page,'care');m.screen();
  const target=new Date(Date.now()+9*3600e3+2*86400e3).toISOString().slice(0,10);
  const md=`${Number(target.slice(5,7))}/${Number(target.slice(8,10))}`;
  await m.click(page.locator('nav a[href="/more"]'),'하단 탭 관리');
  await m.click(page.locator('a[href="/more/recruit"]'),'공고 모집');
  m.note(`공고 모집 화면: ${(await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,300)}`);
  const toShifts=page.locator('main a[href="/shifts"]').first();
  if(new URL(page.url()).pathname!=='/shifts'&&await toShifts.count())await m.click(toShifts,'공고 목록');
  const myCard=page.locator('main div').filter({hasText:`${md} (`}).filter({has:page.getByRole('link',{name:'사람 골라 요청'})}).last();
  m.note(`${md} 공고 카드: ${await myCard.count()?(await myCard.innerText()).replace(/\s+/g,' ').slice(0,160):'없음'}`);
  await m.click(myCard.getByRole('link',{name:'사람 골라 요청'}),'새 공고의 사람 골라 요청');
  await page.waitForFunction(()=>!document.body.innerText.includes('불러오는 중'),null,{timeout:30000}).catch(()=>{});
  await page.waitForTimeout(800);
  await m.shot('4-vacancy');
  m.note(`사람 골라 요청 화면: ${(await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,600)}`);
  const picks=page.locator('main input[name="worker_id"]');
  m.note(`후보 칸 ${await picks.count()}개 · 선택 가능 ${await page.locator('main input[name="worker_id"]:not([disabled])').count()}개 · 미리 체크 ${await page.locator('main input[name="worker_id"]:checked').count()}개`);
  const send=page.getByRole('button',{name:/명에게 요청 보내기/}).first();
  if(await send.count()&&!(await send.isDisabled())){
   if(!(await page.locator('main input[name="worker_id"]:checked').count())){const p=page.locator('main input[name="worker_id"]:not([disabled])').first();if(await p.count())await m.check(p,'후보 1명 선택');}
   await m.click(send,`요청 보내기: ${(await send.innerText()).trim()}`);await page.waitForTimeout(1500);
   await writeLog(`${md} 공고에 함께한 근무자에게 요청 보냄(시연 근무자)`);
   m.note(`요청 결과: ${(await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ')}`);await m.shot('5-requested');
  } else m.note(`요청 보내기 버튼: ${await send.count()?`비활성 '${(await send.innerText()).trim()}'`:'없음'}`);
  await m.click(page.locator('nav a[href="/timesheet"]'),'하단 탭 근태');
  await m.click(page.locator('a[href="/timesheet/week"]').first(),'주간 탭');
  await m.shot('6-week');
  const rows=await page.$$eval('tbody th[scope=row]',ths=>ths.map(t=>t.innerText.replace(/\s+/g,' ').trim()));
  m.note(`주간 근무표 행: ${rows.join(' | ')} · 각주: ${((await page.locator('main').innerText()).match(/공고로 온 근무자[^\n]*/)||[''])[0]}`);
  // 경로 B: 함께한 근무자에게 반복근무 요청 (버튼은 켜져 있음)
  await page.goto(`${BASE}/workforce`,{waitUntil:'networkidle'});m.screen();
  await m.click(page.getByRole('link',{name:'반복근무 요청하기'}).first(),'함께한 근무자: 반복근무 요청하기');
  const f2=page.locator('form').filter({has:page.locator('input[name="shift_date"]')});
  m.note(`반복근무 폼 '최근 공고 조건 불러오기' 버튼: ${await page.getByRole('button',{name:/최근 공고 조건/}).count()}개`);
  await m.fill(f2.locator('input[name="shift_date"]'),target,'근무 날짜');
  await m.fill(f2.locator('input[name="start_time"]'),'09:00','시작');
  await m.fill(f2.locator('input[name="end_time"]'),'18:00','종료');
  await m.fill(f2.locator('[name="description"]'),'요양병동 낮 근무','업무 설명');
  await m.shot('7-repeat-form',{full:true});
  const s2=f2.locator('button[type=submit]');
  m.note(`반복근무 제출 버튼 disabled=${await s2.isDisabled()}`);
  await m.click(s2,'반복근무 요청 보내기',{settle:false});
  await page.waitForTimeout(5000);
  const alerts=(await page.locator('[role=alert]').allInnerTexts()).join(' / ');
  m.note(`반복근무 요청 결과: url=${new URL(page.url()).pathname} · 알림: ${alerts||'없음'}`);
  if(!alerts)await writeLog(`반복근무 요청 1건(${target}) 생성`);
  await m.shot('8-repeat-result');
  // 정리(측정 제외)
  m.note('--- 이하 정리(측정 제외) ---');
  await page.goto(`${BASE}/shifts`,{waitUntil:'networkidle'});
  for(let i=0;i<4;i++){
   const card=page.locator('main div').filter({hasText:`${md} (`}).filter({has:page.getByRole('button',{name:'취소하기'})}).last();
   if(!(await card.count()))break;
   await card.getByRole('button',{name:'취소하기'}).click();
   await card.getByRole('button',{name:'취소 확정'}).click();
   await page.waitForTimeout(3000);await page.reload({waitUntil:'networkidle'});
   m.note(`정리: ${md} 공고 1건 취소`);await writeLog(`정리: ${md} 공고 취소`);
  }
  m.note(`정리 후 ${md} 카드 수: ${await page.locator('main').getByText(`${md} (`).count()}`);
 }
 else if(TASK==='T5'){
  // 근태 정정: 조기 퇴근 요청 처리 + 기록 수정
  await enterDemo(page,'care');m.screen();
  await m.click(page.locator('a[href="/timesheet"]').filter({hasText:'출퇴근 확인'}),'홈 오늘 처리할 일: 출퇴근 확인');
  await m.shot('1-timesheet');
  const approve=page.getByRole('button',{name:'퇴근 승인'}).first();
  if(await approve.count()){
   const who=(await page.locator('#approvals, main').first().innerText()).match(/확인 필요\s*\n?\s*\d+건\s*\n?\s*(\S+)/);
   await m.click(approve,`조기 퇴근 '퇴근 승인' (${who?.[1]??''})`,{settle:false});
   await page.waitForTimeout(2500);
   const confirmBtn=page.getByRole('button',{name:/확정|승인 확정|네/}).first();
   if(await confirmBtn.isVisible().catch(()=>false)){await m.click(confirmBtn,`확인: ${(await confirmBtn.innerText()).trim()}`,{settle:false});await page.waitForTimeout(2500);}
   m.note(`승인 뒤 알림: ${(await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ').slice(0,300)}`);
   await writeLog('요양병원 시연 조기 퇴근 요청 1건 승인');
   await m.shot('2-early-approved');
  } else m.note('조기 퇴근 승인 버튼 없음(이미 처리됨)');
  // 기록 수정: 근태 내역 → 완료된 기록 '기록 수정'
  await m.click(page.locator('a[href="/attendance-history"]').first(),'전체 근태 내역');
  await m.shot('3-history');
  const edit=page.locator('summary',{hasText:'기록 수정'}).first();
  if(await edit.count()){
   const det=page.locator('details').filter({has:page.locator('summary',{hasText:'기록 수정'})}).first();
   const who=await det.evaluate(d=>{let n=d;for(let k=0;k<6&&n;k++){n=n.parentElement;if(n&&n.innerText.length>40)return n.innerText.split('\n')[0];}return '';});
   await m.click(edit,`기록 수정 펼치기 (${who})`,{settle:false});await page.waitForTimeout(500);m.screen('기록 수정 폼(펼침)');
   await m.shot('4-edit-form');
   const editForm=det.locator('form');
   m.note(`기록 수정 폼 칸: ${await editForm.evaluate(f=>[...f.querySelectorAll('input:not([type=hidden]),select,textarea')].map(e=>`${e.name}${e.required?'*':''}=${e.value}`).join(', '))}`);
   const out=editForm.locator('input[name="check_out"]');
   const cur=await out.inputValue();const fixed=cur.replace(/:(\d\d)$/,':00');
   await m.fill(out,fixed,`퇴근 시각(${cur}→${fixed})`);
   await m.fill(editForm.locator('input[name="reason"]'),'퇴근 태그를 늦게 찍어 정정(점검)','수정 사유');
   await m.click(editForm.getByRole('button',{name:'사유와 함께 수정'}),'사유와 함께 수정',{settle:false});await page.waitForTimeout(3500);
   m.note(`저장 결과: ${(await page.locator('[role=status],[role=alert]').allInnerTexts()).join(' / ').slice(0,300)}`);
   await writeLog(`요양병원 시연 근태 기록(${who}) 퇴근 ${cur}→${fixed} 수정`);
   await m.settle();
   await m.shot('5-edited');
   m.note(`수정 뒤 그 행: ${(await page.locator('main').innerText()).replace(/\s+/g,' ').match(new RegExp(`${who}.{0,160}`))?.[0]??''}`);
  }
  // 퇴근 누락(미퇴근) 입력 칸 수 세기: '퇴근시간 입력·확정' 펼치기만
  const missing=page.locator('summary',{hasText:'퇴근시간 입력·확정'}).first();
  if(await missing.count()){await missing.scrollIntoViewIfNeeded();await missing.click();await page.waitForTimeout(600);const f=page.locator('form').filter({hasText:/퇴근/}).last();m.note(`퇴근시간 입력·확정 폼: ${(await f.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,200)} · 칸: ${await f.evaluate(x=>[...x.querySelectorAll('input:not([type=hidden]),select,textarea')].map(e=>e.name||e.type).join(',')).catch(()=>'-')}`);await m.shot('6-missing-checkout-form');}
 }
 else if(TASK==='T5R'){
  // 재현 2회차: 야간 근무(전날 23:54 출근) 기록의 퇴근만 고쳐도 저장이 거절되는지 — 거절되면 쓰기 없음
  await enterDemo(page,'care');
  await page.goto(`${BASE}/attendance-history`,{waitUntil:'networkidle'});m.screen();
  const det=page.locator('details').filter({has:page.locator('summary',{hasText:'기록 수정'})}).first();
  await m.click(det.locator('summary'),'기록 수정 펼치기',{settle:false});
  const f=det.locator('form');
  const cin=await f.locator('input[name="check_in"]').inputValue(),cout=await f.locator('input[name="check_out"]').inputValue();
  m.note(`미리 채워진 값: 출근 ${cin} · 퇴근 ${cout}`);
  await m.fill(f.locator('input[name="check_out"]'),cout.replace(/:(\d\d)$/,':00'),'퇴근 시각');
  await m.fill(f.locator('input[name="reason"]'),'퇴근 태그를 늦게 찍어 정정(재현)','수정 사유');
  await m.click(f.getByRole('button',{name:'사유와 함께 수정'}),'사유와 함께 수정',{settle:false});await page.waitForTimeout(3500);
  m.note(`결과: ${(await det.locator('[role=alert],[role=status]').allInnerTexts()).join(' / ')}`);
  await det.scrollIntoViewIfNeeded();await m.shot('5r-edit-rejected');
 }
 else if(TASK==='T6B'){
  // T6 이어서: '근태 내역에서 해당 월을 먼저 마감해 주세요' → 근태 내역에서 11월 마감 → 급여로 돌아와 승인·이체 준비·지급 완료
  await enterDemo(page,'care');
  await page.goto(`${BASE}/payroll?month=2026-11`,{waitUntil:'networkidle'});m.screen();
  m.note(`오류 문구 옆 이동 링크: ${await page.getByRole('link',{name:/근태 내역|마감/}).count()}개 (월 근태 요약 링크 ${await page.locator('a[href^="/attendance-summary"]').count()}개)`);
  await m.click(page.locator('nav a[href="/timesheet"]'),'하단 탭 근태');
  await m.click(page.locator('a[href="/attendance-history"]').first(),'전체 근태 내역');
  await m.click(page.locator('a[href*="/attendance-history?month=2026-11"]').first(),'‹ 11월');
  const closeForm=page.locator('form').filter({has:page.locator('input[name="action"][value="close"]')});
  if(await closeForm.count()){
   await m.shot('6-close-month');
   await m.fill(closeForm.locator('input[name="reason"]'),'11월 근태 확인 완료','마감 메모');
   await m.click(closeForm.getByRole('button',{name:/마감하기/}),'이 달 근태 마감하기',{settle:false});
   await page.waitForTimeout(3500);
   m.note(`마감 결과: ${(await closeForm.locator('[role=status],[role=alert]').allInnerTexts().catch(()=>[])).join(' / ')}`);
   await writeLog('요양병원 시연 11월 근태 마감');
  } else m.note(`마감 폼 없음: ${(await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,300)}`);
  await m.click(page.locator('nav a[href="/more"]'),'하단 탭 관리');
  await m.click(page.locator('a[href="/payroll"]').first(),'급여 지급');
  await m.click(page.locator('a[href*="month=2026-11"]').first(),'‹ 11월');
  const rowOf=(re)=>page.locator('main div').filter({hasText:'박서윤'}).filter({has:page.getByRole('button',{name:re})}).last();
  const steps=[[/지급 승인/,'근태·금액 검토 후 지급 승인'],[/이체 준비 완료 표시/,'이체 준비 완료 표시'],[/지급 완료 표시/,'지급 완료 표시'],[/이체 확인했어요/,'이체 확인했어요 · 지급 완료 확정']];
  for(const [re,label] of steps){
   const row=rowOf(re);
   if(!(await row.count())){m.note(`'${label}' 버튼 없음`);continue;}
   await m.click(row.getByRole('button',{name:re}),label,{settle:false});await page.waitForTimeout(2500);
   const err=(await row.locator('[role=alert]').allInnerTexts().catch(()=>[])).join(' / ');
   if(err){m.note(`${label} 뒤 오류: ${err}`);break;}
   if(!/^지급 완료 표시$/.test(label)){await m.settle();await writeLog(`박서윤 11월 ${label}`);}
   if(label==='지급 완료 표시')await m.shot('4-paid-arming');
  }
  const final=page.locator('main div').filter({hasText:'박서윤'}).filter({hasText:/지급 완료|입금 확인|이체 준비|지급 승인/}).last();
  await final.scrollIntoViewIfNeeded().catch(()=>{});
  m.note(`최종 상태: ${(await final.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,220)}`);
  await m.shot('5-paid');
  m.note(`같은 달 남은 '지급 승인' 버튼: ${await page.getByRole('button',{name:/지급 승인/}).count()}개 · 한꺼번에 처리 버튼: ${await page.getByRole('button',{name:/모두|전체|한 번에|일괄/}).count()}개`);
 }
 else if(TASK==='T6R'){
  // 재현 2회차: '지급 완료 표시'를 한 번만 눌러도 2단계 확인 없이 바로 지급 완료가 되는지(석예린 11월)
  await enterDemo(page,'care');
  await page.goto(`${BASE}/payroll?month=2026-11`,{waitUntil:'networkidle'});m.screen();
  const rowOf=(re)=>page.locator('main div').filter({hasText:'석예린'}).filter({has:page.getByRole('button',{name:re})}).last();
  for(const [re,label] of [[/지급 승인/,'지급 승인'],[/이체 준비 완료 표시/,'이체 준비 완료 표시']]){const r=rowOf(re);if(await r.count()){await m.click(r.getByRole('button',{name:re}),label,{settle:false});await page.waitForTimeout(3000);await writeLog(`석예린 11월 ${label}`);}}
  const r=rowOf(/지급 완료 표시/);
  m.note(`지급 완료 표시 버튼 type 속성(누르기 전): ${await r.getByRole('button',{name:/지급 완료 표시/}).getAttribute('type')}`);
  await r.getByRole('button',{name:/지급 완료 표시/}).scrollIntoViewIfNeeded();
  await r.getByRole('button',{name:/지급 완료 표시/}).click();m.clicks++;m.steps.push('클릭: 지급 완료 표시(한 번만)');
  const seen=[];for(let i=0;i<12;i++){seen.push((await page.locator('main div').filter({hasText:'석예린'}).filter({has:page.locator('button')}).last().locator('button').allInnerTexts().catch(()=>[])).join('|')||'(버튼 없음)');await page.waitForTimeout(250);}
  m.note(`한 번 누른 뒤 0~3초 버튼 변화: ${[...new Set(seen)].join(' → ')}`);
  await page.waitForTimeout(2000);await page.reload({waitUntil:'networkidle'});
  const fin=page.locator('main div').filter({hasText:'석예린'}).filter({hasText:/지급 완료|이체 준비|입금 확인/}).last();
  m.note(`새로고침 후 석예린 상태: ${(await fin.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,120)}`);
  await fin.scrollIntoViewIfNeeded().catch(()=>{});await m.shot('6r-paid-one-tap');
  await writeLog('석예린 11월 지급 완료 표시(재현)');
 }
 else if(TASK==='T6'){
  // 정산·지급: 11월 직원 1명 지급 승인 → 이체 준비 → 지급 완료 표시
  await enterDemo(page,'care');m.screen();
  const payTodo=page.locator('a').filter({hasText:'지급 대기'}).first();
  m.note(`홈 '지급 대기' 표시: ${(await payTodo.innerText()).replace(/\s+/g,' ')}`);
  await m.click(payTodo,'홈 오늘 처리할 일: 지급 대기');
  await m.shot('1-payroll');
  if(!new URL(page.url()).search.includes('2026-11')){await m.click(page.locator('a[href*="month=2026-11"]').first(),'이전 달 ‹ (11월)');}
  await m.shot('2-payroll-nov');
  const row=page.locator('main div').filter({hasText:'박서윤'}).filter({has:page.getByRole('button',{name:/지급 승인|이체 준비|지급 완료/})}).last();
  const status0=(await row.innerText()).replace(/\s+/g,' ').slice(0,160);m.note(`대상 행(처음): ${status0}`);
  const approve=row.getByRole('button',{name:/지급 승인/});
  if(await approve.count()){await m.click(approve,'근태·금액 검토 후 지급 승인',{settle:false});await page.waitForTimeout(3000);await m.settle();m.note(`승인 뒤: ${(await page.locator('[role=alert]').allInnerTexts()).join('/')}`);await writeLog('요양병원 시연 11월 박서윤 급여 지급 승인');}
  await m.shot('3-approved');
  const row2=page.locator('main div').filter({hasText:'박서윤'}).filter({has:page.getByRole('button',{name:/이체 준비|지급 완료/})}).last();
  const exportBtn=row2.getByRole('button',{name:'이체 준비 완료 표시'});
  if(await exportBtn.count()){await m.click(exportBtn,'이체 준비 완료 표시',{settle:false});await page.waitForTimeout(3000);await m.settle();await writeLog('박서윤 11월 이체 준비 완료 표시');}
  const row3=page.locator('main div').filter({hasText:'박서윤'}).filter({has:page.getByRole('button',{name:/지급 완료/})}).last();
  const paidBtn=row3.getByRole('button',{name:/지급 완료 표시/});
  if(await paidBtn.count()){
   await m.click(paidBtn,'요양병원 지급 완료 표시',{settle:false});
   await m.shot('4-paid-arming');
   await m.click(row3.getByRole('button',{name:/이체 확인했어요/}),'이체 확인했어요 · 지급 완료 확정',{settle:false});
   await page.waitForTimeout(3000);await m.settle();await writeLog('박서윤 11월 지급 완료 표시');
  }
  const final=page.locator('main div').filter({hasText:'박서윤'}).filter({hasText:/지급 완료|입금 확인|이체 준비|지급 승인/}).last();
  m.note(`최종 상태: ${(await final.innerText()).replace(/\s+/g,' ').slice(0,200)}`);
  await final.scrollIntoViewIfNeeded();
  await m.shot('5-paid');
  m.note(`남은 '지급 승인' 버튼 수(이 달): ${await page.getByRole('button',{name:/지급 승인/}).count()}`);
 }
 await m.report(`\n페이지 오류: ${JSON.stringify(errors)}`);
}catch(error){
 await page.screenshot({path:path.join(OUT,`${TASK}-failed.png`)}).catch(()=>{});
 m.note(`실패: ${error.message.split('\n')[0]} @ ${page.url()}`);
 await m.report(`\n페이지 오류: ${JSON.stringify(errors)}\n본문: ${(await page.locator('body').innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,800)}`);
 process.exitCode=1;
}finally{await browser.close();}
