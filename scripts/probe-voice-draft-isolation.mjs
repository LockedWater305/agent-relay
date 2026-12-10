// Chromium regression on the real Talk composer: hold initial session requests
// and switch agents while the old session is starting. All API traffic is local.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=resolve(process.env.BZ_PROBE_ROOT||fileURLToPath(new URL('../',import.meta.url)),'public/buzzy');
const types={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'};
const user={id:'draft-test-owner',name:'Draft tester'}, agent={
  id:'ag_draftgroup01',name:'Orchard planner',ready:true,role:'planning orchards',creature:'frog',
  look:'',color:'#8CB83A',image:'/buzzy/zillas/frog.webp',
};
const sessions=[], turns=[], errors=[];
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://fixture').pathname;
  const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(path.startsWith('/api/')){
    const chunks=[];for await(const bytes of req) chunks.push(bytes);
    const body=chunks.length&&req.headers['content-type']?.includes('json')?JSON.parse(Buffer.concat(chunks).toString()):{};
    if(path==='/api/auth/get-session')return json({user,session:{id:'fixture-auth'}});
    if(path==='/api/buzzy/agents')return json({ok:true,agents:[agent]});
    if(path==='/api/buzzy/sessions'&&req.method==='POST'){
      const id='sess_DraftFixture'+(sessions.length+1);
      sessions.push({body,id,reply:(status=200)=>json(status===200?{session:{id}}:{ok:false},status)});return;
    }
    if(path.startsWith('/api/buzzy/whiteboards/'))return json({ok:true,board:null});
    if(path==='/api/buzzy/chat'&&req.method==='POST'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.flushHeaders();
      turns.push({body,finish(reply){res.end('event: done\ndata: '+JSON.stringify({ok:true,reply})+'\n\n');}});return;
    }
    return json({ok:true,items:[],sessions:[],messages:[],folders:[],jobs:[],companies:[],keys:[]});
  }
  const segment=path==='/buzzy/talk'?'talk.html':path.startsWith('/buzzy/')?path.slice(7):'';
  const file=segment&&!segment.includes('..')&&!segment.startsWith('/')?join(root,segment):'';
  if(!file||!types[extname(file)]||!existsSync(file)){res.writeHead(404);return res.end();}
  res.writeHead(200,{'Content-Type':types[extname(file)]});
  if(segment!=='talk.html')return res.end(readFileSync(file));
  let html=readFileSync(file,'utf8'), p=html.lastIndexOf('</body>');
  if(!html.includes('<script src="/buzzy/nav.js"')&&p>=0)html=html.slice(0,p)+'<script src="/buzzy/nav.js" defer></script>'+html.slice(p);
  res.end(html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const site='http://127.0.0.1:'+server.address().port;
const until=async(fn,what)=>{for(let i=0;i<140;i++){const r=await fn();if(r)return r;await new Promise(done=>setTimeout(done,30));}assert.fail(what);};
let browser;
async function open(){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  await ctx.route('**/*',r=>r.request().url().startsWith(site+'/')||r.request().url().startsWith('blob:')||r.request().url().startsWith('data:')?r.continue():r.abort());
  const page=await ctx.newPage();page.setDefaultTimeout(5000);page.on('pageerror',err=>errors.push(err.message));
  await page.goto(site+'/buzzy/talk',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!document.querySelector('#bzAgents [data-agent="ag_draftgroup01"]')&&!document.getElementById('chatInput').disabled);
  return {ctx,page,input:page.locator('#chatInput'),send:page.locator('#chatSend')};
}
async function firstSession(){
  const {ctx,page,input,send}=await open();
  await input.fill('Plan the orchard');await input.press('Enter');
  const s=await until(()=>sessions[0],'No /sessions request');
  assert.equal(turns.length,0);assert(await input.isEditable());
  assert(await send.isDisabled());
  assert.equal(await input.inputValue(),'');
  await page.keyboard.type('Prepare a second draft');await input.press('Home');await input.press('Shift+ArrowRight');
  s.reply();
  const t=await until(()=>turns[0],'No chat request after /sessions');
  assert.equal(t.body.message,'Plan the orchard');
  assert.equal(t.body.sessionId,s.id);
  await page.waitForFunction(()=>document.getElementById('chatInput')===document.activeElement);
  assert.deepEqual(await input.evaluate(n=>[n.selectionStart,n.selectionEnd,n.value]),[0,1,'Prepare a second draft']);
  await input.press('Enter'); // disabled Send, but native editing stays on.
  t.finish('Plan received.');await until(()=>send.isEnabled(),'Send never unlocked');
  assert.equal(turns.length,1);assert.equal(await input.inputValue(),'Prepare a second draft');
  await ctx.close();
}
async function switchAgent(){
  const {ctx,page,input,send}=await open();
  await input.fill('Do not send this to another agent');await input.press('Enter');
  const s=await until(()=>sessions[1],'No starting session to switch from');
  await page.locator('#bzAgents [data-agent="'+agent.id+'"]').click();
  await page.waitForFunction(id=>document.documentElement.dataset.bzAgent===id,agent.id).catch(async error=>{
    // The selected row's state is the visible UI on older chrome.
    if(await page.locator('#bzAgents [data-agent="'+agent.id+'"]').getAttribute('aria-current')!=='true')throw error;
  });
  await input.fill('This draft is for Orchard planner');
  await input.press('Enter');
  assert.equal(turns.length,1);
  s.reply();await until(()=>send.isEnabled(),'Old turn never released the Send gate');
  assert.equal(turns.length,1,'Old text was sent after switching agents');
  assert.equal(await input.inputValue(),'This draft is for Orchard planner');
  await send.click();
  const next=await until(()=>sessions[2],'New agent did not start a fresh session');
  assert.equal(next.body.agentId,agent.id);
  next.reply();
  const t=await until(()=>turns[1],'New agent never got explicit send');
  assert.equal(t.body.sessionId,next.id);assert.equal(t.body.message,'This draft is for Orchard planner');
  t.finish('For the orchard only.');await until(()=>send.isEnabled(),'Follow-up did not settle');
  assert.equal(turns.length,2);
  await ctx.close();
}
try{
  browser=await chromium.launch({headless:true,...(process.env.BZ_CHROMIUM_PATH?{executablePath:process.env.BZ_CHROMIUM_PATH}:{}),args:['--disable-dev-shm-usage']});
  console.log('Chromium',browser.version());
  await firstSession();
  await switchAgent();
  assert.deepEqual(errors,[]);
  console.log('PASS held session creation: retained draft + selection while mounting board; late original session did not send in another agent; fresh explicit send only.');
}finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
