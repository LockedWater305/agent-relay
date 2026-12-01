// The real Talk sender, Nitro route, inference-availability check and desktop
// database engine. Fake auth/event wiring only; all provider/network hooks throw.
// BZ_COLD_TALK_SOURCE selects an exact unpatched renderer for red/green proof.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const read = path => readFileSync(new URL(".." + "/" + path, import.meta.url), "utf8");
const talk = process.env.BZ_COLD_TALK_SOURCE || new URL("../public/buzzy/talk.html", import.meta.url);
const fixture = read("scripts/test-talk-voice-lifecycle.mjs");
const start = fixture.indexOf("function fn(name) {"), end = fixture.indexOf("\nfor (const sender of senders) {");
assert.ok(start >= 0 && end > start);
const plain = value => JSON.parse(JSON.stringify(value));

async function routeHarness(t, pg, managedExpired = false) {
  const requests = [], forbidden = [];
  const reject = name => () => { forbidden.push(name); throw Error("Unexpected effect: " + name); };
  const context = vm.createContext({
    URL, URLSearchParams, Headers, Request, Response, Uint8Array, TextDecoder, Buffer,
    console: { warn() {} }, process: { env: Object.freeze({ BZ_RUNTIME: "local",
      ...(managedExpired ? { BZ_MANAGED_EXPIRED: "1" } : {}) }) },
    fetch: reject("outbound fetch"),
  });
  const llm = new vm.SourceTextModule(stripTypeScriptTypes(read("src/lib/buzzy/llm.ts")), {context});
  await llm.link(() => { throw Error("Cold availability must not import an effect"); });
  await llm.evaluate();
  assert.equal(llm.namespace.localChatTransportIssue()?.code, managedExpired ? "managed_expired" : "no_inference_config");
  const dependencies = {
    h3: {
      defineEventHandler: f => f, getMethod: e => e.req.method, getHeader: (e,k) => e.req.headers.get(k),
      setResponseStatus: (e,v) => {e.status=v;}, setResponseHeader: (e,k,v) => {e.headers.set(k,v);},
    },
    "@/lib/auth/verify.server": { getSessionUserFromHeaders: async()=>({id:"local_fixture_owner"}) },
    "@/lib/db": { getSql: async()=>async(parts,...params)=>{
      const query=parts.reduce((s,p,i)=>s+(i?"$"+i:"")+p,"");
      assert.match(query,/^\s*SELECT\b/i,"no database writes from this provider-free workflow");
      return (await pg.query(query,params)).rows;
    } },
    "./llm": { localChatTransportIssue: llm.namespace.localChatTransportIssue },
  };
  const routeSource=stripTypeScriptTypes(read("src/lib/buzzy/chat.nitro.ts"));
  const route=new vm.SourceTextModule(routeSource,{context});
  await route.link(id=>{
    const fields=[...routeSource.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)].find(m=>m[2]===id);
    assert.ok(fields,id);
    const names=fields[1].split(",").map(n=>n.trim()).filter(Boolean);
    return new vm.SyntheticModule(names,function(){
      for(const n of names)this.setExport(n,dependencies[id]?.[n] ??
        (n==="STATEMENT_IDS"||n==="DEEPENING_IDS"?[]:reject(id+"."+n)));
    },{context});
  });
  await route.evaluate();
  t.after(()=>assert.deepEqual(forbidden,[],"no provider, inference, event, usage, auth, artifact, or outbound call"));
  return {
    requests,
    async fetch(url,init={}){
      if(url==="/chat")url="/api/buzzy/chat";
      const e={path:url,status:200,headers:new Headers(),req:new Request("http://talk-fixture.invalid"+url,init)};
      const record={url,body:init.body?JSON.parse(init.body):null};
      requests.push(record);
      const result=await route.namespace.default(e);
      record.status=e.status; record.result=plain(result);
      return Response.json(result,{status:e.status,headers:e.headers});
    },
  };
}

function composer(fetch, kind, lane) {
  const context=vm.createContext({source:readFileSync(talk,"utf8"),assert,runInNewContext:vm.runInNewContext,
    AbortController,AbortSignal,TextDecoder,btoa,console});
  vm.runInContext(fixture.slice(start,end),context);
  const h=context.speechHarness({realSend:true});
  h.c.fetch=fetch;
  h.c.ReadableStream=lane==="buffered"?undefined:ReadableStream;
  h.c.voice.mic=false;
  h.c.voice.replies=lane==="voice";
  h.c.chatState.jobId="job_"+kind; h.c.chatState.sessionId="sess_"+kind;
  h.c.chatState.jobContext=null; h.c.chatState.boundCompanyId=null;
  h.c.chatState.messages.push({role:"assistant",content:"Saved message already in the conversation."});
  return h;
}

test("cold Talk plain Send: exact restored owner scope and provider-free refusals",async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  for(const name of ["0016_buzzy_chat","0017_buzzy_sessions","0019_buzzy_jobs","0020_buzzy_companies","0030_buzzy_attempts"]){
    await pg.exec(read("migrations/"+name+".sql"));
  }
  await pg.exec(`
    INSERT INTO buzzy_jobs(id,user_id,title,status) VALUES
      ('job_ready','local_fixture_owner','Ready','In progress'),
      ('job_paused','local_fixture_owner','Paused','Paused'),
      ('job_cancelled','local_fixture_owner','Cancelled','Cancelled');
    INSERT INTO buzzy_sessions(id,user_id,job_id) VALUES
      ('sess_ready','local_fixture_owner','job_ready'),
      ('sess_paused','local_fixture_owner','job_paused'),
      ('sess_cancelled','local_fixture_owner','job_cancelled');
    INSERT INTO buzzy_chat_messages(user_id,job_id,session_id,role,content)
      SELECT user_id,job_id,id,'assistant','Saved message already in the conversation.' FROM buzzy_sessions;
  `);
  for(const expired of [false,true]) for(const kind of expired?["ready"]:["ready","paused","cancelled"]) {
    for(const lane of ["text","voice","buffered"]) await t.test(kind+" / "+(expired?"sign-in expired":"no provider")+" / "+lane,async st=>{
      const route=await routeHarness(st,pg,expired),h=composer(route.fetch,kind,lane);
      const draft="  Keep my unsent question.  ";
      h.node("chatInput").value=draft;
      await h.c.sendChatMessage();
      assert.equal(route.requests.length,1,"no replay, implicit confirmation or new session");
      const call=route.requests[0];
      assert.equal(call.body.execute,false,"ordinary Send remains ordinary");
      assert.equal(call.body.jobId,"job_"+kind);
      assert.equal(call.body.sessionId,"sess_"+kind);
      assert.equal(call.status,kind==="ready"?503:409);
      assert.equal(call.result.code,kind==="ready"?(expired?"managed_expired":"no_inference_config"):"job_"+kind);
      const r=await route.fetch("/api/buzzy/transcript?sessionId=sess_"+kind);
      assert.deepEqual((await r.json()).messages.map(x=>x.content),["Saved message already in the conversation."]);
      assert.equal(h.node("chatSend").disabled,false);
      const currentNotice=h.node("chatError").textContent;
      if(kind==="paused")assert.match(currentNotice,/paused.*resume/i);
      else if(kind==="cancelled")assert.match(currentNotice,/cancelled.*(?:different|new)/i);
      else assert.match(currentNotice,expired?/sign-in has expired/i:/no inference provider/i);
      assert.doesNotMatch(currentNotice,/couldn.t reach/i);
      assert.equal(h.node("chatInput").value,draft,"restore the same unsent draft");
      assert.equal(h.c.chatState.messages.length,1,"do not leave a false sent bubble");
    });
  }
});

for(const [kind,wire] of [
  ["wrong status",()=>Response.json({ok:false,code:"job_paused",notSent:true,error:"Fixture refusal"},{status:500})],
  ["wrong media type",()=>new Response('{"ok":false,"code":"job_paused","notSent":true,"error":"Fixture refusal"}',
    {status:409,headers:{"Content-Type":"text/plain"}})],
  ["unknown conflict",()=>Response.json({ok:false,code:"different_conflict",error:"Fixture refusal"},{status:409})],
  ["ordinary terminal JSON",()=>new Response('event: done\ndata: {"ok":false,"code":"job_paused","notSent":true,"error":"Fixture refusal"}\n\n',
    {headers:{"Content-Type":"text/event-stream"}})],
]) test("cold Talk plain Send: "+kind+" cannot look like a confirmed unsent project",async()=>{
  let requests=0;
  const h=composer(()=>{requests++;return Promise.resolve(wire());},"paused","text");
  h.node("chatInput").value="Outcome not confirmed";
  await h.c.sendChatMessage();
  assert.equal(requests,1);
  assert.equal(h.node("chatInput").value,"","an ambiguous delivery is not restored for a duplicate send");
  assert.equal(h.c.chatState.messages.some(x=>x.notSent),false);
  assert.doesNotMatch(h.node("chatError").textContent,/resume it before sending/i);
});

test("cold Talk plain Send: a stopped project cannot replace a newer local draft",async()=>{
  let deliver;
  const h=composer(()=>new Promise(resolve=>{deliver=resolve;}),"paused","text");
  h.node("chatInput").value="Original question";
  const send=h.c.sendChatMessage();
  for(let i=0;i<30&&!deliver;i++)await Promise.resolve();
  assert.ok(deliver,"entered the real sender's fetch");
  h.node("chatInput").value="Newer draft";
  h.c.chatNavigation.composerRevision=1;
  deliver(Response.json({ok:false,code:"job_paused",error:"Fixture refused"},{status:409}));
  await send;
  assert.equal(h.node("chatInput").value,"Newer draft");
  assert.equal(h.c.chatState.messages.at(-1).content,"Original question");
  assert.equal(h.c.chatState.messages.at(-1).notSent,true);
  assert.match(h.node("chatError").textContent,/paused.*resume/i);
});

function useRealHistoryScreen(h) {
  const shipped=readFileSync(talk,"utf8");
  const names=["bindTypedChatComposer","showChatScreen","resetDraftGate"];
  const extract=name=>{
    const m=shipped.match(new RegExp("^    function "+name+"\\([^]*?^    \\}","m"));
    assert.ok(m,name);
    return m[0];
  };
  const find=h.c.document.getElementById;
  h.c.document.getElementById=id=>id==="bzPage"||id==="bzPageCache"?null:find(id);
  Object.assign(h.c,{
    modelCatalog:["fixture"], setPhase(){},
    loadContext(){}, loadCompanyPaper(){}, checkAuthAndEnableInput(){},
    invalidateDraftApproval(){}, setDraftWarning(){}, draftBodyEl:()=>h.node("draftBody"), paintDraftGate(){},
    MutationObserver:class{observe(){}},
  });
  h.c.document.body={dataset:{}};
  vm.runInNewContext(names.map(extract).join("\n"),h.c);
  h.c.bindTypedChatComposer();
}


test("Talk History draft guard: verified ordinary scopes",async t=>{
  const pg=new PGlite();
  t.after(()=>pg.close());
  for(const name of ["0016_buzzy_chat","0017_buzzy_sessions","0019_buzzy_jobs","0020_buzzy_companies","0030_buzzy_attempts"]){
    await pg.exec(read("migrations/"+name+".sql"));
  }
  await pg.exec(`
    INSERT INTO buzzy_companies(id,user_id,name) VALUES('co_fixture1','local_fixture_owner','Demo company');
    INSERT INTO buzzy_jobs(id,user_id,title,status,company_id) VALUES
      ('job_initial','local_fixture_owner','Initial project','In progress','co_fixture1'),
      ('job_target','local_fixture_owner','Target project','In progress','co_fixture1'),
      ('job_outside','external_fixture','Other account','In progress',NULL);
    INSERT INTO buzzy_sessions(id,user_id,job_id,company_id) VALUES
      ('sess_initial','local_fixture_owner','job_initial','co_fixture1'),
      ('sess_target','local_fixture_owner','job_target','co_fixture1'),
      ('sess_shifted','local_fixture_owner','job_target','co_fixture1'),
      ('sess_outside','external_fixture','job_outside',NULL);
    INSERT INTO buzzy_chat_messages(user_id,job_id,session_id,role,content)
      SELECT user_id,job_id,id,'assistant','Transcript for '||id FROM buzzy_sessions;
  `);
  const draft="  Unsent draft for the original project.  ";
  const target={id:"sess_target",companyId:"co_fixture1",jobId:"job_target"};
  const prepare=(route,initial=draft)=>{
    const h=composer(route.fetch,"initial","text");
    h.c.chatState.boundCompanyId="co_fixture1";
    h.node("chatInput").value=initial;
    useRealHistoryScreen(h);
    return h;
  };
  await t.test("existing unsent text cancels a different History choice, keeping the exact draft and context",async st=>{
    const route=await routeHarness(st,pg),h=prepare(route);
    const before=plain(h.c.chatState.messages);
    assert.equal(await h.c.openSession(target),null);
    assert.equal(route.requests.length,0,"stay with the draft before beginning a different selection");
    assert.equal(h.c.chatState.sessionId,"sess_initial");
    assert.equal(h.c.chatState.jobId,"job_initial");
    assert.deepEqual(plain(h.c.chatState.messages),before);
    assert.equal(h.node("chatInput").value,draft);
    assert.match(h.node("chatError").textContent,/unsent draft.*this conversation/i);
    h.node("chatInput").value=""; // explicit editing, never a side effect of the guard
    assert.equal((await h.c.openSession(target)).id,target.id);
    assert.equal(h.node("chatInput").value,"");
    assert.equal(h.c.chatState.jobId,"job_target");
    assert.equal(route.requests.length,1);
    assert.equal(route.requests[0].body,null,"selection remains read-only and never sends");
  });
  await t.test("typing while History is pending cancels the verified switch",async st=>{
    const route=await routeHarness(st,pg),h=prepare(route,"");
    let deliver;
    h.c.fetch=async(...args)=>{
      const response=await route.fetch(...args);
      await new Promise(resolve=>{deliver=resolve;});
      return response;
    };
    const selecting=h.c.openSession(target);
    for(let i=0;i<40&&!deliver;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(typeof deliver,"function","the actual transcript response is waiting");
    h.node("chatInput").value=draft;
    deliver();
    assert.equal(await selecting,null);
    assert.equal(h.c.chatState.sessionId,"sess_initial");
    assert.equal(h.node("chatInput").value,draft);
    assert.equal(h.node("chatSend").disabled,false);
    assert.match(h.node("chatError").textContent,/unsent draft/i);
    assert.equal(route.requests.length,1);
    assert.equal(route.requests[0].body,null);
  });

  await t.test("a guarded second choice retires the earlier pending read",async st=>{
    const route=await routeHarness(st,pg),h=prepare(route,"");
    let deliver,calls=0;
    h.c.fetch=async(...args)=>{
      const n=++calls;
      const response=await route.fetch(...args);
      if(n===1)await new Promise(resolve=>{deliver=resolve;});
      return response;
    };
    const initial=h.c.openSession(target);
    for(let i=0;i<40&&!deliver;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(typeof deliver,"function");
    h.node("chatInput").value=draft;
    const guarded=h.c.openSession({id:"sess_shifted"});
    // The user may then clear their text; that doesn't resubmit either choice.
    const blockedWithoutASecondGet=h.c.chatNavigation.pending===null;
    h.node("chatInput").value="";
    deliver();
    await guarded;
    await initial;
    assert.equal(blockedWithoutASecondGet,true);
    assert.equal(h.c.chatState.sessionId,"sess_initial");
    assert.equal(route.requests.length,1);
  });
  await t.test("an exact same-conversation History reopen preserves its draft and still works",async st=>{
    const route=await routeHarness(st,pg),h=prepare(route);
    const opened=await h.c.openSession({id:"sess_initial",jobId:"job_initial",companyId:"co_fixture1"});
    assert.equal(opened.id,"sess_initial");
    assert.equal(h.c.chatState.jobId,"job_initial");
    assert.equal(h.node("chatInput").value,draft);
    assert.equal(route.requests.length,1);
    assert.equal(route.requests[0].body,null);
  });
  await t.test("same stored ID with a changed server project is a real scope change",async st=>{
    const route=await routeHarness(st,pg),h=prepare(route);
    h.c.chatState.sessionId="sess_shifted";
    const reopened=await h.c.openSession({id:"sess_shifted",jobId:"job_initial",companyId:"co_fixture1"});
    assert.equal(reopened,null);
    assert.equal(route.requests.length,1);
    assert.equal(h.c.chatState.jobId,"job_initial");
    assert.equal(h.node("chatInput").value,draft);
    assert.match(h.node("chatError").textContent,/unsent draft/i);
  });
  await t.test("failed History read cannot disturb text typed during the request",async st=>{
    const route=await routeHarness(st,pg),h=prepare(route,"");
    const opening=h.c.openSession({id:"sess_outside"});
    h.node("chatInput").value=draft;
    assert.equal(await opening,null);
    assert.equal(route.requests.at(-1).status,404);
    assert.equal(h.c.chatState.jobId,"job_initial");
    assert.equal(h.node("chatInput").value,draft);
    assert.equal(h.node("chatSend").disabled,false);
  });
});
