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
  create table buzzy_sessions(id text, user_id text, job_id text, company_id text);
  create table buzzy_jobs(id text, user_id text, company_id text);
  create table buzzy_companies(id text, user_id text);
  insert into buzzy_companies values ('c1','u1'), ('c2','u1'), ('foreign','u2');
  insert into buzzy_jobs values ('a','u1','c1'), ('b','u1','c1'), ('other','u2','foreign'), ('badcompany','u1','foreign');
  insert into buzzy_sessions values ('linked','u1','a','c1'), ('session1','u1',null,null),
      ('companyTalk','u1',null,'c1'), ('mismatch','u1','a','c2'), ('foreignSession','u2','other','foreign');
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
// Exercise the actual local dispatch arm with synthetic DB/model inputs.
// This is not a full Nitro/LLM/production acceptance test.
const server = readFileSync(new URL('../src/lib/buzzy/server.ts', import.meta.url),'utf8');
const dispatchStart = server.indexOf('if (tc.name === "search_knowledge") {');
const dispatchEnd = server.indexOf('if (tc.name === "generate_music") {',dispatchStart);
assert.ok(dispatchStart >= 0 && dispatchEnd > dispatchStart, 'assistant knowledge dispatch arm found');
const dispatch = new Function('sql','userId','jobId','sessionId','resolveKnowledgeScope','searchScopedKnowledge',
  'let knowledgeScope; return async (tc,content)=>{'+server.slice(dispatchStart,dispatchEnd)+'};');
const turn = async (job,session)=>{
  const run = dispatch(sql,'u1',job,session,mod.resolveKnowledgeScope,mod.searchScopedKnowledge);
  const result = await run({name:'search_knowledge'},{query:'HANDOFF',companyId:'c2',jobId:'b'});
  if (result.errorCode === 'no_results') return [];
  return JSON.parse(result.message.slice(result.message.indexOf('['))).map(r=>r.value).sort();
};
let resolved = 0;
const repeated = dispatch(sql,'u1','a','linked',(...args)=>{
  resolved++;
  return mod.resolveKnowledgeScope(...args);
},mod.searchScopedKnowledge);
await repeated({name:'search_knowledge'},{query:'HANDOFF'});
await repeated({name:'search_knowledge'},{query:'HANDOFF'});
assert.equal(resolved,1,'scope resolves only once per turn');
assert.deepEqual(await turn(null,'linked'),['expected company','expected memory','expected paper']);
assert.deepEqual(await turn('a','linked'),['expected company','expected memory','expected paper']);
assert.deepEqual(await turn('a',null),['expected company','expected memory','expected paper']);
assert.deepEqual(await turn(null,'session1'),['expected session memory']);
assert.deepEqual(await turn(null,'companyTalk'),['expected company']);
for(const [job,session] of [['b','linked'],['a','session1'],[null,'foreignSession'],
  ['other',null],['badcompany',null],[null,'mismatch'],[null,null],['a','nonexistent']]){
  assert.deepEqual(await turn(job,session),[],JSON.stringify({job,session}));
}
console.log('PASS 6 scoped SQL cases, 1 legacy compatibility check, 13 dispatcher scope cases, 1 turn-cache check');
