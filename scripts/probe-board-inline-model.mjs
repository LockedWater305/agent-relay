// Real /buzzy/talk, a tiny built-in GLB, and Chromium WebGL. No account or renderer provider.
// node scripts/probe-board-inline-model.mjs (optional BZ_PROBE_ROOT, BZ_CHROMIUM_PATH).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const { chromium }=createRequire(import.meta.url)('playwright');
const pub=join(resolve(process.env.BZ_PROBE_ROOT||fileURLToPath(new URL('..',import.meta.url))),'public/buzzy');
const {writeGlb}=await import(pathToFileURL(join(pub,'glb-patch.js')).href);
// An asymmetric tetrahedron with no external textures, dependencies, or model provider.
const positions=[-1,-.57,0, .88,-.63,-.27, .19,1,.19, .1,-.28,1.05];
const indexes=[0,1,2,0,2,3,0,3,1,1,3,2];
const data=Buffer.alloc(positions.length*4+indexes.length*2);
positions.forEach((v,i)=>data.writeFloatLE(v,i*4));
indexes.forEach((v,i)=>data.writeUInt16LE(v,positions.length*4+i*2));
const model=writeGlb({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
  extensionsUsed:['KHR_materials_unlit'],materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[.03,.85,.24,1]},extensions:{KHR_materials_unlit:{}}}],
  meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],buffers:[{byteLength:data.length}],
  bufferViews:[{buffer:0,byteOffset:0,byteLength:48,target:34962},{buffer:0,byteOffset:48,byteLength:24,target:34963}],
  accessors:[{bufferView:0,componentType:5126,count:4,type:'VEC3',min:[-1,-.63,-.27],max:[.88,1,1.05]},{bufferView:1,componentType:5123,count:12,type:'SCALAR',min:[0],max:[3]}]},data);
const MIME={'.css':'text/css','.html':'text/html','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.gif':'image/gif','.webp':'image/webp'};
const errors=[], dialogs=[];
let reads=0;
const server=createServer((req,res)=>{
  const {pathname:p}=new URL(req.url,'http://local');
  if(p==='/api/buzzy/assets/410') {reads++;res.writeHead(200,{'Content-Type':'model/gltf-binary'});return res.end(model);}
  if(p.startsWith('/api/')) {
    let answer={ok:true,sessions:[],agents:[],jobs:[],companies:[],items:[],messages:[],board:null};
    if(p==='/api/auth/get-session')answer={user:{id:'model-qa',name:'Model tester'},session:{id:'model-qa-session'}};
    res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(answer));
  }
  const file=p==='/buzzy/talk'?'talk.html':p.startsWith('/buzzy/')?p.slice(7):'';
  const at=file&&!file.includes('..')&&!file.startsWith('/')&&join(pub,file);
  if(at && MIME[extname(at)] && existsSync(at)) {res.writeHead(200,{'Content-Type':MIME[extname(at)]});return res.end(readFileSync(at));}
  res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  const bin=process.env.BZ_CHROMIUM_PATH;
  browser=await chromium.launch({headless:true,...(bin?{executablePath:bin}:{}),args:['--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const ctx=await browser.newContext({viewport:{width:1280,height:800}});
  await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data|blob):/.test(r.request().url())?r.continue():r.abort());
  const page=await ctx.newPage();page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{dialogs.push(d.message());void d.dismiss();});
  await page.goto(origin+'/buzzy/talk',{waitUntil:'domcontentloaded'});
  await page.locator('#chatInput').click();await page.locator('.wb-canvas').waitFor();
  // Seed only the test artifact, via the same board update API used by completed models.
  const id=await page.evaluate(()=>window.BeeZillaWhiteboard.current().flow({id:'out:410',kind:'output',title:'Fixture tetrahedron.glb',state:'done',url:'/api/buzzy/assets/410',contentType:'model/gltf-binary'}).id);
  const card=page.locator('.wb-card[data-id="'+id+'"]');
  const inline=card.locator('.mp-inline');await inline.waitFor();
  const canvas=inline.locator('canvas');
  const measure=()=>canvas.evaluate(c=>{
    const gl=c.getContext('webgl2');if(!gl)return {ready:false};
    const w=c.width,h=c.height,pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let green=0,shape=2166136261;
    for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){const i=(y*w+x)*4;if(pixels[i+1]>pixels[i]+40&&pixels[i+1]>pixels[i+2]+25){green++;shape=Math.imul(shape^i,16777619);}}
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    return {ready:green>100,green,shape,renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
  });
  const until=async(fn,msg)=>{for(let i=0;i<140;i++){const x=await fn();if(x)return x;await new Promise(r=>setTimeout(r,50));}assert.fail(msg);};
  const first=await until(async()=>{const m=await measure();return m.ready&&m;},'The real 3D renderer did not paint the local GLB');
  assert(await inline.evaluate(e=>getComputedStyle(e).position!=='fixed' && !e.closest('dialog,[aria-modal="true"]')));
  assert.equal(await page.locator('.mp-dialog').count(),0);
  const b=await canvas.boundingBox();const x=b.x+b.width*.5,y=b.y+b.height*.5;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+65,y+22,{steps:6});await page.mouse.up();
  await until(async()=>{const m=await measure();return m.ready && m.shape!==first.shape;},'Pointer orbit did not change geometry on the real canvas');
  await inline.getByRole('button',{name:'Front',exact:true}).click();
  const paint=card.getByRole('button',{name:'Paint changes'});
  await paint.click();await inline.getByRole('button',{name:'Red brush'}).waitFor();
  assert.equal(await page.locator('.mp-dialog').count(),0,'Paint controls opened a modal');
  const max=page.locator('.wb-panel.wb-item-maximized');await card.locator(':scope > .wb-item-max').click();await max.waitFor();
  assert(await max.locator('.wb-item-stage .mp-inline canvas').isVisible());
  await max.locator('.wb-item-bar .wb-item-max').click();await max.waitFor({state:'hidden'});
  assert(await inline.getByRole('button',{name:'Red brush'}).isVisible(),'Restore lost the card’s edit state');
  assert.equal(reads,1,'Maximize/restore loaded a duplicate model');
  await inline.getByRole('button',{name:'Close',exact:true}).click();await inline.waitFor({state:'hidden'});
  await card.getByRole('button',{name:'Open 3D preview'}).click();await inline.waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(dialogs,[]);
  console.log('PASS inline 3D: real GLB pixels, pointer orbit, paint controls, maximize/restore, no modal; '+first.renderer);
} finally {if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
