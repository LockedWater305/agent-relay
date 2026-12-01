// Actual router/helper against disposable PGlite; synthetic auth/H3 and optional
// post-success projections. UI tests execute actual shipped handler functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';
const root=resolve(process.env.BZ_APPROVAL_ROOT||fileURLToPath(new URL('..',import.meta.url)));
const read=p=>readFileSync(resolve(root,p),'utf8');const plain=x=>JSON.parse(JSON.stringify(x));
async function backend(t){
 const {PGlite}=await import('@electric-sql/pglite');const pg=new PGlite();await pg.waitReady;t.after(()=>pg.close());
 await pg.exec(`CREATE TABLE buzzy_jobs(id text primary key,user_id text,title text,status text,company_id text,data jsonb,updated_at timestamptz);
 CREATE TABLE buzzy_documents(id text primary key,user_id text,current_version integer,status text,accepted_version integer,updated_at timestamptz,job_id text,title text,type text,expert text);
 CREATE TABLE buzzy_document_versions(doc_id text,version integer,content text,accepted_at timestamptz,accepted_by text,parent_version integer,creator text,brief_revision jsonb,expert text,review jsonb,primary key(doc_id,version));
 CREATE TABLE buzzy_job_events(id serial primary key,job_id text,user_id text,actor text,action text,detail text);
 CREATE TABLE buzzy_telemetry(id serial primary key,user_id text,job_id text,doc_id text,event text,props jsonb);
 CREATE TABLE protected_rows(id text,value text);INSERT INTO protected_rows VALUES('keep','Unrelated 日本語');
 INSERT INTO buzzy_jobs VALUES('job_test','owner','Original title','Draft ready',NULL,'{"approved":false,"draft":"NEW TEXT","keep":"unchanged"}','2026-01-01');
 INSERT INTO buzzy_documents(id,user_id,current_version,status,accepted_version,updated_at,job_id,title) VALUES('doc_job_test','owner',2,'ready',NULL,'2026-01-01','job_test','Test');
 INSERT INTO buzzy_document_versions(doc_id,version,content,accepted_at,accepted_by) VALUES('doc_job_test',1,'OLD TEXT',NULL,NULL),('doc_job_test',2,'NEW TEXT',NULL,NULL);`);
 const queries=[],effects=[];let user='owner';
 const dbSource=read('src/lib/db.ts');
 const wrapStart=dbSource.indexOf('type Run ='),wrapEnd=dbSource.indexOf('\nfunction createNeonSql()',wrapStart);
 const adapterStart=dbSource.indexOf('  const sql = toSql(',dbSource.indexOf('async function createPgliteSql'));
 const adapterEnd=dbSource.indexOf('\n}\n\nlet sqlPromise',adapterStart);
 assert.ok(wrapStart>0&&adapterStart>0&&adapterEnd>adapterStart);
 const adapterCtx=vm.createContext({pg});
 vm.runInContext(stripTypeScriptTypes(dbSource.slice(wrapStart,wrapEnd)+'\nfunction makeSql() {\n'+dbSource.slice(adapterStart,adapterEnd)+'\n}'),adapterCtx);
 const sql=adapterCtx.makeSql();
 const ctx=vm.createContext({Buffer,Headers,URL,URLSearchParams,Request,Response,Uint8Array,console});
 const modules=new Map();async function actual(name){if(modules.has(name))return modules.get(name);const m=new vm.SourceTextModule(stripTypeScriptTypes(read(name==='sqlTransaction'?'src/lib/sqlTransaction.ts':'src/lib/buzzy/'+name+'.ts')),{context:ctx});modules.set(name,m);await m.link(async id=>{if(id==='node:crypto')return new vm.SyntheticModule(['createHash'],function(){this.setExport('createHash',createHash)},{context:ctx});if(id==='./documents')return actual('documents');if(id==='../sqlTransaction')return actual('sqlTransaction');throw Error('Unexpected helper import '+id)});await m.evaluate();return m;}
 await actual('sqlTransaction'); await actual('documents'); await actual('jobApproval');
 const deps={h3:{defineEventHandler:f=>f,getMethod:e=>e.req.method,getHeader:(e,k)=>e.req.headers.get(k),setResponseStatus:(e,s)=>e.status=s,setResponseHeader:(e,k,v)=>e.headers.set(k,v)},'@/lib/db':{getSql:async()=>sql},'@/lib/auth/verify.server':{getSessionUserFromHeaders:async()=>user?{id:user}:null},'./execution':{ensureExecutionBoard:async()=>{effects.push('execution');return {ok:false}}},'./jobEvents':{recordJobEvent:async(...args)=>{await sql`INSERT INTO buzzy_job_events(job_id,user_id,actor,action,detail) VALUES(${args[1]},${args[2]},${args[2]},${args[3]},${args[4]})`;}},'./telemetry':{recordTelemetry:async(_,e)=>{await sql`INSERT INTO buzzy_telemetry(user_id,job_id,event,props) VALUES(${e.userId},${e.jobId},${e.event},${JSON.stringify(e.props)}::jsonb)`;}}};
 const source=stripTypeScriptTypes(read('src/lib/buzzy/chat.nitro.ts')),route=new vm.SourceTextModule(source,{context:ctx});await route.link(async id=>{if(['./jobApproval','./documents','./officeOriginal'].includes(id))return actual(id.slice(2));const decl=[...source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)].find(m=>m[2]===id);assert.ok(decl,id);const names=decl[1].split(',').map(s=>s.trim()).filter(Boolean);return new vm.SyntheticModule(names,function(){for(const n of names)this.setExport(n,deps[id]?.[n]??(()=>{throw Error('Forbidden dependency '+id+'.'+n)}))},{context:ctx})});await route.evaluate();
 const fetch=async(body,url='/api/buzzy/jobs/job_test')=>{const e={path:url,status:200,headers:new Headers(),req:new Request('http://synthetic'+url,body?{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})};const result=await route.namespace.default(e);return result instanceof Response?result:Response.json(result,{status:e.status,headers:e.headers});};
 const snapshot=async()=>{const out={};for(const n of ['buzzy_jobs','buzzy_documents','buzzy_document_versions','buzzy_job_events','buzzy_telemetry','protected_rows'])out[n]=plain((await pg.query('SELECT * FROM '+n+' ORDER BY 1,2')).rows);return out;};
 return {pg,sql,fetch,snapshot,effects,queries,user:v=>user=v,documents:(await actual('documents')).namespace};
}
const approve={approved:true,status:'Approved',draft:'NEW TEXT'};
test('SQL stale approval leaves every row and original download gate unchanged',async t=>{const h=await backend(t),before=await h.snapshot();const r=await h.fetch({...approve,draft:'OLD TEXT'});assert.equal(r.status,409);assert.equal((await r.json()).code,'stale_version');assert.deepEqual(await h.snapshot(),before);assert.equal(h.effects.length,0)});
test('SQL current approval commits job canonical version and audit together',async t=>{const h=await backend(t),r=await h.fetch(approve);assert.equal(r.status,200);const s=await h.snapshot();assert.equal(s.buzzy_jobs[0].data.approved,true);assert.equal(s.buzzy_documents[0].accepted_version,2);assert.equal(s.buzzy_document_versions[1].accepted_by,'owner');assert.equal(s.buzzy_document_versions[0].accepted_by,null);assert.equal(s.buzzy_job_events.length,2);assert.equal(s.buzzy_telemetry.length,1);assert.deepEqual(h.effects,['execution']);assert.deepEqual(s.protected_rows,[{id:'keep',value:'Unrelated 日本語'}])});
for(const target of ['buzzy_document_versions','buzzy_job_events','buzzy_telemetry'])test('SQL injected '+target+' failure rolls back whole approval',async t=>{const h=await backend(t),before=await h.snapshot();await h.pg.exec(`CREATE FUNCTION reject_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic write refused'; END $$; CREATE TRIGGER fail BEFORE ${target==='buzzy_document_versions'?'UPDATE':'INSERT'} ON ${target} FOR EACH ROW EXECUTE FUNCTION reject_write();`);await assert.rejects(h.fetch(approve),/synthetic write refused/);assert.deepEqual(await h.snapshot(),before);assert.equal(h.effects.length,0)});
for(const [principal,status]of [[null,401],['foreign',404]])test('SQL access refusal '+status+' preserves all rows',async t=>{const h=await backend(t),before=await h.snapshot();h.user(principal);assert.equal((await h.fetch(approve)).status,status);assert.deepEqual(await h.snapshot(),before);assert.equal(h.effects.length,0)});
test('SQL legacy no canonical document still permits explicit approval',async t=>{const h=await backend(t);await h.pg.exec('DELETE FROM buzzy_document_versions; DELETE FROM buzzy_documents');assert.equal((await h.fetch(approve)).status,200);assert.equal((await h.snapshot()).buzzy_jobs[0].data.approved,true)});
test('SQL absent current version fails closed',async t=>{const h=await backend(t);await h.pg.exec('DELETE FROM buzzy_document_versions WHERE version=2');const before=await h.snapshot();assert.equal((await h.fetch(approve)).status,409);assert.deepEqual(await h.snapshot(),before)});
test('SQL revoke clears acceptance without requiring stale text match',async t=>{const h=await backend(t);await h.fetch(approve);const r=await h.fetch({approved:false,draft:'OLD TEXT',status:'Draft ready'});assert.equal(r.status,200);const s=await h.snapshot();assert.equal(s.buzzy_jobs[0].data.approved,false);assert.equal(s.buzzy_documents[0].accepted_version,null);assert.ok(s.buzzy_document_versions.every(v=>v.accepted_at===null));assert.equal(h.effects.length,1)});
test('SQL version advanced before approval is rejected with exact new version',async t=>{const h=await backend(t);await h.pg.exec("INSERT INTO buzzy_document_versions(doc_id,version,content,accepted_at,accepted_by) VALUES('doc_job_test',3,'NEWEST TEXT',NULL,NULL);UPDATE buzzy_documents SET current_version=3");const before=await h.snapshot();const r=await h.fetch(approve);assert.equal(r.status,409);assert.equal((await r.json()).currentVersion,3);assert.deepEqual(await h.snapshot(),before)});
test('SQL repeated concurrent matching approvals retain exact version and preserve data',async t=>{const h=await backend(t);const out=await Promise.all([h.fetch(approve),h.fetch(approve)]);assert.ok(out.every(r=>r.status===200));const s=await h.snapshot();assert.equal(s.buzzy_documents[0].accepted_version,2);assert.equal(s.buzzy_jobs[0].data.keep,'unchanged');assert.equal(s.buzzy_job_events.length,4)});
function ui(){const source=read('public/buzzy/talk.html');const start=source.includes('    var draftApprovalRequest = null;')?source.indexOf('    var draftApprovalRequest = null;'):source.indexOf('    function onApproveDraft() {'),end=source.indexOf('\n    function onDraftSend()',start);assert.ok(start>0&&end>start);const body={value:'NEW TEXT'},nodes=Object.fromEntries(['approveDraft','draftSendNote','outwardNote'].map(k=>[k,{textContent:'',disabled:false}]));const state={jobId:'job_test',sessionId:'sessA',draftVersion:1,approvedText:null,moneyBlocks:false},pending=[];const ctx=vm.createContext({chatState:state,renderMoneyCheck:()=>({blocksApproval:state.moneyBlocks}),draftBodyEl:()=>body,paintDraftGate:()=>{},document:{getElementById:id=>nodes[id]},encodeURIComponent,fetch:(url,init)=>new Promise((resolve,reject)=>pending.push({url,init,resolve,reject}))});vm.runInContext(source.slice(start,end),ctx);return {ctx,state,body,nodes,pending,go:()=>ctx.onApproveDraft()};}
const ack={ok:true,status:200,json:async()=>({job:{id:'job_test',status:'Approved'}})};
test('UI approval remains pending and coalesces repeated clicks until acknowledgement',async()=>{const h=ui(),a=h.go(),b=h.go();assert.equal(h.state.approvedText,null);assert.equal(h.pending.length,1);h.pending[0].resolve(ack);await Promise.all([a,b]);assert.equal(h.state.approvedText,'NEW TEXT');assert.match(h.nodes.draftSendNote.textContent,/is approved/)});
for(const status of [409,401,500])test('UI HTTP '+status+' cannot report approval',async()=>{const h=ui(),p=h.go();h.pending[0].resolve({ok:false,status,json:async()=>({error:'refused'})});await p;assert.equal(h.state.approvedText,null);assert.doesNotMatch(h.nodes.draftSendNote.textContent,/is approved/);assert.equal(h.body.value,'NEW TEXT');assert.equal(h.nodes.approveDraft.disabled,false)});
test('UI network failure preserves draft and explicit retry can succeed',async()=>{const h=ui(),p=h.go();h.pending[0].reject(Error('offline'));await p;assert.equal(h.state.approvedText,null);const retry=h.go();h.pending[1].resolve(ack);await retry;assert.equal(h.state.approvedText,'NEW TEXT')});
for(const kind of ['edit','job','session','invalidate'])test('UI stale '+kind+' completion cannot grant current approval',async()=>{const h=ui(),p=h.go();if(kind==='edit')h.body.value='EDITED';if(kind==='job')h.state.jobId='other';if(kind==='session')h.state.sessionId='other';if(kind==='invalidate')h.ctx.invalidateDraftApproval();h.pending[0].resolve(ack);await p;assert.equal(h.state.approvedText,null)});
test('UI malformed acknowledgement refuses success',async()=>{const h=ui(),p=h.go();h.pending[0].resolve({...ack,json:async()=>({job:{id:'foreign',status:'Approved'}})});await p;assert.equal(h.state.approvedText,null)});
test('UI no saved job or money gate never submits approval',async()=>{const h=ui();h.state.jobId=null;await h.go();assert.equal(h.pending.length,0);h.state.jobId='job_test';h.state.moneyBlocks=true;await h.go();assert.equal(h.pending.length,0)});
for(const target of ['buzzy_jobs','buzzy_documents','buzzy_document_versions','buzzy_job_events','buzzy_telemetry'])test('SQL suppressed '+target+' write throws and rolls back',async t=>{const h=await backend(t),before=await h.snapshot();await h.pg.exec(`CREATE FUNCTION skip_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$; CREATE TRIGGER skip BEFORE ${['buzzy_job_events','buzzy_telemetry'].includes(target)?'INSERT':'UPDATE'} ON ${target} FOR EACH ROW EXECUTE FUNCTION skip_write();`);await assert.rejects(h.fetch(approve),/required records/);assert.deepEqual(await h.snapshot(),before);assert.equal(h.effects.length,0)});
test('SQL approval followed by initially absent materialization clears flag in same commit',async t=>{const h=await backend(t);await h.pg.exec('DELETE FROM buzzy_document_versions;DELETE FROM buzzy_documents');assert.equal((await h.fetch(approve)).status,200);const result=await h.documents.materializeDraft(h.sql,'owner','job_test','New','NEWEST TEXT',{creator:'owner',slots:{keep:'provenance'}});assert.equal(result.version,1);const s=await h.snapshot();assert.equal(s.buzzy_jobs[0].data.approved,false);assert.equal(s.buzzy_documents[0].accepted_version,null);assert.equal(s.buzzy_document_versions[0].content,'NEWEST TEXT');assert.deepEqual(s.buzzy_document_versions[0].brief_revision,{keep:'provenance'})});
test('SQL materialization precedes queued approval and stale text never wins',async t=>{const h=await backend(t);await h.pg.exec('DELETE FROM buzzy_document_versions;DELETE FROM buzzy_documents');let release,arrived;const entered=new Promise(r=>arrived=r),gate=new Promise(r=>release=r);const instrument=tx=>{const wrapped=async(strings,...values)=>{const result=await tx(strings,...values);if(strings.join('?').includes('SELECT current_version, status, job_id FROM buzzy_documents')){arrived();await gate;}return result;};wrapped.query=tx.query;wrapped.transaction=fn=>fn(wrapped);return wrapped;};const scoped=Object.assign(()=>{}, {transaction:fn=>h.sql.transaction(tx=>fn(instrument(tx)))});const writing=h.documents.materializeDraft(scoped,'owner','job_test','New','NEWEST TEXT');await entered;const approving=h.fetch(approve);release();await writing;assert.equal((await approving).status,409);const s=await h.snapshot();assert.equal(s.buzzy_jobs[0].data.approved,false);assert.equal(s.buzzy_documents[0].accepted_version,null);assert.equal(s.buzzy_job_events.length,0)});
test('SQL identical body is exact no-op including approved flag and history',async t=>{const h=await backend(t);await h.fetch(approve);const before=await h.snapshot();const result=await h.documents.materializeDraft(h.sql,'owner','job_test','Ignored changed title','NEW TEXT',{creator:'different'});assert.equal(result.changed,false);assert.deepEqual(await h.snapshot(),before)});
test('SQL changed materialization preserves old version/provenance and invalidates approval',async t=>{const h=await backend(t);await h.fetch(approve);const before=await h.snapshot();await h.documents.materializeDraft(h.sql,'owner','job_test','New','REVISED',{creator:'owner',expert:'manual edit'});const s=await h.snapshot();assert.deepEqual(s.buzzy_document_versions.slice(0,2),before.buzzy_document_versions);assert.equal(s.buzzy_document_versions[2].parent_version,2);assert.equal(s.buzzy_documents[0].accepted_version,null);assert.equal(s.buzzy_jobs[0].data.approved,false)});
test('SQL standalone null-job document edit retains actual ID and never creates doc_doc',async t=>{const h=await backend(t);await h.pg.exec("UPDATE buzzy_documents SET job_id=NULL");const before=await h.snapshot();const result=await h.documents.materializeDraft(h.sql,'owner',null,'Standalone','EDITED',{creator:'owner'},'doc_job_test');assert.equal(result.id,'doc_job_test');const s=await h.snapshot();assert.equal(s.buzzy_documents.length,1);assert.equal(s.buzzy_documents[0].id,'doc_job_test');assert.equal(s.buzzy_documents[0].job_id,null);assert.deepEqual(s.buzzy_jobs,before.buzzy_jobs);assert.deepEqual(s.buzzy_document_versions.slice(0,2),before.buzzy_document_versions)});
test('SQL materialization suppressed version insert rolls back document and job invalidation',async t=>{const h=await backend(t);await h.fetch(approve);const before=await h.snapshot();await h.pg.exec(`CREATE FUNCTION skip_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$; CREATE TRIGGER skip BEFORE INSERT ON buzzy_document_versions FOR EACH ROW EXECUTE FUNCTION skip_version();`);await assert.rejects(h.documents.materializeDraft(h.sql,'owner','job_test','New','NEWEST'),/required records/);assert.deepEqual(await h.snapshot(),before)});
async function poolFixture(failure){
 const calls=[],original=Error('original '+failure),rollbackError=Error('rollback failed');
 const client={query:async(text,params)=>{calls.push(['client',text,params]);if(text===failure)throw original;if(text==='ROLLBACK'&&failure==='callback+rollback')throw rollbackError;return {rows:[{value:7}]};},release:discard=>calls.push(['release',discard??false])};
 class Pool{async connect(){calls.push(['connect']);if(failure==='connect')throw original;return client}async query(){throw Error('transaction escaped to pool.query')}}
 const ctx=vm.createContext({globalRef:{},databaseUrl:'synthetic-no-network',OID_INT8:20,OID_DATE:1082,OID_INTERVAL:1186,identity:x=>x});
 const dependency=new vm.SyntheticModule(['Pool','types'],function(){this.setExport('Pool',Pool);this.setExport('types',{setTypeParser(){}})},{context:ctx});await dependency.link(()=>{});await dependency.evaluate();
 const source=read('src/lib/db.ts'),a=source.indexOf('type Run ='),b=source.indexOf('\n/**\n * Load `migrations/',a);assert.ok(a>0&&b>a);
 const mod=new vm.SourceTextModule(stripTypeScriptTypes(source.slice(a,b)+'\nexport { createNeonSql };'),{context:ctx,importModuleDynamically:async id=>{assert.equal(id,'pg');return dependency}});await mod.link(()=>{});await mod.evaluate();const sql=await mod.namespace.createNeonSql();return {sql,calls,original};
}
for(const failure of ['connect','BEGIN','callback','COMMIT','callback+rollback'])test('adapter pinned pool '+failure+' retains error and releases correctly',async()=>{
 const h=await poolFixture(failure);await assert.rejects(h.sql.transaction(async tx=>{await tx`SELECT ${7}`;if(failure.startsWith('callback'))throw h.original;}),error=>error===h.original);
 const releases=h.calls.filter(x=>x[0]==='release');assert.equal(releases.length,failure==='connect'?0:1);if(failure==='callback+rollback')assert.equal(releases[0][1],true);
 assert.equal(h.calls.filter(x=>x[1]==='ROLLBACK').length,['callback','COMMIT','callback+rollback'].includes(failure)?1:0);assert.equal(h.calls.filter(x=>x[1]==='COMMIT').length,failure==='COMMIT'?1:0);
});
test('adapter nested work shares single pinned transaction commit and release',async()=>{const h=await poolFixture('none');const out=await h.sql.transaction(async tx=>tx.transaction(async joined=>{assert.equal(joined,tx);return (await joined`SELECT ${7}`)[0].value}));assert.equal(out,7);assert.equal(h.calls.filter(x=>x[0]==='connect').length,1);assert.equal(h.calls.filter(x=>x[1]==='BEGIN').length,1);assert.equal(h.calls.filter(x=>x[1]==='COMMIT').length,1);assert.equal(h.calls.filter(x=>x[0]==='release').length,1)});
for(const fails of [false,true])test('adapter escaped pool handle rejects after '+(fails?'error':'success'),async()=>{const h=await poolFixture('none');let escaped,nested;try{await h.sql.transaction(async tx=>{escaped=tx;await tx.transaction(async n=>nested=n);if(fails)throw h.original})}catch(e){assert.equal(e,h.original)}const before=h.calls.length;for(const handle of [escaped,nested]){await assert.rejects(handle`SELECT ${1}`,/scope is closed/);await assert.rejects(handle.query('SELECT 1'),/scope is closed/);await assert.rejects(handle.transaction(async()=>{}),/scope is closed/)}assert.equal(h.calls.length,before)});
for(const fails of [false,true])test('SQL escaped PGlite handle rejects after '+(fails?'error':'success'),async t=>{const h=await backend(t);let escaped,nested;const original=Error('callback failed');try{await h.sql.transaction(async tx=>{escaped=tx;await tx.transaction(async n=>nested=n);if(fails)throw original})}catch(e){assert.equal(e,original)}const before=await h.snapshot();for(const handle of [escaped,nested]){await assert.rejects(handle`SELECT ${1}`,/scope is closed/);await assert.rejects(handle.query('SELECT 1'),/scope is closed/);await assert.rejects(handle.transaction(async()=>{}),/scope is closed/)}assert.deepEqual(await h.snapshot(),before)});

// Ordinary product actions only. The actual renderer functions run with inert
// HTTP receipts and an in-memory download; no stored profile, provider or send.
function completionUi() {
  const page=read('public/buzzy/talk.html');
  const section=(start,end)=>{
    const a=page.indexOf(start),b=page.indexOf(end,a+start.length);
    assert.ok(a>0&&b>a,`completion fixture anchor ${start}`);
    return page.slice(a,b);
  };
  const symbols=section('    function draftBodyEl(', '    function briefLinesForCheck(')+
    section('    function paintDraftGate(', '    function resetDraftGate(')+
    section('    var draftApprovalRequest = null;', '    function mdToWordHtml(');
  const body={value:'Synthetic draft'},requests=[],downloads=[],timers=[],revoked=[];
  const nodes=Object.fromEntries(['draftSendNote','outwardNote','draftMeta','confirmOutward'].map(id=>[id,{textContent:'',disabled:false}]));
  nodes.draftBody=body;
  const state={jobId:'job_fixture',sessionId:'session_fixture',draftVersion:3,approvedText:body.value,moneyBlocks:false,outwardConfirmed:false};
  const vmContext=vm.createContext({chatState:state,Blob,encodeURIComponent,
    document:{getElementById:id=>nodes[id],createElement:tag=>{assert.equal(tag,'a');return {click(){downloads.push({kind:'anchor',href:this.href,filename:this.download});}};}},
    URL:{createObjectURL:blob=>{downloads.push({kind:'blob',blob});return 'blob:fixture';},revokeObjectURL:url=>revoked.push(url)},
    setTimeout:fn=>timers.push(fn),
    fetch:(url,options)=>new Promise((respond,fail)=>requests.push({url,options,respond,fail})),
  });
  vm.runInContext(symbols,vmContext);
  return {state,body,nodes,requests,downloads,revoked,timers,go:()=>vmContext.onConfirmOutward(),help:()=>vmContext.onDraftSend(),reset:()=>vmContext.invalidateDraftApproval(),download:()=>vmContext.onDownloadDraft()};
}
const doneReceipt=(id='job_fixture',status='Done')=>({ok:true,status:200,json:async()=>({job:{id,status}})});

test('Draft completion copy names Done and does not promise messaging or that a file stays on the page',()=>{
  const html=read('public/buzzy/talk.html');
  const draft=html.slice(html.indexOf('<div id="draftBanner"'),html.indexOf('<!-- History of work sits'));
  assert.match(draft,/id="confirmOutward"[^>]*>Mark job done</);
  assert.match(draft,/Approval applies to this draft version and does not send it\./);
  assert.match(draft,/Downloading saves a separate copy\./);
  assert.match(draft,/completed work.*does not email or publish/i);
  assert.doesNotMatch(draft,/Confirm send|Nothing leaves the company|Download stays on this page/);
});

test('Draft completion sends only one status PATCH and shows Done only after its receipt',async()=>{
  const h=completionUi();h.help();assert.match(h.nodes.draftSendNote.textContent,/Mark job done/i);assert.equal(h.requests.length,0);
  const before=h.go();const duplicate=h.go();
  assert.equal(h.requests.length,1);
  assert.equal(h.state.outwardConfirmed,false);
  assert.match(h.nodes.outwardNote.textContent,/Marking this job done/i);
  assert.equal(h.nodes.confirmOutward.disabled,true);
  const [{url,options}]=h.requests;
  assert.equal(url,'/api/buzzy/jobs/job_fixture');
  assert.equal(options.method,'PATCH');assert.equal(options.credentials,'same-origin');
  assert.deepEqual(JSON.parse(options.body),{status:'Done'});
  h.requests[0].respond(doneReceipt());await Promise.all([before,duplicate]);
  assert.equal(h.state.outwardConfirmed,true);
  assert.match(h.nodes.outwardNote.textContent,/Job marked Done.*did not send or publish/i);
  assert.equal(h.nodes.confirmOutward.disabled,true);
  await h.go();assert.equal(h.requests.length,1);
});

test('Draft completion HTTP, missing/mismatched and transport receipts report uncertainty and allow an explicit retry',async()=>{
  for(const disposition of ['http','absent','wrong status','wrong job','transport']){
    const h=completionUi(),pending=h.go();
    if(disposition==='transport')h.requests[0].fail(Error('fixture offline'));
    else if(disposition==='http')h.requests[0].respond({ok:false,status:500,json:async()=>({})});
    else if(disposition==='absent')h.requests[0].respond({ok:true,status:200,json:async()=>({})});
    else if(disposition==='wrong status')h.requests[0].respond(doneReceipt('job_fixture','Approved'));
    else h.requests[0].respond(doneReceipt('different-fixture'));
    await pending;
    assert.equal(h.state.outwardConfirmed,false,disposition);
    assert.match(h.nodes.outwardNote.textContent,/could not confirm.*Check Work before retrying/i);
    assert.doesNotMatch(h.nodes.outwardNote.textContent,/^Job marked Done/);
    assert.equal(h.nodes.confirmOutward.disabled,false);
    assert.equal(h.requests.length,1,'no automatic retry');
    const retry=h.go();h.requests[1].respond(doneReceipt());await retry;
    assert.equal(h.state.outwardConfirmed,true);
  }
});

test('Draft completion never marks an edited, unapproved or missing draft Done',async()=>{
 for(const variant of ['edited','missing','blocked']){
   const h=completionUi();
   if(variant==='edited')h.body.value='Edited after approval';
   if(variant==='missing')h.state.jobId=null;
   if(variant==='blocked')h.state.moneyBlocks=true;
   await h.go();
   assert.equal(h.requests.length,0);
   assert.equal(h.state.outwardConfirmed,false);
   assert.match(h.nodes.outwardNote.textContent,variant==='missing'?/no saved job/i:/approve/i);
 }
});

test('Draft completion late receipt cannot label a newer draft or another Work item',async()=>{
 for(const kind of ['edit','navigation','version','invalidated']){
   const h=completionUi(), pending=h.go();
   if(kind==='edit')h.body.value='Edited since click';
   if(kind==='navigation'){h.state.jobId='new-fixture-job';h.state.sessionId='next-session';}
   if(kind==='version')h.state.draftVersion=4;
   if(kind==='invalidated')h.reset();
   h.nodes.outwardNote.textContent='New review status.';
   h.requests[0].respond(doneReceipt());await pending;
   assert.equal(h.state.outwardConfirmed,false);
   assert.equal(h.nodes.outwardNote.textContent,'New review status.');
 }
});

test('Draft completion separate Download .md makes a Blob copy without a job write or approval',async()=>{
 const h=completionUi();h.state.approvedText=null;h.download();
 assert.equal(h.requests.length,0);
 assert.equal(h.state.outwardConfirmed,false);
 assert.equal(h.downloads[0].blob.type,'text/markdown');
 assert.equal(await h.downloads[0].blob.text(),'Synthetic draft');
 assert.deepEqual(h.downloads[1],{kind:'anchor',href:'blob:fixture',filename:'draft-v3.md'});
 assert.equal(h.timers.length,1);h.timers[0]();assert.deepEqual(h.revoked,['blob:fixture']);
});
