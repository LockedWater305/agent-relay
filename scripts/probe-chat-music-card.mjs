// Talk's real typed/voice SSE and board. A generated WAV supplies actual media
// playback in Chromium without a model, external generator, or account.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root=resolve(process.env.BZ_PROBE_ROOT || fileURLToPath(new URL('../',import.meta.url)), 'public/buzzy');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.gif':'image/gif','.webp':'image/webp','.svg':'image/svg+xml'};
const turns=[], assets=[], errors=[];
let session=0;
const track=Buffer.alloc(44+8*8000*2);
track.write('RIFF'); track.writeUInt32LE(track.length-8,4); track.write('WAVEfmt ',8);
track.writeUInt32LE(16,16); track.writeUInt16LE(1,20); track.writeUInt16LE(1,22);
track.writeUInt32LE(8000,24); track.writeUInt32LE(16000,28); track.writeUInt16LE(2,32); track.writeUInt16LE(16,34);
track.write('data',36); track.writeUInt32LE(track.length-44,40);
for(let i=0;i<8*8000;i++) track.writeInt16LE(Math.round(500*Math.sin(i*Math.PI*.11)),44+i*2);
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://fixture').pathname;
  const send=data=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(/^\/api\/buzzy\/assets\/\d+$/.test(path)){
    assets.push(path);res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':track.length});return res.end(track);
  }
  if(path.startsWith('/api/')){
    const parts=[];for await(const p of req)parts.push(p);
    const body=parts.length&&req.headers['content-type']?.includes('application/json')?JSON.parse(Buffer.concat(parts).toString()):{};
    if(path==='/api/auth/get-session')return send({user:{id:'local-music-qa',name:'Music tester'},session:{id:'local-music-session'}});
    if(path==='/api/buzzy/sessions'&&req.method==='POST')return send({session:{id:'sess_MusicFixture'+(++session)}});
    if(path.startsWith('/api/buzzy/whiteboards/'))return send({ok:true,board:null});
    if(path==='/api/buzzy/chat'&&req.method==='POST'){
      const json=body.message.startsWith('Fallback');
      if(!json){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.flushHeaders();}
      turns.push({body,send,event:(event,data)=>res.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n'),end:()=>res.end()});return;
    }
    return send({ok:true,items:[],sessions:[],messages:[],agents:[],companies:[],jobs:[],keys:[]});
  }
  const part=path==='/buzzy/talk'?'talk.html':path.startsWith('/buzzy/')?path.slice(7):'';
  const file=part&&!part.includes('..')&&!part.startsWith('/')?join(root,part):'';
  if(!file||!MIME[extname(file)]||!existsSync(file)){res.writeHead(404);return res.end();}
  res.writeHead(200,{'Content-Type':MIME[extname(file)]});
  if(part!=='talk.html')return res.end(readFileSync(file));
  let html=readFileSync(file,'utf8'), at=html.lastIndexOf('</body>');
  if(!html.includes('<script src="/buzzy/nav.js"')&&at>=0)html=html.slice(0,at)+'<script src="/buzzy/nav.js" defer></script>'+html.slice(at);
  res.end(html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,hint)=>{for(let k=0;k<150;k++){const got=await fn();if(got)return got;await pause(30);}throw Error(hint);};
const finish=(t,result)=>{t.event('done',result);t.end();};
const playFlow=(id,state,extra={})=>({kind:'output',id,state,parent:'agent',title:'Music',contentType:'audio/mpeg',...extra});
const success=(id,url,name='test-track.wav')=>({ok:true,reply:'The track is ready.',audio:{url,name,type:'audio/wav'},music:{ok:true,flowId:id,url,durationMs:8000},artifacts:[{kind:'audio',url,name,contentType:'audio/wav'}],jobId:'job_music_fixture'});
const failure=(id,error)=>({ok:false,reply:error,error,music:{ok:false,flowId:id,error,code:'generation_failed'}});
let browser;
async function open(voice){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  if(voice)await ctx.addInitScript(()=>localStorage.setItem('bz_voice_replies','1'));
  await ctx.route('**/*',r=>/^(data|blob):/.test(r.request().url())||r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(5000);
  await page.goto(origin+'/buzzy/talk',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!window.BeeZillaChatMusic&&!document.getElementById('chatInput').disabled);
  return {page,ctx};
}
async function send(page,msg){
  const before=turns.length, input=page.locator('#chatInput');
  await input.fill(msg); await input.press('Enter');
  return until(()=>turns[before],'No chat request for '+msg);
}
const tile=(page,id)=>page.locator('#chatMessages [data-bz-music="'+id+'"]');
async function exerciseTyped(){
  const {page,ctx}=await open(false);
  const id='out:music:music-one', url='/api/buzzy/assets/301';
  const t=await send(page,'Compose a synth loop');
  assert.equal(t.body.stream,true);
  const startFiles=assets.length;
  t.event('flow',playFlow(id,'running',{detail:'Composing 8 seconds of audio…'}));
  const card=tile(page,id);await card.getByText('Composing 8 seconds of audio…').waitFor();
  const allTracks=page.locator('.wb-k-track');
  await allTracks.waitFor({state:'attached'});
  assert.equal(await allTracks.count(),1);
  assert.equal(await card.locator('audio').count(),0,'Loading tile attempted to play');
  assert.equal(assets.length,startFiles,'Loading guessed or fetched an asset');
  const boardId=await allTracks.getAttribute('data-id');
  t.event('flow',playFlow(id,'done',{url}));
  const audio=card.locator('audio');await audio.waitFor({state:'attached'});
  await card.getByRole('button',{name:/^Play/}).click();
  await until(async()=>await audio.evaluate(a=>a.currentTime>.15&&!a.paused),'Inline track did not play');
  await audio.evaluate(a=>{a.dataset.fixtureNode='same-audio';});
  assert.equal(await allTracks.getAttribute('data-id'),boardId);
  t.event('flow',playFlow(id,'done',{url})); // duplicate terminal event must be idempotent
  finish(t,success(id,url));
  await page.locator('#chatMessages [data-bz-reply]').filter({hasText:'The track is ready.'}).waitFor();
  assert.equal(await tile(page,id).count(),1);
  assert.equal(await allTracks.count(),1);
  assert.equal(await audio.getAttribute('data-fixture-node'),'same-audio','Final rendering rebuilt playback');
  assert.equal(await audio.evaluate(a=>a.paused),false,'Final rendering stopped an already-playing track');
  assert.equal(await tile(page,id).getByRole('link',{name:'Open studio →'}).getAttribute('href'),'/buzzy/studio?job=job_music_fixture');
  await page.waitForFunction(()=>!document.getElementById('chatSend').disabled);
  const failId='out:music:music-two', error='Music generation was refused.';
  const nope=await send(page,'Compose another synth loop');
  nope.event('flow',playFlow(failId,'running'));
  await tile(page,failId).getByText(/Composing/).waitFor();
  nope.event('flow',playFlow(failId,'failed',{detail:error}));
  await tile(page,failId).getByText(error,{exact:true}).waitFor();
  finish(nope,failure(failId,error));
  await page.waitForFunction(()=>!document.getElementById('chatSend').disabled);
  assert.equal(await tile(page,failId).getByText(error,{exact:true}).count(),1);
  assert.equal(await tile(page,failId).locator('audio, .bzw-making').count(),0);
  assert.equal(await page.locator('.wb-k-track.wb-s-failed .wb-err').innerText(),error);
  assert.equal(await allTracks.count(),2,'New music reused or duplicated the old card');
  assert.equal(await card.locator('audio').getAttribute('src'),url);
  assert.equal(await page.locator('#chatMessages .bz-music-card').count(),2);
  console.log('PASS typed music: visible pre-result; real playable audio on same node; terminal dedup; independent failure tile');
  await ctx.close();
}
async function exerciseVoiceAndJson(){
  const {page,ctx}=await open(true);
  const id='out:music:voice-one', url='/api/buzzy/assets/302';
  const t=await send(page,'Compose a voice-side loop');
  assert.equal(t.body.voice,true);
  t.event('flow',playFlow(id,'running'));await tile(page,id).getByText(/Composing/).waitFor();
  finish(t,success(id,url)); // only the final response carries the asset
  await tile(page,id).getByRole('button',{name:/^Play/}).waitFor();
  await page.waitForFunction(()=>!document.getElementById('chatSend').disabled);
  assert.equal(await page.locator('.wb-k-track').count(),1);
  const fallbackId='out:music:voice-refused', error='Music is unavailable in this privacy mode.';
  const fallback=await send(page,'Fallback privacy refusal');
  fallback.send(failure(fallbackId,error));
  await tile(page,fallbackId).getByText(error,{exact:true}).waitFor();
  assert.equal(await tile(page,fallbackId).locator('audio, .bzw-making').count(),0);
  assert.equal(await page.locator('.wb-k-track.wb-s-failed').count(),1);
  console.log('PASS voice music: live indicator, result-only terminal update, JSON refusal without misleading player');
  await ctx.close();
}
try{
  browser=await chromium.launch({headless:true,...(process.env.BZ_CHROMIUM_PATH?{executablePath:process.env.BZ_CHROMIUM_PATH}:{}),args:['--disable-dev-shm-usage']});
  console.log('Chromium',browser.version());
  await exerciseTyped();await exerciseVoiceAndJson();assert.deepEqual(errors,[]);
}finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
