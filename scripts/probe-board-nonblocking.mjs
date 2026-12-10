// Real /buzzy/talk Chromium regression. Fake account, microphone, and API replies;
// no browser provider, model, microphone device or external connection is used.
// node scripts/probe-board-nonblocking.mjs (optional BZ_CHROMIUM_PATH, BZ_PROBE_ROOT,
// BZ_NONBLOCKING_SECTION=voice|asr|browser|watch|touch, BZ_PROBE_BASELINE=1 for diagnostics,
// SHOTS=directory for optional screenshots of the fixture board).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = resolve(process.env.BZ_PROBE_ROOT || fileURLToPath(new URL('..', import.meta.url)));
const publicPath = join(root, 'public/buzzy');
assert(existsSync(join(publicPath, 'talk.html')), 'Talk page not found');
const BASELINE = process.env.BZ_PROBE_BASELINE === '1';
const shots=process.env.SHOTS;
if(shots)mkdirSync(shots,{recursive:true});
const shot=(page,name)=>shots&&page.screenshot({path:join(shots,name+'.png'),timeout:3500,animations:'disabled'});
const MIME = {'.css':'text/css','.html':'text/html','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.gif':'image/gif','.webp':'image/webp'};
const calls = { chats:[], transcribes:[], browser:[], screens:[] };
const browserBase = '/api/buzzy/nodes/browser';
const browserId = '1234567890abcdef1234567890abcdef';
const browserPath = browserBase+'/'+browserId;
let count = 0, openBrowserRun = null;
const server = createServer(async (req, res) => {
  const url = new URL(req.url,'http://localhost');
  const p = url.pathname;
  const send = payload => { res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(payload)); };
  const stream = body => {
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'}); res.flushHeaders();
    return {body, event:(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n'),end:()=>res.end()};
  };
  if (p.startsWith('/api/')) {
    const chunks = []; for await (const a of req) chunks.push(a);
    const raw = Buffer.concat(chunks);
    if (p === '/api/buzzy/transcribe' && req.method === 'POST') {
      calls.transcribes.push({wav:raw.toString('ascii',0,4)==='RIFF',partial:url.searchParams.has('partial'),send}); return;
    }
    const body = raw.length && req.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : {};
    if (p === '/api/auth/get-session') return send({user:{id:'board-qa',name:'Board tester',email:'board-test@example.invalid'},session:{id:'board-qa-session'}});
    if (p === '/api/buzzy/sessions' && req.method === 'POST') return send({session:{id:'sess_QABoard'+(++count)}});
    if (p.startsWith('/api/buzzy/sessions')) return send({sessions:[],messages:[]});
    if (p.startsWith('/api/buzzy/whiteboards/')) return send({ok:true,board:null});
    if (p === '/api/buzzy/chat' && req.method === 'POST') { calls.chats.push(stream(body)); return; }
    if (p === browserBase && req.method === 'GET') return send({ok:true,configured:true,secondsPerDay:3600,secondsLeft:3500,open:openBrowserRun});
    if (p === browserBase && req.method === 'POST') {
      calls.browser.push({method:'POST',op:'open',body}); return send({ok:true,id:browserId,joined:false});
    }
    if (p === browserPath+'/stream') { calls.screens.push(stream({})); return; }
    if (p.startsWith(browserPath)) {
      calls.browser.push({method:req.method,op:p.slice(browserPath.length+1)||'close',body}); return send({ok:true});
    }
    return send({ok:true,items:[],jobs:[],companies:[],agents:[],sessions:[],keys:[]});
  }
  const file = p === '/buzzy/talk' ? 'talk.html' : p.startsWith('/buzzy/') ? p.slice(7) : '';
  const local = file && !file.includes('..') && !file.startsWith('/') && join(publicPath,file);
  if (!local || !(extname(local) in MIME) || !existsSync(local)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200,{'Content-Type':MIME[extname(local)]});
  if(file !== 'talk.html'){res.end(readFileSync(local));return;}
  // The Nitro route injects nav into the full page at its actual body close.
  let html=readFileSync(local,'utf8'), at=html.lastIndexOf('</body>');
  if(!html.includes('/buzzy/nav.js') && at>=0) html=html.slice(0,at)+'<script src="/buzzy/nav.js" defer></script>'+html.slice(at);
  res.end(html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin = 'http://127.0.0.1:'+server.address().port;
let browser;
const errors=[], dialogs=[];
const until = async(fn,msg) => {
  for(let i=0;i<150;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,40));}
  assert.fail(msg);
};
const finish = (turn,reply)=>{turn.event('done',{ok:true,reply,artifacts:[]});turn.end();};
const alive=page=>page.waitForFunction(()=>!!window.BeeZillaWhiteboard && !document.querySelector('#chatInput').disabled);
const frame=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));

async function open(options={}) {
  const {voice,...browserOptions}=options;
  const ctx=await browser.newContext({viewport:{width:1280,height:800}, ...browserOptions});
  await ctx.route('**/*',r=>/^(?:data|blob):/.test(r.request().url()) || r.request().url().startsWith(origin+'/') ? r.continue() : r.abort());
  if(voice) await ctx.addInitScript(()=>{
    // Only the microphone and speech-service seams are faked. Audio capture,
    // WAV creation, dictation, and pause/send logic are the production path.
    let receiveSpeech, gain, channels=0, textSpoken=false;
    class LocalSpeech {
      start(){
        this.receive = result => this.onresult({results:[result],resultIndex:0});
        receiveSpeech=this.receive;
      }
      stop(){if(receiveSpeech===this.receive)receiveSpeech=null;queueMicrotask(()=>this.onend?.());}
      abort(){this.stop();}
    }
    window.SpeechRecognition=LocalSpeech;
    navigator.mediaDevices.getUserMedia=async()=>{
      const ac=new AudioContext();
      const oscillator=ac.createOscillator(), out=ac.createMediaStreamDestination();
      const level=ac.createGain();level.gain.value=textSpoken ? .16 : 0;
      oscillator.frequency.value=380;oscillator.connect(level).connect(out);oscillator.start();
      gain=level; channels++;
      const track=out.stream.getAudioTracks()[0], nativeStop=track.stop.bind(track);
      track.stop=()=>{if(track.readyState==='ended')return;nativeStop();channels--;if(gain===level)gain=null;void ac.close();};
      await ac.resume();
      return out.stream;
    };
    window.qaVoice={ready:()=>!!receiveSpeech&&channels===1,count:()=>channels,hear(text){
      textSpoken=true;
      if(gain) gain.gain.value=.16;
      if(!receiveSpeech)throw new Error('No recognizer ready');
      const result=[{transcript:text}];result.isFinal=false;
      receiveSpeech(result);
    }};
  });
  const page=await ctx.newPage();page.setDefaultTimeout(4500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{dialogs.push(d.message());void d.dismiss();});
  await page.goto(origin+'/buzzy/talk',{waitUntil:'domcontentloaded'}); await alive(page);
  return {page,ctx,input:page.locator('#chatInput'),mic:page.locator('#micBtn'),send:page.locator('#chatSend')};
}

async function voiceWhileWorking() {
  const {page,ctx,input,mic,send}=await open({voice:true});
  try {
    const n=calls.chats.length, b=calls.browser.length;
    await mic.click(); await page.waitForFunction(()=>window.qaVoice.ready());
    assert.match(await mic.innerText(),/Pause/i);
    await input.fill('Prepare the spring garden plan'); await input.press('Enter');
    const t=await until(()=>calls.chats[n],'the spoken chat never sent a request');
    assert.equal(t.body.voice,true);
    const node={id:'browser:fixture',title:'Read the garden layout',state:'running',detail:'Opening the layout',node:JSON.stringify({v:1,mode:'task',task:'Read the layout',steps:[]})};
    t.event('flow',node);
    t.event('text',{t:'I started preparing the garden plan.'});
    const log=page.locator('.wb-k-chat #chatMessages');
    await log.locator('.streaming').filter({hasText:'I started'}).waitFor();
    assert.equal(await page.locator('.wb-k-browser').count(),1);
    // Silence with the actual spoken-reply wire format: the app schedules it
    // in WebAudio and enters "speaking" without making a sound or using TTS.
    const pcm={b64:Buffer.alloc(24000*2).toString('base64')};
    t.event('audio',pcm);
    await page.waitForFunction(()=>window.BeeZillaVoice.state().speaking);
    await mic.click(); await page.waitForFunction(()=>window.qaVoice.count()===0);
    assert.match(await mic.innerText(),/Continue/i);
    if(BASELINE){console.log('BASELINE pause while response is open:',await input.evaluate(e=>({disabled:e.disabled,readOnly:e.readOnly})));return;}
    assert(await input.isEditable(),'Pause still leaves the draft locked while prior work runs');
    const status=page.locator('#chatSendStatus');
    assert(await status.isVisible(),'the disabled Send control did not explain that typing is still available');
    assert.match(await status.innerText(),/draft|finish|working|send/i);
    await input.click(); await page.keyboard.type('Use the sheltered rows');
    assert.equal(t.body.liveClarification,true,'Voice turn did not opt into in-progress questions');
    const question=page.locator('.bz-live-clarification');
    const ask={attemptId:t.body.attemptId,sessionId:t.body.sessionId,question:'Which rows would you prefer?'};
    t.event('clarification',{...ask,attemptId:'att_otherAttempt'});
    t.event('clarification',{...ask,sessionId:'sess_otherSession'});
    t.event('flow',{...node,detail:'Checking where each row lies'});
    t.event('text',{t:' I can adjust the seed list in the meantime.'});
    t.event('audio',pcm);
    await log.locator('.streaming').filter({hasText:'adjust the seed list'}).waitFor();
    assert.equal(await question.count(),0,'A stale attempt or wrong conversation displayed a live question');
    assert(!await page.evaluate(()=>window.BeeZillaVoice.state().speaking),'an old audio chunk restarted the paused voice');
    t.event('clarification',ask);
    await question.getByText(ask.question,{exact:true}).waitFor();
    assert(await input.evaluate(e=>document.activeElement===e),'An optional question stole keyboard focus');
    const answer=question.locator('textarea'), move=question.getByRole('button',{name:'Move answer to chat'});
    await answer.fill('Lead with wind protection.'); await answer.press('Enter');
    assert(await move.isDisabled(),'The question let a draft into the active turn');
    await shot(page,'draft-while-working');
    assert.equal(await input.inputValue(),'Use the sheltered rows','in-flight question replaced the draft');
    assert(await send.isDisabled(),'UI allowed a duplicate in-flight send');
    assert.equal(await page.locator('.wb-nwin-browser').count(),0,'background progress opened a browser viewer');
    assert.equal(calls.browser.length,b,'background progress created or joined a browser on its own');
    await input.press('Enter'); // busy: neither a second send nor a hidden queue
    assert.equal(await input.inputValue(),'Use the sheltered rows');
    await mic.click(); await page.waitForFunction(()=>window.qaVoice.ready());
    assert.match(await mic.innerText(),/Pause/i);
    assert.equal(await input.inputValue(),'Use the sheltered rows','Continue lost the typed words');
    await mic.click(); await page.waitForFunction(()=>window.qaVoice.count()===0);
    finish(t,'I started preparing the garden plan. I can adjust the seed list in the meantime.');
    await until(async()=>await send.isEnabled(),'Send did not unlock after the prior turn');
    assert.equal(calls.chats.length,n+1,'Pause, Continue or busy Enter silently sent a follow-up');
    assert.match(await answer.inputValue(),/Lead with wind protection/);
    await move.click();
    assert.equal(await input.inputValue(),'Use the sheltered rows');
    await send.click();
    const follow=await until(()=>calls.chats[n+1],'explicit Send did not send the retained draft');
    assert.equal(follow.body.message,'Use the sheltered rows');
    finish(follow,'The sheltered rows are marked.');
    await log.getByText('The sheltered rows are marked.').waitFor();
    assert.equal(calls.chats.length,n+2,'follow-up sent more than once');
    console.log('PASS voice: native typing + live question during work; Pause and Continue keep draft; explicit Send exactly once');
  } finally { await ctx.close(); }
}

async function delayedSpeech() {
  const {page,ctx,input,mic,send}=await open({voice:true});
  try {
    const n=calls.chats.length, a=calls.transcribes.length;
    await mic.click(); await page.waitForFunction(()=>window.qaVoice.ready());
    await page.evaluate(()=>window.qaVoice.hear('plant some peas'));
    await until(async()=>await input.inputValue()==='plant some peas','no interim transcript in draft');
    await page.waitForFunction(()=>window.BeeZillaVoice.state().capture.speechSeen);
    // Real capture rejects clips under 300 ms before sending them to transcribe.
    await page.waitForTimeout(420);
    await mic.click();
    const held=await until(()=>calls.transcribes.slice(a).find(x=>!x.partial),'Pause did not upload the captured WAV for final transcription');
    assert(held.wav,'expected WAV capture, not a direct dictation-state stub');
    assert.match(await mic.innerText(),/Continue/i);
    if(BASELINE){console.log('BASELINE pause while ASR is open:',await input.evaluate(e=>({disabled:e.disabled,readOnly:e.readOnly,value:e.value})));held.send({ok:true,text:'Plant some peas.'});return;}
    assert(await input.isEditable(),'Pause locked the input until the transcriber replied');
    assert.equal(await input.inputValue(),'plant some peas','visible interim words disappeared');
    await input.click(); await input.press('ControlOrMeta+End');
    await page.keyboard.type(' near the old wall');
    const edited=await input.inputValue();
    assert.equal(edited,'plant some peas near the old wall');
    held.send({ok:true,text:'Plant some peas.'});
    await page.waitForFunction(()=>document.querySelector('#chatInput').readOnly===false);
    await frame(page);
    const after=await input.inputValue();
    assert.match(after,/plant some peas/i,'late ASR lost the spoken words');
    assert.match(after,/near the old wall/,'late ASR overwrote new typing');
    assert.equal((after.match(/plant some peas/gi)||[]).length,1,'late ASR duplicated the spoken words');
    assert.equal(calls.chats.length,n,'Pause or late ASR auto-sent a message');
    await send.click();
    const t=await until(()=>calls.chats[n],'explicit Send did not send edited speech');
    assert.equal(t.body.message,after.trim());
    finish(t,'Peas are planned near the wall.');
    await page.locator('#chatMessages').getByText('Peas are planned near the wall.').waitFor();
    console.log('PASS ASR: real WAV round-trip; Pause unlocks immediately, late final keeps edited draft');
  } finally { await ctx.close(); }
}

async function placeBrowser(page,touch) {
  await page.locator('#chatInput').click();
  const board=page.locator('.wb-canvas');await board.waitFor();
  if(touch){
    const tab=page.locator('.wb-edge-tray[data-edge="left"] .wb-edge-tab');
    await tab.tap(); await page.locator('.wb-tool[data-group="agent"]').tap();
    await page.locator('.wb-fly-item[data-tool="browser"]').tap();
  } else {await board.focus();await page.keyboard.press('b');}
  const r=await board.boundingBox();
  const pos=await page.evaluate(({x,y,width,height})=>{
    for(const yy of [.67,.79,.52,.38])for(const xx of [.73,.62,.86,.48]){
      const px=x+width*xx,py=y+height*yy;
      const el=document.elementFromPoint(px,py);
      if(el?.closest('.wb-canvas') && !el.closest('.wb-card,.wb-edge-tab,.wb-item-stage')) return {x:px,y:py};
    }
    return null;
  },r);
  assert(pos,'No free board space to place the Browser skill');
  if(touch) await page.touchscreen.tap(pos.x,pos.y); else await page.mouse.click(pos.x,pos.y);
}
const pictureFrame=page=>page.evaluate(()=>{
  const c=document.createElement('canvas'); c.width=16;c.height=10;
  const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,16,10);
  return c.toDataURL('image/jpeg').split(',')[1];
});
async function browserInline(touch=false) {
  const {page,ctx}=await open(touch?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}:{});
  const click=loc=>touch?loc.tap():loc.click();
  try {
    const b=calls.browser.length,s=calls.screens.length;
    await placeBrowser(page,touch);
    const outer=page.locator('.wb-k-browser'), shell=page.locator('.wb-nwin-browser');
    await shell.waitFor(); const id=await outer.getAttribute('data-id');
    const placement=await shell.evaluate(el=>({owner:el.closest('.wb-card')?.dataset.id||null,position:getComputedStyle(el).position,role:el.getAttribute('role'),offset:el.getBoundingClientRect().toJSON()}));
    if(BASELINE){console.log('BASELINE browser placement:',JSON.stringify(placement));return;}
    assert.equal(placement.owner,id,'Browser skill escaped the board card');
    assert.notEqual(placement.position,'fixed','Browser skill remains a floating overlay');
    assert.notEqual(placement.role,'dialog','Browser skill still has modal semantics');
    assert.equal(calls.browser.length,b,'Just opening the controls started a real browser');
    const task=shell.locator('.wb-nw-taskin');await task.fill('Read the heading on the fixture welcome page.');
    await click(shell.getByRole('button',{name:'Run it now'}));
    const remote=await until(()=>calls.screens[s],'Browser UI did not attach to its local fixture stream');
    remote.event('hello',{steps:[],url:'https://welcome.example.invalid/',title:'Welcome',where:{kind:'datacenter',ip:'192.0.2.20'}});
    const request=await until(()=>calls.browser.slice(b).find(x=>x.op==='run'),'Run did not send its request');
    assert.equal(request.body.nodeId,id,'work reached the wrong board card');
    assert.equal(request.body.node.task,'Read the heading on the fixture welcome page.');
    remote.event('run',{state:'start',kind:'task',nodeId:id});
    remote.event('act',{i:0,say:'Reading welcome heading',state:'running'});
    await shell.getByText('Reading welcome heading').waitFor();
    remote.event('frame',{b64:await pictureFrame(page)});
    await page.waitForFunction(()=>document.querySelector('.wb-nw-canvas').getContext('2d').getImageData(10,10,1,1).data[0]>230);
    const stop=shell.getByRole('button',{name:'Stop',exact:true});
    await shot(page,touch?'running-browser-touch':'running-browser-desktop');
    // The card's existing maximize button is the only route to a full-screen view.
    assert.equal(await page.locator('.wb-panel.wb-item-maximized').count(),0,'Browser unexpectedly maximized itself');
    await click(outer.locator(':scope > .wb-item-max'));
    const max=page.locator('.wb-panel.wb-item-maximized');await max.waitFor();
    assert(await max.evaluate((panel,id)=>{
      const r=panel.getBoundingClientRect();
      return Math.abs(r.x)<3 && Math.abs(r.y)<3 && Math.abs(r.right-innerWidth)<3 && Math.abs(r.bottom-innerHeight)<3
        && panel.querySelector('.wb-item-stage .wb-nwin-browser')?.closest('.wb-card')?.dataset.id===id;
    },id),'Maximize detached the browser from its own card or left website chrome visible');
    assert(await stop.isVisible(),'Stop disappeared while the Browser card was maximized');
    await click(max.locator('.wb-item-bar .wb-item-max'));await max.waitFor({state:'hidden'});
    assert.equal(calls.screens.length,s+1,'Maximize or Restore reconnected the live Browser unnecessarily');
    await click(stop); await until(()=>calls.browser.slice(b).filter(x=>x.op==='stop').length===1,'Stop was not usable inside its card');
    remote.event('run',{state:'done',result:{nodeId:id,kind:'task',ok:false,stopped:true,note:'Fixture stopped'}});
    await shell.getByText('Fixture stopped').waitFor();
    const collapse=shell.locator('.wb-nwin-x');
    await click(collapse); await shell.waitFor({state:'hidden'});
    assert.equal(await outer.count(),1,'Collapse deleted the Browser skill card');
    await click(outer.locator('.wb-nd-btn'));
    await shell.waitFor();
    assert.equal(await task.inputValue(),'Read the heading on the fixture welcome page.','Collapse lost the job text');
    assert.equal(calls.browser.slice(b).filter(x=>x.op==='run').length,1,'Returning to the card ran the task again');
    assert.equal(await page.locator('.wb-nwin-browser').count(),1,'Browser UI duplicated outside the board');
    console.log('PASS browser'+(touch?' touch':' desktop')+': inline card and canvas, maximize/restore, Stop, collapse and reopen');
  } finally {await ctx.close();}
}

async function watchExistingBrowser() {
  const {page,ctx,input}=await open();
  try {
    const n=calls.chats.length, b=calls.browser.length, s=calls.screens.length;
    await input.click();await input.fill('Read the welcome heading on the test page');await input.press('Enter');
    const t=await until(()=>calls.chats[n],'no chat request for background work');
    const id='browser:watch-fixture';
    openBrowserRun={id:browserId,busy:true};
    t.event('flow',{id,state:'running',title:'Welcome reader',detail:'Reading the heading',node:JSON.stringify({v:1,mode:'task',task:'Read the heading',steps:[]})});
    const card=page.locator('.wb-k-browser').filter({hasText:'Welcome reader'});
    await card.waitFor({state:'attached'});
    assert.equal(calls.screens.length,s,'progress alone attached to the remote browser');
    assert.equal(await page.locator('.wb-nwin-browser').count(),0,'progress alone opened a blocker');
    const back=page.locator('.wb-item-stage .wb-item-back');
    if(await back.isVisible()) await back.click();
    await card.locator('.wb-nd-btn').click();
    const shell=card.locator('.wb-nwin-browser');await shell.waitFor();
    const foreign=await until(()=>calls.screens[s],'Watch did not attach to the running fixture');
    foreign.event('hello',{steps:[],url:'https://unrelated.example.invalid/',run:{kind:'task',nodeId:'browser:unrelated',acts:[{i:0,say:'Unrelated work'}]}});
    foreign.event('frame',{b64:await pictureFrame(page)});
    await shell.getByText(/no live browser job for this card/i).waitFor();
    assert(!await shell.locator('.wb-nw-canvas').isVisible(),'Wrong card rendered another job’s browser frame');
    assert.equal(await shell.getByText('Unrelated work').count(),0,'Wrong card displayed another job’s actions');
    assert(!await shell.getByRole('button',{name:'Stop',exact:true}).isVisible(),'Wrong card could stop another job');
    assert(!calls.browser.slice(b).some(x=>['open','stop','close','run'].includes(x.op)),'Watch mutated the unrelated job');
    await shell.locator('.wb-nwin-x').click();
    await shell.waitFor({state:'hidden'});
    await card.locator('.wb-nd-btn').click();
    const same=await until(()=>calls.screens[s+1],'Watch did not reconnect after dismissing foreign work');
    same.event('hello',{steps:[],url:'https://welcome.example.invalid/',run:{kind:'task',nodeId:id,acts:[{i:0,say:'Checking the welcome heading',state:'running'}]}});
    await shell.getByText('Checking the welcome heading').waitFor();
    assert(await shell.getByRole('button',{name:'Stop',exact:true}).isVisible(),'Owner cannot stop the watched job');
    await shell.locator('.wb-nwin-x').click();await shell.waitFor({state:'hidden'});
    assert(!calls.browser.slice(b).some(x=>['open','stop','close','run'].includes(x.op)),'Collapsing a watched browser cancelled or duplicated the job');
    finish(t,'Welcome heading received.');
    await page.locator('#chatMessages').getByText('Welcome heading received.').waitFor({state:'attached'});
    console.log('PASS watch: explicit, read-only attach; foreign frame/Stop blocked; closing the viewer leaves work running');
  } finally {openBrowserRun=null;await ctx.close();}
}

try {
  const executablePath=process.env.BZ_CHROMIUM_PATH;
  browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:['--disable-dev-shm-usage','--autoplay-policy=no-user-gesture-required']});
  console.log('Chromium',browser.version());
  const section=process.env.BZ_NONBLOCKING_SECTION||'all';
  assert(['all','voice','asr','browser','watch','touch'].includes(section),'unknown section: '+section);
  if(section==='all'||section==='voice') await voiceWhileWorking();
  if(section==='all'||section==='asr') await delayedSpeech();
  if(section==='all'||section==='browser') await browserInline();
  if(!BASELINE && (section==='all'||section==='watch')) await watchExistingBrowser();
  if(!BASELINE && (section==='all'||section==='touch')) await browserInline(true);
  assert.deepEqual(errors,[],'Browser page errors');
  assert.deepEqual(dialogs,[],'A blocking browser dialog opened');
} finally {
  if(browser) await browser.close();
  server.closeAllConnections(); await new Promise(r=>server.close(r));
}
