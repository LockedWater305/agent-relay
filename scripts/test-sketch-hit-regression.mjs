// Reproduce selection and subsequent persisted deletion through the production page.
// The text metric stub models actual Canvas TextMetrics; no display/OS implied.
import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture} from './test-sketch-save.mjs';
const rect=(id,x1=30,y1=40,x2=330,y2=240)=>({id,tool:'rect',color:'#1b85ac',width:3,x1,y1,x2,y2});
const line=(id,x1,y1,x2,y2)=>({id,tool:'line',color:'#5d9900',width:3,x1,y1,x2,y2});
const note=(id,x1,y1,text,anchor=null)=>({id,tool:'text',color:'#eedaac',x1,y1,text,anchor});
async function open(t,strokes){
 const f=await fixture(t,{version:1,strokes,images:[]});
 const create=f.h.document.createElement.bind(f.h.document),style=[];
 f.h.document.createElement=tag=>{
  const el=create(tag);
  if(tag==='canvas'){
   const ctx=new Proxy({measureText(text){assert.ok(this.font.includes('15px'));return {width:text.length*8,actualBoundingBoxLeft:-1,actualBoundingBoxRight:text.length*8-1,actualBoundingBoxAscent:11,actualBoundingBoxDescent:3};},strokeRect(...r){style.push({r,color:this.strokeStyle,width:this.lineWidth});},stroke(){style.push({color:this.strokeStyle,width:this.lineWidth});}},{get:(o,k)=>Object.hasOwn(o,k)?o[k]:()=>{}});el.getContext=()=>ctx;
  }return el;
 };
 const p=await f.mount(),canvas=p.el('board');const pick=(x,y)=>canvas.dispatch('pointerdown',{clientX:x,clientY:y,pointerId:1,pointerType:'mouse'});
 async function del(x,y){pick(x,y);f.event('keydown',{key:'Delete',target:canvas});await p.save();return f.data().board.strokes.map(s=>s.id);}
 return {f,p,pick,del,style};
}
test('pixel pick: Delete on empty rectangle interior never removes its invisible diagonal',async t=>{
 const {f,del}=await open(t,[rect('box')]);assert.deepEqual(await del(180,140),['box']);assert.equal(f.posts().length,0);
});
test('pixel pick: actual rectangle edge still deletes only that rectangle',async t=>{
 const {del}=await open(t,[rect('box'),line('elsewhere',400,50,430,90)]);assert.deepEqual(await del(180,41),['elsewhere']);
});
test('pixel pick: attached note can be deleted at rendered label, not the original click',async t=>{
 const parent=line('road',10,225,590,225),n=note('label',12,225,'Keep this route well lit','road');
 const {del}=await open(t,[parent,n]);assert.deepEqual(await del(405,209),['road']);
});
test('pixel pick: blank space left of a short note does not delete it',async t=>{
 const {del,f}=await open(t,[note('n',180,110,'ok')]);assert.deepEqual(await del(125,106),['n']);assert.equal(f.posts().length,0);
});
test('pixel pick: the far part of a long unanchored text label is selectable',async t=>{
 const {del}=await open(t,[note('n',90,110,'one two three four five six seven')]);assert.deepEqual(await del(277,105),[]);
});
test('pixel pick: at the old anchor click the visible parent, not the displaced note, is removed',async t=>{
 const parent=line('road',10,225,590,225),n=note('label',12,225,'Keep this route well lit','road');
 const {del,f}=await open(t,[parent,n]);assert.deepEqual(await del(12,225),['label']);assert.equal(f.data().board.strokes[0].anchor,null);
});
test('pixel pick: where visible paths overlap, tie goes to the frontmost mark',async t=>{
 const {del}=await open(t,[line('under',50,95,200,95),line('front',50,95,200,95)]);assert.deepEqual(await del(100,95),['under']);
});
test('pixel pick: a selected rectangle highlight follows its outline and keeps the normal paint',async t=>{
 const {pick,style}=await open(t,[rect('box')]);style.length=0;pick(90,40);assert.ok(style.some(p=>p.color==='rgba(255,212,13,0.25)'&&p.r?.join(',')==='30,40,300,200'));assert.ok(style.some(p=>p.color==='#1b85ac'&&p.r?.join(',')==='30,40,300,200'));
});
test('pixel pick: the current label has a visible selection outline enclosing its measured ink',async t=>{
 const {pick,style}=await open(t,[note('n',160,120,'face')]);style.length=0;pick(164,116);assert.ok(style.some(p=>p.color==='rgba(255,212,13,0.25)'&&p.r?.length===4&&p.r[0]<162&&p.r[1]<111&&p.r[0]+p.r[2]>190));
});
for(const underlying of [false,true])test('pixel pick: new annotation targets a real drawn mark, never another label; line underneath='+underlying,async t=>{
 const existing=note('original-label',175,110,'explain'),base=underlying?[line('road',10,105,360,105),existing]:[existing];
 const {p,pick,f}=await open(t,base);p.tools.find(e=>e.getAttribute('data-tool')==='text').click();pick(182,105);await p.save();
 const added=f.data().board.strokes.at(-1);assert.equal(added.tool,'text');assert.equal(added.anchor,underlying?'road':null);assert.notEqual(added.id,existing.id);
});
