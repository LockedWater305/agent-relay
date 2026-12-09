import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
// Query-level fixture using a real in-memory SQL engine. Replace only PostgreSQL's
// ILIKE operator; this fixture does not prove deployed or caller integration.
const source=readFileSync(new URL('../src/lib/buzzy/info.ts', import.meta.url),'utf8');
const start=source.indexOf('export async function searchKnowledge(');
const end=source.indexOf('\n/**',source.indexOf('export async function searchScopedKnowledge('));
assert.ok(start >= 0 && end > start, 'knowledge helper definitions found');
const mod=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source.slice(start,end))).toString('base64'));
const db=new DatabaseSync(':memory:');
db.exec(`
  create table buzzy_company_facts(user_id text, company_id text, label text, value text, status text, id integer primary key);
  create table buzzy_paper_facts(user_id text, company_id text, job_id text, label text, value text, status text, id integer primary key);
  create table buzzy_user_memory(user_id text, job_id text, key text, value text);
  insert into buzzy_company_facts(user_id,company_id,label,value,status) values
    ('u1','c1','handoff','expected company','confirmed'),
    ('u1','c2','handoff','other company','confirmed'),
    ('u1','c1','handoff','proposed company','proposed'),
    ('u2','c1','handoff','other user company','confirmed');
  insert into buzzy_paper_facts(user_id,company_id,job_id,label,value,status) values
    ('u1','c1','a','handoff','expected paper','confirmed'),
    ('u1','c1','b','handoff','other job paper','confirmed'),
    ('u1','c1','a','handoff','proposed paper','proposed'),
    ('u2','c1','a','handoff','other user paper','confirmed');
  insert into buzzy_user_memory values
    ('u1','a','handoff','expected memory'),
    ('u1','b','handoff','other job memory'),
    ('u1','session1','handoff','expected session memory'),
    ('u2','a','handoff','other user memory');
`);
const sql=async (parts,...args)=>db.prepare(parts.join('?').replace(/\bILIKE\b/gi,'LIKE')).all(...args);
const check=async (scope, expected, term='HANDOFF')=>assert.deepEqual((await mod.searchScopedKnowledge(sql,'u1',term,scope)).map(r=>r.value).sort(),expected.sort());
await check({jobId:'a',companyId:'c1',sessionId:'session1'},['expected company','expected memory','expected paper']);
await check({jobId:'b',companyId:'c1',sessionId:null},['expected company','other job memory','other job paper']);
await check({jobId:null,companyId:null,sessionId:'session1'},['expected session memory']);
await check({jobId:null,companyId:'c1',sessionId:'session1'},['expected company','expected session memory']);
await check({jobId:null,companyId:null,sessionId:null},[]);
await check({jobId:'a',companyId:'c1',sessionId:'session1'},[],' ');
assert.ok((await mod.searchKnowledge(sql,'u1','HANDOFF')).some(r=>r.value==='other job paper'));
console.log('PASS 6 scoped synthetic SQL cases and 1 legacy compatibility check');
