// Production shell and board against isolated local database fixture. Here the
// native cancellation of hard navigation is modeled; see separate real Linux gate.
import test from 'node:test';import assert from 'node:assert/strict';import {fixture,drain} from './test-sketch-save.mjs';
const empty={version:1,strokes:[],images:[]},source='/buzzy/sketch?job=job_board',dest='/buzzy/memory';
async function failDestination(f,target=dest){
 f.h.heldFetches.add(target);const left=f.h.shell.go(target);const request=f.h.requests.at(-1);assert.ok(request&&typeof request.fail==='function');request.fail();await left;await drain();
}
function prevented(f){let blocked=false;f.event('beforeunload',{preventDefault(){blocked=true;}});return blocked;}
async function conflict(f,p){
 let inject=true;
 f.transport=async(req,next)=>{if(inject&&req.method==='POST'&&req.body?.action==='save'&&req.body.jobId==='job_board'){inject=false;return new Response(JSON.stringify({ok:false,code:'board_conflict',boardVersion:'0'.repeat(64),board:empty}),{status:409});}return next();};
 await p.draw();await p.save();assert.equal(p.el('saveCopy').hidden,false);
}
test('parked Sketch: explicit Save recovers only the still-mounted board and saves interrupted ink',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await p.start();await failDestination(f);assert.equal(prevented(f),true);assert.equal(f.h.location.pathname,dest);assert.equal(f.posts().length,0);
 await p.save();assert.equal(f.h.location.pathname+f.h.location.search,source);assert.equal(f.data().board.strokes.length,1);assert.deepEqual(f.posts().map(r=>r.body.jobId),['job_board']);assert.equal(f.h.shell.currentKey,source);
});
test('parked Sketch: Save Copy works after a real shell fetch failure without overwriting the contested board',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await conflict(f,p);
 await failDestination(f);assert.equal(prevented(f),true);assert.equal(f.h.location.pathname,dest);
 p.el('saveCopy').click();await drain();const id=new URL(f.h.location.href).searchParams.get('job');assert.ok(id&&id!=='job_board');assert.match(p.el('savedFlag').textContent,/separate project/);assert.deepEqual(f.data().board,empty);assert.equal(f.data(id).board.strokes.length,1);
});
test('parked Sketch: no canceled beforeunload means a stale Save must not grab the URL',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await p.draw();await failDestination(f);await p.save();
 assert.equal(f.h.location.pathname,dest);assert.equal(f.posts().length,0);
});
test('parked Sketch: an untouched board never claims another address',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await failDestination(f);assert.equal(prevented(f),false);await p.save();
 assert.equal(f.h.location.pathname,dest);assert.equal(f.posts().length,0);
});
test('parked Sketch: another destination/epoch invalidates the preserved route, even if its text matches later',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await p.draw();await failDestination(f);assert.equal(prevented(f),true);
 await failDestination(f,'/buzzy/library');await failDestination(f,dest);await p.save();
 assert.equal(f.h.location.pathname,dest);assert.equal(f.posts().length,0);
});
test('parked Sketch: detached or superseded owner never restores the saved route',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await p.draw();await failDestination(f);assert.equal(prevented(f),true);
 p.el('stage').remove();await p.save();assert.equal(f.h.location.pathname,dest);assert.equal(f.posts().length,0);
});
test('parked Sketch: closing or switching without a later Save never writes or changes another location',async t=>{
 const f=await fixture(t,empty),p=await f.mount();await p.start();await failDestination(f);assert.equal(prevented(f),true);await drain();
 assert.equal(f.h.location.pathname,dest);assert.equal(f.posts().length,0);
});
