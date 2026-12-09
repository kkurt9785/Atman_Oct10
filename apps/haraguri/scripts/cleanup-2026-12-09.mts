// One-off clean-up of December rows the parser misread before 2026-12-09. Dry run by default; --apply writes.
//   node --experimental-strip-types scripts/cleanup-2026-12-09.mts [--apply]
// - deletes two 토스 adverts saved as spending ("지금 누르면 최대 20원 받아요" 20원, "토스쇼핑 1위 상품을 9090원에 만날 수 있어요" 9,090원)
// - retitles 슈퍼SOL withdrawals to their counterparty ("출금 1,000원 토스페이 입출금(4870)" → 토스페이), keeping the family's category
// Rows are found by their exact raw text, so a re-run after --apply finds nothing. hg_inbox.expense_id is set null by the FK.
// Not touched on purpose: 토스 송금 · 김영재/전성진 (투자) — the family reviewed those and chose 투자 themselves.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const APP = '/Users/kihankim/atman/apps/haraguri';
const { createClient } = createRequire(`${APP}/package.json`)('@supabase/supabase-js');
const env = (f: string) => Object.fromEntries(readFileSync(`${APP}/${f}`, 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const cfg = { ...env('.env.local'), ...env('.env.supabase-admin') };
const db = createClient(cfg.NEXT_PUBLIC_SUPABASE_URL, cfg.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const apply = process.argv.includes('--apply');
const ok = (r: any, s: string) => { if (r.error) throw new Error(`${s}: ${r.error.message}`); return r.data; };
const fam = ok(await db.from('hg_families').select('id').eq('name', '지유네집').single(), 'family');
const rows = ok(await db.from('hg_expenses').select('id,date,title,amount,category,raw_text').eq('family_id', fam.id).gte('date', '2026-12-01').lte('date', '2026-12-09'), 'expenses') as { id: string; date: string; title: string; amount: number; category: string; raw_text: string | null }[];
const ads = rows.filter(r => r.raw_text === '머니알림\n지금 누르면 최대 20원 받아요.' && r.amount === 20 || r.raw_text === '실시간 1위\n토스쇼핑 1위 상품을 9090원에 만날 수 있어요' && r.amount === 9090);
const sol = rows.filter(r => r.title === '슈퍼SOL' && /토스페이 입출금\(\d{4}\)/.test(r.raw_text ?? ''));
for (const r of ads) console.log(`delete  ${r.date} ${r.title} ${r.amount}원`);
for (const r of sol) console.log(`retitle ${r.date} ${r.title} → 토스페이 ${r.amount}원 (${r.category} 유지)`);
if (!ads.length && !sol.length) console.log('nothing to do');
if (!apply) { console.log(apply ? '' : '(dry run — add --apply to write)'); process.exit(0); }
if (ads.length) ok(await db.from('hg_expenses').delete().in('id', ads.map(r => r.id)), 'delete ads');
if (sol.length) ok(await db.from('hg_expenses').update({ title: '토스페이' }).in('id', sol.map(r => r.id)), 'retitle');
console.log(`done: deleted ${ads.length}, retitled ${sol.length}`);
