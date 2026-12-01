// Storage integration, not a packaged-Electron or touch-hardware test. Execute
// the production Sketch renderer (synthetic DOM), art handler and local DB
// adapter. Real file-backed PGlite executes the production SQL untranslated.
// Auth, H3 and project-title I/O are doubles; provider calls are forbidden.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
import {fixture,drain} from './test-sketch-save.mjs';

const root=new URL('../',import.meta.url);
const read=path=>readFile(new URL(path,root),'utf8');
const migrations=['0019_buzzy_jobs.sql','0048_buzzy_assets.sql','0052_buzzy_project_deliverables.sql'];
const initialBoard={version:1,strokes:[],images:[{id:'ref',x:15,y:21,w:160,h:90,url:'/synthetic/reference.png'}]};
const query=(job='job_board')=>'/api/buzzy/art?job='+job;

async function openStore(directory, {afterOwnedRead} = {}) {
 const context=vm.createContext({Response,Request,Headers,URLSearchParams,Buffer,console,
   process:{env:{BZ_DATA_DIR:directory},cwd:()=>directory}});
 const bundled=Object.fromEntries(await Promise.all(migrations.map(async name=>[name,await read('migrations/'+name)])));
 const synth=exports=>new vm.SyntheticModule(Object.keys(exports),function(){
   for(const[k,v]of Object.entries(exports))this.setExport(k,v);
 },{context});
 const engine=synth({PGlite});await engine.link(()=>{});await engine.evaluate();
 const db=new vm.SourceTextModule(stripTypeScriptTypes(await read('src/lib/db.ts')),{context,
   initializeImportMeta:meta=>{meta.glob=()=>bundled;},
   importModuleDynamically:id=>{assert.equal(id,'@electric-sql/pglite','no cloud or other database');return engine;}
 });
 await db.link(id=>{assert.equal(id,'./runtime');return synth({isLocalRuntime:()=>true,localDataDir:()=>assert.fail('test directory required')});});
 await db.evaluate();assert.equal(db.namespace.dbSource,'pglite');
 const sql=await db.namespace.getSql();
 const blocked=()=>assert.fail('board save must not call a provider');
 const deps={
   'node:crypto':{createHash},
   h3:{defineEventHandler:fn=>fn,getMethod:e=>e.req.method,setResponseStatus(){}},
   '@/lib/auth/verify.server':{getSessionUserFromHeaders:async headers=>({id:headers.get('x-test-owner')})},
   './modelPrefs':{readLocalOnlyPreference:blocked},'./entitlements':{checkQuota:blocked,recordUsage:blocked},
   './art':{generateImage:blocked,storeImage:blocked,artConfigured:()=>false,imageModel:()=>'test-no-provider'},
 };
 const art=new vm.SourceTextModule(stripTypeScriptTypes(await read('src/lib/buzzy/art.nitro.ts')),{context});
 const traced=afterOwnedRead&&synth({getSql:async()=>async(strings,...params)=>{
   const rows=await sql(strings,...params);
   if(strings.join('?').includes('SELECT id, data FROM buzzy_jobs'))await afterOwnedRead();
   return rows;
 }});
 await art.link(id=>{if(id==='@/lib/db')return traced||db;assert.ok(Object.hasOwn(deps,id),id);return synth(deps[id]);});await art.evaluate();
 const request=(url,method='GET',body,owner='owner')=>art.namespace.default({path:url,req:new Request('http://fixture.invalid'+url,{
   method,headers:{'x-test-owner':owner,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})
 })});
 return {sql,request,close:async()=>{await (await db.namespace.getPglite()).close();}};
}

test('real PGlite: Sketch survives a closed/reopened database and preserves unrelated project sources',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'bz-sketch-pglite-'));
 let s;
 t.after(async()=>{try{if(s)await s.close();}finally{await rm(dir,{recursive:true,force:true});}});
 s=await openStore(dir);
 const retained=[{kind:'brief',url:'/brief'},{label:'Legacy source',url:'/old'},{kind:null,label:'Imported source',url:'/imported'}];
 const sourceData={board:initialBoard,sources:[retained[0],{kind:'board',label:'earlier board'},...retained.slice(1)],extra:{untouched:17}};
 for(const [id,owner]of [['job_board','owner'],['job_foreign','other']]){
   await s.sql`INSERT INTO buzzy_jobs (id,user_id,title,data) VALUES (${id},${owner},${id},${JSON.stringify(sourceData)}::jsonb)`;
 }
 const f=await fixture(t,initialBoard);
 // With this override every Art request goes to PGlite, never to the SQLite
 // adapter that the ordinary renderer suites use. Wait for real DB completions.
 const pending=[];
 f.transport=req=>{
   const op=s.request(req.url,req.method,req.body);pending.push(op);return op;
 };
 const settled=async()=>{await drain();while(pending.length){await Promise.all(pending.splice(0));await drain();}};
 const p=await f.mount();await settled();p.tools.find(n=>n.getAttribute('data-tool')==='pen').click();
 const ink=(event,id,x,y)=>p.el('board').dispatch(event,{pointerId:id,clientX:x,clientY:y});
 ink('pointerdown',11,12,13);ink('pointermove',11,18,21);ink('pointermove',48,620,330);ink('pointerup',48,620,330);
 ink('pointermove',11,31,37);ink('pointerup',11,31,37);
 await p.save();await settled();
 assert.match(p.el('savedFlag').textContent,/Saved to project/);
 const result=await (await s.request(query())).json();
 assert.deepEqual(result.board.strokes.map(v=>v.points),[[{x:12,y:13},{x:18,y:21},{x:31,y:37}]]);
 const strokeBoard=result.board;
 const select=p.tools.find(el=>el.getAttribute('data-tool')==='select');select.click();
 const image=p.el('layers').children[0];image.dispatch('pointerdown',{target:image,pointerId:32,clientX:100,clientY:100});
 f.event('pointermove',{pointerId:32,clientX:128,clientY:107});f.event('pointerup',{pointerId:32});await p.save();await settled();
 const moved=(await (await s.request(query())).json()).board;assert.equal(moved.images[0].x,43);assert.equal(moved.images[0].y,28);
 p.el('undo').click();await p.save();await settled();assert.deepEqual((await (await s.request(query())).json()).board,strokeBoard);
 p.el('redo').click();await p.save();await settled();
 await s.close();s=null;s=await openStore(dir);
 const reopened=await (await s.request(query())).json();assert.deepEqual(reopened.board,moved);
 const denied=await s.request('/api/buzzy/art','POST',{action:'save',jobId:'job_foreign',board:{version:1,strokes:[],images:[]}});
 assert.equal(denied.status,404);
 const other=await s.sql`SELECT data FROM buzzy_jobs WHERE id='job_foreign'`;assert.deepEqual(other[0].data,sourceData);
 const [{data}]=await s.sql`SELECT data FROM buzzy_jobs WHERE id='job_board'`;
 assert.deepEqual(data.extra,sourceData.extra);
 assert.deepEqual(data.sources.filter(v=>v.kind!=='board'),retained,'only previous board sources may be replaced');
 assert.equal(data.sources.filter(v=>v.kind==='board').length,1);
 // A successful ownership read is not proof that the UPDATE committed.
 // The trigger exists only in this test's fresh, private temporary cluster.
 await s.sql.query("CREATE FUNCTION reject_this_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$");
 await s.sql.query("CREATE TRIGGER reject_this_write BEFORE UPDATE ON buzzy_jobs FOR EACH ROW EXECUTE FUNCTION reject_this_write()");
 const declined=await s.request('/api/buzzy/art','POST',{action:'save',jobId:'job_board',board:initialBoard});
 assert.equal(declined.status,409);assert.equal((await declined.json()).code,'conflict');
 assert.deepEqual((await (await s.request(query())).json()).board,moved);
});

test('real PGlite two editors: a stale document must not silently overwrite an accepted mark',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'bz-sketch-multieditor-'));
 let store;
 t.after(async()=>{try{if(store)await store.close();}finally{await rm(dir,{recursive:true,force:true});}});
 store=await openStore(dir);
 await store.sql`INSERT INTO buzzy_jobs(id,user_id,data) VALUES('job_board','owner',${JSON.stringify({board:initialBoard})}::jsonb)`;
 const freshProjects=[];
 async function editor() {
   const f=await fixture(t,initialBoard),wait=[];
   f.transport=req=>{
     // Job-creation endpoint is a seam. All actual Art traffic still goes
     // through its production handler and the real database.
     const op=req.url==='/api/buzzy/jobs'?(async()=>{
       assert.match(req.body.id,/^job_art_[a-f0-9]{32}$/);freshProjects.push(req.body.id);
       await store.sql`INSERT INTO buzzy_jobs(id,user_id,title,data) VALUES(${req.body.id},'owner',${req.body.title},'{}'::jsonb)`;
       return new Response('{"ok":true}',{status:200});
     })():store.request(req.url,req.method,req.body);wait.push(op);return op;};
   async function settled(){await drain();while(wait.length){await Promise.all(wait.splice(0));await drain();}}
   const p=await f.mount();await settled();p.tools.find(n=>n.getAttribute('data-tool')==='pen').click();
   return {p,settled,async mark(x){const el=p.el('board');el.dispatch('pointerdown',{pointerId:1,clientX:x,clientY:55});
     el.dispatch('pointerup',{pointerId:1,clientX:x,clientY:55});await p.save();await settled();}};
 }
 const a=await editor(),b=await editor();await a.mark(20);
 assert.match(a.p.el('savedFlag').textContent,/Saved to project/);
 const first=(await (await store.request(query())).json()).board;
 assert.deepEqual(first.strokes.map(s=>s.points[0].x),[20]);
 await b.mark(70);
 const last=(await (await store.request(query())).json()).board;
 assert.deepEqual(last,first,'a stale editor must not overwrite the accepted mark');
 assert.match(b.p.el('savedFlag').textContent,/another editor/);assert.equal(b.p.el('saveCopy').hidden,false);
 assert.equal(freshProjects.length,0,'never fork silently');b.p.el('saveCopy').click();b.p.el('saveCopy').click();await b.settled();
 assert.equal(freshProjects.length,1);
 const copy=(await (await store.request(query(freshProjects[0]))).json()).board;
 assert.deepEqual(copy.strokes.map(s=>s.points[0].x),[70]);
 assert.deepEqual((await (await store.request(query())).json()).board,first);
 assert.equal(b.p.el('saveCopy').hidden,true);assert.match(b.p.el('savedFlag').textContent,/separate project/);
 await b.mark(80);assert.deepEqual((await (await store.request(query(freshProjects[0]))).json()).board.strokes.map(s=>s.points[0].x),[70,80]);
 assert.deepEqual((await (await store.request(query())).json()).board,first);
});

test('real PGlite two concurrent writes: only one can commit after both readers saw the same base',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'bz-sketch-cas-'));
 let store, reads=0, release;const both=new Promise(r=>{release=r;});
 t.after(async()=>{release();try{if(store)await store.close();}finally{await rm(dir,{recursive:true,force:true});}});
 store=await openStore(dir,{afterOwnedRead:async()=>{
   reads++;if(reads===2)release();if(reads<=2)await both;
 }});
 await store.sql`INSERT INTO buzzy_jobs(id,user_id,data) VALUES('job_board','owner',${JSON.stringify({board:initialBoard})}::jsonb)`;
 const initial=(await (await store.request(query())).json());
 const update=(x,token=initial.boardVersion)=>store.request('/api/buzzy/art','POST',{action:'save',jobId:'job_board',baseVersion:token,board:{
   ...initialBoard,strokes:[{id:'m'+x,tool:'pen',color:'#ffd40d',width:3,points:[{x,y:8}]}]
 }});
 const replies=await Promise.all([update(12),update(26)]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
 const winner=replies[0].status===200?12:26;
 const kept=(await (await store.request(query())).json());
 assert.deepEqual(kept.board.strokes.map(s=>s.points[0].x),[winner]);
 assert.equal((await replies.find(r=>r.status===409).json()).code,'board_conflict');
 // Benign project metadata updates must not create a board conflict. An invalid
 // precondition may not silently degrade into an unguarded legacy write.
 await store.sql`UPDATE buzzy_jobs SET title='other project activity' WHERE id='job_board'`;
 assert.equal((await update(44,kept.boardVersion)).status,200);
 assert.equal((await update(45,'invalid')).status,400);
});

test('real PGlite large foreground: a 6000-point board survives the Fetch budget and disk reopen without thinning',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'bz-sketch-large-'));
 let store;t.after(async()=>{try{if(store)await store.close();}finally{await rm(dir,{recursive:true,force:true});}});
 store=await openStore(dir);
 const points=Array.from({length:6000},(_,i)=>({x:(i%597)+.25,y:((i*29)%396)+.125}));
 const seed={version:1,images:[],strokes:[{id:'kept-long-pen',tool:'pen',color:'#26325d',width:3,points},
   {id:'kept-note',tool:'text',x1:5,y1:18,text:'共同のスケッチ • plan de la scène'}]};
 await store.sql`INSERT INTO buzzy_jobs(id,user_id,data) VALUES('job_board','owner',${JSON.stringify({board:seed})}::jsonb)`;
 const f=await fixture(t,seed),pending=[],writes=[];
 f.transport=req=>{const op=store.request(req.url,req.method,req.body);pending.push(op);return op;};
 async function settled(){await drain();while(pending.length){await Promise.all(pending.splice(0));await drain();}}
 const original=f.h.context.fetch;
 f.h.context.fetch=(url,init={})=>{
   if(url==='/api/buzzy/art'&&init.method==='POST'){
     const bytes=Buffer.byteLength(init.body,'utf8');writes.push({bytes,keepalive:init.keepalive===true});
     // Isolate the normative Fetch bound; this is not a Chromium transport.
     if(init.keepalive&&bytes>65536)return Promise.reject(new TypeError('keepalive budget exceeded'));
   }
   return original(url,init);
 };
 const p=await f.mount();await settled();await p.draw();await p.save();await settled();
 assert.equal(writes.length,1);assert.ok(writes[0].bytes>65536);
 assert.match(p.el('savedFlag').textContent,/Saved to project/);assert.equal(writes[0].keepalive,false);
 await store.close();store=null;store=await openStore(dir);
 const reopened=(await (await store.request(query())).json()).board;
 assert.equal(reopened.strokes.length,3);assert.equal(reopened.strokes[0].points.length,6000);
 assert.deepEqual(reopened.strokes.slice(0,2),seed.strokes);assert.equal(reopened.strokes[2].tool,'rect');
});
