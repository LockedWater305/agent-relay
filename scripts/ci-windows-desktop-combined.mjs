// Test-only: bundled app, disposable profile, fake key, no installer or cloud.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createHash } from "node:crypto";
import { version } from "node:os";
import { stripAttachedAudioMarkup } from "../src/lib/buzzy/sanitizer.ts";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

assert.equal(process.platform, "win32");
const portProbe = createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));

const fixture = mkdtempSync(join(tmpdir(), "bee-settings-fixture-"));
const output = [];
const env = {
  ...process.env, BZ_DATA_DIR: join(fixture, "data"), BZ_LOG_DIR: join(fixture, "logs"),
  BZ_DISABLE_UPDATES: "1", BZ_CONNECT_DISABLED: "1", BZ_CLOUD_URL: "http://127.0.0.1:1",
  BZ_CHAT_KEY: "", BZ_CHAT_BASE_URL: "", BZ_CHAT_MODEL: "", BZ_RUNTIME: "local",
};
const app = spawn(resolve("dist-desktop/win-unpacked/BeeZilla.exe"), [
  "--user-data-dir=" + join(fixture, "profile"),
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port,
  "--disable-background-networking",
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
], { env, stdio: ["ignore", "pipe", "pipe"] });
let launchError;
app.on("error", error => { launchError = error; });
for (const stream of [app.stdout, app.stderr]) stream.on("data", msg => {
  for (const line of String(msg).split(/\r?\n/)) if (/onboarding|settings window opened|loadURL |failed to start/.test(line)) output.push(line.slice(0, 360));
});
const root = "http://127.0.0.1:" + port;

let ws, seq=0;
const wait=async(fn,label,ms=40000)=>{
  for(const end=Date.now()+ms;Date.now()<end;){
    if(launchError)throw launchError;
    if(app.exitCode!==null)throw Error("Packaged app quit before "+label);
    try{const v=await fn();if(v)return v;}catch{}
    await delay(180);
  }
  throw Error("Timed out: "+label);
};
const pages=()=>fetch(root+"/json/list",{redirect:"error",signal:AbortSignal.timeout(900)}).then(r=>r.json());
try {
  const found=await wait(async()=>{
    const all=await pages();
    const dom=p=>all.find(t=>new RegExp("^http://127\\.0\\.0\\.1:[0-9]+/buzzy/"+p+"(?:[?#/]|$)").test(t.url));
    const talk=dom("talk"),settings=dom("settings\\.html");
    return talk&&settings&&{talk,settings};
  },"Talk and Settings windows",55000);
  const uncaught=[];
  async function connect(target){
    const url=new URL(target.webSocketDebuggerUrl);
    assert.equal(url.protocol,"ws:");assert.equal(url.hostname,"127.0.0.1");assert.equal(url.port,String(port));
    const socket=new WebSocket(url);ws=socket;
    await once(socket,"open",{signal:AbortSignal.timeout(8000)});
    socket.addEventListener("message", e=>{const d=JSON.parse(e.data);if(d.method==="Runtime.exceptionThrown")uncaught.push(d.params.exceptionDetails?.text);});
    return function command(method,params={}){
      const id=++seq;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{socket.removeEventListener("message",read);reject(Error(method+" timed out"));},12000);
        function read(e){const d=JSON.parse(e.data);if(d.id!==id)return;
          clearTimeout(timer);socket.removeEventListener("message",read);
          if(d.error||d.result?.exceptionDetails)reject(Error(method+" failed"));else resolve(d.result);
        }
        socket.addEventListener("message",read);socket.send(JSON.stringify({id,method,params}));
      });
    };
  }
  const evaluate=(c,expression)=>c("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true}).then(d=>d.result.value);
  const settings=await connect(found.settings);
  await settings("Runtime.enable");
  await wait(()=>evaluate(settings,'!!(window.beezilla?.settings && document.getElementById("save-inference"))'),"Settings");
  ws.close();
  const talk=await connect(found.talk);
  await talk("Runtime.enable");await talk("Page.bringToFront");
  const code='<audio controls src="/fixture.wav"></audio>\nconst marker = "END OF EXAMPLE";';
  const fence=String.fromCharCode(96).repeat(3);
  const song=stripAttachedAudioMarkup('Here is the Windows fixture song. <audio src="/fixture.wav" controls></audio>');
  const example=stripAttachedAudioMarkup("Here is the example.\n\n"+[fence+"html",code,fence].join("\n"));
  assert.equal(song,"Here is the Windows fixture song.");assert.ok(example.includes(code));
  const wire=(song,example)=>{
    const original=window.fetch.bind(window);
    window.fixtureSession=null;
    window.fetch=async(input,init)=>{
      const p=new URL(typeof input==="string"?input:input.url,location.href).pathname;
      if(p==="/api/buzzy/chat"&&init?.method==="POST"){
        const input=JSON.parse(init.body);
        const audio=input.message==="Windows song fixture"?
          {name:"windows-fixture.wav",type:"audio/wav",bytes:44,url:"data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA="}:null;
        return new Response(JSON.stringify({ok:true,reply:audio?song:example,audio}),{headers:{"content-type":"application/json"}});
      }
      const res=await original(input,init);
      if(p==="/api/buzzy/sessions"&&init?.method==="POST")window.fixtureSession=res.status;
      return res;
    };
    window.fixtureSend=text=>{document.getElementById("chatInput").value=text;document.getElementById("chatSend").click();};
    return true;
  };
  await evaluate(talk,"("+wire.toString()+")("+JSON.stringify(song)+","+JSON.stringify(example)+")");
  await evaluate(talk,'fixtureSend("Windows song fixture")');
  await wait(()=>evaluate(talk,'document.querySelectorAll("#chatMessages audio").length===1 && document.querySelector("#chatMessages").innerText.includes("windows-fixture.wav")'),"native one-player reply");
  const session=await evaluate(talk,'fixtureSession');
  assert.ok(session>=200&&session<300,"packaged app did not open a disposable local session");
  async function shot(tag){
    const {data}=await talk("Page.captureScreenshot",{format:"png"});
    const png=Buffer.from(data,"base64");assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
    writeFileSync(join(fixture,tag+".png"),png);
    console.log("LOCAL_SCREENSHOT "+tag+" sha256 "+createHash("sha256").update(png).digest("hex"));
  }
  await shot("song-single-player");
  await wait(()=>evaluate(talk,'!document.getElementById("chatSend").disabled'),"Talk ready for the second turn");
  await evaluate(talk,'fixtureSend("Windows code fixture")');
  const whole='Array.from(document.querySelectorAll("#chatMessages .bubble:not(.me)")).some(n=>n.innerText.includes('+JSON.stringify(code)+'))';
  await wait(()=>evaluate(talk,whole),"whole code example");
  assert.equal(await evaluate(talk,'document.querySelectorAll("#chatMessages audio").length'),1);
  await shot("code-entire-example");
  for(const [path,label,selector] of [["/buzzy/library","Library","body"],["/buzzy/sketch","Sketch","canvas#board"],["/buzzy/planner","Planner","#plannerTitle"]]){
    const r=await talk("Page.navigate",{url:new URL(path,found.talk.url).href});assert.equal(r.errorText,undefined);
    const inspect=async()=>evaluate(talk,"({path:location.pathname,title:document.title,ready:document.readyState,hasView:!!document.querySelector("+JSON.stringify(selector)+")})");
    try{
      await wait(async()=>{const v=await inspect();return v.path.startsWith(path)&&v.ready==="complete"&&v.hasView&&(label==="Library"||new RegExp(label,"i").test(v.title));},label);
    }catch(err){console.error("VIEW_RECEIPT "+label+" "+JSON.stringify(await inspect().catch(()=>null)));throw err;}
    console.log("NATIVE_VIEW "+label+" ready");
  }
  assert.deepEqual(uncaught,[]);
  console.log("DESKTOP_COMBINED_SMOKE "+JSON.stringify({windows:version(),time:new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",dateStyle:"medium",timeStyle:"short"}).format(),session,audioPlayers:1,codeIntact:true,views:["Talk","Library","Sketch","Planner","Settings"],checks:7}));
} catch(err){console.error(output.join("\n"));throw err;}
finally {
  ws?.close();
  if(app.pid)spawnSync("taskkill",["/PID",String(app.pid),"/T","/F"],{stdio:"ignore"});
  rmSync(fixture,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
