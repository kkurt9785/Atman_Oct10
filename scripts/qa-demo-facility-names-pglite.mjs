// 시연 사업장 이름 바꾸기(20261220100000) DB 시험 — PGlite(메모리 Postgres). 운영·연결 DB 를 쓰지 않는다.
// 실행: node scripts/qa-demo-facility-names-pglite.mjs <@electric-sql/pglite 의 dist/index.js 경로>
//   (레포에 pglite 가 없다 — 임시 폴더에 npm install @electric-sql/pglite 한 뒤 그 경로를 넘긴다)
// 보는 것: ① 시연 51곳만 '잇닿 …' 이름으로, 다른 사업장은 그대로 ② 쌓인 문구 속 옛 이름(긴 이름부터)
//          ③ 마이그레이션들이 만든 실제 시연 함수 가운데 옛 이름이 든 것을 전부 다시 만들고도 문법이 깨지지 않음 ④ 두 번 돌려도 같음
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const pglitePath = process.argv[2];
if (!pglitePath) { console.error('사용: node scripts/qa-demo-facility-names-pglite.mjs <pglite dist/index.js>'); process.exit(2); }
const { PGlite } = await import(pathToFileURL(pglitePath).href);
const MIG = new URL('../supabase/migrations', import.meta.url).pathname;
const TARGET = '20261220100000_demo_facility_invented_names.sql';
const OLD = /W여성|온누리약국|수원요양병원/;

const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, l, x = '') => { if (c) { pass++; console.log('  ✓', l); } else { fail++; console.log('  ✗', l, x); } };
const one = async (s, p) => (await db.query(s, p)).rows[0];
const all = async (s, p) => (await db.query(s, p)).rows;

await db.exec(`
CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE public.facilities(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, facility_type text, business_registration_number text UNIQUE,
  address_text text, contact_phone text, is_active boolean DEFAULT true, is_demo boolean DEFAULT false, deleted_at timestamptz);
CREATE TABLE public.shifts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid, description text NOT NULL, notes text);
CREATE TABLE public.shift_applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shift_id uuid);
CREATE TABLE public.chat_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid, sender_type text, body text);
CREATE TABLE public.facility_workroom_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), facility_id uuid, sender_type text, sender_name text, body text);
CREATE TABLE public.notification_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), worker_auth_user_id uuid, title text NOT NULL, body text NOT NULL);
CREATE TABLE public._demo_accounts(id uuid PRIMARY KEY);
CREATE FUNCTION public.is_demo_account(p_uid uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT 1 FROM public._demo_accounts a WHERE a.id = p_uid) $$;
`);

// 시연 53곳(운영과 같은 사업자번호·유형). 옛 이름은 판정에 필요한 몇 개만 실제 것, 나머지는 '옛이름-NN'.
const realOld = { 1: 'W여성병원', 12: '메디움수원요양병원', 26: '수원요양병원', 41: '아주대학교병원', 48: '수원요양병원' };
for (let i = 1; i <= 50; i += 1) {
  const brn = `DEMO-TARGET-${String(i).padStart(4, '0')}`;
  await db.query(`INSERT INTO public.facilities(name, facility_type, business_registration_number, address_text, contact_phone, is_demo) VALUES ($1,'small_hospital',$2,'수원 팔달구 인계동',$3,true)`,
    [realOld[i] ?? `옛이름-${i}`, brn, `010-88${String(i).padStart(2, '0')}-0000`]);
}
await db.exec(`
INSERT INTO public.facilities(name, facility_type, business_registration_number, is_demo) VALUES
  ('수원 온누리약국','pharmacy','DEMO-TARGET-PHARMACY',true),
  ('잇닿 팝업스토어','gigworker','DEMO-GIGWORKER-2026',true),
  ('광교본치과의원','small_hospital','DEMO-PRIVATE-DENTAL-GWANGGYO',true),
  ('W여성병원','small_hospital',NULL,false),
  ('수원요양병원','care_hospital','123-45-67890',false);
`);
const id = async (brn) => (await one(`SELECT id FROM public.facilities WHERE business_registration_number=$1`, [brn])).id;
const w = await id('DEMO-TARGET-0001'), med = await id('DEMO-TARGET-0012'), care = await id('DEMO-TARGET-0026'), pharm = await id('DEMO-TARGET-PHARMACY');
const realW = (await one(`SELECT id FROM public.facilities WHERE name='W여성병원' AND NOT is_demo`)).id;
const demoUser = '11111111-1111-4111-8111-111111111111', realUser = '22222222-2222-4222-8222-222222222222';
await db.query(`INSERT INTO public._demo_accounts VALUES ($1)`, [demoUser]);
await db.query(`INSERT INTO public.shifts(facility_id, description, notes) VALUES ($1,'W여성병원 현장 시연 · 지원 알림부터 확인합니다.',NULL), ($2,'수원요양병원 현장 시연','수원요양병원 정문'), ($3,'온누리약국 현장 시연',NULL), ($4,'W여성병원 실제 공고',NULL)`, [w, care, pharm, realW]);
const shiftW = (await one(`SELECT id FROM public.shifts WHERE facility_id=$1`, [w])).id;
const app = (await one(`INSERT INTO public.shift_applications(shift_id) VALUES ($1) RETURNING id`, [shiftW])).id;
await db.query(`INSERT INTO public.chat_messages(application_id, sender_type, body) VALUES ($1,'system','W여성병원 근무가 확정됐어요'), ($1,'worker','W여성병원 어디로 가면 되나요')`, [app]);
await db.query(`INSERT INTO public.facility_workroom_messages(facility_id, sender_type, sender_name, body) VALUES ($1,'system','메디움수원요양병원','메디움수원요양병원 공지예요'), ($2,'system','수원요양병원','수원요양병원 대화방'), ($3,'system','W여성병원','실제 사업장 공지')`, [med, care, realW]);
await db.query(`INSERT INTO public.notification_outbox(worker_auth_user_id, title, body) VALUES ($1,'수원 온누리약국 대화방','수원 온누리약국에서 메시지가 왔어요'), ($2,'W여성병원 대화방','실제 계정 알림')`, [demoUser, realUser]);

// 마이그레이션들이 만든 함수 가운데 옛 이름이 든 것(같은 이름은 마지막 정의)을 실제로 만들어 둔다 — 본문 치환 뒤에도 문법이 맞는지 본다.
const defs = new Map();
for (const file of readdirSync(MIG).filter((f) => f.endsWith('.sql') && f < TARGET).sort()) {
  const src = readFileSync(`${MIG}/${file}`, 'utf8');
  const re = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?([a-z_0-9]+)\s*\(/gi;
  let m;
  while ((m = re.exec(src))) {
    const tag = /\bAS\s+(\$[a-zA-Z_0-9]*\$)/.exec(src.slice(m.index));
    if (!tag) continue;
    const bodyStart = m.index + tag.index + tag[0].length;
    const bodyEnd = src.indexOf(tag[1], bodyStart);
    if (bodyEnd < 0) continue;
    const stmtEnd = src.indexOf(';', bodyEnd + tag[1].length);
    defs.set(m[1], { file, sql: src.slice(m.index, stmtEnd + 1), body: src.slice(bodyStart, bodyEnd) });
  }
}
const named = [...defs.entries()].filter(([, d]) => OLD.test(d.body));
await db.exec(`SET check_function_bodies = off;`);
const made = [], skipped = [];
for (const [name, d] of named) {
  try { await db.exec(d.sql); made.push(name); } catch (e) { skipped.push(`${name}(${String(e.message).slice(0, 60)})`); }
}
await db.exec(`
CREATE FUNCTION public.t_find_hospital() RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; BEGIN SELECT id INTO v FROM public.facilities WHERE is_demo AND name LIKE 'W여성%' AND is_active AND deleted_at IS NULL; RETURN v; END $$;
CREATE FUNCTION public.t_find_care() RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.facilities WHERE is_demo AND name = '수원요양병원' AND business_registration_number = 'DEMO-TARGET-0026' $$;
CREATE FUNCTION public.t_untouched() RETURNS text LANGUAGE sql AS $$ SELECT '아무 이름도 없음'::text $$;
`);
console.log(`[준비] 옛 이름이 든 실제 함수 ${named.length}개 중 만든 것 ${made.length}: ${made.join(', ') || '-'}`);
if (skipped.length) console.log(`       이 시험 DB 에 없는 타입·확장 때문에 못 만든 것 ${skipped.length}: ${skipped.join(' · ')}`);

const mig = readFileSync(`${MIG}/${TARGET}`, 'utf8');
await db.exec(mig);

console.log('[① 사업장 이름]');
const demo = await all(`SELECT business_registration_number brn, name FROM public.facilities WHERE is_demo ORDER BY 1`);
const targets = demo.filter((r) => r.brn.startsWith('DEMO-TARGET-'));
ok(targets.length === 51 && targets.every((r) => r.name.startsWith('잇닿 ')), "시연 51곳 모두 '잇닿 '으로 시작", JSON.stringify(targets.filter((r) => !r.name.startsWith('잇닿 '))));
ok(new Set(targets.map((r) => r.name)).size === 51, '51곳 이름이 서로 다름');
const nameOf = (brn) => demo.find((r) => r.brn === brn)?.name;
ok(nameOf('DEMO-TARGET-0001') === '잇닿 여성병원' && nameOf('DEMO-TARGET-0026') === '잇닿 요양병원' && nameOf('DEMO-TARGET-PHARMACY') === '잇닿 약국', '입구 셋: 여성병원·요양병원·약국');
ok(nameOf('DEMO-TARGET-0048') === '잇닿 바다요양병원', '이름이 같던 두 곳(0026·0048)이 갈림');
ok(nameOf('DEMO-GIGWORKER-2026') === '잇닿 팝업스토어' && nameOf('DEMO-PRIVATE-DENTAL-GWANGGYO') === '광교본치과의원', '단기 시연·비공개 치과 시연은 그대로');
const real = await all(`SELECT name FROM public.facilities WHERE NOT is_demo ORDER BY name`);
ok(real.map((r) => r.name).join() === 'W여성병원,수원요양병원', '시연이 아닌 사업장은 그대로', JSON.stringify(real));
const kept = await one(`SELECT address_text, contact_phone FROM public.facilities WHERE business_registration_number='DEMO-TARGET-0001'`);
ok(kept.address_text === '수원 팔달구 인계동' && kept.contact_phone === '010-8801-0000', '주소·전화는 그대로');

console.log('[② 쌓인 문구]');
const sh = await all(`SELECT f.business_registration_number brn, s.description, s.notes FROM public.shifts s JOIN public.facilities f ON f.id=s.facility_id ORDER BY 1 NULLS LAST`);
ok(sh.find((r) => r.brn === 'DEMO-TARGET-0001').description.startsWith('잇닿 여성병원 현장 시연'), '시연 공고 설명', JSON.stringify(sh));
ok(sh.find((r) => r.brn === 'DEMO-TARGET-0026').notes === '잇닿 요양병원 정문', '시연 공고 메모');
ok(sh.find((r) => r.brn === null).description === 'W여성병원 실제 공고', '실제 사업장 공고는 그대로');
const wm = await all(`SELECT sender_name, body FROM public.facility_workroom_messages ORDER BY body`);
ok(wm.some((r) => r.body === '잇닿 미르요양병원 공지예요' && r.sender_name === '잇닿 미르요양병원'), "긴 이름 먼저: '메디움수원요양병원' → '잇닿 미르요양병원'", JSON.stringify(wm));
ok(wm.some((r) => r.body === '잇닿 요양병원 대화방') && wm.some((r) => r.sender_name === 'W여성병원' && r.body === '실제 사업장 공지'), '시연 대화만 바뀜');
const no = await all(`SELECT title, body FROM public.notification_outbox ORDER BY title`);
ok(no.some((r) => r.title === '잇닿 약국 대화방' && r.body === '잇닿 약국에서 메시지가 왔어요') && no.some((r) => r.title === 'W여성병원 대화방'), '시연 계정 알림만 바뀜', JSON.stringify(no));
const ch = await all(`SELECT sender_type, body FROM public.chat_messages ORDER BY sender_type`);
ok(ch.find((r) => r.sender_type === 'system').body === '잇닿 여성병원 근무가 확정됐어요' && ch.find((r) => r.sender_type === 'worker').body.startsWith('W여성병원'), '채팅은 시스템 문구만(사람이 쓴 말은 그대로)');

console.log('[③ 함수]');
const left = await all(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' AND (p.prosrc LIKE '%W여성%' OR p.prosrc LIKE '%온누리약국%' OR p.prosrc LIKE '%수원요양병원%')`);
ok(left.length === 0, '옛 이름이 든 함수 0', JSON.stringify(left));
const still = await one(`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname = ANY($1)`, [made]);
ok(still.n >= made.length, `다시 만든 실제 함수 ${made.length}개가 모두 남아 있음`, String(still.n));
ok((await one(`SELECT public.t_find_hospital() v`)).v === w, "name LIKE 'W여성%' 로 찾던 함수가 새 이름으로 같은 사업장을 찾음");
ok((await one(`SELECT public.t_find_care() v`)).v === care, "name = '수원요양병원' 으로 찾던 함수가 새 이름으로 같은 사업장을 찾음");
ok((await one(`SELECT public.t_untouched() v`)).v === '아무 이름도 없음', '이름이 없는 함수는 그대로');

console.log('[④ 다시 돌려도 같음]');
const before = JSON.stringify(await all(`SELECT business_registration_number, name FROM public.facilities ORDER BY 1 NULLS LAST, 2`));
await db.exec(mig);
ok(before === JSON.stringify(await all(`SELECT business_registration_number, name FROM public.facilities ORDER BY 1 NULLS LAST, 2`)), '두 번째 실행 뒤 이름 동일');

console.log(`\n${fail ? 'FAIL' : 'PASS'} — 통과 ${pass} · 실패 ${fail}`);
process.exit(fail ? 1 : 0);
