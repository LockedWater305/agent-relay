// Browser regression for /buzzy/talk's real Idea Board, with local-only account/board/SSE fixtures.
// Run from the repository: node scripts/probe-board-immersive.mjs
// No server, real login, model call, speech device or external network access is needed.
// BZ_CHROMIUM_PATH selects installed Chromium. SHOTS=directory saves optional screenshots.
// BZ_PROBE_BASELINE=1 reports the two real stream geometries on the pre-change app; it
// is diagnostic mode only. The default run exercises all regressions and fails on mismatch.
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
const assets = [join(root, 'public/buzzy')];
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
const card = '.wb-k-chat';
const stream = card+' .bubble.streaming';
async function measure(page) {
  return page.evaluate(sel => {
    const card=document.querySelector('.wb-k-chat'), thread=card.querySelector('#talkWsThread'), latest=card.querySelector(sel)||card.querySelector('.bubble:last-child'), canvas=document.querySelector('.wb-canvas');
    const bb=e=> {let {x,y,width,height,right,bottom}=e.getBoundingClientRect();return {x,y,width,height,right,bottom}};
    return {card:bb(card),canvas:bb(canvas),thread:bb(thread),msg:latest?bb(latest):null,count:card.querySelectorAll('.bubble.streaming').length};
  },'.bubble.streaming');
}
// Test both states: live text must grow without opening a detail view, and the viewport
// must still expose a sliver of the board. A full-height active card grows its reply,
// not its outer frame. For long replies only the readable region should scroll.
const near = '.wb-panel.wb-item-active';
const max = '.wb-panel.wb-item-maximized';
const stage = '.wb-item-stage';
const waitActive = (p, sel) => p.locator(stage+' '+sel).waitFor({state:'visible'});
async function ensureFirstNear(page, sel) {
  await waitActive(page, sel);
  const c = await page.locator(stage+' '+sel).boundingBox(), b = await page.locator('.wb-canvas').boundingBox();
  assert(c && b);
  const gap=b.x+b.width-(c.x+c.width);
  assert(c.width>=b.width*.72 && gap>=4 && gap<=Math.max(110,b.width*.13), 'expected near-full width and a visible right gutter: '+JSON.stringify({c,b,gap}));
  return {c,b,gap};
}
async function verifyViewportMax(page) {
  const metrics=await page.evaluate(()=>{
    const panel=document.querySelector('.wb-panel.wb-item-maximized');
    const r=panel.getBoundingClientRect(), {width:w,height:h}=window.visualViewport || {width:innerWidth,height:innerHeight};
    const hitInside=[[6,6],[w-8,Math.floor(h*.4)],[Math.floor(w*.5),h-7]].every(([x,y])=>panel.contains(document.elementFromPoint(x,y)));
    return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,w,h,hitInside};
  });
  const {x,y,right,bottom,w,h,hitInside}=metrics;
  assert(Math.abs(x)<3 && Math.abs(y)<3 && Math.abs(right-w)<3 && Math.abs(bottom-h)<3, 'Maximize left website chrome visible: '+JSON.stringify(metrics));
  assert(hitInside,'Header, footer or side chrome intercepts the maximized board: '+JSON.stringify(metrics));
  return metrics;
}
async function wheelGutter(page, sel) {
  const {c,b,gap}=await ensureFirstNear(page,sel);
  const y=Math.max(0,Math.min(await page.evaluate(()=>innerHeight-10), c.y+c.height*.45));
  await page.mouse.move(c.x+c.width+gap/2,y);
  await page.mouse.wheel(0,240);
  await page.waitForFunction(()=>!document.querySelector('.wb-panel.wb-item-active'));
  // The viewport still contains the board, rather than navigating away from Talk.
  assert(await page.locator('.wb-canvas').isVisible());
}
const getEdge = (page,side)=>page.locator('.wb-edge-tray[data-edge="'+side+'"]').locator('.wb-edge-tab');
const edgeState = (handle,want)=>until(async ()=>(await handle.getAttribute('aria-expanded'))===String(want),{message:'edge failed to become '+(want?'open':'closed')});
async function coverEdges(page, touch) {
  const left=getEdge(page,'left'), bottom=getEdge(page,'bottom');
  await left.waitFor(); await bottom.waitFor();
  await edgeState(left,false); await edgeState(bottom,false);
  for (const [which, handle] of [['left',left],['bottom',bottom]]) {
    const tray=page.locator('.wb-edge-tray[data-edge="'+which+'"]');
    assert((await handle.getAttribute('aria-controls')),'No associated controls for '+which);
    if (touch) { await handle.tap(); await edgeState(handle,true); await handle.tap(); await edgeState(handle,false); }
    else {
      await handle.hover(); await edgeState(handle,true);
      await page.mouse.move(450,100); await edgeState(handle,false);
      await handle.focus(); await handle.press('Enter'); await edgeState(handle,true);
      await page.keyboard.press('Tab');
      assert(await tray.evaluate(t=>t.contains(document.activeElement) && !document.activeElement.classList.contains('wb-edge-tab')),'Tab did not enter '+which+' controls');
      await page.keyboard.press('Escape'); await edgeState(handle,false);
      assert(await handle.evaluate(e=>document.activeElement===e),'Escape did not restore focus to '+which+' tab');
    }
    if (which==='left') {
      // When open the existing tool groups must fit in one row or one column, never a grid.
      if (touch) await handle.tap(); else await handle.press('Space');
      await edgeState(handle,true);
      const centers=await tray.locator('.wb-tool[data-group]').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)];}));
      assert(centers.length>=6,'Lost existing board tool groups');
      assert(new Set(centers.map(r=>r[0])).size===1 || new Set(centers.map(r=>r[1])).size===1,'Tool groups no longer occupy a single line: '+JSON.stringify(centers));
      if(touch) await handle.tap(); else await page.keyboard.press('Escape');
      await edgeState(handle,false);
    }
  }
}
const siteEdge=(p,id)=>p.locator('.wb-site-edge[data-for="'+id+'"]');
async function coverSiteEdges(p,touch) {
  const targets=['bzAgents','bzBrowse'];
  for (const id of targets) {
    const h=siteEdge(p,id), panel=p.locator('#'+id); await h.waitFor(); await edgeState(h,false);
    assert(!await panel.isVisible(),'site panel not folded: '+id);
    if (touch) await h.tap(); else { await h.focus(); await h.press('Enter'); }
    await edgeState(h,true); assert(await panel.isVisible());
    if(id==='bzAgents') {
      const row=panel.locator('[data-agent="garden-agent"]');
      assert(await row.isVisible(),'signed-in agent row disappeared');
      assert(await row.evaluate(r=>{
        const a=r.querySelector('.bzag-name'), b=r.querySelector('.bzag-role'), aBox=a.getBoundingClientRect(), bBox=b.getBoundingClientRect();
        return aBox.width>0 && bBox.width>0 && bBox.top<aBox.bottom && aBox.top<bBox.bottom &&
          getComputedStyle(a).whiteSpace==='nowrap' && getComputedStyle(b).whiteSpace==='nowrap';
      }),'agent name and role were not on one line');
    }
    if (touch) await h.tap(); else await p.keyboard.press('Escape');
    await edgeState(h,false);
  }
  // The small handles must each have their own hit area; one invisible under another is not reachable.
  const rects=await Promise.all([getEdge(p,'left'),getEdge(p,'bottom'),...targets.map(id=>siteEdge(p,id))].map(h=>h.boundingBox()));
  assert(rects.every(Boolean));
  const overlaps=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
  for (let i=0;i<rects.length;i++) for (let j=i+1;j<rects.length;j++) assert(!overlaps(rects[i],rects[j]),'two edge handles collide: '+JSON.stringify(rects));
}
async function exerciseConnected(baseline) {
  const { ctx, page } = await openBrowser();
  await page.locator('#chatInput').click();
  await page.waitForSelector('.wb-canvas');
  // Only the source note is seeded. The editor's own context menu creates AND links the chat.
  const id=await page.evaluate(()=>window.BeeZillaWhiteboard.current().addCard({kind:'note',title:'Planted rows',body:'Twelve rows of peas.',user:true}).id);
  const note=page.locator('.wb-card[data-id="'+id+'"]');
  await note.click({button:'right'});
  await page.getByRole('menuitem',{name:'Ask about this'}).click();
  const ask = page.locator('.wb-k-ask'), askId=await ask.getAttribute('data-id');
  assert.match(await ask.locator('.wb-ask-about').innerText(),/Planted rows/i);
  const n=turns.length;
  await ask.locator('.wb-ask-in').fill('What do the rows contain?');
  await ask.locator('.wb-ask-in').press('Enter');
  await until(()=>turns.length===n+1,{message:'connected agent never sent a chat request'});
  const t=turns[n]; assert(t.body.stream===true); assert.match(t.body.message,/What do the rows contain/);
  const first='One: **peas**.'; let more='\n'+Array.from({length:64},(_,i)=>'Garden section '+(i+1)+': peas are growing beside the garden wall, in rows along the foot of the slope.').join('\n');
  if(!baseline) assert(first.length+more.length>4000,'test fixture must exceed board-preview length');
  const answer = ask.locator('.wb-ask-a').last(), log=ask.locator('.wb-ask-log');
  const metrics=()=>log.evaluate(l=>({cardH:l.closest('.wb-card').getBoundingClientRect().height,cardW:l.closest('.wb-card').getBoundingClientRect().width,logH:l.clientHeight,scrollH:l.scrollHeight,top:l.scrollTop}));
  t.event('text',{t:first}); await answer.filter({hasText:'peas'}).waitFor(); if(!baseline) assert.equal(await answer.locator('strong').innerText(),'peas'); await sleepFrames(page); const short=await metrics();
  if (!baseline) await ensureFirstNear(page,'.wb-k-ask');
  t.event('text',{t:more}); await answer.filter({hasText:'section 64:'}).waitFor(); await sleepFrames(page); const long=await metrics();
  record('CONNECTED pre-done: link, dimensions and live tail',{short,long});
  if (!baseline) {
    await until(async()=>{const m=await metrics();return m.scrollH-m.top-m.logH<6;},{message:'connected chat lost the live tail'});
    await log.hover(); await page.mouse.wheel(0,-2000);
    await until(async()=>{const m=await metrics();return m.scrollH-m.top-m.logH>200;},{message:'cannot scroll back through connected reply'});
    const top=(await metrics()).top; const next='\nAnother line while I reread.'; more+=next; t.event('text',{t:next});
    await answer.filter({hasText:'while I reread.'}).waitFor(); await sleepFrames(page);
    assert(Math.abs((await metrics()).top-top)<10,'Reading position was stolen by a new chunk');
    await wheelGutter(page,'.wb-k-ask');
    // A newly selected item should stay foremost through the old reply's completion.
    await note.click(); await waitActive(page,'.wb-card[data-id="'+id+'"]');
  }
  t.event('done',{ok:true,reply:first+more,artifacts:[]}); t.end();
  await ask.getByTitle('Ask (Enter). Shift+Enter starts a new line').waitFor({state:'attached'});
  if(!baseline) {
    await waitActive(page,'.wb-card[data-id="'+id+'"]');
    assert.equal(await ask.locator('.wb-ask-a strong').last().innerText(),'peas');
    assert((await answer.textContent()).endsWith('while I reread.'),'full connected reply tail lost on final render');
    // Signed-in per-card session owns its original answer. Board snapshots retain
    // their existing 4,000-character preview, not a new full transcript.
    await until(()=>page.evaluate(({id,expected})=>Object.keys(localStorage).filter(k=>k.startsWith('bz.board.')).some(k=>{
      try {const c=JSON.parse(localStorage[k]).cards?.find(c=>c.id===id); return JSON.parse(c?.chat||'{}')?.m?.at(-1)?.a===expected;} catch {return false;}
    }),{id:askId,expected:(first+more).slice(0,4000)}),{message:'Bounded stored board preview changed'});
    assert.equal(await page.locator('.wb-k-ask').count(),1,'duplicated an in-flight ask card');
    // The second turn paints its final Markdown while a follow-up is being selected.
    // Keep the selection as well as the words and focus when the input is remounted.
    await page.getByRole('button',{name:'Back to board',exact:true}).click();
    const input = ask.locator('.wb-ask-in'), next = turns.length;
    await input.fill('What comes next?'); await input.press('Enter');
    await until(()=>turns.length===next+1,{message:'connected follow-up never sent'});
    const pending = turns[next], draft = 'Keep my unsent follow-up.';
    pending.event('text',{t:'**Water'}); await answer.filter({hasText:'Water'}).waitFor();
    await input.fill(draft);
    await input.evaluate(n=>n.setSelectionRange(2,12,'backward'));
    const selection = () => input.evaluate(n=>[n.value,n===document.activeElement,n.selectionStart,n.selectionEnd,n.selectionDirection]);
    const expected = [draft,true,2,12,'backward'];
    assert.deepEqual(await selection(),expected);
    pending.event('text',{t:' gently**.'}); await answer.locator('strong').filter({hasText:'Water gently'}).waitFor();
    assert.deepEqual(await selection(),expected,'a streamed chunk moved the follow-up selection');
    pending.event('done',{ok:true,reply:'**Water gently**.',artifacts:[]}); pending.end();
    await ask.getByTitle('Ask (Enter). Shift+Enter starts a new line').waitFor({state:'attached'});
    assert.deepEqual(await selection(),expected,'settling a connected chat changed the follow-up selection');
  }
  await ctx.close();
}
async function exerciseMain(baseline) {
  const {ctx,page}=await openBrowser();
  const n=turns.length;
  await page.locator('#chatInput').click();
  await page.locator('#chatInput').fill('Tell me about a spring garden.');
  await page.locator('#chatInput').press('Enter');
  await until(()=>turns.length===n+1,{message:'no typed chat SSE request'});
  const t=turns[n]; assert(t.body.stream===true);
  const head='First **green shoot**.';
  const body='\n'+Array.from({length:26},(_,i)=>'Fresh growth on row '+(i+1)+'.').join('\n');
  t.event('text',{t:head});
  await page.waitForSelector(stream); await sleepFrames(page);
  const small=await measure(page); if(!baseline) assert.equal(await page.locator(stream+' strong').innerText(), 'green shoot');
  t.event('text',{t:body});
  await page.waitForFunction(s=>document.querySelector(s)?.textContent.includes('row 26.'),stream); await sleepFrames(page);
  const large=await measure(page);
  record('TALK pre-done: live bubble, card and canvas',{small,large});
  const next='\n'+Array.from({length:90},(_,i)=>'Flowers '+(i+1)+' are blooming in the sun.').join('\n');
  t.event('text',{t:next});
  await page.waitForFunction(s=>document.querySelector(s)?.textContent.includes('Flowers 90'),stream);
  let geometry;
  if(!baseline) {
    geometry=await ensureFirstNear(page,card);
    assert(large.msg.height>small.msg.height+35,'live reply text did not expand before done');
    // Last text line should be in view inside the active thread, not just present in the DOM.
    await page.waitForFunction(s=>{
      const bubble=document.querySelector(s), body=bubble.closest('.wb-chat-body'), r=body.getBoundingClientRect();
      const walk=document.createTreeWalker(bubble,NodeFilter.SHOW_TEXT);let text=null,node;while((node=walk.nextNode()))if(node.textContent.trim())text=node;if(!text)return false;
      const line=document.createRange();line.setStart(text,text.length-1);line.setEnd(text,text.length);
      const tail=line.getBoundingClientRect(); return tail.bottom<=r.bottom+2&&tail.top>=r.top-2;
    },stream,{timeout:1800});
  }
  t.event('done',{ok:true,reply:head+body+next,artifacts:[]}); t.end();
  await page.waitForFunction(()=>!document.querySelector('.wb-k-chat .bubble.streaming') && document.querySelector('.wb-k-chat')?.innerText.includes('Flowers 90'));
  if(!baseline) {
    assert.equal(await page.locator(stage+' [data-bz-reply] strong').first().innerText(), 'green shoot');
    await coverSiteEdges(page,false); await shot(page, 'immersive-desktop-reply');
    const button=page.locator(stage+' .wb-item-bar .wb-item-max');
    const loc=await button.boundingBox(), c=geometry.c;
    assert(loc && loc.x<=c.x+60 && loc.y<=c.y+55,'Maximize control not at card’s top left');
    const scrollBefore=await page.evaluate(()=>scrollY);
    await button.click(); await page.locator(max).waitFor();
    const viewportMax=await verifyViewportMax(page);
    const mr=await page.locator(stage+' '+card).boundingBox(); await shot(page,'immersive-desktop-maximized');
    assert(mr.width>c.width && mr.width>=geometry.b.width*.96,'explicit maximize did not use full board width');
    for (const id of ['bzAgents','bzBrowse']) { assert(!await siteEdge(page,id).isVisible()); assert(!await page.locator('#'+id).isVisible()); }
    for (const edge of ['left','bottom']) assert(!await getEdge(page,edge).isVisible(),'edge was left visible in maximize: '+edge);
    await button.focus(); await page.keyboard.press('Escape');
    await page.locator(max).waitFor({state:'hidden'}); await ensureFirstNear(page,card);
    assert(Math.abs((await page.evaluate(()=>scrollY))-scrollBefore)<=2,'Restoring moved the document');
    await button.press('Enter'); await page.locator(max).waitFor();
    await button.press('Enter'); await page.locator(max).waitFor({state:'hidden'});
    await wheelGutter(page,card);
    await coverEdges(page,false);
    record('DESKTOP', {view:'1280×800',rightGap:geometry.gap,maxWidth:mr.width,maxHeight:viewportMax.bottom,pointerAndKeyboard:true});
  }
  await ctx.close();
}
// When a person leaves the near-full reader for the board, the ongoing answer must
// grow its original canvas card without taking focus back from whatever they do next.
async function exerciseOverview() {
  const {ctx,page}=await openBrowser();
  const i=turns.length, q='Tell me about the harvest.';
  await page.locator('#chatInput').click();
  await page.locator('#chatInput').fill(q);
  await page.locator('#chatInput').press('Enter');
  await until(()=>turns.length===i+1);
  const t=turns[i], first='Ready.';
  t.event('text',{t:first});
  await page.waitForSelector(stream); await wheelGutter(page, card);
  const outer=page.locator('.wb-world '+card), worldHeight=()=>outer.evaluate(n=>n.offsetHeight);
  const before=await worldHeight();
  const mid='\n\n'+Array.from({length:18},(_,n)=>'Harvest paragraph '+(n+1)+'.').join('\n\n');
  t.event('text',{t:mid});
  await page.waitForFunction(s=>document.querySelector(s)?.textContent.includes('paragraph 18'),stream);
  await until(async()=>await worldHeight()>before+16,{message:'The ordinary board card never grew as the new text arrived'});
  const after=await worldHeight();
  assert(!await page.locator(near).count(),'background streaming reopened the reader');
  const id=await page.evaluate(()=>window.BeeZillaWhiteboard.current().addCard({kind:'note',title:'Another subject',body:'I am working here.',user:true}).id);
  const other='.wb-card[data-id="'+id+'"]';
  await page.locator(other).click(); await waitActive(page,other);
  const next='\n\nLast piece.';
  t.event('text',{t:next});
  await page.waitForFunction(s=>document.querySelector(s)?.textContent.includes('Last piece.'),stream);
  t.event('done',{ok:true,reply:first+mid+next,artifacts:[]}); t.end();
  await page.waitForFunction(()=>!document.querySelector('.wb-k-chat .bubble.streaming') && document.querySelector('.wb-k-chat')?.textContent.includes('Last piece.'));
  await waitActive(page,other);
  assert.equal(await page.locator(card).count(),1,'unfocused in-flight conversation was duplicated');
  // A keyboard invocation must select the maximized item, not the previously focused note.
  await page.locator(stage+' .wb-item-back').click();
  const b=await page.evaluate(()=>window.BeeZillaWhiteboard.current().addCard({kind:'note',title:'Keyboard target',body:'Independent',user:true}).id);
  await page.locator(other).focus();
  await page.locator('.wb-world .wb-card[data-id="'+b+'"] > .wb-item-max').focus();
  await page.keyboard.press('Enter'); await page.locator(max).waitFor();
  const view=await page.evaluate(()=>window.BeeZillaWhiteboard.takeView());
  assert.equal(view.focus.id,b,'Keyboard maximize sent old focus to agent'); assert(!view.selected.includes(id));
  record('OVERVIEW',{before,after,lateMainTurnDidNotStealFocus:true}); await ctx.close();
}
async function exerciseSecondTurn() {
  const {ctx,page}=await openBrowser();
  const input=page.locator('#chatInput'), log=page.locator('.wb-k-chat #chatMessages');
  async function send(q) {
    const i=turns.length;
    await input.fill(q);
    await input.press('Enter');
    await until(()=>turns.length===i+1);
    return turns[i];
  }
  async function done(t,reply) {
    t.event('done',{ok:true,reply,artifacts:[]});t.end();
    await page.waitForFunction(()=>!document.querySelector('.bubble.streaming') && !document.querySelector('#chatSend').disabled);
  }
  await input.click();
  const t1=await send('Monday question?');
  t1.event('text',{t:'Monday answer.'});await log.locator('.streaming').filter({hasText:'Monday answer.'}).waitFor();
  await done(t1,'Monday answer.');
  const t2=await send('Tuesday question?');
  t2.event('text',{t:'Tuesday answer.'});await log.locator('.streaming').filter({hasText:'Tuesday answer.'}).waitFor();
  assert.equal(await log.locator('.streaming').evaluate(b=>b.previousElementSibling.textContent),'Tuesday question?');
  let more='\n\n'+Array.from({length:45},(_,i)=>'Line in Tuesday response '+i+'.').join('\n\n');
  t2.event('text',{t:more});await log.locator('.streaming').filter({hasText:'response 44.'}).waitFor();await sleepFrames(page);
  const before=await log.evaluate(l=>l.scrollTop);
  assert(before>400,'Failed to follow long second response: '+before);
  await log.hover(); await page.mouse.wheel(0,-320);
  await until(async()=>before-await log.evaluate(l=>l.scrollTop)>100);
  await page.waitForTimeout(200);
  const reading=await log.evaluate(l=>l.scrollTop);
  const increment='\n\nWhile I read.';t2.event('text',{t:increment});await log.locator('.streaming').filter({hasText:'While I read.'}).waitFor();
  await sleepFrames(page);const afterChunk=await log.evaluate(l=>l.scrollTop);
  assert(Math.abs(afterChunk-reading)<4,'Second stream moved reader');
  await done(t2,'Tuesday answer.'+more+increment);await sleepFrames(page);
  const afterDone=await log.evaluate(l=>l.scrollTop);
  assert(Math.abs(afterDone-reading)<4,'Final paint moved reader: '+JSON.stringify({reading,afterDone}));
  assert.equal(await log.locator('.me').first().innerText(),'Tuesday question?');
  assert.equal(await log.locator('.me').last().innerText(),'Monday question?');
  assert.deepEqual(errors,[]);record('SECOND TURN',{before,reading,afterChunk,afterDone});await ctx.close();
}
async function exerciseTouch(width, height) {
  const {ctx,page}=await openBrowser({viewport:{width,height},hasTouch:true,isMobile:true,deviceScaleFactor:2});
  await page.locator('#chatInput').tap(); await page.waitForSelector('.wb-canvas');
  await coverEdges(page,true);
  const id=await page.evaluate(()=>window.BeeZillaWhiteboard.current().addCard({kind:'note',title:'Touch target',body:'Tap to focus',user:true}).id);
  const target=page.locator('.wb-card[data-id="'+id+'"]');
  // Open the edit view explicitly, rather than letting Chromium's synthesized
  // tap/double-click decide which of two overlapping toolbars the test gets.
  await target.focus(); await target.press('Enter');
  const editor=page.getByRole('dialog',{name:'Edit Note'});
  const text=editor.getByRole('textbox',{name:'Text',exact:true});
  const draft='Still editing; keep this draft through full screen.';
  await text.fill(draft);
  await ensureFirstNear(page,'.wb-card[data-id="'+id+'"]');
  await coverSiteEdges(page,true); await shot(page,'immersive-touch-'+width+'x'+height);
  await editor.getByRole('button',{name:'Maximize Touch target',exact:true}).tap();
  await page.locator(max).waitFor(); await verifyViewportMax(page);
  const background=page.locator(stage+' .wb-item-bar .wb-item-max');
  assert(await background.evaluate(n=>{
    const r=n.getBoundingClientRect();
    if(!r.width||!r.height||getComputedStyle(n).visibility==='hidden') return true;
    return !n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }), 'The editor left the background reader control hittable in full screen');
  assert.equal(await text.inputValue(),draft);
  await editor.getByRole('button',{name:'Restore Touch target',exact:true}).tap();
  await page.locator(max).waitFor({state:'hidden'});
  assert.equal(await text.inputValue(),draft,'Restoring the editor replaced the draft');
  await editor.getByRole('button',{name:'Close',exact:true}).tap();
  await editor.waitFor({state:'hidden'});
  await page.locator(stage+' .wb-item-back').tap(); await page.locator(near).waitFor({state:'hidden'});
  assert.equal(await page.locator('.wb-card[data-id="'+id+'"]').count(),1);
  record('TOUCH',{width,height,device:'emulated Chromium',tabsMaxRestore:true}); await ctx.close();
}
async function exerciseNarrowPointer() {
  const {ctx,page}=await openBrowser({viewport:{width:390,height:844},hasTouch:false,isMobile:false,deviceScaleFactor:1});
  try {
    const input=await page.evaluate(()=>({width:innerWidth,fine:matchMedia('(pointer: fine)').matches,hover:matchMedia('(hover: hover)').matches,touches:navigator.maxTouchPoints}));
    assert.deepEqual(input,{width:390,fine:true,hover:true,touches:0});
    await page.locator('#chatInput').click();
    const lip=getEdge(page,'left');
    await lip.waitFor();
    await page.mouse.move(380,14);
    await edgeState(lip,false);
    const center=await lip.evaluate(n=>{
      const b=n.getBoundingClientRect();
      return {x:b.x+b.width/2,y:b.y+b.height/2,width:b.width,height:b.height,scroll:[scrollX,scrollY]};
    });
    assert(center.width>=24&&center.height>=24,'Narrow fine-mouse drawer lip is smaller than 24 CSS pixels');
    const hit=()=>lip.evaluate((n,p)=>n.contains(document.elementFromPoint(p.x,p.y)),center);
    assert(await hit(),'Narrow fine-mouse drawer lip center was already covered when folded');
    await page.evaluate(()=>{
      window.narrowPointerReceipt=[];
      for (const type of ['pointerdown','pointerup','click']) document.addEventListener(type,e=>{
        window.narrowPointerReceipt.push({
          type,trusted:e.isTrusted,pointer:e.pointerType,detail:e.detail,
          lip:!!e.target.closest('.wb-edge-tray[data-edge="left"] .wb-edge-tab'),
          toolbar:!!e.target.closest('.wb-edge-tray[data-edge="left"] .wb-toolbar'),
        });
      },{capture:true,once:true});
    });
    await page.mouse.move(center.x,center.y);
    await edgeState(lip,true);
    const reachable=await hit();
    // Real coordinates are deliberate: locator.click can scroll/retry and hide an interception.
    await page.mouse.click(center.x,center.y,{button:'left',clickCount:1});
    const events=await page.evaluate(()=>window.narrowPointerReceipt);
    await page.mouse.move(380,14);
    await sleepFrames(page);
    const expanded=await lip.getAttribute('aria-expanded');
    assert.deepEqual(await page.evaluate(()=>[scrollX,scrollY]),center.scroll,'Mouse hover and click scrolled the page');
    assert.deepEqual(events.map(e=>e.type),['pointerdown','pointerup','click']);
    assert(events.every(e=>e.trusted&&e.pointer==='mouse')&&events[2].detail===1,'Expected a single trusted mouse click');
    assert(reachable && events.every(e=>e.lip),'Narrow fine-mouse drawer lip lost its center after hover: '+JSON.stringify({center,events}));
    assert.equal(expanded,'true','One center click must pin the drawer after the pointer leaves');
    record('NARROW FINE POINTER',{width:390,centerPinsAfterHover:true,clicks:1});
  } finally { await ctx.close(); }
}

const baseline=process.env.BZ_PROBE_BASELINE==='1';
const suite=process.env.BZ_PROBE_SECTION || 'all';
try {
  browser=await chromium.launch({headless:true, ...(process.env.BZ_CHROMIUM_PATH ? {executablePath:process.env.BZ_CHROMIUM_PATH}:{}),args:['--disable-dev-shm-usage']});
  console.log('Chromium',browser.version());
  assert(['all','main','connected','second','overview','touch','narrow-pointer'].includes(suite),'unknown test section '+suite);
  if (suite==='narrow-pointer'||(!baseline&&suite==='all')) await exerciseNarrowPointer();
  if (suite==='all'||suite==='main') await exerciseMain(baseline);
  if (suite==='all'||suite==='connected') await exerciseConnected(baseline);
  if (!baseline && (suite==='all'||suite==='second')) await exerciseSecondTurn();
  if (!baseline && (suite==='all'||suite==='overview')) await exerciseOverview();
  if (!baseline && (suite==='all'||suite==='touch')) {
    const sizes=process.env.BZ_PROBE_TOUCH? [process.env.BZ_PROBE_TOUCH.split('x').map(Number)]:[[390,844],[360,740],[844,390]];
    for (const [w,h] of sizes) await exerciseTouch(w,h);
  }
  assert.equal(errors.length,0,'Page errors: '+errors.join('; '));
  if (!baseline) console.log('PASS: immersive board behavior; real browser with controlled local data');
} finally {
  if (browser) await browser.close();
  server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));
}
