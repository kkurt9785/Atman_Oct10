// 잇닿 근무자 흐름 실측 스크립트 (itdot-worker-verify, 2026-12-04 정리본)
// 운영 배포본 itdot.co.kr 에 공개 시연 입구(/demo · /gig/demo)와 로그아웃 상태 가입 화면으로만 들어가 375×667 에서
// 시작 → 가입 단계 → 근무 찾기·지원 시트 → 내 근무 → 지급 현황 → 내 정보(면허·계좌) / 초대 근무(오늘·근태·지급)를 누르고
// (2026-12-09 부터 홈에서 바로 지원·출퇴근·입금 확인 — 홈에 '나에게 맞는 근무'가 있으면 그 흐름으로 잰다)
// 단계별 탭 수·입력 칸 수·누를 곳 수·CTA 가 첫 화면에 보이는지·로딩 시간·스크린샷 경로를 JSON 으로 낸다.
//
// 쓰기 동작은 누르지 않는다: 카카오 로그인·가입 완료·지원 확정·초대 수락·출퇴근·입금 확인·계좌/면허 저장·신고·탈퇴.
//   마지막 버튼은 '누를 탭'(taps)으로만 세고 performed 에 넣지 않는다 → basis 가 '코드 기준' 또는 '실측+코드'.
//   가입 단계(약관·직군·본인 정보)에는 가짜 값(1990-01-01, '시연', 010-0000-0000)만 넣고 저장하지 않는다.
//   주의: '/gig/demo → 시연 계정으로 시작'은 서버가 공용 시연 초대를 초기화하거나(최근 1시간 진행 없을 때) 이어 보여 준다.
//         이것은 시연 입구의 정해진 동작이다(DEMO_GUIDE 0절). 그 밖의 DB 쓰기는 없다.
//
// 실행: node scripts/review/worker-measure.mjs <결과 폴더> [반복 횟수, 기본 2]
//   예: node scripts/review/worker-measure.mjs docs/review/2026-12-05
//   결과 <결과 폴더>/worker-measure.json, 스크린샷 <결과 폴더>/shots/worker/. 결과 JSON 이 이미 있으면 멈춘다(지난 결과 = 기준값).
//   지난번과 비교: node scripts/review/measure-diff.mjs <지난 JSON> <이번 JSON>
//   playwright-core·실행 인자 규칙은 measure-common.mjs
// 반복(기본 2회)은 '이탈 위험은 두 번 재현된 것만' 규칙용이다. summary.signals 의 reproduced 가 반복 횟수와 같으면 재현된 것.
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {loadChromium, resolveOut, closeAndExit} from './measure-common.mjs';

const chromium=loadChromium();
const {json:OUT,shots:SHOTS}=resolveOut('worker');
const REPO=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..','..');
const RUNS=Math.max(1,Number(process.argv[3]||process.env.RUNS||2));
const BASE=process.env.WORKER_BASE||'https://itdot.co.kr';
// 로컬 가입 화면만 독립적으로 잴 때는 시연 입구와 외부 주소에 접속하지 않는다.
const signupOnly=process.env.WORKER_SIGNUP_ONLY==='1';
if(signupOnly && !['localhost','127.0.0.1','[::1]'].includes(new URL(BASE).hostname)) throw new Error('가입 단독 측정은 로컬 빌드에서만 실행해요.');
const VIEW={width:375,height:667};
const SLOW_MS=3000;
const MEDICAL_ROLE=process.env.MEDICAL_ROLE||'간호조무사'; // 간호사(worker-demo-1)는 직원 연결 계정이라 '내 직장' 메뉴가 뜬다 → 근무 찾기 메뉴가 있는 조무사(worker-demo-5)가 기본
await mkdir(SHOTS,{recursive:true});

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const result={measuredAt:new Date().toISOString(),base:BASE,viewport:VIEW,shotsDir:SHOTS,runs:[],summary:{}};

async function session(){
 const ctx=await browser.newContext({viewport:VIEW,deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:'block',locale:'ko-KR',timezoneId:'Asia/Seoul'});
 if(signupOnly)await ctx.route('**/*',route=>{
  const req=route.request();
  return new URL(req.url()).origin===new URL(BASE).origin && req.method()==='GET' ? route.continue() : route.abort();
 });
 const page=await ctx.newPage();
 page.on('dialog',d=>d.dismiss());
 const errors=[];page.on('pageerror',e=>errors.push(e.message.slice(0,160)));
 return {ctx,page,errors};
}

// 화면 통계: 보이는 입력 칸(파일 칸은 숨겨져 있어도 셈), 누를 곳, 그중 첫 화면(스크롤 없이) 안, 문서 높이
async function stats(page,cta){
 return page.evaluate((ctaText)=>{
  const vis=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
  const inView=el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;};
  const inputs=[...document.querySelectorAll('input:not([type=hidden]):not([type=file]),select,textarea')].filter(vis);
  const files=[...document.querySelectorAll('input[type=file]')];
  const targets=[...document.querySelectorAll('button,a[href],[role=button],summary')].filter(vis);
  // 주 버튼이 첫 화면 사각형 안이어도 하단 고정 띠(시연 안내·하단 탭)가 덮으면 못 누른다 — 버튼 가운데와 아래 끝을 실제로 짚어 본다(T3-02b)
  const covered=el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2;return [r.top+r.height/2,r.bottom-2].some(y=>{const hit=document.elementFromPoint(x,y);return !hit||!el.contains(hit);});};
  let ctaInView=null,ctaCovered=null;
  if(ctaText){const el=[...document.querySelectorAll('button,a[href]')].filter(vis).find(b=>(b.textContent||'').replace(/\s+/g,' ').includes(ctaText));if(el){ctaCovered=inView(el)&&covered(el);ctaInView=inView(el)&&!ctaCovered;}}
  return {inputs:inputs.length,fileInputs:files.length,targets:targets.length,targetsInView:targets.filter(inView).length,ctaInView,ctaCovered,docHeight:document.documentElement.scrollHeight};
 },cta??null);
}

async function shot(page,name){
 const file=path.join(SHOTS,`${name}.png`);
 await page.screenshot({path:file}).catch(()=>{});
 return path.relative(REPO,file);
}

// 화면이 '확인하고 있어요…' 같은 로딩 문구를 걷어낼 때까지 기다린다(최대 12초)
async function settle(page){
 await page.waitForLoadState('networkidle').catch(()=>{});
 await page.waitForFunction(()=>!/확인하고 있어요|불러오고 있어요|불러오는 중|여는 중/.test(document.body.innerText),null,{timeout:12000}).catch(()=>{});
}
async function timed(fn){const t=Date.now();await fn();return Date.now()-t;}
const has=async(page,text)=>(await page.getByText(text).count())>0;

function stepper(run,flow){
 run.flows[flow]=[];
 return async function step(name,{page,taps,performed=0,cta,note,anchorMs,extra,shotName,saveShot=true}){
  if(name==='apply'){
   // 공표 정보를 확인하는 동안에는 버튼에 ‘지원하기’가 아직 표시되지 않는다.
   cta='이 공고에 지원하기';
   await page.getByRole('dialog',{name:'근무 지원'}).getByRole('button',{name:cta,exact:true}).waitFor({timeout:15000});
  }
  const s=await stats(page,cta).catch(()=>({}));
  const basis=performed>=taps?'실측':performed===0?'코드 기준':'실측+코드';
  const rec={step:name,path:new URL(page.url()).pathname+new URL(page.url()).search.replace(/token=[^&]+/,'token=…'),taps,performed,basis,...s,anchorMs:anchorMs??null,note:note??null,...(extra??{})};
  if(saveShot&&run.index===0)rec.shot=await shot(page,shotName??`${flow}-${name}`);
  run.flows[flow].push(rec);
  return rec;
 };
}

async function flowSignup(run){
 const step=stepper(run,'signup');
 const {ctx,page,errors}=await session();
 try{
  let ms=await timed(async()=>{await page.goto(BASE+'/');await page.getByRole('button',{name:'카카오로 시작하기'}).waitFor({timeout:30000});});
  await step('start',{page,taps:1,cta:'카카오로 시작하기',anchorMs:ms,note:'카카오로 시작하기 → kauth.kakao.com (누르지 않음). 직군 버튼·써보기는 시연 입구'});
  // 카카오 동의 화면은 열지 않는다. 동의 여부에 따라 실제로 입력해야 하는 칸만 아래에서 센다.
  run.flows.signup.push({step:'kakao',path:'kauth.kakao.com/oauth/authorize',taps:2,performed:0,basis:'코드 기준',inputs:0,note:'카카오 계정 로그인(카톡 앱 전환) 1 + 첫 동의 1. 이미 카카오 로그인·동의했으면 0~1. 카카오에서 받은 항목은 다음 단계에서 확인'});
  ms=await timed(async()=>{await page.goto(BASE+'/onboarding?step=terms');await page.getByText('이용 전 확인해 주세요').waitFor({timeout:30000});});
  // 2026-12-09 가입을 줄임(16 → 9): 약관 2 · 직군 1 · 본인 정보 3. 지역·알림·완료 안내 화면은 없어졌고, 칸 이름은 견주기 쉽게 0 으로 남긴다
  const TERMS_CTA='필수 항목에 모두 동의하고 계속하기';
  const termsShot=await stats(page,TERMS_CTA);
  if(signupOnly)await page.waitForLoadState('networkidle');
  const birth=page.locator('#birth-date');
  const fillBirth=!(await birth.inputValue());
  if(fillBirth)await birth.fill('19900101');
  await step('terms',{page,taps:1+Number(fillBirth),performed:1+Number(fillBirth),cta:TERMS_CTA,anchorMs:ms,note:(fillBirth?'생년월일 입력 1 + ':'생년월일 미리 채움 + ')+'필수 동의·계속 1. 마케팅은 제외',extra:{manualInputs:Number(fillBirth),ctaInViewBeforeInput:termsShot.ctaInView,birthInputs:await page.locator('input[inputmode=numeric]').count()}});
  await page.getByRole('button',{name:TERMS_CTA}).click();
  ms=await timed(()=>page.getByText('어떤 자격이신가요?').waitFor({timeout:15000}));
  await step('role',{page,taps:1,performed:1,cta:'간호사',anchorMs:ms,note:'직군 7개 중 1 — 누르면 바로 다음 화면(다음 단계 버튼 없음)',extra:{roleOptions:await page.locator('button:has(p.text-\\[18px\\])').count(),nextButton:await page.getByRole('button',{name:'다음 단계'}).count()}});
  await page.getByRole('button',{name:/^간호사( \(RN\))?(\s|$)/}).first().click(); // 12/22 깎기8 에서 '간호사 (RN)' → '간호사'
  ms=await timed(()=>page.getByText(/^본인 정보를 (입력|확인)해 주세요$/).waitFor({timeout:15000}));
  const licenseStepShown=await has(page,'면허증');
  const name=page.getByPlaceholder('홍길동'),phone=page.getByPlaceholder('010-0000-0000');
  const fillName=!(await name.inputValue()),fillPhone=!(await phone.inputValue());
  if(fillName)await name.fill('시연');
  if(fillPhone)await phone.fill('01000000000');
  const manualInputs=Number(fillName)+Number(fillPhone);
  if(await page.getByRole('button',{name:'가입 완료'}).isDisabled())throw new Error('본인 정보 확인 뒤에도 가입 완료가 비활성 상태예요.');
  await step('info',{page,taps:1+manualInputs,performed:manualInputs,cta:'가입 완료',anchorMs:ms,note:'직접 입력 '+manualInputs+' + 가입 완료 1 → 바로 /home. 가입 완료는 누르지 않음(쓰기)',extra:{manualInputs,fillName,fillPhone,licenseStepShown,defaultAreaNote:await has(page,'활동 지역은 수원 팔달구')}});
  run.flows.signup.push({step:'area',path:'(없음)',taps:0,performed:0,basis:'코드 기준',inputs:0,note:'지역 화면 없음 — 기본 지역(수원 팔달구·5km)으로 시작하고 근무 찾기 > 지역·7일 근무표 > 지역 설정에서 바꾼다(lib/default-area.ts)'});
  run.flows.signup.push({step:'notification',path:'(없음)',taps:0,performed:0,basis:'코드 기준',inputs:0,note:'가입에서 묻지 않음 — 홈의 알림 줄과 첫 지원 완료 화면에서 권한다(components/worker/PushNudge.tsx)'});
  run.flows.signup.push({step:'approval',path:'(없음)',taps:0,performed:0,basis:'코드 기준',inputs:0,note:'가입 완료 안내 화면 없음 — 가입 완료를 누르면 바로 /home(app/onboarding/page.tsx finishOnboarding)'});
 }catch(e){run.errors.push(`signup: ${e.message.split('\n')[0]}`);await shot(page,`signup-error-r${run.index+1}`);}
 run.pageErrors.push(...errors.map(m=>`signup: ${m}`));
 await ctx.close();
}

async function flowMedical(run){
 const step=stepper(run,'medical');
 const {ctx,page,errors}=await session();
 try{
  let ms=await timed(async()=>{await page.goto(BASE+'/demo');await page.getByRole('button',{name:new RegExp(MEDICAL_ROLE)}).first().click();await page.waitForURL('**/home',{timeout:60000});await settle(page);});
  await step('home',{page,taps:0,anchorMs:ms,note:`시연 입구 /demo → ${MEDICAL_ROLE}. 실제 근무자는 가입 끝(approval) 다음 화면`,extra:{demoEntry:true,role:MEDICAL_ROLE}});
  // 시연 간호사는 W여성병원 직원으로도 연결돼 있어 '내 직장' 메뉴(홈·출퇴근·내 근무·소식·내 정보)가 뜬다 — 근무 찾기 탭이 없으면 주소로 간다
  const navLabels=(await page.getByRole('navigation').last().getByRole('link').allInnerTexts().catch(()=>[])).map(t=>t.trim());
  const findTab=page.getByRole('navigation').getByRole('link',{name:'근무 찾기'});
  const viaTab=(await findTab.count())>0;
  // 2026-12-09 부터 홈에 '나에게 맞는 근무'(바로 지원)·'오늘 출퇴근'(오늘 확정 공고 근무가 있을 때)·'받을 돈'(받을 돈이 있을 때)이 있다.
  // 홈에 '나에게 맞는 근무' 묶음이 있으면 새 흐름(홈에서 끝냄)으로, 없으면 옛 흐름(근무 찾기 → 내 근무 → 지급 현황)으로 잰다.
  const homePicks=page.getByRole('region',{name:/^(나에게 맞는 근무|내 조건 공고)$/}); // 12/22 깎기8 에서 제목이 '내 조건 공고'로 바뀜
  const homeFlow=(await homePicks.count())>0;
  // 공고 카드는 상세만 연다. 시트의 실제 지원 버튼을 누르지 않는다.
  const detailCta='공고 상세';
  const detailButtons=scope=>scope.getByRole('button',{name:new RegExp(`^${detailCta}(?:\\s*·|$)`)});
  const homeApply=detailButtons(homePicks);
  const homeApplyButtons=homeFlow?await homeApply.count():0;
  const homeCheckIn=await page.getByRole('group',{name:'오늘 출퇴근'}).getByRole('button',{name:/출근하기|퇴근하기/}).count();
  const homePay=page.getByRole('region',{name:'받을 돈'});
  const homePayShown=(await homePay.count())>0;
  const homeConfirmButtons=homePayShown?await homePay.getByRole('button',{name:'입금 확인했어요'}).count():0;
  if(homeFlow&&homeApplyButtons>0){
   const repeatHint={};for(const t of ['즐겨','다시 일','일했던','단골','관심 사업장'])repeatHint[t]=await has(page,t);
   await step('find',{page,taps:0,performed:0,cta:detailCta,note:'홈의 나에게 맞는 근무 카드에서 공고 상세 열기 — 근무 찾기 메뉴를 거치지 않음',extra:{applyButtons:homeApplyButtons,repeatHint,navLabels,fromHome:true}});
   ms=await timed(async()=>{await homeApply.first().click();await page.getByText('지원 전 확인').waitFor({timeout:15000});});
   const licenseNotice=await has(page,'면허 미등록 상태여도');
   await step('apply',{page,taps:2,performed:1,cta:'지원하기',anchorMs:ms,note:'홈 카드의 공고 상세 1(실측) + 시트의 지원하기 1(누르지 않음·쓰기)',extra:{licenseNotice,fromHome:true}});
   await page.getByRole('button',{name:'취소',exact:true}).click().catch(()=>page.keyboard.press('Escape'));
  }else{
    ms=await timed(async()=>{if(viaTab)await findTab.first().click();else await page.goto(BASE+'/shifts');await page.getByLabel('공고 정렬').waitFor({timeout:30000});await settle(page);});
    const applyButtons=await detailButtons(page).count();
    const repeatHint={};for(const t of ['즐겨','다시 일','일했던','단골','관심 사업장'])repeatHint[t]=await has(page,t);
    await step('find',{page,taps:1,performed:viaTab?1:0,cta:detailCta,anchorMs:ms,note:viaTab?'하단 메뉴 근무 찾기 1':'이 시연 계정은 직원 메뉴라 근무 찾기 탭이 없어 /shifts 로 감(일반 근무자 메뉴에선 탭 1)',extra:{applyButtons,repeatHint,navLabels}});
    if(applyButtons>0){
     ms=await timed(async()=>{await detailButtons(page).first().click();await page.getByText('지원 전 확인').waitFor({timeout:15000});});
     const licenseNotice=await has(page,'면허 미등록 상태여도');
     await step('apply',{page,taps:2,performed:1,cta:'지원하기',anchorMs:ms,note:'카드의 공고 상세 1(실측) + 시트의 지원하기 1(누르지 않음·쓰기)',extra:{licenseNotice}});
     await page.getByRole('button',{name:'취소',exact:true}).click().catch(()=>page.keyboard.press('Escape'));
    }else run.flows.medical.push({step:'apply',path:'/shifts',taps:2,performed:0,basis:'코드 기준',note:'이번 실행엔 지원할 공고 없음'});
  }
  run.flows.medical.push({step:'facility_check',path:'(사장님 화면)',taps:0,performed:0,basis:'코드 기준',note:'간호사·조무사·약사: 지원마다 credential_review_status=pending_facility_check → 사장님이 원본 확인·공식 조회·내부 절차 중 하나를 골라 확인해야 확정(confirm_application_credential). 근무자는 면허 원본을 보여 줄 준비'});
  if(homeFlow){
   if(!new URL(page.url()).pathname.startsWith('/home')){await page.goto(BASE+'/home');await settle(page);}
   await step('my_work',{page,taps:0,performed:0,note:homeCheckIn?'홈의 오늘 출퇴근 버튼(실측) — 내 근무로 가지 않음':'홈의 오늘 출퇴근 묶음은 오늘 확정된 공고 근무가 있을 때만 보임(이번 시연 계정엔 없음) — 코드 기준 0(WorkAgenda shiftTarget)',extra:{checkInVisible:homeCheckIn,fromHome:true}});
   run.flows.medical.push({step:'check_in',path:'/home',taps:2,performed:0,basis:'코드 기준',note:'홈 오늘 출퇴근의 출근하기 1 + 첫 위치 권한 허용 1(사업장 설정이 GPS·QR이면). 근무 시작 1시간 전~후만 가능'});
   run.flows.medical.push({step:'check_out',path:'/home',taps:1,performed:0,basis:'코드 기준',note:'같은 자리의 퇴근하기 1. 조기 퇴근이면 사장님 승인 대기'});
   await step('pay',{page,taps:1,performed:0,note:homeConfirmButtons?'홈 받을 돈 카드의 입금 확인했어요 1(보임·누르지 않음)':homePayShown?'홈 받을 돈 카드는 보이나 지급 완료 건이 없어 입금 확인 버튼이 아직 없음 — 코드 기준 1':'시연 계정에 받을 돈이 없어 홈 카드가 안 보임 — 코드 기준 1(HomePayCard)',extra:{confirmButtons:homeConfirmButtons,homePayShown,foldClosed:false,fromHome:true}});
  }else{
    ms=await timed(async()=>{await page.getByRole('navigation').getByRole('link',{name:'내 근무'}).click();await page.getByRole('heading',{name:'내 근무'}).waitFor({timeout:30000});await settle(page);});
    const checkInVisible=await page.getByRole('button',{name:/출근하기/}).count();
    const invitedVisible=await page.getByText(/반복근무 요청|근무 요청/).count();
    await step('my_work',{page,taps:1,performed:1,anchorMs:ms,note:'하단 메뉴 내 근무 1. 확정 근무 카드에서 출근하기(1초 길게)',extra:{checkInVisible,invitedVisible}});
    run.flows.medical.push({step:'check_in',path:'/applications',taps:2,performed:0,basis:'코드 기준',note:'출근하기 1초 길게 1 + 첫 위치 권한 허용 1(사업장 설정이 GPS·QR이면). 근무 시작 1시간 전~후만 가능'});
    run.flows.medical.push({step:'check_out',path:'/applications',taps:1,performed:0,basis:'코드 기준',note:'퇴근하기 1. 조기 퇴근이면 사장님 승인 대기'});
    // 급여 지급 현황 버튼은 '지원·근무 상세 내역' 접힘(details) 안에 있다 — 닫혀 있으면 펼치는 탭 1이 더 든다
    const payBtn=page.getByRole('button',{name:/급여 지급 현황|이번 달 급여/});
    const foldClosed=!(await payBtn.first().isVisible().catch(()=>false));
    if(foldClosed)await page.locator('details > summary').first().click().catch(()=>{});
    if(await payBtn.first().isVisible().catch(()=>false)){
     ms=await timed(async()=>{await payBtn.first().click();await page.getByRole('heading',{name:/급여/}).waitFor({timeout:30000});await settle(page);});
     const confirmButtons=await page.getByRole('button',{name:/입금 확인|받았어요/}).count();
     await step('pay',{page,taps:foldClosed?3:2,performed:foldClosed?2:1,anchorMs:ms,note:`${foldClosed?'접힌 지원·근무 상세 내역 펼치기 1 + ':''}급여 지급 현황 → 1 + 지급 완료 건의 입금 확인 1(누르지 않음). 잇닿은 송금하지 않음(사업장 직접 지급)`,extra:{confirmButtons,foldClosed}});
    }else{
     ms=await timed(async()=>{await page.goto(BASE+'/store/credits');await page.getByRole('heading',{name:/급여/}).waitFor({timeout:30000});await settle(page);});
     const confirmButtons=await page.getByRole('button',{name:/입금 확인|받았어요/}).count();
     await step('pay',{page,taps:3,performed:0,anchorMs:ms,note:'급여 지급 현황 버튼을 찾지 못해 주소로 감. 코드: 펼치기 1 + 버튼 1 + 입금 확인 1',extra:{confirmButtons,linkMissing:true}});
    }
  }
  ms=await timed(async()=>{await page.getByRole('navigation').getByRole('link',{name:'내 정보'}).click();await page.getByRole('heading',{name:'내 정보'}).waitFor({timeout:30000});await settle(page);});
  const settingsText=await page.locator('main').innerText().catch(()=>'');
  await step('settings',{page,taps:1,performed:1,anchorMs:ms,note:'하단 메뉴 내 정보 1',extra:{mentionsLicense:/면허/.test(settingsText),mentionsBank:/계좌/.test(settingsText),mentionsVerified:/확인됨|인증됨|자격 확인/.test(settingsText)}});
  // 2026-12-09 부터 면허 번호는 내 정보에서 바로(번호 1 + 저장 1), 계좌는 확정 근무가 있고 계좌가 없으면 홈에서 바로(은행 1 + 계좌번호 1 + 저장 1).
  // 표시: 내 정보 section[data-license-row] · 홈 main[data-home-bank]. 없으면 옛 흐름(프로필 카드 사진 · 지급 계좌 메뉴)으로 잰다.
  const licenseRow=page.locator('section[data-license-row]');
  // 내 정보로 넘어간 직후에는 직군을 아직 못 읽어 칸이 없다 — 최대 8초 기다린다(2026-12-09 운영 측정에서 너무 일찍 보고 옛 흐름으로 잼)
  await licenseRow.waitFor({state:'attached',timeout:8000}).catch(()=>{});
  if(await licenseRow.count()){
   const licenseText=await licenseRow.innerText().catch(()=>'');
   await step('license',{page,taps:2,performed:0,cta:'저장',note:'내 정보의 면허 번호 칸 — 번호 1 + 저장 1(누르지 않음). 사진은 프로필 카드에서(선택)',extra:{licenseRow:true,registered:/등록됨/.test(licenseText)}});
  }else{
    ms=await timed(async()=>{await page.goto(BASE+'/settings/profile');await page.getByRole('heading',{name:'내 프로필 카드'}).waitFor({timeout:30000});await settle(page);});
    await step('license',{page,taps:4,performed:0,cta:'저장',anchorMs:ms,note:'내 정보 → 프로필 카드 1 + 면허 사진 칸 1 + 촬영/선택 1 + 저장 1(누르지 않음). 사진 또는 번호 중 하나'});
  }
  const homeBankBoard=await (async()=>{await page.goto(BASE+'/home');await settle(page);return (await page.locator('main[data-home-bank]').count())>0;})();
  ms=await timed(async()=>{await page.goto(BASE+'/settings/bank');await page.getByRole('heading',{name:'지급 계좌'}).waitFor({timeout:30000});await settle(page);});
  const quickBankButtons=await page.getByRole('group',{name:'은행'}).getByRole('button').count();
  if(homeBankBoard){
   await step('bank',{page,taps:3,performed:0,cta:'계좌 저장하기',anchorMs:ms,note:'확정 근무가 있고 계좌가 없으면 홈의 \'급여 받을 계좌\' 칸 — 은행(펼친 버튼) 1 + 계좌번호 1 + 저장 1(누르지 않음). 시연 계정은 계좌를 바꿀 수 없어 홈 칸이 안 보임 → 코드 기준(HomeBankCard). 화면은 같은 폼인 /settings/bank',extra:{fromHome:true,quickBankButtons}});
  }else{
   await step('bank',{page,taps:6,performed:0,cta:'계좌 저장하기',anchorMs:ms,note:'내 정보 1 + 지급 계좌 1 + 은행 열기 1 + 은행 고르기 1 + 계좌번호 1 + 저장 1(누르지 않음). 예금주 대조·1원 인증 없음. (2026-12-09 전에는 내 정보 1을 settings 로 따로 셌다)',extra:{quickBankButtons}});
  }
 }catch(e){run.errors.push(`medical: ${e.message.split('\n')[0]}`);await shot(page,`medical-error-r${run.index+1}`);}
 run.pageErrors.push(...errors.map(m=>`medical: ${m}`));
 await ctx.close();
}

async function flowGig(run){
 const step=stepper(run,'gig');
 const {ctx,page,errors}=await session();
 try{
  let ms=await timed(async()=>{await page.goto(BASE+'/gig/demo');await page.getByRole('button',{name:'시연 계정으로 시작'}).waitFor({timeout:30000});});
  await step('gig_demo',{page,taps:0,anchorMs:ms,note:'시연 입구. 실제 근무자는 사장님이 보낸 초대 링크를 카톡에서 연다(1)',extra:{demoEntry:true}});
  const t0=Date.now();
  await page.getByRole('button',{name:'시연 계정으로 시작'}).click();
  // 성공하면 /gig 또는 /gig/join 으로 가고, 실패하면 같은 화면에 빨간 안내가 뜬다(/api/demo-login 503)
  const entry=await Promise.race([
   page.waitForURL(u=>u.pathname==='/gig'||u.pathname.startsWith('/gig/join'),{timeout:60000}).then(()=>'ok'),
   page.getByText(/준비하지 못했어요|열지 못했어요/).first().waitFor({timeout:60000}).then(async()=>`fail: ${(await page.getByText(/준비하지 못했어요|열지 못했어요/).first().innerText()).trim()}`),
  ]).catch(e=>`fail: ${e.message.split('\n')[0]}`);
  ms=Date.now()-t0;
  if(entry!=='ok'){
   await step('gig_entry_fail',{page,taps:1,performed:1,anchorMs:ms,note:`시연 계정으로 시작 → ${entry}`,extra:{entry}});
   run.flows.gig.push({step:'invite',path:'/gig/join',taps:1,performed:0,basis:'코드 기준',note:'시연 입구 실패로 초대 화면 못 봄. 코드(JoinInvite): 초대 수락 1(앱 추가 안내형이면 설치 없이 지금 수락하기 1)',landed:'entry-failed'});
   run.flows.gig.push({step:'gig_today',path:'/gig',taps:3,performed:0,basis:'코드 기준',note:'출근하기 1초 길게 1 + 첫 위치 권한 1 + 퇴근 1'});
   run.flows.gig.push({step:'gig_pay',path:'/gig/settlement',taps:2,performed:0,basis:'코드 기준',note:'하단 근태·지급 1 + 입금 확인 1'});
   throw Object.assign(new Error('gig demo entry failed'),{quiet:true});
  }else{
  const landed=new URL(page.url()).pathname;
  if(landed.startsWith('/gig/join')){
   await page.getByText(/수락/).first().waitFor({timeout:30000}).catch(()=>{});
   await step('invite',{page,taps:1,performed:0,cta:'수락',anchorMs:ms,note:'초대 수락 1(누르지 않음). 앱 추가 안내형이면 설치 없이 지금 수락하기 1. 실제 신규 근무자는 이 앞에 카카오 로그인 + 약관·본인 정보·계좌(건너뛰기 가능) 단계',extra:{landed:'invite'}});
  }else{
   run.flows.gig.push({step:'invite',path:'/gig/join',taps:1,performed:0,basis:'코드 기준',note:'공용 시연이 이미 수락된 상태라 근무 화면으로 바로 감(DEMO_GUIDE 주의)',landed:'already-accepted',anchorMs:ms});
  }
  }
  ms=await timed(async()=>{await page.goto(BASE+'/gig');await page.getByRole('heading',{name:/오늘 근무|근무부터 지급 확인까지/}).first().waitFor({timeout:30000});await settle(page);});
  if(await has(page,'근무부터 지급 확인까지')){await step('gig_today',{page,taps:1,performed:0,anchorMs:ms,note:'연결된 초대 근무지가 없어 안내 화면'});throw new Error('초대 근무지 없음 — 근태·지급 생략');}
  const checkInVisible=await page.getByRole('button',{name:/출근하기/}).count();
  await step('gig_today',{page,taps:3,performed:0,cta:'출근하기',anchorMs:ms,note:'출근하기 1초 길게 1(누르지 않음) + 첫 위치 권한 1 + 퇴근 1 — 병원 흐름의 check_in 2 + check_out 1 과 같게 센다(2026-12-07 고침, 전에는 1)',extra:{checkInVisible}});
  // 2026-12-09 부터 지급 완료 건의 입금 확인은 첫 화면(/gig) 카드에서 바로(표시: main[data-gig-pay]). 확인할 지급이 없으면 카드가 안 보여 코드 기준
  if(await page.locator('main[data-gig-pay]').count()){
   const confirmCard=await page.getByRole('region',{name:'입금 확인'}).count();
   await step('gig_pay',{page,taps:1,performed:0,note:confirmCard?'첫 화면 입금 확인 카드의 입금 확인했어요 1(보임·누르지 않음)':'첫 화면 입금 확인 카드 — 확인할 지급이 지금 없어 코드 기준 1(GigPayConfirmCard)',extra:{confirmCard,fromHome:true}});
  }else{
    ms=await timed(async()=>{await page.getByRole('navigation').getByRole('link',{name:'근태·지급'}).click();await page.getByRole('heading',{name:'근태·지급'}).waitFor({timeout:30000});await settle(page);});
    const bankMissing=await has(page,'계좌를 먼저 등록해 주세요');
    const confirmButtons=await page.getByRole('button',{name:/입금 확인|받았어요/}).count();
    await step('gig_pay',{page,taps:2,performed:1,anchorMs:ms,note:'하단 근태·지급 1 + 입금 확인 1(누르지 않음)',extra:{bankMissing,confirmButtons}});
  }
 }catch(e){if(!e.quiet){run.errors.push(`gig: ${e.message.split('\n')[0]}`);await shot(page,`gig-error-r${run.index+1}`);}}
 run.pageErrors.push(...errors.map(m=>`gig: ${m}`));
 await ctx.close();
}

try{
 for(let i=0;i<RUNS;i++){
  const run={index:i,startedAt:new Date().toISOString(),flows:{},errors:[],pageErrors:[]};
  await flowSignup(run);
  if(!signupOnly){await flowMedical(run);await flowGig(run);}
  result.runs.push(run);
 }
}catch(e){console.error('측정 중 오류:',e.message.split('\n')[0]);process.exitCode=1;}
if(!result.runs.length){console.error('한 회차도 끝내지 못해 결과를 쓰지 않았어요.');await closeAndExit(browser);}

// 요약: 단계별 탭 합계와 이탈 신호(두 번 재현 규칙)
const sum=(flow,names)=>result.runs[0].flows[flow]?.filter(s=>!names||names.includes(s.step)).reduce((a,s)=>a+(s.taps||0),0)??null;
const signals={};
for(const run of result.runs)for(const [flow,steps] of Object.entries(run.flows))for(const s of steps){
 const add=(k,why)=>{const key=`${flow}.${s.step}.${k}`;signals[key]??={why,reproduced:0};signals[key].reproduced++;};
 if(s.entry&&s.entry!=='ok')add('demo_entry_fail',s.entry);
 if(s.ctaInView===false)add('cta_below_fold',s.ctaCovered?'주 버튼이 첫 화면(375×667) 안이지만 하단 띠에 가림':'주 버튼이 첫 화면(375×667) 밖 — 스크롤해야 보임');
 if(!s.demoEntry&&(s.anchorMs??0)>SLOW_MS)add('slow',`화면 뜨는 데 ${SLOW_MS/1000}초 넘음`);
 if((s.inputs??0)>=3)add('many_inputs','입력 칸 3개 이상');
}
for(const run of result.runs)for(const e of [...run.errors,...run.pageErrors]){const key=`error.${e.slice(0,80)}`;signals[key]??={why:'오류',reproduced:0};signals[key].reproduced++;}
result.summary={
 runs:RUNS,
 signupToHome:sum('signup'),
 firstWorkMedical:{signupToHome:sum('signup'),findApply:sum('medical',['find','apply']),checkInOut:sum('medical',['check_in','check_out']),pay:sum('medical',['pay'])},
 gig:{invite:sum('gig',['invite']),today:sum('gig',['gig_today']),pay:sum('gig',['gig_pay'])},
 signals:Object.fromEntries(Object.entries(signals).map(([k,v])=>[k,{...v,status:v.reproduced>=RUNS&&RUNS>=2?'재현됨':'재현 1회'}])),
};
result.summary.firstWorkMedical.total=Object.values(result.summary.firstWorkMedical).reduce((a,b)=>a+(b||0),0);
// 보고서 맨 위 숫자와 같은 정의. withBank = 가입 + 근무 찾기·지원 + 내 근무 열기 + 출근·퇴근 + 지급 확인 + 내 정보 열기 + 계좌(면허 제외),
// withBankAndLicense = 거기에 면허 사진까지. 2026-12-07 전에는 withBank 에 '내 정보 열기' 1이 빠져 31 이었다(바로 세면 32). firstWorkMedical.total 은 계좌와 '내 근무 열기'를 뺀 값이라
// 보고서 숫자(2026-12-04 보고서의 31·36)와 다르다 — 지난 결과와 비교하려고 그대로 둔다.
// 2026-12-09: 계좌 단계(bank)가 경로 전체를 센다 — 옛 흐름은 '내 정보 1'을 안에 포함(6), 새 흐름은 홈에서(3). '내 정보 열기'(settings)는 면허 쪽 몫이다.
const bankFromHome=Boolean(result.runs[0].flows.medical?.find(s=>s.step==='bank')?.fromHome);
const firstWorkWithBank=sum('signup')+sum('medical',['find','apply','my_work','check_in','check_out','pay','bank']);
result.summary.firstWork={withBank:firstWorkWithBank,withBankAndLicense:firstWorkWithBank+sum('medical',['license'])+(bankFromHome?sum('medical',['settings']):0)};
if(signupOnly){
 result.summary={runs:RUNS,signupToHome:sum('signup'),manualInputs:result.runs[0].flows.signup.reduce((n,s)=>n+(s.manualInputs??0),0),signals:result.summary.signals};
 if(result.runs.some(run=>run.errors.length||run.pageErrors.length))process.exitCode=1;
}
await writeFile(OUT,JSON.stringify(result,null,1));
console.log(JSON.stringify(result.summary,null,1));
console.log(`결과 ${OUT} · 스크린샷 ${SHOTS}`);
await closeAndExit(browser); // 결과를 쓴 뒤에 닫는다(이유는 measure-common.mjs)
