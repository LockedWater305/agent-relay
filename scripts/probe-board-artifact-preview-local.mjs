// node scripts/probe-board-artifact-preview-local.mjs (optional BZ_CHROMIUM_PATH)
// Real /buzzy/talk and the mounted board, local canned SSE only. No account, provider or inference calls.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, {recursive: true});
const shot = (p, name) => shots && p.screenshot({path:join(shots, name+'.png'), timeout:3000, animations:'disabled'});
const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(process.env.BZ_PROBE_ROOT || defaultRoot);
const assets = [process.env.BZ_BOARD_OVERLAY, join(root, 'public/buzzy')].filter(Boolean);
assert(assets.some(d => existsSync(join(d, 'talk.html'))), 'Talk page not found');
const mime = { '.css':'text/css', '.html':'text/html', '.js':'application/javascript', '.mjs':'application/javascript', '.svg':'image/svg+xml', '.png':'image/png', '.gif':'image/gif', '.webp':'image/webp', '.woff2':'font/woff2' };
const until = (f, opts = {}) => (async () => {
  for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 25)); }
  throw new Error(opts.message || 'condition timed out');
})();
const errors = [];
const turns = [], previews = [], blocked = []; let sessionSeq = 0;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname, send = data => { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify(data)); };
  if (/^\/api\/buzzy\/sessions\/sess_[a-zA-Z0-9_-]+\/artifact-preview$/.test(p)) {
    const ref=url.searchParams.get("file"); previews.push({p,ref});
    const id=ref==='/api/buzzy/documents/doc_Recent?format=md&version=2'?'doc':ref==='/api/buzzy/assets/772'?'code':ref==='/api/buzzy/assets/779'?'large':ref==='/api/buzzy/assets/780'?'late':'deny';
    if(id==='deny'){res.writeHead(404);res.end();return;}
    const content = id==="doc"?'# Checked preview\n\n**Exact text** with `x**y`, <em>literal tag</em>, and [an outside reference](https://preview.example.invalid/about).':
      id==='code'?'export const n = 2 ** 3;\nconst label = "<b>keep literal</b>";':id==='late'?'Needle text from a dropped preview':'X'.repeat(65537);
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','X-BZ-Board-Preview':id==="doc"?"markdown":"plain"});
    if(id==="late")setTimeout(()=>res.end(content),950); else res.end(content);return;
  }
  if (/^\/api\/buzzy\/assets\/\d+$/.test(p)) {
    res.writeHead(200, {'Content-Type':'image/svg+xml'});
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="144"><rect width="240" height="144" fill="teal"/></svg>');return;
  }
  if (p.startsWith('/api/')) {
    const buf = []; for await (const chunk of req) buf.push(chunk);
    const body = buf.length ? JSON.parse(Buffer.concat(buf).toString()) : {};
    if (p === '/api/auth/get-session') return send({user:{id:'layout-test', name:'Layout tester', email:'layout-test@example.invalid'},session:{id:'layout-session'}});
    if (p === '/api/buzzy/sessions' && req.method === 'POST') return send({session:{id:'sess_fixture'+(++sessionSeq)}});
    if (p.startsWith('/api/buzzy/sessions')) return send({sessions:[],messages:[],session:{id:'sess_fixture'+sessionSeq}});
    if (p === '/api/buzzy/agents') return send({agents:[{id:'garden-agent',name:'Garden helper',role:'Plans spring planting',color:'#ffc107',ready:true}]});
    if (p.startsWith('/api/buzzy/whiteboards/')) return send({ok:true,board:null});
    if (p === '/api/buzzy/chat' && req.method === 'POST') {
      res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'}); res.flushHeaders();
      turns.push({body, event:(name,data) => res.write('event: '+name+'\ndata: '+JSON.stringify(data)+'\n\n'), end:()=>res.end()}); return;
    }
    return send({ok:true,items:[],jobs:[],companies:[],agents:[],sessions:[],keys:[]});
  }
  const file = p === '/buzzy/talk' ? 'talk.html' : p.startsWith('/buzzy/') ? p.slice(7) : '';
  const match = file && !file.includes('..') && !file.startsWith('/') && assets.map(d=>join(d,file)).find(x => existsSync(x) && extname(x) in mime);
  if (match) {
    res.writeHead(200,{'Content-Type':mime[extname(match)]});
    if (file === 'talk.html') {
      // Mirror the relevant Nitro serve-time seam in pages.nitro.ts. The raw file lacks the
      // site header/dock/Agents code. Inserting before the FIRST </body> breaks export JS.
      let html=readFileSync(match,'utf8');
      const at=html.lastIndexOf('</body>');
      if (!html.includes('/buzzy/nav.js') && at>=0) html=html.slice(0,at)+'<script src="/buzzy/nav.js" defer></script>'+html.slice(at);
      res.end(html);
    } else res.end(readFileSync(match));
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
let browser;
const sleepFrames = page => page.evaluate(() => new Promise(r=> requestAnimationFrame(()=> requestAnimationFrame(r))));
const record = (name, facts) => console.log(name, JSON.stringify(facts));
async function openBrowser(options) {
  const ctx = await browser.newContext({viewport:{width:1280,height:800},...options});
  await ctx.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin+'/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    blocked.push(url); return route.abort();
  });
  const page = await ctx.newPage(); page.setDefaultTimeout(5000); page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/buzzy/talk',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!(window.bzOpenBoard && window.BeeZillaWhiteboard));
  await page.waitForFunction(()=>!!(window.BeeZillaAgents && document.getElementById('bzAgents')));
  return {ctx, page};
}
const openMotion = (p) => p.evaluate(() => {
  window.__resultMoves=[];
  const w=document.querySelector('.wb-world');
  window.__resultWatch=new MutationObserver(() => {
    const t=w.style.transform;
    if (t!==window.__resultMoves.at(-1)) window.__resultMoves.push(t);
  });
  window.__resultMoves.push(w.style.transform);
  window.__resultWatch.observe(w,{attributes:true,attributeFilter:['style']});
});
const camera = p => p.locator('.wb-world').evaluate(n=>n.style.transform);
const stage = '.wb-item-stage';
const qSend = async (p,question) => {
  const i=turns.length;
  const box=p.locator('#chatInput');
  await box.click(); await box.fill(question); await box.press('Enter');
  await until(()=>turns.length===i+1,{message:'no local chat request'});
  const t=turns[i]; assert.equal(t.body.message,question); t.event('text',{t:'Here is your finished board result. '});
  await p.waitForSelector('.wb-k-chat .bubble.streaming');
  return t;
};


let failures=0;
const check=(name,ok,details)=>{
 if(!ok)failures++;
 console.log((ok?'PASS':'FAIL')+' '+name+(details===undefined?'':' '+JSON.stringify(details)));
};
const reference="/api/buzzy/documents/doc_Recent?format=md&version=2";
const art=(name,url,ct="text/plain")=>({kind:"document",name,url,contentType:ct,bytes:80});
const docInfo={filename:"Summary.md",documentId:"doc_Recent",contentType:"text/markdown",downloadUrl:reference,libraryUrl:"/buzzy/library?job=job_recent",bytes:116};
const flow={kind:"output",id:"out:doc:doc_Recent",title:"Summary.md",state:"done",url:docInfo.libraryUrl,contentType:docInfo.contentType,parent:"agent"};
const listenResult=async(page,title)=>page.locator(".wb-card.wb-r-output").filter({has:page.getByText(title,{exact:true})}).first();
try {
 const bin=process.env.BZ_CHROMIUM_PATH;
 browser=await chromium.launch({...(bin?{executablePath:bin}:{}),headless:true,args:['--no-sandbox','--disable-background-networking','--disable-dev-shm-usage']});
 for (const touch of [false,true]) {
  const t=touch?"touch 390×844":"desktop 1366×880";
  const {ctx,page}=await openBrowser({viewport:touch?{width:390,height:844}:{width:1366,height:880},isMobile:touch,hasTouch:touch,reducedMotion:"reduce"});
  page.setDefaultTimeout(3500);
  try {
   const at=previews.length; const words=await qSend(page,"Make a versioned summary.");
   words.event("flow",flow);
   const card=await listenResult(page,"Summary.md");
   await card.waitFor();
   await page.waitForTimeout(160);
   check(t+" early flow shows open original without prematurely fetching unlogged text",previews.length===at&&await card.getByRole("link",{name:/^Open in Library$/}).count()===1);
   words.event("done",{ok:true,reply:"The summary has arrived.",document:docInfo,artifacts:[art(docInfo.filename,reference,docInfo.contentType)]});words.end();
   const area=card.getByRole("region",{name:"Read-only file preview"});
   await area.waitFor({timeout:3500});
   const readonly=await area.evaluate(e=>({heading:e.querySelector("h1")?.textContent,strong:e.querySelector("strong")?.textContent,code:e.querySelector("code")?.textContent,
     text:e.textContent,links:e.querySelectorAll("a,img").length,html:e.querySelectorAll("iframe,em").length}));
   check(t+" versioned receipt renders sanitized headings, bold and literal code; no HTML/secondary links",
     readonly.heading==="Checked preview"&&readonly.strong==="Exact text"&&readonly.code==="x**y"&&readonly.text.includes("<em>literal tag</em>")&&readonly.links===0&&readonly.html===0,readonly);
   check(t+" exact board session and one immutable receipt requested after final",previews.length===at+1&&previews.at(-1).ref===reference&&previews.at(-1).p===("/api/buzzy/sessions/sess_fixture"+sessionSeq+"/artifact-preview"),previews.slice(at));
   const key=await card.getAttribute("data-id");
   const max=card.getByRole("button",{name:"Maximize Summary.md",exact:true});
   if(touch)await max.tap();else await max.click();
   check(t+" maximizes the same preview in the board and original link stays user-controlled",await page.locator(".wb-item-stage .wb-r-output").getAttribute("data-id")===key&&await page.locator(".wb-item-stage .wb-artifact-reading").innerText().then(s=>s.includes("Exact text"))&&await page.locator(".wb-item-stage").getByRole("link",{name:"Open in Library",exact:true}).getAttribute("target")==="_blank");
   const restore=page.locator(".wb-item-stage .wb-item-bar .wb-item-max");
   if(touch) await restore.tap(); else await restore.click();
   await page.locator(".wb-panel.wb-item-maximized").waitFor({state:"hidden"});
   const code=await qSend(page,"Make a stored source file.");
   code.event("done",{ok:true,reply:"Code contained in the stored file.",artifacts:[art("helper.ts","/api/buzzy/assets/772")]});code.end();
   const source=await listenResult(page,"helper.ts");
   const terminal=source.getByRole("region",{name:"Read-only file preview"});
   await terminal.waitFor();
   check(t+" source code displays literal operator and tag-like text, no execution/rendering",await terminal.locator("pre").innerText()==='export const n = 2 ** 3;\nconst label = "<b>keep literal</b>";'&&await terminal.locator("b").count()===0);
   const goneBefore=previews.length;
   const old=await qSend(page,"Show an old unpinned result.");
   old.event("done",{ok:true,reply:"This is an unpinned old file.",artifacts:[art("old.md","/api/buzzy/documents/doc_Old?format=md","text/markdown"),art("exterior.ts","https://preview.example.invalid/exterior.ts")]});old.end();
   const oldCard=await listenResult(page,"old.md");
   const external=await listenResult(page,"exterior.ts");
   await oldCard.waitFor({state:"attached"}); await external.waitFor({state:"attached"});
   await page.waitForTimeout(500);
   check(t+" legacy and exterior results remain link-only without auto-reading",previews.length===goneBefore&&await oldCard.locator(".wb-artifact-preview").count()===0&&await external.locator(".wb-artifact-preview").count()===0);
   const big=await qSend(page,"Return a bigger stored file.");
   big.event("done",{ok:true,reply:"Large fixture result.",artifacts:[art("large.txt","/api/buzzy/assets/779")]});big.end();
   const bigCard=await listenResult(page,"large.txt");
   await until(async()=>await bigCard.getByText("Use the original to read this larger file.",{exact:true}).count()>0,{message:"browser-side response byte fallback missing"});
   check(t+" browser byte limit fails closed; original stays available",await bigCard.locator(".wb-artifact-reading").count()===0&&await bigCard.getByRole("link",{name:"Open result",exact:true}).count()===1);
   if(!touch) {
    const late=await qSend(page,"Start reading an artifact, then close it.");
    late.event("done",{ok:true,reply:"Await the local fixture.",artifacts:[art("closing.txt","/api/buzzy/assets/780")]});late.end();
    await until(()=>previews.some(o=>o.ref==="/api/buzzy/assets/780"),{message:"no in-flight artifact request to cancel"});
    await page.evaluate(()=>window.BeeZillaWhiteboard.current().clear());
    await page.waitForTimeout(1120);
    check(t+" removing the board card cancels its read and leaves no rendered or stored preview body",
      await page.getByText("Needle text from a dropped preview",{exact:true}).count()===0&&
      !(await page.evaluate(()=>JSON.stringify(localStorage).includes("Needle text from a dropped preview"))));
   }
  } catch(e){check(t+" fixture completed",false,String(e.stack||e));} finally {await ctx.close();}
 }
 check("renderer did not request an external preview or linked image",blocked.every(u=>!u.includes("preview.example.invalid")),blocked.filter(u=>u.includes("preview.example.invalid")));
 check("no browser page errors",errors.length===0,errors);
} finally {
 if(browser)await browser.close();
 server.closeAllConnections();await new Promise(r=>server.close(r));
}
process.exitCode=failures?1:0;
