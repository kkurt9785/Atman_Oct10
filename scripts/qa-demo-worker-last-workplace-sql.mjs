// Rollback-only isolated local fixture. Pipe into local PostgreSQL only.
import {readFileSync} from 'node:fs';
const migration=readFileSync('supabase/migrations/20261221060000_demo_worker_last_workplace_invented_names.sql','utf8');
const fixture=readFileSync('supabase/tests/demo_worker_last_workplace_assertions.sql','utf8');
console.log(fixture.replaceAll('-- APPLY_MIGRATION',()=>migration));
