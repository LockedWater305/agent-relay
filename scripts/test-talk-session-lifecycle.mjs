#!/usr/bin/env node
/**
 * Talk selection lifecycle: actual UI functions and Nitro session handlers,
 * synthetic DOM/auth, with disposable desktop Postgres for the transcript window.
 * No sockets, providers, credentials or user data.
 * Run: npm run test:talk-sessions (Node 22.13+ with VM modules enabled).
 * BZ_TALK_ROOT points to an exact source baseline for expected-red proof.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { webcrypto } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(process.env.BZ_TALK_ROOT || fileURLToPath(new URL('..', import.meta.url)));
const html = fs.readFileSync(resolve(ROOT, 'public/buzzy/talk.html'), 'utf8');
const routeSource = stripTypeScriptTypes(fs.readFileSync(resolve(ROOT, 'src/lib/buzzy/chat.nitro.ts'), 'utf8'));
const plain = x => JSON.parse(JSON.stringify(x));
const session = (id, jobId = null, companyId = null) => ({ id, jobId, companyId });
const old = session('sess_old', 'job_old', 'co_old');
const transcript = s => ({ session: s, messages: [{ role: 'user', content: s.id + ' user' }, { role: 'assistant', content: s.id + ' reply' }], slots: {} });
const response = (data, status = 200) => Response.json(data, { status });
function deferred() { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; }
function fn(name) {
 const re = new RegExp('^    (?:async )?function '+name+'\\(', 'm'), found = re.exec(html);
 if (!found) return '';
 const end = html.indexOf('\n    }', found.index); assert.ok(end > found.index, name);
 return html.slice(found.index, end + 6);
}
function ui(fetcher, options = {}) {
 const storage = new Map([['bz_session_id', options.stored === undefined ? old.id : options.stored]]), nodes = new Map(), calls = [];
 let address = new URL('/buzzy/talk' + (options.search || ''), 'http://local'), entry = options.entry || null;
 const history = { get state(){return entry;}, replaceState(state,_title,path){
  if(path !== undefined) address = new URL(path,address);
  entry = structuredClone(state);
 } };
 let company = options.company ?? null;
 const node = id => { if (!nodes.has(id)) nodes.set(id, { textContent: '', value: '', classList: { add(){}, remove(){}, toggle(){}, contains(){return false;} }, closest(){return null;}, contains(){return false;}, focus(){}, disabled: false }); return nodes.get(id); };
 const globals = { URLSearchParams, AbortSignal, console, SESSIONS_BASE: '/api/buzzy/sessions',
  window: { location: { get search(){return address.search;}, get pathname(){return address.pathname;},
   get href(){return address.href;}, set href(value){address=new URL(value,address);} }, history }, history,
  localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k,v) => {
   if(options.storageBlocked) throw Error('Synthetic storage disabled');
   storage.set(k,v);
  }, removeItem: k => storage.delete(k) },
  sessionStorage: { getItem: () => options.projectContext || null },
  document: { getElementById: id => ['bzPage','bzPageCache'].includes(id) ? null : node(id), querySelectorAll: () => [] },
  activeCompanyId: () => company, BZCompanies: { activeId: () => company },
  fetch: async (url, init = {}) => { calls.push({ url, body: init.body ? JSON.parse(init.body) : null }); return fetcher(url, init); },
  voice: {}, confirmSessionDeletion: options.confirm || (() => true), paintChatInputAvailability() {},
  paperOperation: 0, paperBusy: false, cancelPaperOperation: null, stagedPaper: null, renderPaper() {},
  welcomeMessage: () => 'Welcome', speechRequestCurrent: () => true, bzJobCtx: j => j,
 };
 globals.window.BZCompanies = globals.BZCompanies;
 for (const name of ['speechContextChanged','resetContextMeter','setBackVisible','resetDraftGate','setChatMascot','renderChatMessages','updateChrome','renderSlotChecklist','closeSessionsDrawer','showChatScreen','sessionsError','showRecentWork','loadCompanyPaper']) globals[name] = () => {};
 const ctx = vm.createContext(globals);
 const start = html.indexOf('    let chatState ='), end = html.indexOf('    // ── Form tab', start);
 assert.ok(start >= 0 && end > start); vm.runInContext(html.slice(start,end),ctx);
 // New helpers are extracted from shipped source, never reproduced here.
 const names = ['chatContextSnapshot','chatContextCurrent','beginChatNavigation','chatNavigationCurrent','finishChatNavigation','validChatSession','storeChatSession','selectChatSession','showChatFailure','restoreTranscript','newChatNow','ensureChatSession','openSession','sessionDeleteNotice','deleteSession','startNewChat','clearStagedPaper','invalidatePaperOperation','goBackToRecent','applyChatCompany'];
 const nav = html.match(/^    (?:var|let|const) chatNavigation = .*;$/m);
 if (nav && !html.slice(start,end).includes(nav[0])) vm.runInContext(nav[0],ctx);
 vm.runInContext(names.map(fn).join('\n'),ctx);
 globals.sendChatMessage = { typedOwner: { mounted: () => options.mounted?.() !== false, input: node('chatInput') } };
 const openJob = html.match(/^        openJob: function \(id, provided\) \{[^]*?^        \},/m)?.[0];
 assert.ok(openJob, "exercise the actual in-place project opener");
 vm.runInContext('var openTalkJob = ({'+openJob+'}).openJob;',ctx);
 return { ctx, calls, storage, nodes, entry:()=>entry, state: () => vm.runInContext('chatState',ctx), company: c => company = c, set: values => Object.assign(vm.runInContext('chatState',ctx), values) };
}

test('pending project restart: direct links retain the job even before a session exists', async () => {
 const project = 'job_explicit';
 const first = ui(async()=>response({messages:[{role:'assistant',content:'Project history'}]}),
   {search:'?job='+project, entry:{bzShell:'fixture'},projectContext:JSON.stringify({jobId:project,title:'Stale local copy'})});
 await first.ctx.restoreTranscript();
 assert.equal(first.ctx.window.location.search,'','the shell still uses canonical Talk');
 assert.equal(first.storage.get('bz_session_id'),undefined,'the URL must override any unrelated session');
 const reopened = ui(async()=>response({messages:[{role:'assistant',content:'Restored project'}]}),
   {entry:first.entry(),stored:'sess_other_tab',projectContext:JSON.stringify({jobId:project,title:'Stale local copy'})});
 assert.equal(reopened.state().jobId,project);
 assert.equal(reopened.state().jobContext ?? null,null,'do not trust old local project content on reload');
 assert.equal(first.entry().bzShell,'fixture','keep the shell’s own history state');
 await reopened.ctx.restoreTranscript();
 assert.deepEqual(reopened.calls,[{url:'/api/buzzy/transcript?jobId='+project,body:null}]);
 assert.equal(reopened.storage.get('bz_session_id'),'sess_other_tab','reload must not discard another tab’s pointer');
 assert.equal(reopened.state().messages[0].content,'Restored project');
});
test('pending project restart: choosing a project in place preserves it without a hard navigation', async () => {
 const selected = 'job_in_place', first = ui(async()=>response({messages:[{role:'assistant',content:'Recent work'}]}));
 assert.equal(first.ctx.openTalkJob(selected),true);
 assert.equal(first.ctx.window.location.pathname,'/buzzy/talk');
 const reopened = ui(async()=>response({messages:[{role:'assistant',content:'Recent work'}]}),{entry:first.entry(),stored:null});
 await reopened.ctx.restoreTranscript();
 assert.equal(reopened.state().jobId,selected);
 assert.deepEqual(reopened.calls,[{url:'/api/buzzy/transcript?jobId='+selected,body:null}]);
});
test('pending project restart: an exact saved session takes over from the temporary job pointer', async () => {
 const project = 'job_exact', selected = session('sess_exact',project), first = ui(
  async (_url,init)=>response(init.method==='POST'?{session:selected}:transcript(selected)),{search:'?job='+project});
 assert.equal(first.entry()?.bzTalkPendingJob,project);
 assert.equal(await first.ctx.ensureChatSession(),selected.id);
 assert.equal(first.entry().bzTalkPendingJob,undefined);
 const reopened = ui(async()=>response(transcript(selected)),{stored:selected.id,entry:first.entry()});
 await reopened.ctx.restoreTranscript();
 assert.deepEqual(reopened.calls,[{url:'/api/buzzy/transcript?sessionId='+selected.id,body:null}]);
});
test('pending project restart: blocked session storage keeps the scoped reload fallback', async () => {
 const project = 'job_only_history', first = ui(async()=>response({session:session('sess_unstored',project)}),
  { search:'?job='+project,storageBlocked:true });
 assert.equal(await first.ctx.ensureChatSession(),'sess_unstored');
 assert.equal(first.storage.get('bz_session_id'),undefined);
 const reopened = ui(async()=>response({messages:[{role:'assistant',content:'From server'}]}),{stored:null,entry:first.entry()});
 await reopened.ctx.restoreTranscript();
 assert.deepEqual(reopened.calls,[{url:'/api/buzzy/transcript?jobId='+project,body:null}]);
});
test('pending project restart: returning to Recent or switching company removes the pending project', () => {
 for(const kind of ['recent','company']){
  const u = ui(async()=>response({}),{search:'?job=job_leave'});
  assert.equal(u.entry()?.bzTalkPendingJob,'job_leave');
  if(kind==='recent') u.ctx.goBackToRecent();
  else {u.set({boundCompanyId:'co_old'});u.company('co_new');u.ctx.applyChatCompany({id:'co_new',name:'New'});}
  assert.equal(u.entry()?.bzTalkPendingJob,undefined);
  const reopened = ui(async()=>response({}),{entry:u.entry(),stored:null});
  assert.equal(reopened.state().jobId,null);
 }
});
for(const otherPage of ['/buzzy/library','/buzzy/talk'])test('pending project restart: a late result cannot overwrite '+otherPage+' history', async () => {
 const gate = deferred(), first = ui(()=>gate.promise,{search:'?job=job_original'});
 assert.equal(first.entry()?.bzTalkPendingJob,'job_original');
 const loading=first.ctx.ensureChatSession();
 first.ctx.window.location.href=otherPage;
 if(otherPage==='/buzzy/talk'){
  const original=first.ctx.document.getElementById;
  first.ctx.document.getElementById=id=>id==='bzPage'?{querySelector:()=>({otherTalk:true})}:original(id);
 }
 first.ctx.history.replaceState({bzTalkPendingJob:'not_this_page',marker:'unrelated'},'',otherPage);
 gate.resolve(response({session:session('sess_late','job_original')}));
 await loading;
 assert.deepEqual(first.entry(),{bzTalkPendingJob:'not_this_page',marker:'unrelated'});
});

test('New chat is fresh and retains current job; repeated clicks share one request', async () => {
 const gate = deferred(), u = ui(() => gate.promise); u.set({ ...old, sessionId: old.id, jobId: old.jobId });
 const a = u.ctx.startNewChat(), b = u.ctx.startNewChat(); assert.equal(u.calls.length,1); assert.equal(u.calls[0].body.fresh,true); assert.equal(u.calls[0].body.jobId,old.jobId);
 gate.resolve(response({session:session('sess_new',old.jobId)})); await Promise.all([a,b]); assert.equal(u.state().sessionId,'sess_new'); assert.equal(u.storage.get('bz_session_id'),'sess_new');
});
test('recent-work New chat explicitly creates a fresh unscoped session', async () => {
 const u=ui(async()=>response({session:session('sess_recent')}));u.set({sessionId:old.id,jobId:old.jobId});
 await u.ctx.newChatNow(); assert.equal(u.calls.length,1);assert.equal(u.calls[0].body.fresh,true);assert.ok(!u.calls[0].body.jobId);assert.equal(u.state().jobId,null);assert.equal(u.state().sessionId,'sess_recent');
});
test('ordinary ensure resumes and deduplicates concurrent session creation',async()=>{
 const gate=deferred(),u=ui(()=>gate.promise,{stored:null});const a=u.ctx.ensureChatSession(),b=u.ctx.ensureChatSession();assert.equal(u.calls.length,1);assert.notEqual(u.calls[0].body.fresh,true);
 gate.resolve(response({session:session('sess_resumed')}));await Promise.all([a,b]);assert.equal(u.state().sessionId,'sess_resumed');await u.ctx.ensureChatSession();assert.equal(u.calls.length,1);
});
test('history uses owner-resolved metadata, not card metadata, and persists reload pointer',async()=>{
 const resolved=session('sess_selected','job_selected','co_selected'),u=ui(async()=>response(transcript(resolved)),{company:'co_selected'});u.set({jobId:old.jobId});
 await u.ctx.openSession({...resolved,jobId:'stale-card-job',companyId:'stale-card-company'});assert.equal(u.state().jobId,resolved.jobId);assert.equal(u.state().boundCompanyId,resolved.companyId);assert.equal(u.storage.get('bz_session_id'),resolved.id);assert.deepEqual(plain(u.state().messages),transcript(resolved).messages);
});
test('actual reload initializer and restore select exact session before job-wide history',async()=>{
 const s=session('sess_reload','job_reload','co_reload'),u=ui(async()=>response(transcript(s)),{stored:s.id});await u.ctx.restoreTranscript();
 assert.ok(u.calls[0].url.includes('sessionId='+s.id));assert.equal(u.state().sessionId,s.id);assert.equal(u.state().jobId,s.jobId);assert.equal(u.state().boundCompanyId,s.companyId);
 await u.ctx.restoreTranscript();assert.ok(u.calls.at(-1).url.includes('sessionId='+s.id));assert.deepEqual(plain(u.state().messages),transcript(s).messages);
});
for(const status of [401,404,500])test('history HTTP '+status+' preserves current view',async()=>{
 const u=ui(async()=>response({error:'no'},status));u.set({jobId:old.jobId,messages:[{role:'user',content:'keep'}]});const before=plain(u.state());await u.ctx.openSession(session('sess_missing'));assert.deepEqual(plain(u.state()),before);assert.equal(u.storage.get('bz_session_id'),old.id);
});
test('invalid session response cannot replace current view',async()=>{
 const u=ui(async()=>response({session:{id:''},messages:[]}));u.set({messages:[{role:'user',content:'keep'}]});const before=plain(u.state());await u.ctx.openSession(session('sess_bad'));assert.deepEqual(plain(u.state()),before);
});
test('out-of-order history response cannot overwrite newer selection',async()=>{
 const first=deferred(),second=deferred(),u=ui(url=>url.includes('sess_first')?first.promise:second.promise);
 const a=u.ctx.openSession(session('sess_first')),b=u.ctx.openSession(session('sess_second'));second.resolve(response(transcript(session('sess_second'))));await b;first.resolve(response(transcript(session('sess_first'))));await a;assert.equal(u.state().sessionId,'sess_second');
});
test('company change invalidates pending New chat response',async()=>{
 const gate=deferred(),u=ui(()=>gate.promise,{company:'co_a'});const before=plain(u.state()),p=u.ctx.startNewChat();u.company('co_b');gate.resolve(response({session:session('sess_late',null,'co_a')}));await p;assert.deepEqual(plain(u.state()),before);
});
test('job URL clears unrelated stored session during actual initialization',()=>{
 const u=ui(()=>{throw Error('not requested');},{search:'?job=job_from_url'});assert.equal(u.state().jobId,'job_from_url');assert.equal(u.state().sessionId,null);assert.equal(u.storage.get('bz_session_id'),undefined);
});

async function routeHarness(user='owner', queryRows) {
 const reads=[], sessions=new Map([['sess_owned',{id:'sess_owned',user_id:'owner',job_id:'job_owned',company_id:'co_owned123'}],['sess_foreign',{id:'sess_foreign',user_id:'other',job_id:'job_foreign',company_id:null}]]);
 const sql=async(strings,...values)=>{const text=strings.join('?');reads.push({text,values});
  if(queryRows)return queryRows(strings.reduce((q,part,i)=>q+(i?'$'+i:'')+part,''),values);
  if(text.includes("interval '12 hours'")){
   const parameter=field=>{const m=new RegExp('\\b'+field+' (?:=|IS NOT DISTINCT FROM) \\?').exec(text);return m?values[(text.slice(0,m.index).match(/\?/g)||[]).length]:undefined;};
   return [...sessions.values()].filter(s=>s.user_id===parameter('user_id')&&(text.includes('company_id IS NULL')?s.company_id===null:s.company_id===parameter('company_id'))&&(!/\bjob_id = \?/.test(text)||s.job_id===parameter('job_id'))).slice(0,1);
  }
  if(text.includes('FROM buzzy_jobs'))return values.includes('owner')&&['job_owned','job_requested','job_legacy'].includes(values[0])?[{id:values[0],company_id:values[0]==='job_legacy'?null:'co_owned123'}]:[];
  if(text.includes('INSERT INTO buzzy_sessions')){const row={id:values[0],user_id:values[1],job_id:values[2],title:values[3],company_id:values[4]};sessions.set(row.id,row);return [row];}
  if(text.includes('FROM buzzy_companies'))return values[0]==='co_owned123'&&values[1]==='owner'?[{id:'co_owned123'}]:[];
  if(text.includes('FROM buzzy_sessions')){const row=[...sessions.values()].find(s=>values.includes(s.id)&&values.includes(s.user_id));return row?[row]:[];}
  if(text.includes('FROM buzzy_chat_messages'))return [{role:'user',content:'owned transcript',created_at:'2026-01-01'}];
  if(text.includes('FROM buzzy_user_memory'))return [];
  throw Error('Unexpected SQL '+text);
 };
 if (queryRows) sql.query = queryRows;
 const context=vm.createContext({Buffer,URL,URLSearchParams,Headers,Request,Response,Uint8Array,TextDecoder,crypto:webcrypto});
 const deps={h3:{defineEventHandler:f=>f,getMethod:e=>e.req.method,setResponseHeader(){},setResponseStatus:(e,s)=>e.status=s,getHeader:(e,k)=>e.req.headers.get(k)},'@/lib/auth/verify.server':{getSessionUserFromHeaders:async()=>user?{id:user}:null},'@/lib/db':{getSql:async()=>sql},'./honcho':{honchoAvailable:()=>false}};
 const module=new vm.SourceTextModule(routeSource,{context});await module.link(specifier=>{
 const imports=[...routeSource.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)].find(m=>m[2]===specifier);assert.ok(imports,specifier);const names=imports[1].split(',').map(s=>s.trim()).filter(Boolean);
 return new vm.SyntheticModule(names,function(){for(const name of names)this.setExport(name,deps[specifier]?.[name]??(name==='STATEMENT_IDS'||name==='DEEPENING_IDS'?[]:()=>{throw Error('Unexpected dependency '+specifier+'.'+name);}));},{context});});await module.evaluate();
 async function request(path,init={}){const event={path,status:200,req:new Request('http://local'+path,init)};const data=await module.namespace.default(event);return {data,status:event.status};}
 return {reads,sessions,request,async fetch(path,init={}){const r=await request(path,init);return response(r.data,r.status);},async get(id){const path='/api/buzzy/transcript?sessionId='+id,event={path,status:200,req:new Request('http://local'+path)};return {data:await module.namespace.default(event),status:event.status};}};
}
test('actual transcript endpoint returns owner-resolved metadata and exact-session SQL',async()=>{
 const h=await routeHarness(),r=await h.get('sess_owned');assert.equal(r.status,200);assert.deepEqual(plain(r.data.session),session('sess_owned','job_owned','co_owned123'));assert.ok(h.reads.some(q=>q.text.includes('session_id =')&&q.values.includes('sess_owned')));
});
for(const id of ['sess_foreign','sess_absent'])test('actual transcript endpoint refuses '+id+' before reading messages',async()=>{
 const h=await routeHarness(),r=await h.get(id);assert.equal(r.status,404);assert.equal(h.reads.some(q=>q.text.includes('FROM buzzy_chat_messages')),false);
});
test('actual transcript endpoint rejects signed-out access before SQL',async()=>{const h=await routeHarness(null),r=await h.get('sess_owned');assert.equal(r.status,401);assert.equal(h.reads.length,0);});

// Exercise the real owner-scoped GET and Talk's cold/history readers against
// the desktop's Postgres engine and actual schema, not a sorted fixture result.
test('recent transcript: real desktop Postgres restores the newest window', async (t) => {
 const { PGlite } = await import('@electric-sql/pglite');
 const pg = new PGlite();
 t.after(() => pg.close());
 for (const migration of ['0016_buzzy_chat', '0017_buzzy_sessions', '0019_buzzy_jobs', '0020_buzzy_companies']) {
  await pg.exec(fs.readFileSync(resolve(ROOT, 'migrations', migration + '.sql'), 'utf8'));
 }
 await pg.exec(`
  INSERT INTO buzzy_sessions (id, user_id, job_id, company_id) VALUES
    ('sess_active','owner','job_active','co_owned123'),
    ('sess_empty','owner','job_active','co_owned123'),
    ('sess_other','owner','job_active','co_owned123'),
    ('sess_ties','owner','job_ties','co_owned123'),
    ('sess_foreign','other','job_active','co_owned123');
  INSERT INTO buzzy_chat_messages (user_id, job_id, session_id, role, content, created_at)
    SELECT 'owner','job_active','sess_active',
      CASE WHEN n % 2 = 0 THEN 'assistant' ELSE 'user' END,
      'message ' || n, '2026-11-01Z'::timestamptz + n * interval '1 minute'
    FROM generate_series(1, 54) n ORDER BY n DESC;
  INSERT INTO buzzy_chat_messages (user_id, job_id, session_id, role, content, created_at)
    SELECT 'owner','legacy_job',NULL,'assistant',
      'legacy ' || n, '2026-11-01Z'::timestamptz + n * interval '1 minute'
    FROM generate_series(1, 53) n ORDER BY n DESC;
  INSERT INTO buzzy_chat_messages (user_id, job_id, session_id, role, content, created_at)
    SELECT 'owner','job_ties','sess_ties','assistant', 'tied ' || n, '2026-11-01Z'::timestamptz
    FROM generate_series(1, 55) n ORDER BY n;
  INSERT INTO buzzy_chat_messages (user_id, job_id, session_id, role, content, created_at) VALUES
    ('owner','job_active','sess_other','assistant','other session only','2026-11-02Z'),
    ('other','job_active','sess_active','assistant','another owner only','2026-11-02Z'),
    ('other','legacy_job',NULL,'assistant','another owner legacy only','2026-11-02Z');
 `);
 const count = async () => (await pg.query('SELECT count(*) AS n FROM buzzy_chat_messages')).rows[0].n;
 const before = await count();
 const route = await routeHarness('owner', async (query, params) => {
  assert.match(query, /^\s*SELECT\b/i, 'restoring never writes or re-sends');
  return (await pg.query(query, params)).rows;
 });
 const expected = (first, label) => Array.from({ length: 50 }, (_, i) => label + (first + i));
 const values = messages => Array.from(messages, m => m.content);

 await t.test('cold Talk startup shows the latest finished reply in conversational order', async () => {
  const u = ui(route.fetch, { stored: 'sess_active', company: 'co_owned123' });
  await u.ctx.restoreTranscript();
  assert.deepEqual(u.calls, [{ url: '/api/buzzy/transcript?sessionId=sess_active', body: null }]);
  assert.equal(u.state().sessionVerified, true);
  assert.deepEqual(values(u.state().messages), expected(5, 'message '));
  assert.equal(u.state().messages.at(-1).role, 'assistant');
 });
 await t.test('History opens that same window and ignores a simultaneous legacy job filter', async () => {
  const u = ui(route.fetch, { company: 'co_owned123' });
  await u.ctx.openSession(session('sess_active'));
  assert.deepEqual(values(u.state().messages), expected(5, 'message '));
  const r = await route.request('/api/buzzy/transcript?sessionId=sess_active&jobId=legacy_job');
  assert.equal(r.status, 200);
  assert.deepEqual(values(r.data.messages), expected(5, 'message '));
 });
 await t.test('jobs opened without a session restore the latest owned legacy messages', async () => {
  const u = ui(route.fetch, { search: '?job=legacy_job' });
  await u.ctx.restoreTranscript();
  assert.deepEqual(u.calls, [{ url: '/api/buzzy/transcript?jobId=legacy_job', body: null }]);
  assert.deepEqual(values(u.state().messages), expected(4, 'legacy '));
 });
 await t.test('identical timestamps select and display the correct 50 by insertion order', async () => {
  const r = await route.get('sess_ties');
  assert.equal(r.status, 200);
  assert.deepEqual(values(r.data.messages), expected(6, 'tied '));
 });
 await t.test('short, empty and unauthorized sessions keep their exact existing scope', async () => {
  const short = await route.get('sess_other'), empty = await route.get('sess_empty');
  assert.deepEqual(values(short.data.messages), ['other session only']);
  assert.deepEqual(values(empty.data.messages), []);
  const readStart = route.reads.length, unauthorized = await route.get('sess_foreign');
  assert.equal(unauthorized.status, 404);
  assert.equal(route.reads.slice(readStart).some(q => q.text.includes('FROM buzzy_chat_messages')), false);
  assert.equal(await count(), before, 'no transcript mutations');
 });
});

for(const status of [401,500])test('failed New chat '+status+' retains transcript and reload pointer',async()=>{
 const u=ui(async()=>response({error:'failed'},status));u.set({messages:[{role:'user',content:'keep current'}],jobId:old.jobId});const before=plain(u.state());await u.ctx.startNewChat();assert.deepEqual(plain(u.state()),before);assert.equal(u.storage.get('bz_session_id'),old.id);
});
test('late restore cannot overwrite an explicitly selected history session',async()=>{
 const gate=deferred(),u=ui(url=>url.includes('sess_selected')?Promise.resolve(response(transcript(session('sess_selected')))):gate.promise);
 const restoring=u.ctx.restoreTranscript();await u.ctx.openSession(session('sess_selected'));gate.resolve(response(transcript(old)));await restoring;assert.equal(u.state().sessionId,'sess_selected');assert.deepEqual(plain(u.state().messages),transcript(session('sess_selected')).messages);
});
test('late ensure cannot overwrite a newer history selection',async()=>{
 const gate=deferred(),u=ui((_url,init)=>init.method==='POST'?gate.promise:Promise.resolve(response(transcript(session('sess_selected')))),{stored:null});
 const ensuring=u.ctx.ensureChatSession();await u.ctx.openSession(session('sess_selected'));gate.resolve(response({session:session('sess_stale_ensure')}));await ensuring;assert.equal(u.state().sessionId,'sess_selected');assert.equal(u.storage.get('bz_session_id'),'sess_selected');
});
test('repeated same History click shares one request',async()=>{
 const gate=deferred(),u=ui(()=>gate.promise),s=session('sess_once');const a=u.ctx.openSession(s),b=u.ctx.openSession(s);assert.equal(u.calls.length,1);gate.resolve(response(transcript(s)));await Promise.all([a,b]);assert.equal(u.state().sessionId,s.id);
});
test('late JSON body of New chat cannot overwrite newer History selection',async()=>{
 const body=deferred(),entered=deferred(),u=ui((_url,init)=>init.method==='POST'?Promise.resolve({ok:true,status:200,json(){entered.resolve();return body.promise;}}):Promise.resolve(response(transcript(session('sess_history')))));
 const creating=u.ctx.startNewChat();await entered.promise;await u.ctx.openSession(session('sess_history'));body.resolve({session:session('sess_obsolete')});await creating;assert.equal(u.state().sessionId,'sess_history');assert.equal(u.storage.get('bz_session_id'),'sess_history');
});
test('late JSON body of History cannot overwrite newer New chat selection',async()=>{
 const body=deferred(),entered=deferred(),u=ui((_url,init)=>init.method==='POST'?Promise.resolve(response({session:session('sess_newest')})):Promise.resolve({ok:true,status:200,json(){entered.resolve();return body.promise;}}));
 const opening=u.ctx.openSession(session('sess_obsolete'));await entered.promise;await u.ctx.startNewChat();body.resolve(transcript(session('sess_obsolete')));await opening;assert.equal(u.state().sessionId,'sess_newest');
});
test('fresh job-scoped session restores only its own empty transcript, never prior job messages',async()=>{
 const fresh=session('sess_empty','job_current'),u=ui((url,init)=>init.method==='POST'?Promise.resolve(response({session:fresh})):Promise.resolve(response({session:fresh,messages:[],slots:{}})));u.set({jobId:'job_current',messages:[{role:'user',content:'old job text'}]});
 await u.ctx.startNewChat();await u.ctx.restoreTranscript();assert.equal(u.state().sessionId,fresh.id);assert.equal(u.state().jobId,'job_current');assert.ok(u.calls.filter(c=>c.url.startsWith('/api/buzzy/transcript')).every(c=>c.url.includes('sessionId=sess_empty')));assert.equal(u.state().messages.some(m=>m.content==='old job text'),false);
});
test('company switch during History JSON parsing keeps current session unchanged',async()=>{
 const body=deferred(),entered=deferred(),u=ui(()=>Promise.resolve({ok:true,status:200,json(){entered.resolve();return body.promise;}}),{company:'co_first'}),before=plain(u.state());
 const opening=u.ctx.openSession(session('sess_history',null,'co_first'));await entered.promise;u.company('co_second');body.resolve(transcript(session('sess_history',null,'co_first')));await opening;assert.deepEqual(plain(u.state()),before);
});
test('invalid fresh response retains existing session rather than accepting mismatched job',async()=>{
 const u=ui(async()=>response({session:session('sess_wrong','job_wrong')}));u.set({jobId:'job_current',messages:[{role:'user',content:'keep'}]});const before=plain(u.state());await u.ctx.startNewChat();assert.deepEqual(plain(u.state()),before);assert.equal(u.storage.get('bz_session_id'),old.id);
});
test('actual UI to Nitro ordinary ensure resumes owner company thread without INSERT',async()=>{
 const h=await routeHarness(),u=ui(h.fetch,{stored:null,company:'co_owned123'});
 const id=await u.ctx.ensureChatSession();assert.equal(id,'sess_owned');assert.equal(u.state().sessionId,'sess_owned');assert.notEqual(u.calls[0].body.fresh,true);
 assert.ok(h.reads.some(q=>q.text.includes("interval '12 hours'")));assert.equal(h.reads.some(q=>q.text.includes('INSERT INTO buzzy_sessions')),false);
});
test('actual UI to Nitro New chat fresh inserts requested job/company instead of resuming',async()=>{
 const h=await routeHarness(),u=ui(h.fetch,{company:'co_owned123',stored:'sess_owned'});u.set({jobId:'job_requested',sessionId:'sess_owned'});
 await u.ctx.startNewChat();assert.equal(u.calls[0].body.fresh,true);assert.notEqual(u.state().sessionId,'sess_owned');assert.equal(u.state().jobId,'job_requested');assert.equal(u.state().boundCompanyId,'co_owned123');assert.equal(u.storage.get('bz_session_id'),u.state().sessionId);
 const inserts=h.reads.filter(q=>q.text.includes('INSERT INTO buzzy_sessions'));assert.equal(inserts.length,1);assert.deepEqual(inserts[0].values.slice(1),['owner','job_requested','New session','co_owned123']);assert.equal(h.reads.some(q=>q.text.includes("interval '12 hours'")),false);
});
test('actual fresh POST rejects non-owned company without INSERT',async()=>{
 const h=await routeHarness(),r=await h.request('/api/buzzy/sessions',{method:'POST',body:JSON.stringify({fresh:true,companyId:'co_foreign123'})});assert.equal(r.status,400);assert.equal(h.reads.some(q=>q.text.includes('INSERT INTO buzzy_sessions')),false);
});
test('actual POST signed out rejects before SQL and preserves UI selection',async()=>{
 const h=await routeHarness(null),u=ui(h.fetch),before=plain(u.state());await u.ctx.startNewChat();assert.deepEqual(plain(u.state()),before);assert.equal(h.reads.length,0);assert.equal(u.storage.get('bz_session_id'),old.id);
});
test('explicit requested job never resumes a different job in same company',async()=>{
 const h=await routeHarness(),u=ui(h.fetch,{stored:null,company:'co_owned123'});u.set({jobId:'job_requested'});
 const id=await u.ctx.ensureChatSession();assert.equal(u.calls[0].body.jobId,'job_requested');assert.ok(id);assert.notEqual(id,'sess_owned');assert.equal(u.state().jobId,'job_requested');assert.equal(h.sessions.get(id).job_id,'job_requested');
});
test('explicit exact job and company resumes its own session without INSERT',async()=>{
 const h=await routeHarness(),u=ui(h.fetch,{stored:null,company:'co_owned123'});u.set({jobId:'job_owned'});
 assert.equal(await u.ctx.ensureChatSession(),'sess_owned');assert.equal(u.calls[0].body.jobId,'job_owned');assert.equal(h.reads.some(q=>q.text.includes('INSERT INTO buzzy_sessions')),false);
 assert.ok(h.reads.some(q=>q.text.includes("interval '12 hours'")&&q.text.includes('job_id =')));
});
for(const jobId of ['job_missing','job_foreign'])test('POST rejects missing or foreign job '+jobId+' before resume or insert',async()=>{
 const h=await routeHarness(),r=await h.request('/api/buzzy/sessions',{method:'POST',body:JSON.stringify({jobId,companyId:'co_owned123'})});assert.ok([400,404].includes(r.status));assert.equal(h.reads.some(q=>q.text.includes('INSERT INTO buzzy_sessions')||q.text.includes("interval '12 hours'")),false);
});
test('ensure refuses wrong-job response without replacing explicit job context',async()=>{
 const u=ui(async()=>response({session:session('sess_wrong','job_other')}),{stored:null});u.set({jobId:'job_requested'});const before=plain(u.state());assert.equal(await u.ctx.ensureChatSession(),null);assert.deepEqual(plain(u.state()),before);assert.equal(u.storage.get('bz_session_id'),null);
});
test('actual activeCompanyId falls back to owner-resolved bound company without company widget',async()=>{
 const s=session('sess_bound','job_bound','co_bound123'),u=ui(async()=>response(transcript(s)));delete u.ctx.window.BZCompanies;delete u.ctx.BZCompanies;vm.runInContext(fn('activeCompanyId'),u.ctx);
 await u.ctx.openSession(s);assert.equal(u.ctx.activeCompanyId(),'co_bound123');assert.equal(u.state().jobId,'job_bound');assert.equal(u.storage.get('bz_session_id'),s.id);
});
for(const failure of ['company-mismatch','not-found'])test('unverified restored pointer blocks ensure after '+failure+' but History can recover',async()=>{
 const gate=deferred(),entered=deferred(),selected=session('sess_recovered',null,'co_b');
 const u=ui(url=>url.includes('sess_recovered')?Promise.resolve(response(transcript(selected))):(entered.resolve(),gate.promise),{stored:'sess_old',company:'co_b'});
 const restoring=u.ctx.restoreTranscript();await entered.promise;
 assert.equal(await u.ctx.ensureChatSession(),null,'pending metadata must not authorize Send');
 gate.resolve(failure==='not-found'?response({error:'missing'},404):response(transcript(session('sess_old',null,'co_a'))));await restoring;
 assert.equal(u.state().sessionId,'sess_old');assert.equal(u.storage.get('bz_session_id'),'sess_old');assert.equal(await u.ctx.ensureChatSession(),null,'failed metadata must not authorize Send');
 assert.equal(u.calls.filter(c=>c.body).length,0);
 await u.ctx.openSession(selected);assert.equal(await u.ctx.ensureChatSession(),selected.id);assert.equal(u.storage.get('bz_session_id'),selected.id);
});
test('owned legacy null-company job accepts owned active company without rewriting job',async()=>{
 const h=await routeHarness(),r=await h.request('/api/buzzy/sessions',{method:'POST',body:JSON.stringify({fresh:true,jobId:'job_legacy',companyId:'co_owned123'})});
 assert.equal(r.status,201);assert.equal(r.data.session.jobId,'job_legacy');assert.equal(r.data.session.companyId,'co_owned123');assert.equal(h.reads.some(q=>/UPDATE\s+buzzy_jobs/i.test(q.text)),false);
});
test('legacy null-company compatibility still rejects foreign company and missing job',async()=>{
 for(const body of [{fresh:true,jobId:'job_legacy',companyId:'co_foreign123'},{fresh:true,jobId:'job_missing',companyId:'co_owned123'}]){
  const h=await routeHarness(),r=await h.request('/api/buzzy/sessions',{method:'POST',body:JSON.stringify(body)});assert.ok([400,404].includes(r.status));assert.equal(h.reads.some(q=>q.text.includes('INSERT INTO buzzy_sessions')),false);
 }
});

// Exercise the actual Talk work-search and recent-list bindings with reorderable
// GETs, a deterministic debounce clock and replaceable shell panels. No live IO.
function searchFixture() {
 const start=html.indexOf('    var rwSearchQuery ='),end=html.indexOf('    function ensureChatSession',start);
 assert.ok(start>=0&&end>start);
 const calls=[],timers=new Map(),doc={activeElement:null},other={};
 let tickId=0,company=null,wrapper=null,cache=null,panel=null;
 class Input{
  constructor(value=''){this.value=value;this.handlers={};this.selectionStart=this.selectionEnd=value.length;}
  addEventListener(name,cb){(this.handlers[name]??=[]).push(cb);}
  focus(){doc.activeElement=this;}
  setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b;}
  emit(name,e={}){for(const cb of this.handlers[name]||[])cb({type:name,preventDefault(){},...e});}
 }
 class Panel{
  constructor(){this.nodes={};this.isConnected=true;}
  set innerHTML(v){
   this.raw=v;this.nodes={};
   if(/id="rwSearch"/.test(v))this.nodes['#rwSearch']=new Input((v.match(/id="rwSearch"[^>]*?value="([^"]*)"/)||[])[1]||'');
   if(/id="rwSearchStatus"/.test(v))this.nodes['#rwSearchStatus']={textContent:'Searching…'};
   if(/id="rwSearchResults"/.test(v))this.nodes['#rwSearchResults']={innerHTML:'',querySelectorAll:()=>[]};
  }
  querySelector(k){return this.nodes[k]??null;}
  querySelectorAll(){return [];}
 }
 panel=new Panel();
 doc.getElementById=(id)=>id==='recentBelow'?panel:id==='bzPage'?wrapper:id==='bzPageCache'?cache:null;
 const window={location:{pathname:'/buzzy/talk',href:'/buzzy/talk'},BeeZillaShell:{navigationEpoch:3}};
 const ctx=vm.createContext({document:doc,window,activeCompanyId:()=>company,SESSIONS_BASE:'/api/buzzy/sessions',
  esc:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),timeAgo:()=>'',rowSub:()=>'',rwShowAll:false,
  setTimeout:(cb)=>{const id=++tickId;timers.set(id,cb);return id;},clearTimeout:id=>timers.delete(id),
  fetch:(url,opts)=>{assert.equal(opts.credentials,'same-origin');assert.equal(opts.method??'GET','GET');
   assert.ok(/^\/api\/buzzy\/(search\?q=|jobs(?:\?|$)|sessions(?:\?|$))/.test(url));
   let resolve,reject;const p=new Promise((a,b)=>{resolve=a;reject=b;});
   const c={url,resolve,reject,finish:(data,status=200)=>resolve({ok:status===200,status,json:async()=>data})};calls.push(c);return p;},
 });
 vm.runInContext(html.slice(start,end),ctx);
 const input=()=>panel.querySelector('#rwSearch'),status=()=>panel.querySelector('#rwSearchStatus')?.textContent??'',results=()=>panel.querySelector('#rwSearchResults')?.innerHTML??'';
 const settle=()=>new Promise(r=>setImmediate(r));
 function draw(q){ctx.rwSearchQuery=q;ctx.renderWorkSearch(q);}
 function type(s,props){input().value=s;input().emit('input',props);}
 function clock(){const batch=[...timers];timers.clear();for(const [,f] of batch)f();}
 return {calls,input,status,results,draw,type,clock,settle,doc,other,window,
  recent:()=>{ctx.rwSearchQuery='';ctx.showRecentWork();},panel:()=>panel,company:v=>company=v,
  remount:()=>{panel.isConnected=false;panel=new Panel();wrapper={querySelector:k=>k==='#recentBelow'?panel:null,contains:n=>n===panel};cache={};}
 };
}
const searchJobs=title=>({ok:true,jobs:[{id:'job',title,companyName:'Example'}],sessions:[]});
for(const phase of ['headers','body','error','401']){
 test('Talk work search: late '+phase+' from an older query cannot paint or redirect a newer result',async()=>{
  const h=searchFixture();h.draw('old');
  let body;if(phase==='body'){body=deferred();h.calls[0].resolve({ok:true,status:200,json:()=>body.promise});await h.settle();}
  h.draw('new');h.calls[1].finish(searchJobs('New result'));await h.settle();
  if(phase==='body')body.resolve(searchJobs('Old result'));
  else if(phase==='error')h.calls[0].reject(Error('offline'));
  else h.calls[0].finish(searchJobs('Old result'),phase==='401'?401:200);
  await h.settle();assert.match(h.status(),/for "new"/);assert.match(h.results(),/New result/);assert.doesNotMatch(h.results(),/Old result/);
  assert.equal(h.window.location.href,'/buzzy/talk');
 });
}
test('Talk work search: an active 401 still takes the signed-out user to landing',async()=>{
 const h=searchFixture();h.draw('work');h.calls[0].finish({},401);await h.settle();assert.equal(h.window.location.href,'/buzzy/landing');
});
test('Talk work search: Escape cancels a pending debounce as well as clearing the search',async()=>{
 const h=searchFixture();h.draw('old');h.type('stale');h.input().emit('keydown',{key:'Escape'});
 h.clock();await h.settle();assert.deepEqual(h.calls.map(c=>c.url),['/api/buzzy/search?q=old','/api/buzzy/jobs','/api/buzzy/sessions']);
 h.calls[0].finish({},401);h.calls[1].finish({jobs:[]});h.calls[2].finish({sessions:[]});await h.settle();
 assert.equal(h.window.location.href,'/buzzy/talk');assert.equal(h.input().value,'');assert.match(h.panel().raw,/Recent work/);
});
test('Talk work search: a typed newer query invalidates the old result immediately, even during debounce',async()=>{
 const h=searchFixture();h.draw('old');h.type('later');h.calls[0].finish({},401);await h.settle();
 assert.equal(h.window.location.href,'/buzzy/talk');assert.deepEqual(h.calls.map(c=>c.url),['/api/buzzy/search?q=old']);
 h.clock();h.calls[1].finish(searchJobs('latest'));await h.settle();assert.match(h.results(),/latest/);
});
test('Talk work search: deleting to one character removes previous results and never sends a one-character query',async()=>{
 const h=searchFixture();h.draw('wide');h.calls[0].finish(searchJobs('old job'));await h.settle();assert.match(h.results(),/old job/);
 h.type('w');h.clock();await h.settle();assert.doesNotMatch(h.results(),/old job/);assert.match(h.status(),/two|2/i);assert.equal(h.calls.length,1);
});
test('Talk work search: IME input and Escape do not query or throw away an unfinished candidate',async()=>{
 const h=searchFixture();h.draw('old');const field=h.input();field.emit('compositionstart');h.type('とうきょう',{isComposing:true});
 field.emit('keydown',{key:'Escape',isComposing:true,keyCode:27});h.clock();await h.settle();assert.equal(h.calls.length,1);assert.equal(field.value,'とうきょう');
 field.value='東京';field.emit('compositionend');h.type('東京');h.clock();await h.settle();
 assert.deepEqual(h.calls.map(c=>c.url),['/api/buzzy/search?q=old','/api/buzzy/search?q='+encodeURIComponent('東京')]);
});
test('Talk work search: a result repaint does not steal focus from the chat composer or reset the search cursor',async()=>{
 const h=searchFixture();h.draw('old');const old=h.input();old.focus();h.type('abcd');old.setSelectionRange(2,2);h.clock();
 assert.equal(h.input(),old);assert.equal(h.input().selectionStart,2);
 h.type('abcde');h.doc.activeElement=h.other;h.clock();assert.equal(h.doc.activeElement,h.other);
});
for(const replacement of ['company','route','shell navigation','panel']){
 test('Talk work search: old '+replacement+' cannot redirect or issue a queued search after departure',async()=>{
  const h=searchFixture();h.draw('old');h.type('queued');
  if(replacement==='company')h.company('other');else if(replacement==='route')h.window.location.pathname='/buzzy/library';
  else if(replacement==='shell navigation')h.window.BeeZillaShell.navigationEpoch++;
  else h.remount();
  h.clock();h.calls[0].finish({},401);await h.settle();
  assert.equal(h.calls.length,1);assert.equal(h.window.location.href,'/buzzy/talk');
 });
}
test('Talk work search: slow recent-work jobs and sessions cannot overwrite an active search',async()=>{
 const h=searchFixture();h.recent();h.draw('new');h.calls[2].finish(searchJobs('Search item'));await h.settle();
 h.calls[0].finish({jobs:[]});h.calls[1].finish({sessions:[]});await h.settle();assert.match(h.status(),/for "new"/);assert.match(h.results(),/Search item/);
});
test('Talk work search: current query errors remain actionable and a retry can show results',async()=>{
 const h=searchFixture();h.draw('draft');h.calls[0].reject(Error('offline'));await h.settle();
 assert.match(h.status(),/couldn.t search/i);h.draw('draft');h.calls[1].finish(searchJobs('Recovered'));await h.settle();
 assert.match(h.results(),/Recovered/);assert.equal(h.window.location.href,'/buzzy/talk');
});
test('Talk work search: switching out of Recent keeps the draft and selection without focusing a different field',async()=>{
 const h=searchFixture();h.recent();h.calls[0].finish({jobs:[]});h.calls[1].finish({sessions:[]});await h.settle();
 const field=h.input();field.focus();h.type('  ship work  ');field.setSelectionRange(3,5);h.clock();
 assert.notEqual(h.input(),field);assert.equal(h.input().value,'  ship work  ');assert.equal(h.doc.activeElement,h.input());
 assert.equal(h.input().selectionStart,3);assert.equal(h.input().selectionEnd,5);
 assert.equal(h.calls.at(-1).url,'/api/buzzy/search?q=ship%20work');
});
test('Talk work search: callbacks from a retired field cannot cancel or replace a newly mounted query',async()=>{
 const h=searchFixture();h.draw('old');const retired=h.input();h.remount();h.draw('new');
 retired.value='unexpected';retired.emit('compositionstart');retired.emit('compositionend');retired.emit('input');retired.emit('keydown',{key:'Escape'});
 h.clock();h.calls[1].finish(searchJobs('New view'));await h.settle();
 assert.deepEqual(h.calls.map(c=>c.url),['/api/buzzy/search?q=old','/api/buzzy/search?q=new']);assert.match(h.results(),/New view/);
});

test('Talk History identifies equal titles from creation metadata without reading chat content', () => {
 const ctx = vm.createContext({});
 const source = ['sessionHistoryTitle','labelSessionHistoryCards'].map(fn).join('\n');
 assert.ok(source.trim(), 'exercise the shipped History disambiguation');
 vm.runInContext(source,ctx);
 const make = (title,createdAt) => {
  const metadata = { hidden:true, textContent:'' }, remove = { setAttribute(name,value){ this[name]=value; } };
  return {session:{ title,createdAt,preview:'private fixture text' },card:{querySelector:()=>metadata},remove,metadata};
 };
 const a=make('Repeated','2026-12-01T01:23:45Z'), b=make('Repeated','2026-12-01T01:23:45Z'), c=make('Unique',null);
 ctx.labelSessionHistoryCards([a,b,c]);
 assert.match(a.identity,/^Chat 1 of 2 with this title · Started /);
 assert.match(b.identity,/^Chat 2 of 2 with this title · Started /);
 assert.equal(b.metadata.textContent,b.identity);
 assert.equal(b.metadata.hidden,false);
 assert.equal(b.remove['aria-label'],'Delete conversation: Repeated, '+b.identity);
 assert.equal(c.metadata.hidden,true);
 assert.equal(c.remove['aria-label'],'Delete conversation: Unique');
 assert.doesNotMatch(a.identity+b.identity,/private fixture text/);
 b.session.title='Renamed';
 ctx.labelSessionHistoryCards([a,b,c]);
 assert.equal(a.identity,'');
 assert.equal(b.metadata.hidden,true);
 assert.equal(b.metadata.textContent,'');
 assert.equal(b.remove['aria-label'],'Delete conversation: Renamed');
});
test('Talk History same-title labels survive rename and recency changes', () => {
 const ctx=vm.createContext({});
 vm.runInContext(['sessionHistoryTitle','labelSessionHistoryCards'].map(fn).join('\n'),ctx);
 const entry=(id,createdAt)=>({session:{id,title:'Repeat',createdAt},card:{querySelector:()=>({})},remove:{setAttribute(){}}});
 const a=entry('sess_alpha','2026-12-01T01:23:45.200Z');
 const z=entry('sess_zulu','2026-12-01T01:23:45.200Z');
 const latest=entry('sess_recent','2026-12-01T01:23:45.600Z');
 const missing=entry('sess_invalid','not available');
 const rows=[z,missing,a,latest];
 ctx.labelSessionHistoryCards(rows);
 assert.deepEqual(rows,[z,missing,a,latest], 'leave the API list order unchanged');
 assert.match(latest.identity,/^Chat 1 of 4 with this title · Started /);
 assert.match(a.identity,/^Chat 2 of 4 with this title · Started /);
 assert.match(z.identity,/^Chat 3 of 4 with this title · Started /);
 assert.equal(missing.identity,'Chat 4 of 4 with this title');
 const original=rows.map(r=>r.identity);
 a.session.title='Temporary rename';
 ctx.labelSessionHistoryCards(rows);
 assert.equal(a.identity,'');
 a.session.title='Repeat';
 ctx.labelSessionHistoryCards([a,latest,z,missing]);
 assert.deepEqual(rows.map(r=>r.identity),original);
 assert.doesNotMatch(original.join(' '),/sess_/);
});

test('Talk passes the selected History row identity into confirmation before sending any request', async () => {
 const label='Chat 2 of 2 with this title · Started Dec 1, 2026, 1:23:45 AM'; let confirmation;
 const u=ui(()=>{ throw Error('must not send'); },{confirm(title,identity){confirmation=[title,identity];return false;}});
 await u.ctx.deleteSession({...old,title:'Repeated'},undefined,label);
 assert.deepEqual(confirmation,['Repeated',label]);
 assert.equal(u.calls.length,0);
});

test('Talk History deletion asks first, and Cancel changes nothing', async () => {
  let question;
  const u = ui(() => { throw Error('must not send'); }, { confirm(q) { question = q; return false; } });
  await u.ctx.deleteSession({ ...old, title: 'Keep Me' });
  assert.match(question, /Keep Me/);
  assert.match(html, /Projects, saved files, and remembered details will stay/);
  assert.equal(u.state().sessionId, old.id);
  assert.equal(u.calls.length, 0);
});

test('Talk protects an unsent draft and an active turn before deletion', async () => {
  const u = ui(() => { throw Error('must not send'); }, { confirm() { throw Error('must not prompt'); } });
  u.ctx.document.getElementById('chatInput').value = 'my current draft';
  await u.ctx.deleteSession(old);
  assert.equal(u.ctx.document.getElementById('chatInput').value, 'my current draft');
  u.ctx.document.getElementById('chatInput').value = '';
  u.ctx.chatNavigation.turn = {};
  await u.ctx.deleteSession(old);
  assert.equal(u.calls.length, 0);
  assert.match(u.ctx.document.getElementById('sessionsNotice').textContent, /Finish any reply/);
});

test('Talk clears its active pointer only after the exact DELETE receipt and ignores a duplicate', async () => {
  const held = deferred();
  const u = ui(async (_url, init) => {
    assert.equal(init.method, 'DELETE');
    return held.promise;
  });
  const first = u.ctx.deleteSession(old);
  await Promise.resolve();
  await u.ctx.deleteSession(old);
  assert.equal(u.calls.length, 1);
  assert.equal(u.storage.get('bz_session_id'), old.id);
  held.resolve(response({ ok: true, deletedSessionId: old.id }));
  await first;
  assert.equal(u.state().sessionId, null);
  assert.equal(u.state().sessionVerified, false);
  assert.equal(u.storage.has('bz_session_id'), false);
  assert.match(u.ctx.document.getElementById('sessionsNotice').textContent, /deleted/);
});

test('Deleting the active Talk session does not erase another tab’s stored selection', async () => {
  const held = deferred();
  const u = ui(async () => held.promise);
  const request = u.ctx.deleteSession(old);
  await Promise.resolve();
  u.storage.set('bz_session_id', 'sess_other_tab');
  held.resolve(response({ ok: true, deletedSessionId: old.id }));
  await request;
  assert.equal(u.state().sessionId, null);
  assert.equal(u.storage.get('bz_session_id'), 'sess_other_tab');
});

test('Talk retains selected conversation and draft on inconclusive deletion', async () => {
  const other = session('sess_other');
  const u = ui(async () => response({ ok: true, deletedSessionId: 'unexpected_receipt' }));
  u.ctx.document.getElementById('chatInput').value = 'keep this';
  await u.ctx.deleteSession(other);
  assert.equal(u.storage.get('bz_session_id'), old.id);
  assert.equal(u.ctx.document.getElementById('chatInput').value, 'keep this');
  assert.match(u.ctx.document.getElementById('sessionsNotice').textContent, /verify deletion/);
});

test('History cannot open a session while its deletion is pending', async () => {
  const held = deferred(), other = session('sess_other');
  const u = ui(async (_url, init) => init.method === 'DELETE' ? held.promise : response(transcript(other)));
  const removing = u.ctx.deleteSession(other);
  await Promise.resolve();
  assert.equal(await u.ctx.openSession(other), null);
  assert.equal(u.calls.length, 1);
  held.resolve(response({ ok: true, deletedSessionId: other.id }));
  await removing;
  assert.equal(u.state().sessionId, old.id);
});

test('Owned Talk DELETE works through the route and real desktop schema without touching retained work', async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  t.after(() => pg.close());
  const migrations = ['0016_buzzy_chat','0017_buzzy_sessions','0019_buzzy_jobs','0020_buzzy_companies','0048_buzzy_assets','0052_buzzy_project_deliverables'];
  for (const name of migrations) await pg.exec(fs.readFileSync(resolve(ROOT,'migrations',name+'.sql'),'utf8'));
  await pg.exec(`
    INSERT INTO buzzy_jobs (id,user_id,title) VALUES ('job_one','owner','Retain this project');
    INSERT INTO buzzy_sessions (id,user_id,job_id) VALUES ('sess_delete','owner','job_one'),('sess_keep','owner','job_one'),('sess_foreign','other','job_one');
    INSERT INTO buzzy_chat_messages (user_id,job_id,session_id,role,content) VALUES
      ('owner','job_one','sess_delete','user','Delete this'),
      ('owner','job_one','sess_keep','user','Same project other conversation'),
      ('other','job_one','sess_foreign','user','Foreign account'),
      ('other','job_one','sess_delete','user','Legacy wrong owner'),
      ('owner','job_one',NULL,'user','Retain legacy null-session message');
    INSERT INTO buzzy_turn_log (user_id,session_id,job_id) VALUES ('owner','sess_delete','job_one'),('owner','sess_keep','job_one'),('other','sess_foreign','job_one'),('other','sess_delete','job_one');
    INSERT INTO buzzy_user_memory (user_id,job_id,key,value) VALUES ('owner','job_one','fact','Retain this memory');
    INSERT INTO buzzy_assets (user_id,sha256,filename,rel_path,bytes,body,job_id,session_id)
      VALUES ('owner','fixture-hash','keep.txt','keep.txt',1,'X'::bytea,'job_one','sess_delete');
  `);
  await pg.exec(fs.readFileSync(resolve(ROOT,'migrations','0058_buzzy_talk_history_delete.sql'),'utf8'));
  const query = async (sql, params) => (await pg.query(sql, params)).rows;
  const api = await routeHarness('owner', query);
  const anonymous = await routeHarness(null, async () => { throw Error('must not query'); });
  const target = '/api/buzzy/sessions/sess_delete';
  assert.equal((await anonymous.request(target,{ method:'DELETE' })).status,401);
  assert.equal((await api.request(target,{ method:'DELETE', headers:{ 'sec-fetch-site':'cross-site' } })).status,403);
  assert.equal((await api.request('/api/buzzy/sessions/sess_foreign',{ method:'DELETE' })).status,404);
  assert.equal((await api.get('sess_delete')).status,200);
  const memoryBefore = await api.request('/api/buzzy/memory');
  assert.equal(memoryBefore.status,200);
  assert.ok(memoryBefore.data.messages.some(m => m.content==='Delete this'));
  const deleted = await api.request(target,{ method:'DELETE', headers:{ 'sec-fetch-site':'same-origin' } });
  assert.equal(deleted.status,200);
  assert.deepEqual(plain(deleted.data),{ ok:true, deletedSessionId:'sess_delete' });
  assert.equal((await api.get('sess_delete')).status,404);
  assert.equal((await api.request(target,{ method:'DELETE' })).status,404);
  assert.equal((await api.request(target+'/log')).status,404);
  assert.equal((await api.get('sess_keep')).status,200);
  const project = await api.request('/api/buzzy/projects/job_one');
  assert.equal(project.status, 200);
  assert.equal(project.data.project.title, 'Retain this project');
  assert.equal(project.data.session.id, 'sess_keep');
  assert.deepEqual(plain(project.data.messages.map(m => m.content)), ['Same project other conversation']);
  assert.deepEqual(plain(project.data.deliverables.map(d => d.name)), ['keep.txt']);
  assert.equal(project.data.turns.length, 1);
  const fallback = await api.request('/api/buzzy/transcript?jobId=job_one');
  assert.equal(fallback.status,200);
  assert.ok(!fallback.data.messages.some(m => m.content==='Delete this'));
  assert.ok(fallback.data.messages.some(m => m.content==='Same project other conversation'));
  const memoryAfter = await api.request('/api/buzzy/memory');
  assert.equal(memoryAfter.status,200);
  assert.ok(!memoryAfter.data.messages.some(m => m.content==='Delete this'));
  assert.ok(memoryAfter.data.messages.some(m => m.content==='Same project other conversation'));
  assert.ok(memoryAfter.data.facts.some(f => f.value==='Retain this memory'));
  assert.deepEqual((await query('SELECT content FROM buzzy_chat_messages ORDER BY id')).map(x=>x.content),
    ['Same project other conversation','Foreign account','Legacy wrong owner','Retain legacy null-session message']);
  assert.deepEqual((await query('SELECT session_id FROM buzzy_turn_log ORDER BY id')).map(x=>x.session_id),
    ['sess_keep','sess_foreign','sess_delete']);
  assert.equal((await query('SELECT title FROM buzzy_jobs'))[0].title,'Retain this project');
  assert.equal((await query('SELECT value FROM buzzy_user_memory'))[0].value,'Retain this memory');
  assert.equal((await query('SELECT filename FROM buzzy_assets'))[0].filename,'keep.txt');
  await assert.rejects(pg.exec("INSERT INTO buzzy_chat_messages (user_id,job_id,session_id,role,content) VALUES ('owner','job_one','sess_delete','assistant','stale write')"),{code:'23503'});
  await assert.rejects(pg.exec("INSERT INTO buzzy_turn_log (user_id,session_id,job_id) VALUES ('owner','sess_delete','job_one')"),{code:'23503'});
  await pg.exec("INSERT INTO buzzy_chat_messages (user_id,job_id,session_id,role,content) VALUES ('owner','job_one','sess_keep','assistant','allowed')");
});

test('Talk History never reopens a removed conversation from an older in-flight open', async () => {
  const held = deferred(), target = session('sess_remove', old.jobId);
  let refreshes = 0;
  const u = ui(async (_url, init) => init.method === 'DELETE'
    ? response({ok:true, deletedSessionId:target.id}) : held.promise);
  u.ctx.showRecentWork = () => { refreshes++; };
  const opening = u.ctx.openSession(target);
  await u.ctx.deleteSession(target);
  held.resolve(response(transcript(target)));
  assert.equal(await opening, null);
  assert.equal(u.state().sessionId, old.id);
  assert.equal(u.storage.get('bz_session_id'), old.id);
  assert.equal(refreshes, 1, 'also refresh Recent work, not just the open drawer');
});

for (const result of ['sibling', 'new', 'unavailable']) test('Talk preserves a newer pending choice after deleting the active chat: '+result, async () => {
  const drop = deferred(), select = deferred(), sibling = session('sess_next', old.jobId);
  const u = ui((_url, init) => init.method === 'DELETE' ? drop.promise : select.promise);
  u.set({sessionId:old.id, jobId:old.jobId, _signedOut:false});
  const deleting = u.ctx.deleteSession(old);
  await Promise.resolve();
  const selecting = result === 'new' ? u.ctx.startNewChat() : u.ctx.openSession(sibling);
  assert.equal(u.ctx.document.getElementById('chatInput').disabled, true, 'do not unlock the deleted conversation’s composer during navigation');
  drop.resolve(response({ok:true, deletedSessionId:old.id}));
  await new Promise(resolve=>setImmediate(resolve));
  if (result === 'unavailable') select.resolve(response({}, 404));
  else select.resolve(response(result === 'new' ? {session:sibling} : transcript(sibling)));
  await Promise.all([deleting, selecting]);
  assert.equal(u.state().sessionId, result === 'unavailable' ? null : sibling.id);
  assert.equal(u.storage.get('bz_session_id'), result === 'unavailable' ? undefined : sibling.id);
});
