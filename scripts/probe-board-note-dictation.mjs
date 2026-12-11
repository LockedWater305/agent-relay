// Real Talk/Board Note controls with isolated fake microphone and ASR replies.
// Run: node scripts/probe-board-note-dictation.mjs
// BZ_PROBE_ROOT and BZ_CHROMIUM_PATH can point to an alternate source tree and browser.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root=resolve(process.env.BZ_PROBE_ROOT || fileURLToPath(new URL("../",import.meta.url)), "public/buzzy");
const mime={".html":"text/html",".css":"text/css",".js":"application/javascript",".svg":"image/svg+xml",".webp":"image/webp",".gif":"image/gif",".png":"image/png",".woff2":"font/woff2"};
const posts=[];
let session=0;
const server=createServer(async (req,res)=>{
  const path=new URL(req.url,"http://fixture").pathname;
  if(path.startsWith("/api/")){
    const parts=[]; for await(const part of req) parts.push(part);
    if(req.method==="POST") posts.push({path,length:Buffer.concat(parts).length});
    const answer=path==="/api/auth/get-session"?{user:{id:"note-fixture",name:"Note Tester"},session:{id:"fixture"}}:
      path==="/api/buzzy/sessions"&&req.method==="POST"?{session:{id:"sess_noteFixture"+(++session)}}:
      {ok:true,board:null,sessions:[],messages:[],items:[],agents:[],keys:[],companies:[],jobs:[]};
    res.writeHead(200,{"Content-Type":"application/json"}); return res.end(JSON.stringify(answer));
  }
  const name=path==="/buzzy/talk"?"talk.html":path.startsWith("/buzzy/")?path.slice(7):"";
  const file=join(root,name), type=mime[extname(file)];
  if(!name||name.includes("..")||name.startsWith("/")||!type||!existsSync(file)){res.writeHead(404);return res.end();}
  res.writeHead(200,{"Content-Type":type});
  if(name!=="talk.html")return res.end(readFileSync(file));
  const page=readFileSync(file,"utf8"), i=page.lastIndexOf("</body>");
  return res.end(page.includes('/buzzy/nav.js"')||i<0?page:page.slice(0,i)+'<script src="/buzzy/nav.js" defer></script>'+page.slice(i));
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const errors=[];
let browser;
async function start(touch){
  const ctx=await browser.newContext({viewport:touch?{width:390,height:844}:{width:1280,height:840},hasTouch:touch,isMobile:touch,reducedMotion:"reduce"});
  await ctx.route("**/*",r=>r.request().url().startsWith(origin+"/")||/^(blob|data):/.test(r.request().url())?r.continue():r.abort());
  await ctx.addInitScript(()=>{
    const f=window.noteMicFixture={streams:0,stops:0,nativeStarts:0,submits:0,holds:[],records:[],clips:[],holdPermission:false};
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{
      f.streams++;
      const stream={getTracks:()=>[{stop:()=>{f.stops++;}}]};
      return f.holdPermission?new Promise(resolve=>f.holds.push(()=>resolve(stream))):Promise.resolve(stream);
    }});
    window.SpeechRecognition=class {
      start(){f.nativeStarts++;}
      stop(){}
    };
    window.MediaRecorder=class {
      static isTypeSupported(t){return t.startsWith("audio/webm");}
      constructor(_stream,opts){this.mimeType=opts.mimeType;this.state="inactive";f.records.push(this);}
      start(){this.state="recording";}
      chunk(){this.ondataavailable?.({data:new Blob([new Uint8Array(1600)],{type:this.mimeType})});}
      stop(){this.state="inactive";queueMicrotask(()=>{this.chunk();this.onstop?.();});}
    };
    const fetch0=window.fetch.bind(window);
    window.fetch=(url,init)=>{
      if(new URL(url,location.href).pathname!=="/api/buzzy/transcribe")return fetch0(url,init);
      return new Promise(resolve=>{
        // Deliberately disregard the abort when delivering. A cancellation
        // must be safe even when an old callback still fires afterwards.
        f.clips.push({signal:init.signal,type:init.headers["Content-Type"],credentials:init.credentials,size:init.body.size,
          reply:text=>resolve(new Response(JSON.stringify({ok:true,text}),{headers:{"Content-Type":"application/json"}}))});
      });
    };
  });
  const page=await ctx.newPage();
  page.on("pageerror",error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.goto(origin+"/buzzy/talk",{waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>window.bzOpenBoard&&window.BeeZillaWhiteboard&&window.BeeZillaFieldDictation);
  const compose=page.locator("#chatInput");
  await (touch?compose.tap():compose.click());
  await page.waitForFunction(()=>!!window.BeeZillaWhiteboard.current());
  return {page,ctx};
}
const card=(p,id)=>p.locator('.wb-card[data-id="'+id+'"]');
async function openNote(p,id){
  const node=card(p,id); await node.focus(); await node.press("Enter");
  const box=p.getByRole("dialog",{name:"Edit Note",exact:true});
  await box.waitFor();
  await box.evaluate(e=>e.addEventListener("submit",()=>window.noteMicFixture.submits++));
  const title=box.getByRole("textbox",{name:"Title",exact:true}), text=box.getByRole("textbox",{name:"Text",exact:true});
  const titleMic=box.locator(".wb-ed-title + .bz-field-dictation .bz-field-mic");
  const textMic=box.locator(".wb-ed-body + .bz-field-dictation .bz-field-mic");
  assert.equal(await box.locator(".bz-field-mic").count(),2,"Ordinary Note must expose two microphones without focusing each field");
  assert.equal(await box.getByRole("button",{name:"Speak",exact:true}).count(),0,"Note still has a shared legacy microphone");
  assert.equal(await titleMic.getAttribute("aria-label"),"Dictate: Note title");
  assert.equal(await textMic.getAttribute("aria-label"),"Dictate: Note text");
  assert.equal(await titleMic.getAttribute("type"),"button"); assert.equal(await textMic.getAttribute("type"),"button");
  return {box,title,text,titleMic,textMic};
}
const settled=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const receipt=(p,n)=>p.waitForFunction(n=>window.noteMicFixture.clips.length===n,n);
const stopped=p=>p.evaluate(()=>window.noteMicFixture.stops);
const submits=p=>p.evaluate(()=>window.noteMicFixture.submits);
async function stopAndWait(p,mic,count,touch){
  assert.equal(await mic.getAttribute("aria-label"),"Stop & fill dictation");
  await (touch?mic.tap():mic.click());
  await receipt(p,count);
  const c=await p.evaluate(i=>{
    const x=window.noteMicFixture.clips[i];return {type:x.type,credentials:x.credentials,size:x.size,aborted:x.signal.aborted};
  },count-1);
  assert.deepEqual(c,{type:"audio/webm",credentials:"same-origin",size:c.size,aborted:false});
  assert(c.size>=1200);
}
const finish=(p,index,text)=>p.evaluate(([i,t])=>window.noteMicFixture.clips[i].reply(t),[index,text]);
async function cardWords(p,id,title,text) {
  const a=card(p,id);
  assert.equal(await a.locator(".wb-name").textContent(),title);
  assert.equal(await a.locator(".wb-body-text").textContent(),text);
}
const originalTitle="Seed title / original", finalTitle="Seed Exact title! / original";
const originalText="Line 1.\nKeep  two spaces.\nLine 3.", finalText="Line 1.\nKeep **two**.\nRight _here_.\nLine 3.";
async function exercise(touch){
  const {page:p,ctx}=await start(touch);
  try {
    const [a,b]=await p.evaluate(values=>[
      window.BeeZillaWhiteboard.current().addCard({kind:"note",title:values[0],body:values[1],user:true}).id,
      window.BeeZillaWhiteboard.current().addCard({kind:"note",title:"Other note",body:"Other text",user:true}).id,
    ],[originalTitle,originalText]);
    let n=await openNote(p,a);
    await n.titleMic.evaluate(e=>e.click()); // untrusted is ignored
    assert.equal(await p.evaluate(()=>window.noteMicFixture.streams),0);
    await n.title.focus(); await n.title.evaluate(e=>e.setSelectionRange(5,10));
    if(touch) await n.titleMic.tap();
    else {
      await p.keyboard.press("Tab");
      assert(await n.titleMic.evaluate(m=>m===document.activeElement),"Tab did not reach the Title microphone");
      await p.keyboard.press("Space");
    }
    await p.waitForFunction(()=>document.querySelector(".wb-ed-title + .bz-field-dictation button")?.getAttribute("aria-label")==="Stop & fill dictation");
    await p.evaluate(()=>window.noteMicFixture.records.at(-1).chunk());
    assert.equal(await p.evaluate(()=>window.noteMicFixture.clips.length),0,"Recording data went to ASR before Stop & fill");
    assert.equal(await n.title.inputValue(),originalTitle);
    assert.equal(await n.text.inputValue(),originalText);
    await stopAndWait(p,n.titleMic,1,touch);
    assert.equal(await n.title.inputValue(),originalTitle,"Pending transcription mutated Title early");
    await finish(p,0,"  Exact\t  title!\n  ");
    await p.waitForFunction(t=>document.querySelector(".wb-ed-title").value===t,finalTitle);
    assert.equal(await n.text.inputValue(),originalText);

    await n.text.focus(); await n.text.evaluate(e=>e.setSelectionRange(8,25));
    await (touch?n.textMic.tap():n.textMic.click());
    await p.waitForFunction(()=>document.querySelector(".wb-ed-body + .bz-field-dictation button")?.getAttribute("aria-label")==="Stop & fill dictation");
    assert.equal(await p.evaluate(()=>window.noteMicFixture.clips.length),1);
    await stopAndWait(p,n.textMic,2,touch);
    await finish(p,1,"Keep **two**.\nRight _here_.");
    await p.waitForFunction(t=>document.querySelector(".wb-ed-body").value===t,finalText);
    assert.equal(await n.title.inputValue(),finalTitle);
    assert.equal(await submits(p),0,"Dictation submitted the form");
    await cardWords(p,a,originalTitle,originalText);
    const save=n.box.getByRole("button",{name:"Save",exact:true});
    await (touch?save.tap():save.click()); await n.box.waitFor({state:"hidden"});
    assert.equal(await submits(p),1);
    await cardWords(p,a,finalTitle,finalText);
    await cardWords(p,b,"Other note","Other text");
    if(!touch){
      const canvas=p.locator(".wb-canvas");
      await canvas.focus(); await p.keyboard.press("Control+z");
      await cardWords(p,a,originalTitle,originalText);
      await canvas.focus(); await p.keyboard.press("Control+Shift+z");
      await cardWords(p,a,finalTitle,finalText);
    }
    assert.equal(await p.evaluate(()=>window.noteMicFixture.nativeStarts),0,"Note started browser speech or two-way recognition");
    assert.equal(await stopped(p),2,"A finished recording did not release its microphone");
    console.log("PASS",touch?"touch":"keyboard and pointer","two Note microphones fill only their own draft on final ASR; exact text and one explicit Save"+(touch?"":"/undo/redo"));
    if(touch)return;

    n=await openNote(p,a);
    await n.titleMic.click(); await p.getByRole("button",{name:"Stop & fill dictation"}).waitFor();
    await stopAndWait(p,n.titleMic,3,false);
    await n.textMic.click(); await p.getByRole("button",{name:"Stop & fill dictation"}).waitFor();
    assert(await p.evaluate(()=>window.noteMicFixture.clips[2].signal.aborted));
    await finish(p,2,"DO NOT WRITE THIS OBSOLETE TITLE"); await settled(p);
    assert.equal(await n.title.inputValue(),finalTitle); assert.equal(await n.text.inputValue(),finalText);
    await stopAndWait(p,n.textMic,4,false);
    const oldText=await n.text.elementHandle();
    const other=await openNote(p,b); // actual editor-switch handler closes the first Note
    assert(await p.evaluate(()=>window.noteMicFixture.clips[3].signal.aborted));
    await finish(p,3,"DO NOT WRITE THIS DETACHED NOTE"); await settled(p);
    assert.equal(await oldText.evaluate(e=>e.value),finalText);
    assert.equal(await other.title.inputValue(),"Other note"); assert.equal(await other.text.inputValue(),"Other text");

    await p.evaluate(()=>{window.noteMicFixture.holdPermission=true;});
    const n0=await stopped(p);
    await other.titleMic.click();
    await p.waitForFunction(()=>window.noteMicFixture.holds.length===1);
    await other.box.getByRole("button",{name:"Close",exact:true}).click();
    await other.box.waitFor({state:"hidden"});
    await p.evaluate(()=>window.noteMicFixture.holds[0]());
    await p.waitForFunction(prior=>window.noteMicFixture.stops===prior+1,n0);
    assert.equal(await p.evaluate(()=>window.noteMicFixture.clips.length),4,"Closing uploaded a permission-pending recording");
    assert.equal(await submits(p),1,"Switch or cancellation submitted a second form");
    await cardWords(p,a,finalTitle,finalText);
    await cardWords(p,b,"Other note","Other text");
    await p.evaluate(()=>{window.noteMicFixture.holdPermission=false;});
    const beforeFold=await stopped(p);
    n=await openNote(p,b);
    await n.textMic.click(); await p.getByRole("button",{name:"Stop & fill dictation"}).waitFor();
    await p.getByRole("button",{name:"Fold the Idea Board away",exact:true}).click();
    await p.locator(".wb-panel").waitFor({state:"hidden"});
    assert.equal(await stopped(p),beforeFold+1,"Folding the Board left an unmounted Note microphone recording");
    assert.equal(await p.evaluate(()=>window.noteMicFixture.clips.length),4,"Folding the Board uploaded part of a Note");
    assert.equal(await submits(p),1,"Folding the Board submitted Note");
    console.log("PASS late ASR ignored across field/card switches; folding aborts capture; late permission releases the stream");
  } finally { await ctx.close(); }
}
try {
  browser=await chromium.launch({headless:true,...(process.env.BZ_CHROMIUM_PATH?{executablePath:process.env.BZ_CHROMIUM_PATH}:{}),args:["--disable-dev-shm-usage"]});
  await exercise(false);
  await exercise(true);
  assert.deepEqual(errors,[]);
  assert.equal(posts.filter(x=>x.path==="/api/buzzy/chat"||x.path==="/api/buzzy/transcribe").length,0,"A synthetic field turned into real chat or provider traffic");
} finally {if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
