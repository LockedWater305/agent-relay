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
const turns = []; let sessionSeq = 0;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname, send = data => { res.writeHead(200, {'Content-Type':'application/json'}); res.end(JSON.stringify(data)); };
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
    return route.abort();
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
const readPanels = p => p.evaluate(() => {
  const rect=n=> {const r=n.getBoundingClientRect();return{k:n.getAttribute('data-id'), x:r.x,y:r.y,r:r.right,b:r.bottom,w:r.width,h:r.height,localX:parseInt(n.style.left),localY:parseInt(n.style.top)}};
  let main=document.querySelector('.wb-k-chat'), image=document.querySelector('.wb-k-image'), canvas=document.querySelector('.wb-canvas'), max=document.querySelector('.wb-item-stage .wb-card');
  return { viewport:[innerWidth,innerHeight], panel:max?.getAttribute('data-id')||null, chat:main?rect(main):null, output:image?rect(image):null,
    board:rect(canvas), transforms:window.__resultMoves?.slice()||[] };
});
try {
  browser=await chromium.launch({executablePath:process.env.BZ_CHROMIUM_PATH||'/tmp/chromium',headless:true,
    args:['--no-sandbox','--disable-background-networking','--disable-dev-shm-usage']});
  for(const mobile of [false,true]){
    const viewport=mobile?{width:390,height:844}:{width:1366,height:880};
    const {ctx,page}=await openBrowser({viewport,isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    const t=await qSend(page,'Make a finished picture for the garden.');
    await page.locator(stage+' .wb-k-chat').waitFor();
    await openMotion(page);
    const before=await camera(page);
    const start={kind:'output',id:'out:321',title:'Garden photo',contentType:'image/png',state:'running',parent:'agent'};
    t.event('flow',start);
    await page.getByRole('button',{name:'Maximize Garden photo',exact:true}).waitFor({state:'attached'});
    assert.equal(await camera(page),before,'a pending output must not move the camera');
    const ready={...start,state:'done',url:'/api/buzzy/assets/321'};
    t.event('flow',ready); await page.waitForFunction(()=>!!document.querySelector('.wb-k-image img'));
    await sleepFrames(page);
    const view=await readPanels(page), a=view.chat, b=view.output;
    assert.equal(view.panel,null,'the passive chat should yield to a two-card overview');
    assert.equal(view.transforms.length,2,'one view change for a newly ready result');
    if(mobile){ assert.equal(b.localX,a.localX); assert(b.y>=a.b+8,JSON.stringify(view)); }
    else { assert.equal(b.localY,a.localY); assert(b.x>=a.r+8,JSON.stringify(view)); }
    const visible=(n)=>n.x>=0&&n.x+Math.min(28,n.w)<=Math.min(view.viewport[0],view.board.r)&&n.y>=view.board.y&&n.y+24<=Math.min(view.viewport[1],view.board.b);
    assert(visible(a)&&visible(b),'both card headers are reachable in the slight zoom: '+JSON.stringify(view));
    const finalZoom=Number(/scale\(([^)]+)\)/.exec(view.transforms.at(-1))[1]);
    assert(finalZoom<1&&finalZoom>=.52,'preview should not become microscopic: '+JSON.stringify(view));
    const position=[b.localX,b.localY]; const cId=b.k;
    t.event('flow',ready);
    t.event('flow',{...ready,id:'out:final-alias',url:ready.url+'?download=1'});
    t.event('done',{ok:true,reply:'The garden photo is ready.',image:{url:ready.url,name:'Garden photo',type:'image/png'},
      artifacts:[{kind:'image',name:'Garden photo',url:ready.url,contentType:'image/png'}]});t.end();
    await page.waitForFunction(()=>document.getElementById('chatMessages')?.textContent.includes('The garden photo is ready.'));
    await sleepFrames(page);
    const after=await readPanels(page);
    assert.equal(await page.locator('.wb-k-image').count(),1,'SSE and JSON envelopes did not duplicate the end product');
    assert.deepEqual([after.output.localX,after.output.localY],position);
    assert.equal(after.output.k,cId);
    assert.equal(after.transforms.length,2,'no repeat camera move on receipt or final JSON');
    record('before max '+mobile,{view,after,max:await page.getByRole('button',{name:'Maximize Garden photo',exact:true}).boundingBox()});
    await page.getByRole('button',{name:'Maximize Garden photo',exact:true}).click({timeout:1600});
    assert.equal(await page.locator(stage+' .wb-k-image').getAttribute('data-id'),cId);
    assert(await page.locator('.wb-item-maximized').count());
    record(mobile?'mobile':'desktop',{zoom:finalZoom,before,placements:[a,b],maximized:true});
    await ctx.close();
  }
  {
    const {ctx,page}=await openBrowser({viewport:{width:1366,height:880},reducedMotion:'reduce'});
    const t=await qSend(page,'Make a private document.');
    await page.locator(stage+' .wb-k-chat').waitFor();
    await page.locator(stage+' .wb-item-bar .wb-item-max').click();
    const before=await camera(page);
    t.event('flow',{kind:'output',id:'out:doc:test-doc',title:'Notes.docx',state:'done',url:'/buzzy/library?job=job_notes',contentType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',parent:'agent'});
    await page.getByText('Open in Library',{exact:true}).waitFor({state:'attached'});
    await sleepFrames(page); assert.equal(await camera(page),before);
    assert(await page.locator('.wb-item-maximized '+stage+' .wb-k-chat').count());
    t.event('done',{ok:true,reply:'Your document is ready.',document:{filename:'Notes.docx',documentId:'test-doc',downloadUrl:'/api/buzzy/documents/test-doc?format=docx',libraryUrl:'/buzzy/library?job=job_notes'}});t.end();
    record('explicit max',{unmoved:true,documentStillExists:true});
    await ctx.close();
  }
  assert.deepEqual(errors,[]);
} finally { if(browser) await browser.close(); server.close(); }
