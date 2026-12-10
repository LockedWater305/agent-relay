// Real /buzzy/talk and sidebar, a local authenticated account and deterministic agent writes.
// Run from a checkout: node scripts/probe-agent-setup.mjs
// BZ_PROBE_ROOT overrides the checkout; BZ_CHROMIUM_PATH selects an existing Chromium.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(process.env.BZ_PROBE_ROOT || fileURLToPath(new URL('../', import.meta.url)), 'public/buzzy');
const baseline = process.env.BZ_BOT_BASELINE === '1';
const colors = [
  { name: 'red', hex: '#E44348' },
  { name: 'blue', hex: '#436EE4' },
  { name: 'purple', hex: '#A943E4' },
];
const creatures = [
  ['bee', 'Beezilla', '#FFC107'],
  ['bunny', 'Bunnyzilla', '#F08CA0'],
  ['bull', 'Bullzilla', '#E07B39'],
  ['frog', 'Frogzilla', '#8CB83A'],
  ['monkey', 'Monkeyzilla', '#B8591F'],
].map(([id,name,color]) => ({id, name, color, image:'/buzzy/zillas/'+id+'.webp'}));
const agent = (id, creature, name, color, role='', look='', size='m') => ({
  id, creature, name, color, role, look, size, ready:!!role, face:'', domains:[],
  image:'/buzzy/zillas/'+creature+(look?'-'+look:'')+'.webp',
});
const bzilla = agent('bzilla','bee','BeeZilla','#FFC107','executive assistant','','l');
const code = agent('ag_codemonkey01','monkey','Code Monkey','#B8591F','software development');
const bunny = agent('ag_bunnyfixture','bunny','Bunnyzilla','#F08CA0',baseline?'calendar':'');
let agents = [code,bunny];
let nextSession = 1;
const posts = [], deletes = [], otherWrites = [], pageErrors = [];
const json = (response, data, status=200) => {
  response.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'});
  response.end(JSON.stringify(data));
};
const holdWrite = (res, list, path, body) => {
  list.push({ body, path, reply:(status,data)=>json(res,data,status) });
};
const media = {'.html':'text/html','.css':'text/css','.js':'application/javascript','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.gif':'image/gif','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server = createServer(async (req,res) => {
  try {
    const path = new URL(req.url,'http://fixture').pathname;
    if (process.env.BZ_PROBE_DEBUG && /(?:agents|nav\.js|get-session|buzzy\/talk)/.test(path)) console.error(req.method,path);
    if (path.startsWith('/api/')) {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      if (path === '/api/auth/get-session') return json(res,{user:{id:'agent-setup-owner',name:'Fixture Owner'},session:{id:'agent-setup-session'}});
      if (path === '/api/buzzy/agents' && req.method === 'GET') {
        const next = {creature:'bull',look:'',color:'#E07B39',name:'Bullzilla',image:'/buzzy/zillas/bull.webp',size:'m'};
        return json(res,{ok:true,bzilla,agents,colors,creatures,next,layout:agents.map(a=>({type:'agent',id:a.id})),colonies:[]});
      }
      if (path === '/api/buzzy/agents' && req.method === 'POST') return holdWrite(res,posts,path,body);
      if (path.startsWith('/api/buzzy/agents/') && req.method === 'DELETE') return holdWrite(res,deletes,path,body);
      if (path.startsWith('/api/buzzy/agents/') && req.method !== 'GET') { otherWrites.push([req.method,path,body]); return json(res,{ok:false},404); }
      if (path === '/api/buzzy/sessions' && req.method === 'POST') return json(res,{ok:true,session:{id:'sess_agentfixture'+nextSession++}},201);
      if (path.startsWith('/api/buzzy/sessions')) return json(res,{ok:true,sessions:[],messages:[]});
      if (path.startsWith('/api/buzzy/whiteboards/')) return json(res,{ok:true,board:null});
      if (path.startsWith('/api/buzzy/brain/agent/')) return json(res,{ok:true,folders:[],sessions:[],domains:[]});
      if (path === '/api/buzzy/brain') return json(res,{ok:true,tree:[],subjects:[]});
      return json(res,{ok:true,items:[],agents:[],jobs:[],companies:[],sessions:[],keys:[]});
    }
    // Nitro injects nav.js into Talk; nav loads the ordinary agents.js/agents.css.
    if (path === '/buzzy/talk' || path === '/buzzy/talk.html') {
      const html = readFileSync(resolve(root,'talk.html'),'utf8');
      res.writeHead(200,{'Content-Type':'text/html'});
      const end=html.lastIndexOf('</body>');
      return res.end(html.includes('<script src="/buzzy/nav.js"') ? html : html.slice(0,end)+'<script src="/buzzy/nav.js" defer></script>'+html.slice(end));
    }
    if (!path.startsWith('/buzzy/')) { res.writeHead(404); return res.end(); }
    const file = resolve(root, path.slice('/buzzy/'.length));
    if (!file.startsWith(root+sep) || !media[extname(file)]) { res.writeHead(404); return res.end(); }
    let bytes;
    try { bytes = readFileSync(file); }
    catch {
      // This source-only checkout may omit binary art. Nominal avatar geometry still
      // comes from the real CSS; this fallback proves the preview selected the URL.
      if (!/\.(?:webp|gif|png)$/.test(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200,{'Content-Type':'image/svg+xml'});
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56"><circle cx="28" cy="28" r="26" fill="#d3a353"/></svg>');
    }
    res.writeHead(200,{'Content-Type':media[extname(file)]}); res.end(bytes);
  } catch (error) { json(res,{ok:false,error:String(error)},500); }
});

await new Promise((resolveListen,reject) => {
  server.once('error',reject); server.listen(0,'127.0.0.1',resolveListen);
});
const origin = 'http://127.0.0.1:'+server.address().port;
const pause = ms => new Promise(r=>setTimeout(r,ms));
const frames = p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function until(fn, why) {
  for (let i=0; i<140; i++) { if (await fn()) return; await pause(25); }
  assert.fail(why);
}
const setup = p=>p.getByRole('dialog',{name:'Create an agent'});
const add = p=>p.getByRole('button',{name:'Add an agent',exact:true});
const say = (label,details)=>console.log(label,JSON.stringify(details));
const nameBox = p=>setup(p).getByRole('textbox',{name:'Name',exact:true});
const seedRow = (p,id)=>p.locator('#bzAgents [data-agent="'+id+'"]');
const noWrite = () => {
  assert.equal(posts.length,0,'Opening or cancelling setup wrote to the agent API');
  assert.equal(deletes.length,0);
  assert.equal(otherWrites.length,0);
};
let browser;
async function open(opts={}) {
  const context = await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce',...opts});
  await context.route('**/*', route=>{
    const url=route.request().url();
    return url.startsWith(origin+'/') || url.startsWith('data:') ? route.continue() : route.abort();
  });
  const page=await context.newPage(); page.setDefaultTimeout(4500); page.on('pageerror',e=>{pageErrors.push(e.message); if(process.env.BZ_PROBE_DEBUG)console.error(e);});
  await page.goto(origin+'/buzzy/talk',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!document.querySelector('#bzAgents [data-agent="bzilla"]') && !!document.getElementById('bzAgentsCss')?.sheet).catch(async e=>{if (process.env.BZ_PROBE_DEBUG) console.error(await page.evaluate(()=>({url:location.href,html:document.documentElement.className,nav:!!document.querySelector('[src="/buzzy/nav.js"]'),hasApi:!!window.BeeZillaAgents,rail:!!document.getElementById('bzAgents'),hasCss:!!document.getElementById('bzAgentsCss')?.sheet})));throw e;});
  await frames(page);
  return {page,context};
}
async function alignment(page,label) {
  await add(page).scrollIntoViewIfNeeded(); await frames(page);
  const geometry = await page.evaluate(()=>{
    const avatar=document.querySelector('#bzAgents [data-agent="bzilla"] .bzag-slot');
    const plus=document.querySelector('#bzAgents .bzag-plus');
    const svg=plus.querySelector('svg');
    const a=avatar.getBoundingClientRect(), p=plus.getBoundingClientRect(), s=svg.getBoundingClientRect();
    const center = r=>({x:r.left+r.width/2,y:r.top+r.height/2});
    return {slotX:center(a).x,plusX:center(p).x,plusW:p.width,plusH:p.height,
      glyphDeltaX:center(s).x-center(p).x,glyphDeltaY:center(s).y-center(p).y,border:getComputedStyle(plus).borderTopStyle};
  });
  say(label,geometry);
  assert(Math.abs(geometry.plusW-geometry.plusH)<=0.75,'The add control is not circular');
  assert(Math.abs(geometry.glyphDeltaX)<=0.75 && Math.abs(geometry.glyphDeltaY)<=0.75,'Plus glyph is not centered in its circle');
  assert(['dotted','dashed'].includes(geometry.border));
  if (!baseline) assert(Math.abs(geometry.slotX-geometry.plusX)<=0.75,'Add circle is not aligned with agent avatars');
  return geometry;
}
async function proveBaseline() {
  const {page,context}=await open();
  const g=await alignment(page,'BASELINE geometry');
  assert(Math.abs(g.plusX-g.slotX)>0.75,'Expected old double-offset to reproduce');
  await add(page).click(); await until(()=>posts.length===1,'Expected legacy plus to create without setup');
  assert.deepEqual(posts[0].body,{});
  assert.equal(await setup(page).count(),0);
  posts[0].reply(201,{ok:true,agent:agent('ag_baselineslot','bull','Bullzilla','#E07B39')});
  await context.close();
  say('BASELINE reproduced',{offset:g.plusX-g.slotX,createdWithoutSetup:true});
}
async function exerciseDesktop() {
  const {page,context}=await open();
  await alignment(page,'DESKTOP compact');
  await page.locator('#bzAgents .bzag-toggle').click();
  await page.waitForFunction(()=>document.documentElement.classList.contains('bz-agents-open'));
  await alignment(page,'DESKTOP expanded');

  assert.equal(await seedRow(page,bunny.id).count(),1,'Fixture is missing a waiting starter');
  await add(page).click(); await setup(page).waitFor();
  assert.equal(await setup(page).getAttribute('aria-modal'),'true');
  assert(await nameBox(page).evaluate(n=>n===document.activeElement));
  await nameBox(page).fill('A cancelled agent');
  await setup(page).getByRole('button',{name:'Avatar: Frogzilla',exact:true}).click();
  await setup(page).getByRole('button',{name:'Colour: purple',exact:true}).click();
  await page.mouse.click(1100,80); assert(await setup(page).isVisible(),'Outside press discarded the setup');
  assert.equal(await nameBox(page).inputValue(),'A cancelled agent');
  noWrite(); await setup(page).getByRole('button',{name:'Cancel',exact:true}).click();
  await setup(page).waitFor({state:'detached'}); assert(await add(page).evaluate(n=>n===document.activeElement)); noWrite();
  await add(page).press('Enter'); await setup(page).waitFor();
  assert.equal(await nameBox(page).inputValue(),'');
  await page.keyboard.press('Escape'); await setup(page).waitFor({state:'detached'});
  assert(await add(page).evaluate(n=>n===document.activeElement)); noWrite();

  await add(page).click(); await setup(page).waitFor();
  const create=setup(page).getByRole('button',{name:'Create agent',exact:true});
  await create.click(); assert(await setup(page).isVisible()); noWrite();
  await nameBox(page).fill('  Orchard   Scout  ');
  const bee = setup(page).getByRole('button',{name:'Avatar: Beezilla',exact:true});
  const original=setup(page).getByRole('button',{name:'Colour: Original',exact:true});
  await bee.click(); assert(await original.isDisabled(),'System-yellow BeeZilla was offered for a second bot');
  const frog=setup(page).getByRole('button',{name:'Avatar: Frogzilla',exact:true});
  const purple=setup(page).getByRole('button',{name:'Colour: purple',exact:true});
  await frog.click(); assert(await original.isEnabled()); await purple.click();
  assert.equal(await frog.getAttribute('aria-pressed'),'true'); assert.equal(await purple.getAttribute('aria-pressed'),'true');
  assert.match(await setup(page).locator('.bzag-head img').getAttribute('src'),/\/frog-purple\.webp$/);
  noWrite();

  const wanted={name:'Orchard Scout',creature:'frog',look:'purple',color:'#A943E4'};
  await nameBox(page).press('Enter');
  await until(()=>posts.length===1,'Submit did not send create');
  assert.deepEqual(posts[0].body,wanted);
  await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
  assert(await setup(page).isVisible(),'In-flight create lost its tracking dialog');
  // Press the same physical button several times while the server holds the write.
  const pending=setup(page).getByRole('button',{name:/^creating/i});
  assert(await pending.isDisabled(),'Create remained enabled during pending request');
  const xy=await pending.boundingBox();
  await page.mouse.dblclick(xy.x+xy.width/2,xy.y+xy.height/2,{delay:20});
  assert.equal(posts.length,1);
  posts[0].reply(503,{ok:false,error:'Fixture is temporarily unavailable.'});
  await setup(page).getByText('Fixture is temporarily unavailable.').waitFor();
  assert.equal(await nameBox(page).inputValue(),'  Orchard   Scout  ');
  assert.equal(await purple.getAttribute('aria-pressed'),'true');
  assert.equal(await frog.getAttribute('aria-pressed'),'true');
  assert(await create.isEnabled());
  assert.equal(await page.locator('#bzAgents [data-agent]').count(),3,'Failed write drew a phantom bot');
  assert.equal(otherWrites.length,0);

  await create.click();
  await until(()=>posts.length===2,'Explicit retry did not send');
  assert.deepEqual(posts[1].body,wanted);
  const custom=agent('ag_orchard12345','frog','Orchard Scout','#A943E4','','purple');
  agents.push(custom);
  posts[1].reply(201,{ok:true,agent:custom});
  await setup(page).waitFor({state:'detached'});
  const row=seedRow(page,custom.id); await row.waitFor();
  assert.equal(await row.count(),1);
  assert.equal(await row.locator('img[src*="frog-purple.webp"]').count(),1);
  assert.equal(await seedRow(page,bunny.id).count(),1);
  say('SETUP PASS',{postAttempts:posts.length,confirmedCreates:1,noPrematureApiWrite:true,waitingAgentKept:true});

  // The compact strip also needs an obvious Remove path. Use the actual panel instead
  // of reaching into the Edit implementation or calling the deletion API directly.
  if (await page.locator('html.bz-agents-open').count()) await page.locator('#bzAgents .bzag-toggle').click();
  await row.click(); const manage=page.getByRole('button',{name:'Manage Orchard Scout',exact:true});
  await manage.click();
  const edit=page.getByRole('dialog',{name:'Edit Orchard Scout'});
  await edit.waitFor();
  const remove=edit.getByRole('button',{name:'Remove this agent',exact:true});
  const yes=page.getByRole('button',{name:'Yes, remove Orchard Scout',exact:true});
  await remove.scrollIntoViewIfNeeded();
  const loc=await remove.boundingBox();
  await page.mouse.dblclick(loc.x+loc.width/2,loc.y+loc.height/2,{delay:30});
  await frames(page);
  assert.equal(deletes.length,0,'Double-click on Remove was interpreted as explicit confirmation');
  // The edit form can scroll Keep under the pointer; that second click may safely keep it.
  if (!await yes.isVisible()) await remove.click();
  await yes.waitFor();
  await page.getByRole('button',{name:'Keep agent',exact:true}).click();
  await yes.waitFor({state:'hidden'});
  assert.equal(deletes.length,0);
  assert.equal(await row.count(),1);
  await remove.click(); await yes.waitFor();
  assert.equal(deletes.length,0,'Arming confirmation wrote DELETE');
  await yes.click();
  await until(()=>deletes.length===1,'No DELETE after distinct confirmation');
  assert.equal(deletes[0].path,'/api/buzzy/agents/'+custom.id);
  agents=agents.filter(a=>a.id!==custom.id);
  deletes[0].reply(200,{ok:true});
  await row.waitFor({state:'detached'}); await edit.waitFor({state:'detached'});
  assert.equal(await seedRow(page,bzilla.id).count(),1);
  assert.equal(await seedRow(page,code.id).count(),1);
  await seedRow(page,bzilla.id).click();
  assert.equal(await page.getByRole('button',{name:'Manage BeeZilla',exact:true}).count(),0);
  await page.reload({waitUntil:'domcontentloaded'});
  await seedRow(page,bzilla.id).waitFor();
  assert.equal(await row.count(),0,'Deleted agent came back after reload');
  assert.equal(posts.length,2); assert.equal(deletes.length,1); assert.equal(otherWrites.length,0);
  say('REMOVAL PASS',{confirmedDeletes:deletes.length,doubleClickAndKeepWereSafe:true,systemAndOtherAgentsStillListed:true});
  await context.close();
}
async function exercisePhone(width) {
  const custom=agent('ag_mobilescout1','frog','Touch Scout','#A943E4','orchard planning','purple');
  agents.push(custom);
  const {page,context}=await open({viewport:{width,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:2});
  const tab=page.getByRole('button',{name:'Show your Zilla agents',exact:true});
  await tab.tap(); await page.waitForFunction(()=>document.documentElement.classList.contains('bz-agents-drawer'));
  await alignment(page,'PHONE '+width+' drawer');
  await add(page).tap(); await setup(page).waitFor();
  await nameBox(page).fill('Touch draft only');
  await setup(page).getByRole('button',{name:'Cancel',exact:true}).tap();
  await setup(page).waitFor({state:'detached'});
  assert.equal(posts.length,2); assert.equal(deletes.length,1); assert.equal(otherWrites.length,0);
  const row=seedRow(page,custom.id);
  await row.tap();
  await page.getByRole('button',{name:'Manage Touch Scout',exact:true}).tap();
  const remove=page.getByRole('button',{name:'Remove this agent',exact:true});
  const yes=page.getByRole('button',{name:'Yes, remove Touch Scout',exact:true});
  await remove.scrollIntoViewIfNeeded();
  const b=await remove.boundingBox(), x=b.x+b.width/2, y=b.y+b.height/2;
  await page.touchscreen.tap(x,y); await page.touchscreen.tap(x,y);
  await frames(page);  // a click's fetch starts after the input action's own promise
  assert.equal(deletes.length,1,'Rapid touch on first Remove unexpectedly deleted a bot at '+width+'px');
  assert.equal(await page.getByRole('dialog',{name:'Edit Touch Scout'}).getAttribute('aria-busy'),null);
  if (!await yes.isVisible()) await remove.tap();
  await yes.waitFor();
  await page.getByRole('button',{name:'Keep agent',exact:true}).tap();
  await yes.waitFor({state:'hidden'});
  await page.getByRole('dialog',{name:'Edit Touch Scout'}).getByRole('button',{name:'Close',exact:true}).tap();
  assert.equal(await row.count(),1);
  assert.equal(deletes.length,1); assert.equal(otherWrites.length,0);
  say('TOUCH PASS',{openAndCancelSavedNothing:true,rapidRemoveTapWasSafe:true,viewport:width+'×844'});
  await context.close();
  agents=agents.filter(a=>a!==custom);
}
try {
  browser=await chromium.launch({headless:true,...(process.env.BZ_CHROMIUM_PATH ? {executablePath:process.env.BZ_CHROMIUM_PATH}:{}),args:['--disable-dev-shm-usage']});
  console.log('Chromium',browser.version());
  if (baseline) await proveBaseline();
  else { await exerciseDesktop(); for (const width of [360,390,430]) await exercisePhone(width); }
  assert.deepEqual(pageErrors,[],'Browser page errors');
} finally {
  if (browser) await browser.close();
  server.closeAllConnections();
  await new Promise(r=>server.close(r));
}
