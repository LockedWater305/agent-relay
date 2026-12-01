// Storage integration, not a packaged-Electron or touch-hardware test. Execute
// the production Sketch renderer (synthetic DOM), art handler and local DB
// adapter. Real file-backed PGlite executes the production SQL untranslated.
// Auth, H3 and project-title I/O are doubles; provider calls are forbidden.
import assert from 'node:assert/strict';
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

async function openStore(directory) {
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
   h3:{defineEventHandler:fn=>fn,getMethod:e=>e.req.method,setResponseStatus(){}},
   '@/lib/auth/verify.server':{getSessionUserFromHeaders:async headers=>({id:headers.get('x-test-owner')})},
   './modelPrefs':{readLocalOnlyPreference:blocked},'./entitlements':{checkQuota:blocked,recordUsage:blocked},
   './art':{generateImage:blocked,storeImage:blocked,artConfigured:()=>false,imageModel:()=>'test-no-provider'},
 };
 const art=new vm.SourceTextModule(stripTypeScriptTypes(await read('src/lib/buzzy/art.nitro.ts')),{context});
 await art.link(id=>{if(id==='@/lib/db')return db;assert.ok(Object.hasOwn(deps,id),id);return synth(deps[id]);});await art.evaluate();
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
