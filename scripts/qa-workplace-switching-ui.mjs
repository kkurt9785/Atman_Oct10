// Real workplace UI with entirely mocked transport. All external requests are blocked.
// Run from any directory; pass an installed playwright-core module path if it is not locally available.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,readdir,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.argv[2]||'playwright-core');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=await mkdtemp(path.join(tmpdir(),'itdot-workplace-qa-'));
console.log('Evidence:',output);
const app=path.join(root,'apps/worker-web');
const {build}=require(path.join(app,'node_modules/esbuild'));
const cssDir=path.join(app,'.next/static/css');
const css=(await Promise.all((await readdir(cssDir)).filter(f=>f.endsWith('.css')).map(f=>readFile(path.join(cssDir,f),'utf8')))).join('\n').replace(/@import\s+[^;]+;/g,'');
const mocks={
 'next/link':"import React from 'react';export default p=>React.createElement('a',p,p.children);",
 'next/navigation':"export const useSearchParams=()=>new URLSearchParams(window.location.search);export const useRouter=()=>({replace(){},back(){}});",
 '@/lib/supabase':"export const supabase=new Proxy({},{get:(_,k)=>window.client[k]});",
 '@/components/BackButton':"export const BackButton=()=>null;",
 '@/components/invite/LinkedNotice':"export const LinkedNotice=()=>null;",
 '@/components/attendance/MyAttendanceCalendar':"export const MyAttendanceCalendar=()=>null;",
 '@/lib/worker-mode':"export const isGigLink=row=>row.worker_kind==='gig';",
 '@/lib/demo-session':"export const useDemoSession=()=>false;",
 '@/lib/consents':"export const isLocationAllowed=async()=>false;",
 '@/lib/shifts':"export const nudgeAdminDispatch=async()=>{};",
};
const transport=`
window.pending={};window.reply=(staff,minutes,error=false)=>{for(const table of ['staff_leave_balances','staff_leave_requests']){const key=staff+':'+table;const respond=window.pending[key];delete window.pending[key];respond({data:table==='staff_leave_balances'?{granted_minutes:minutes,used_minutes:0}:[{id:staff+'-leave',staff_id:staff,leave_type:'annual',start_date:'2026-11-24',end_date:'2026-11-24',requested_minutes:480,status:'pending'}],error:error?{message:'offline'}:null});}};
const today=new Date(Date.now()+32400000).toISOString().slice(0,10),yesterday=new Date(Date.now()+32400000-86400000).toISOString().slice(0,10);
const staff=['a','b'].map(id=>({id:'staff-'+id,name:'근무자 '+id,worker_kind:'staff',default_start_time:'09:00',default_end_time:'18:00',facilities:{id,name:'현장 '+id}}));
const pending={staff_id:'staff-a',check_in_at:new Date(Date.now()-86400000).toISOString(),check_out_at:null,work_date:yesterday,status:'checkout_pending',missing_checkout_at:null};
window.client={auth:{getUser:async()=>({data:{user:{id:'user'}},error:null}),getSession:async()=>({data:{session:null}})},
from(table){let id='',hasIn=false;const query=new Proxy({},{get(_,key){if(key==='then')return resolve=>{if(table.startsWith('staff_leave_'))return new Promise(done=>{window.pending[id+':'+table]=done;}).then(resolve);const data=table==='facility_staff'?staff:table==='facility_attendance_settings'?[{facility_id:'a',authentication_mode:'admin'},{facility_id:'b',authentication_mode:'admin'}]:table==='staff_attendances'?hasIn?[pending]:[pending,{...pending,work_date:today,check_in_at:null,status:'scheduled'}]:table==='workers'?{id:'worker'}:[];return Promise.resolve({data,error:null}).then(resolve);};return (...args)=>{if(key==='eq'&&args[0]==='staff_id')id=args[1];if(key==='not'&&args[0]==='check_in_at')hasIn=true;return query;};}});return query;},
rpc:async(name)=>name==='get_my_attendance_policy'?{data:{mode:'admin',qrFallback:false,facilityId:'b'},error:null}:{data:null,error:null}};
`;
const result=await build({stdin:{contents:"import React from 'react';import{createRoot}from'react-dom/client';"+transport+"import Page from './app/workplace/page';createRoot(document.getElementById('root')).render(<Page/>);",loader:'tsx',resolveDir:app},bundle:true,write:false,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"','process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN':'"1"','process.env':'{}'},plugins:[{name:'mock',setup(b){b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({resolveDir:app,contents:mocks[a.path]}));}}]});
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{for(const width of [360,390]){
const page=await browser.newPage({viewport:{width,height:844},timezoneId:'Asia/Seoul'});page.setDefaultTimeout(10000);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*',route=>route.request().url().startsWith('http://localhost:31999/')?route.fulfill({contentType:'text/html',body:'<html><body style="margin:0"><div id="root"></div></body></html>'}):route.abort());
await page.goto('http://localhost:31999/?tab=leave');await page.addStyleTag({content:css});await page.addScriptTag({content:result.outputFiles[0].text});
await page.getByRole('button',{name:'길게 눌러 출근 기록'}).waitFor();
assert.equal(await page.getByText('조기 퇴근 승인 대기 중이에요.',{exact:false}).count(),0);
await page.waitForFunction(()=>!!window.pending['staff-a:staff_leave_requests']);
await page.getByLabel('출퇴근할 직장').selectOption('staff-b');
await page.waitForFunction(()=>!!window.pending['staff-b:staff_leave_requests']);
await page.evaluate(()=>window.reply('staff-b',480));
await page.getByText('1일 (8시간)',{exact:true}).waitFor();
await page.evaluate(()=>window.reply('staff-a',960));
await page.waitForTimeout(20);
assert.equal(await page.getByText('2일 (16시간)',{exact:true}).count(),0);
assert.equal(await page.getByRole('link',{name:'사업장 대화방 →'}).getAttribute('href'),'/workroom?facility=b');
await page.getByRole('button',{name:'길게 눌러 출근 기록'}).press('Enter');
await page.getByRole('link',{name:'사업장에 확인 요청'}).waitFor();
assert.equal(await page.getByRole('link',{name:'사업장에 확인 요청'}).getAttribute('href'),'/workroom?facility=b');
await page.getByLabel('출퇴근할 직장').selectOption('staff-a');
await page.waitForFunction(()=>!!window.pending['staff-a:staff_leave_requests']);
await page.evaluate(()=>window.reply('staff-a',0,true));
await page.getByRole('alert').filter({hasText:'연차 정보를 불러오지 못했어요'}).waitFor();
assert.equal(await page.getByRole('button',{name:'관리자에게 신청',exact:true}).count(),0);
await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();
await page.waitForTimeout(20);await page.evaluate(()=>window.reply('staff-a',240));
await page.getByRole('button',{name:'관리자에게 신청',exact:true}).waitFor();
assert.equal(await page.getByRole('alert').count(),0);
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
assert.deepEqual(errors,[]);
await page.screenshot({path:path.join(output,`workplace-${width}.png`),fullPage:true});
console.log('PASS workplace: past approval, out-of-order leave, selected chat/help, error/retry, no overflow',width);
await page.close();
}}catch(error){for(const context of browser.contexts())for(const page of context.pages()){console.error('BODY',await page.locator('body').innerText());await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});}throw error;}finally{await browser.close();}
