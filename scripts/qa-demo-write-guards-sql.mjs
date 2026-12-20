// 패치 01 — 시연 계정 쓰기 막기 시험 SQL 을 만든다(모든 마이그레이션을 올린 로컬 DB 에 psql 로 넣는다).
// 마이그레이션을 두 번 넣어 여러 번 돌려도 같은지 본다. 시험은 끝에서 ROLLBACK 한다.
import { readFileSync } from 'node:fs';
const migration = readFileSync('supabase/migrations/20261221010000_demo_account_write_guards.sql', 'utf8');
console.log(readFileSync('supabase/tests/demo_write_guards_transaction.sql', 'utf8').replace('-- APPLY_MIGRATION', () => `${migration}\n${migration}`));
