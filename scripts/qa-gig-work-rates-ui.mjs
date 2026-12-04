// Real React pages, fake DB/actions and blocked network. No production connection.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, readdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
const require=createRequire(import.meta.url);
const workerOnly=process.argv.includes('--worker-only');
const playwrightPath=process.argv.slice(2).find(arg=>arg!=='--worker-only');
const {chromium}=require(playwrightPath??'playwright-core');
const {build}=require('../apps/worker-web/node_modules/esbuild');
const output=await mkdtemp(path.join(tmpdir(),'itdot-work-rates-'));
const mocks={
  'next/link':"import React from 'react';export default function Link({href,children,prefetch,...props}){return <a href={href} {...props}>{children}</a>}",
  'next/navigation':"export const useSearchParams=()=>new URLSearchParams(location.search);export const useRouter=()=>({push(){},replace(){},refresh(){}});",
  '@/lib/supabase':"export const supabase=new Proxy({},{get:(_,key)=>window.client[key]});",
  '@/lib/auth-user':"export const getSignedInUser=async()=>({id:'user',email:'worker@example.test'});",
  '@/lib/worker-mode':"export const isGigLink=row=>row.worker_kind==='gig';export const loadWorkerShellContext=async()=>({hasGig:true});export const getLinkKinds=()=>({});export const hasMedicalContext=()=>false;export const rememberWorkerShell=()=>{};",
  '@/lib/demo-session':"export const useDemoSession=()=>false;",
  '@/lib/consents':"export const isLocationAllowed=async()=>true;",
  '@/lib/kakao-login':"export const startKakaoLogin=()=>{};export const KakaoGlyph=()=>null;",
  '@/components/invite/LinkedNotice':"export const LinkedNotice=()=>null;",
  '@/components/invite/GigInviteAction':"export const GigInviteAction=()=>null;",
  '@/components/InstallAppButton':"export const InstallAppButton=()=>null;",
  '@/components/worker/WorkerModeBadge':"export const WorkerModeBadge=()=>null;",
  '@/components/worker/ModeSwitch':"export const ModeSwitch=()=>null;",
  '@/components/attendance/MyAttendanceCalendar':"export const MyAttendanceCalendar=()=>null;",
  '@/components/onboarding/BankAccount':"export const BankAccount=()=>null;",
  './actions':"export const runGigPayAction=(kind,form)=>new Promise(resolve=>window.actions.push({kind,form:Object.fromEntries(form),resolve}));",
};
const transport=`
window.calls=[];window.actions=[];
const scenario=new URLSearchParams(location.search).get('scenario');
const assignment={id:'assignment',title:'야간 행사',starts_on:'2020-11-01',ends_on:'2020-11-30',work_weekdays:[1,2,3,4,5,6,7],start_time:'22:00',end_time:'02:00',pay_basis:'hourly',pay_rate:14000,status:'active',source:'admin'};
const person={id:'staff',name:'근무자',worker_kind:'gig',pay_basis:'hourly',pay_rate:12000,default_start_time:'09:00',default_end_time:'18:00',work_weekdays:[1,2,3,4,5,6,7],status:'active',facilities:{id:'facility',name:'행사장'},gig_assignments:[assignment]};
const records=scenario==='overnight'?[{id:'open',staff_id:'staff',work_date:'2020-11-10',check_in_at:'2020-11-10T22:00:00+09:00',check_out_at:null,status:'working',gig_assignment_id:'assignment',scheduled_start:'22:00',scheduled_end:'02:00',pay_basis_snapshot:'hourly',pay_rate_snapshot:14000,work_title_snapshot:'출근한 야간 행사'}]:scenario==='settlement'?[{id:'a',staff_id:'staff',work_date:'2020-11-10',check_in_at:'2020-11-10T09:00:00+09:00',check_out_at:'2020-11-10T17:00:00+09:00',status:'completed',break_minutes:0,pay_basis_snapshot:'hourly',pay_rate_snapshot:14000},{id:'b',staff_id:'staff',work_date:'2020-11-11',check_in_at:'2020-11-11T09:00:00+09:00',check_out_at:'2020-11-11T13:00:00+09:00',status:'completed',break_minutes:0,pay_basis_snapshot:'hourly',pay_rate_snapshot:12000}]:scenario==='unresolved'?[{id:'a',work_date:'2020-11-10',check_in_at:'2020-11-10T09:00:00+09:00',check_out_at:'2020-11-10T17:00:00+09:00',status:'completed',break_minutes:0,pay_basis_snapshot:null,pay_rate_snapshot:null}]:[];
if(scenario==='overnight'){assignment.start_time='20:00';assignment.end_time='00:00';assignment.pay_rate=20000;}
const items=[{payBasis:'hourly',payRate:12000,workedMinutes:240,workedDays:1,amount:48000},{payBasis:'hourly',payRate:14000,workedMinutes:480,workedDays:1,amount:112000}];
const payouts=scenario==='settlement'?[{id:'payout',staff_id:'staff',period_start:'2020-11-10',period_end:'2020-11-11',worked_days:2,worked_minutes:720,pay_basis:'hourly',pay_rate:12000,amount:160000,net_amount:160000,withholding_amount:0,status:'paid',paid_at:'2020-11-12T00:00:00Z',pay_at:'2020-11-12',worker_confirm_status:null,worker_confirmed_at:null,attendance_ids:['a','b'],covered_until:'2020-11-11T13:00:00+09:00',calculation_items:items}]:[];
const tables={facility_staff:[person],workers:{id:'worker',name:'근무자'},facility_attendance_settings:[{facility_id:'facility',authentication_mode:'qr'}],staff_attendances:records,gig_payouts:payouts,worker_bank_accounts:{id:'bank',bank_name:'은행',account_number_last4:'1234'},gig_bank_account_shares:[]};
window.client={auth:{getUser:async()=>({data:{user:{id:'user'}}}),getSession:async()=>({data:{session:{access_token:'fake'}}})},
 from(table){const q=new Proxy({},{get(_,key){if(key==='then')return resolve=>Promise.resolve({data:structuredClone(tables[table]??[]),error:null}).then(resolve);return()=>q;}});return q;},
 rpc:async(name,args)=>{window.calls.push({name,args});if(name==='confirm_my_gig_payout' && window.rejectNextConfirmation){window.rejectNextConfirmation=false;throw new Error('connection interrupted');}if(name==='get_my_attendance_policy')return {data:{mode:'qr',qrFallback:true,facilityId:'facility'},error:null};if(name==='record_unified_attendance_v2')return {data:{ok:true,status:'approved',checkInAt:'2020-11-10T22:00:00+09:00'},error:null};return {data:[],error:null};}};
`;
async function bundle(kind){
  const app=path.resolve(kind==='terms'||kind==='legacy'?'apps/admin-web':'apps/worker-web');
  const component=kind==='today'?"import Page from './app/gig/page';render(<Page/>);":kind==='settlement'?"import Page from './app/gig/settlement/page';render(<Page/>);":kind==='legacy'?"import {PayoutRowActions} from './app/gig-pay/PayoutForm';render(<PayoutRowActions payoutId='legacy' needsRateReview/>);":"import {AttendanceTermsForm} from './app/gig-pay/AttendanceTermsForm';render(<AttendanceTermsForm attendanceId='review' workDate='2020-11-10' assignmentId={null} assignments={[{id:'assignment',title:'가을 행사',starts_on:'2020-11-01',ends_on:'2020-11-30',work_weekdays:[1,2,3,4,5,6,7]}]}/>);";
  // Use the App Router's React runtime so form actions execute as they do in Next.js.
  const compiled=path.join(app,'node_modules/next/dist/compiled');
  const alias=Object.fromEntries(['react','react-dom','scheduler'].map(name=>[name,path.join(compiled,name)]));
  const result=await build({alias,stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';${transport}const render=node=>createRoot(document.getElementById('root')).render(node);${component}`,loader:'tsx',resolveDir:app},bundle:true,write:false,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},plugins:[{name:'fake-network',setup(b){b.onResolve({filter:/.*/},args=>{const key=args.path==='./supabase'&&args.importer.startsWith(path.join(app,'lib')+path.sep)?'@/lib/supabase':args.path;return mocks[key]?{path:key,namespace:'mock'}:undefined;});b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],resolveDir:app,loader:'tsx'}));}}]});
  const cssDir=path.join(app,'.next/static/css');const css=(await Promise.all((await readdir(cssDir)).filter(f=>f.endsWith('.css')).map(f=>readFile(path.join(cssDir,f),'utf8')))).join('\n').replace(/@import\b[^;]+;/g,'');
  return {js:result.outputFiles[0].text,css};
}
const pages=workerOnly?['today','settlement']:['today','settlement','terms','legacy'];
const bundles=Object.fromEntries(await Promise.all(pages.map(async kind=>[kind,await bundle(kind)])));
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const results=[];
try{for(const width of [360,390]){
 const page=await browser.newPage({viewport:{width,height:844},timezoneId:'Asia/Seoul'});page.setDefaultTimeout(10000);
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 await page.route('**/*',route=>route.request().url().startsWith('http://localhost:31999/')?route.fulfill({contentType:'text/html',body:'<html lang="ko"><body style="margin:0"><div id="root"></div></body></html>'}):route.abort());
 await page.addInitScript(()=>{const Base=Date;const scenario=new URLSearchParams(location.search).get('scenario');const fixed=Base.parse(scenario==='overnight'?'2020-11-11T02:10:00+09:00':scenario==='settlement'||scenario==='unresolved'?'2020-11-12T12:00:00+09:00':'2020-11-10T21:50:00+09:00');window.Date=class extends Base{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};});
 async function mount(kind,scenario=kind){await page.goto('http://localhost:31999/?scenario='+scenario+'&attendanceToken=fake-dynamic-qr&facility=facility');await page.addStyleTag({content:bundles[kind].css});await page.addScriptTag({content:bundles[kind].js});}
 async function shot(label){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,label);assert.deepEqual(errors,[]);await page.screenshot({path:path.join(output,`${width}-${label}.png`),fullPage:true});results.push({width,label});}
 await mount('today');await page.getByText('시급 14,000원 · 이 근무 적용',{exact:true}).waitFor();
 await page.getByText(/22:00 – 02:00/).waitFor();
 await page.getByRole('button',{name:'길게 눌러 출근 기록'}).press('Enter');
 await page.waitForFunction(()=>window.calls.some(call=>call.name==='record_unified_attendance_v2'));
 assert.deepEqual(await page.evaluate(()=>{const call=window.calls.find(call=>call.name==='record_unified_attendance_v2');return [call.args.p_assignment_id,call.args.p_work_date];}),['assignment','2020-11-10']);await shot('assigned-rate');
 await mount('today','overnight');await page.getByText('시급 14,000원 · 이 근무 적용',{exact:true}).waitFor();
 await page.getByText(/퇴근은 01:00~04:00/).waitFor();await shot('overnight-frozen-clock');
 await mount('settlement');await page.getByText('입금 확인했어요',{exact:true}).waitFor();
 await page.getByText(/시급 12,000원 × 4시간/).waitFor();await page.getByText(/시급 14,000원 × 8시간/).waitFor();
 await page.getByText('예상 세전',{exact:true}).locator('..').getByText('160,000원',{exact:true}).waitFor();await shot('mixed-statement');
 const panel=page.locator('section').filter({has:page.getByRole('heading',{name:'입금 확인',exact:true})});
 const received=panel.getByRole('button',{name:'입금 확인했어요',exact:true});
 const missing=panel.getByRole('button',{name:'아직 안 들어왔어요',exact:true});
 await missing.click();
 await panel.getByText(/아직 못 받았다고 사장님께 표시했어요/).waitFor();
 assert.equal(await missing.count(),0);
 await page.evaluate(()=>{window.rejectNextConfirmation=true;});
 await received.click();
 await panel.getByRole('alert').waitFor();
 assert.equal(await received.isEnabled(),true);
 await received.click();
 await panel.getByText('입금 확인했어요 ✓',{exact:true}).waitFor();
 assert.equal(await received.count(),0);
 assert.deepEqual(await page.evaluate(()=>window.calls.filter(call=>call.name==='confirm_my_gig_payout').map(call=>[call.args.p_payout_id,call.args.p_received])),[['payout',false],['payout',true],['payout',true]]);
 await shot('payout-confirmation-recovery');
 await mount('settlement','unresolved');await page.getByText('급여 기준 확인 중',{exact:true}).waitFor();await shot('unresolved-rate');
 if(workerOnly){await page.close();continue;}
 await mount('terms');await page.getByLabel('금액(원)').fill('14000');await page.getByLabel('확인 사유').fill('행사 담당자와 당시 시급 확인');
 await page.getByRole('button',{name:'급여 기준 확인하고 저장'}).click();await page.waitForFunction(()=>window.actions.length===1);
 assert.equal(await page.getByRole('button',{name:'저장 중이에요…'}).isDisabled(),true);
 await page.evaluate(()=>window.actions[0].resolve({ok:false,error:'지급에 포함된 근태예요.'}));await page.getByRole('alert').filter({hasText:'지급에 포함된 근태예요.'}).waitFor();
 assert.equal(await page.getByLabel('금액(원)').inputValue(),'14000');await shot('terms-refusal');
 await page.getByRole('button',{name:'급여 기준 확인하고 저장'}).click();await page.waitForFunction(()=>window.actions.length===2);
 assert.equal(await page.evaluate(()=>window.actions[1].kind),'confirm_terms');
 await page.evaluate(()=>window.actions[1].resolve({ok:true}));await page.getByRole('status').filter({hasText:'급여 기준을 확인했어요.'}).waitFor();
 await mount('legacy');assert.equal(await page.getByRole('button',{name:'이체 완료 기록'}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'예정 취소'}).isEnabled(),true);await shot('legacy-scheduled-review');
 await page.close();
}}finally{await browser.close();}
console.log(JSON.stringify({results,screenshots:output,productionWrites:0},null,2));
