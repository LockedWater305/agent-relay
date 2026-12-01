// Actual renderer entry points and real Blob/object-URL bytes for local drop,
// paste, pack download / restore; the DOM and file chooser are synthetic.
// Node object URLs live per thread; explicit revocation models document loss.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture,drain} from './test-sketch-save.mjs';
const empty=()=>({version:1,images:[],strokes:[]});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9SYAAAAASUVORK5CYII=','base64');
function platform(f) {
 const observed={urls:[],downloads:[],localLookups:[]},h=f.h.context;
 const baseFetch=h.fetch;h.fetch=(url,opts)=>{if(typeof url==='string'&&url.startsWith('blob:')){
   observed.localLookups.push(url);assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');return fetch(url,opts);}return baseFetch(url,opts);};
 h.Blob=Blob;h.TextEncoder=TextEncoder;h.TextDecoder=TextDecoder;h.DataView=DataView;h.Uint8Array=Uint8Array;h.ArrayBuffer=ArrayBuffer;
 h.URL=class extends URL {static createObjectURL(blob){const u=URL.createObjectURL(blob);observed.urls.push(u);return u;}};
 h.Image=class {set src(v){this.url=v;queueMicrotask(()=>{this.naturalWidth=1;this.naturalHeight=1;this.onload?.();});}};
 const create=f.h.document.createElement.bind(f.h.document);
 f.h.document.createElement=tag=>{const el=create(tag);if(tag==='img')Object.defineProperty(el,'src',{get(){return this.getAttribute('src')||'';},set(v){this.setAttribute('src',v);}});
   if(tag==='a')el.click=()=>{observed.downloads.push({url:el.href,name:el.download});};return el;};
 return observed;
}
function placeFile(f,p,file,method){
 if(method==='paste')f.event('paste',{clipboardData:{items:[{type:file.type,getAsFile:()=>file}]}});
 else p.stage.dispatch('drop',{clientX:61,clientY:75,dataTransfer:{files:[file]}});
}
// WebCrypto and disk I/O run off the JS event loop. Counting a fixed number
// of setImmediate turns can exhaust the test before either worker is scheduled.
async function until(check){const end=performance.now()+5000;do{
 await drain();if(check())return;await new Promise(resolve=>setTimeout(resolve,2));
 }while(performance.now()<end);assert.fail('operation did not finish within five seconds');}
for(const method of ['drop','paste'])test('local reference '+method+': bytes reopen from an explicit portable pack without entering project saves',async t=>{
 const f=await fixture(t,empty());let io=platform(f),p=await f.mount();t.after(()=>{for(const u of io.urls)URL.revokeObjectURL(u);});
 const src=new Blob([png],{type:'image/png'});placeFile(f,p,src,method);await drain();await p.draw();await p.save();
 const saved=structuredClone(f.data().board),key=saved.images[0].url;
 assert.ok(key.startsWith('blob:'),'project stores only the transient reference');assert.equal(await (await fetch(key)).arrayBuffer().then(x=>Buffer.from(x).equals(png)),true);
 assert.ok(p.el('exportRefs'),'the user is offered a way to keep the private pixels before leaving');
 assert.equal(p.el('localRefsBar').hidden,false);assert.match(p.el('localRefsNote').textContent,/separate|pack/i);
 const callsBefore=f.uiRequests.length;p.el('exportRefs').click();await until(()=>io.downloads.length===1);
 const download=await(await fetch(io.downloads[0].url)).blob();assert.match(io.downloads[0].name,/\.bzrefs$/);
 const dir=await mkdtemp(join(tmpdir(),'beezilla-refpack-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const path=join(dir,io.downloads[0].name);await writeFile(path,Buffer.from(await download.arrayBuffer()));
 assert.equal(f.uiRequests.length,callsBefore,'export is local, not an upload');
 for(const u of io.urls)URL.revokeObjectURL(u);
 await assert.rejects(fetch(key));
 p=await f.resetDocument();io=platform(f);await drain();
 const pack=new Blob([await readFile(path)],{type:'application/octet-stream'});
 assert.equal(p.el('localRefsBar').hidden,false);assert.match(p.el('localRefsNote').textContent,/missing|unavailable|not attached/i);
 const calls=f.uiRequests.length,chooser=p.el('refPackFile');chooser.files=[pack];chooser.dispatch('change');
 await until(()=>/restored/i.test(p.el('status').textContent));assert.equal(f.uiRequests.length,calls,'restore makes no network request or board save');
 const runtime=p.el('layers').children[0].children[0].src;assert.notEqual(runtime,key);
 assert.deepEqual(Buffer.from(await(await fetch(runtime)).arrayBuffer()),png);
 assert.equal(p.el('layers').children[0].style.left,saved.images[0].x+'px');
 assert.equal(p.el('layers').children[0].style.top,saved.images[0].y+'px');
 await p.draw();await p.save();assert.deepEqual(f.data().board.images,saved.images,'never publish restored bytes or temporary replacement IDs');
 for(const req of f.uiRequests){const text=JSON.stringify(req);assert.ok(!text.includes('iVBORw0K'));assert.ok(!text.includes(createHash('sha256').update(png).digest('hex')));}
});

test('local reference legacy board: owner reattaches an original file in place; other image, layout and database are untouched',async t=>{
 const original=new Blob([png],{type:'image/png'}),expired=URL.createObjectURL(original);URL.revokeObjectURL(expired);
 await assert.rejects(fetch(expired));const board={version:1,strokes:[],images:[
   {id:'local-old',x:47,y:82,w:111,h:94,url:expired,legacy:{retain:true}},
   {id:'stable',x:123,y:97,w:22,h:34,url:'/synthetic/other.png'}
 ]};
 const f=await fixture(t,board),io=platform(f);t.after(()=>io.urls.forEach(u=>URL.revokeObjectURL(u)));
 const p=await f.mount(),wrap=p.el('layers').children[0],other=p.el('layers').children[1];
 assert.equal(other.children.length,2,'ordinary asset did not acquire an attachment picker');
 assert.equal(wrap.children[2].textContent,'Choose original');const before=f.uiRequests.length;
 wrap.children[2].click();const picker=p.el('relinkFile');picker.files=[original];picker.dispatch('change');
 await until(()=>/reattached in place/i.test(p.el('status').textContent));
 const now=p.el('layers').children[0];assert.equal(now.style.width,'111px');assert.equal(now.style.height,'94px');
 assert.equal(now.style.left,'47px');assert.equal(now.style.top,'82px');
 assert.deepEqual(Buffer.from(await(await fetch(now.children[0].src)).arrayBuffer()),png);
 assert.equal(f.uiRequests.length,before);assert.deepEqual(f.data().board,board);
 await p.draw();await p.save();assert.deepEqual(f.data().board.images,board.images);
});

function bytePack(entries,tail=new Uint8Array()) {
 const json=new TextEncoder().encode(JSON.stringify(entries.map(({body,...rest})=>rest)));
 const len=new Uint8Array(4);new DataView(len.buffer).setUint32(0,json.length);
 return new Blob(['BZREF1\r\n',len,json,...entries.map(x=>x.body),tail],{type:'application/octet-stream'});
}
const row=(key,body=png)=>({key,type:'image/png',size:body.length,sha256:createHash('sha256').update(body).digest('hex'),body});
for(const issue of ['unrelated-pack','corrupt-second','trailing','duplicate','unknown-type','empty','remote-url','oversize','negative-length'])
test('local reference pack rejects '+issue+' without partial attachment or network writes',async t=>{
 const a='blob:stored-A',b='blob:stored-B',src={...empty(),images:[a,b].map((url,i)=>({url,x:20*i,y:25,w:22,h:61}))};
 const f=await fixture(t,src),io=platform(f),p=await f.mount(),before=f.uiRequests.length;let rows=[row(a),row(b)],pack;
 if(issue==='unrelated-pack')rows=[row('blob:other')];
 if(issue==='corrupt-second')rows[1].sha256='0'.repeat(64);
 if(issue==='duplicate')rows[1].key=a;
 if(issue==='unknown-type')rows[1].type='text/html';
 if(issue==='empty')rows=[];
 if(issue==='remote-url')rows[1].key='https://example.invalid/private-image';
 if(issue==='negative-length')rows[1].size=-10;
 pack=issue==='oversize'?{size:123456789123,slice(){assert.fail('oversized input should be rejected before reading any content');}}:
   bytePack(rows,issue==='trailing'?new Uint8Array([42]):undefined);
 const picker=p.el('refPackFile');picker.files=[pack];picker.dispatch('change');await until(()=>/could not open image pack/i.test(p.el('status').textContent));
 assert.equal(f.uiRequests.length,before);assert.equal(io.urls.length,0);assert.deepEqual(f.data().board,src);
 assert.equal(p.el('exportRefs').disabled,false);
});

test('local reference pack restores only matching board references; external image data is never fetched',async t=>{
 const src={...empty(),images:[{url:'blob:retained',x:30,y:21,w:53,h:54},{url:'/synthetic/remote.png',x:1,y:2,w:3,h:4}]};
 const f=await fixture(t,src),io=platform(f),p=await f.mount();t.after(()=>io.urls.forEach(u=>URL.revokeObjectURL(u)));
 const n=f.uiRequests.length,pack=bytePack([row('blob:retained'),row('blob:also-on-an-older-board')]);
 const picker=p.el('refPackFile');picker.files=[pack];picker.dispatch('change');await until(()=>/1 local image reference restored/.test(p.el('status').textContent));
 assert.equal(io.urls.length,1);assert.equal(f.uiRequests.length,n);assert.deepEqual(f.data().board,src);
 assert.deepEqual(Buffer.from(await(await fetch(p.el('layers').children[0].children[0].src)).arrayBuffer()),png);
 assert.equal(p.el('layers').children[1].children[0].src,'/synthetic/remote.png');
});

test('local reference original remains recoverable after cancelled or successful soft navigation in the same document',async t=>{
 const f=await fixture(t,empty()),io=platform(f),p=await f.mount();t.after(()=>io.urls.forEach(u=>URL.revokeObjectURL(u)));
 placeFile(f,p,new Blob([png],{type:'image/png'}),'drop');await drain();
 const key=io.urls[0];f.failSave(true);
 assert.equal(await f.h.shell.go('/buzzy/memory'),false);assert.deepEqual(Buffer.from(await(await fetch(key)).arrayBuffer()),png);
 f.failSave(false);assert.equal(await f.h.shell.go('/buzzy/memory'),true);await drain();
 assert.deepEqual(Buffer.from(await(await fetch(key)).arrayBuffer()),png,'a soft page hop must not invalidate the original');
 const q=await f.mount();assert.match(q.el('localRefsNote').textContent,/not attached/);q.el('exportRefs').click();
 await until(()=>io.downloads.length===1);assert.deepEqual(io.localLookups,[key]);
 const items=await(await fetch(io.downloads[0].url)).arrayBuffer();assert.ok(Buffer.from(items).subarray(-png.length).equals(png));
});

test('local reference immutable PNG capture uses the active restored image even if a replacement arrives mid-decode',async t=>{
 const key='blob:displayed',board={...empty(),images:[{url:key,x:4,y:6,w:27,h:13}]};
 const f=await fixture(t,board),io=platform(f),p=await f.mount();t.after(()=>io.urls.forEach(u=>URL.revokeObjectURL(u)));
 const input=p.el('refPackFile');input.files=[bytePack([row(key)])];input.dispatch('change');await until(()=>/1 local image reference restored/.test(p.el('status').textContent));
 const old=io.urls[0],decoders=[],drawn=[];
 const create=f.h.document.createElement.bind(f.h.document);f.h.document.createElement=tag=>{
   const el=create(tag);if(tag==='canvas'){el.getContext=()=>new Proxy({},{get:(_,k)=>k==='drawImage'?(img,...geo)=>drawn.push([img.src,...geo]):()=>{}});
   el.toDataURL=()=>'data:image/png;base64,iVBORw0KGgo=';}return el;};
 f.h.context.Image=class{set src(v){this.url=v;decoders.push(this);}get src(){return this.url;}};
 p.el('shot').click();assert.equal(decoders.length,1);assert.equal(decoders[0].src,old);
 input.files=[bytePack([row(key)])];input.dispatch('change');await until(()=>decoders.length===2);
 decoders[1].naturalWidth=1;decoders[1].naturalHeight=1;decoders[1].onload();await until(()=>p.el('layers').children[0].children[0].src!==old);
 assert.notEqual(p.el('layers').children[0].children[0].src,old);
 assert.deepEqual(Buffer.from(await(await fetch(old)).arrayBuffer()),png,'the in-flight capture still owns its original pixels');
 decoders[0].onload();await until(()=>io.downloads.length===1);assert.deepEqual(drawn.map(v=>v[0]),[old]);
 await assert.rejects(fetch(old));assert.equal(f.uiRequests.filter(req=>req.method==='POST').length,0);
});

test('local reference invalid image after a valid one leaves the whole board untouched and revokes staged URLs',async t=>{
 const a='blob:kept-A',b='blob:kept-B',board={...empty(),images:[a,b].map((url,i)=>({url,x:i,y:i,w:11,h:12}))};
 const f=await fixture(t,board),io=platform(f),p=await f.mount(),n=f.uiRequests.length;let decodes=0;
 f.h.context.Image=class{set src(v){queueMicrotask(()=>{if(++decodes===2)this.onerror();else{this.naturalWidth=1;this.naturalHeight=1;this.onload();}});}};
 const input=p.el('refPackFile');input.files=[bytePack([row(a),row(b,Buffer.from('not an image'))])];input.dispatch('change');
 await until(()=>/could not open image pack/i.test(p.el('status').textContent));assert.equal(io.urls.length,2);for(const url of io.urls)await assert.rejects(fetch(url));
 assert.equal(p.el('layers').children[0].children[0].src,a);assert.equal(p.el('layers').children[1].children[0].src,b);
 assert.deepEqual(f.data().board,board);assert.equal(f.uiRequests.length,n);
});
test('local reference picker does not attach the wrong file after a route change while decode is pending',async t=>{
 const key='blob:retired',board={...empty(),images:[{url:key,x:4,y:8,w:17,h:13}]};
 const f=await fixture(t,board),io=platform(f),p=await f.mount(),pending=[];f.h.context.Image=class{set src(v){pending.push(this);}};
 const inFile=p.el('relinkFile');p.el('layers').children[0].children[2].click();inFile.files=[new Blob([png],{type:'image/png'})];inFile.dispatch('change');
 assert.equal(pending.length,1);await f.h.shell.go('/buzzy/memory');pending[0].naturalWidth=1;pending[0].naturalHeight=1;pending[0].onload();await drain();
 assert.equal(io.urls.length,1);await assert.rejects(fetch(io.urls[0]));assert.deepEqual(f.data().board,board);
});
