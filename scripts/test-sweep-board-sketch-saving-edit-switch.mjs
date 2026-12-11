import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const s=readFileSync(process.env.BOARD_SOURCE || 'public/buzzy/whiteboard.js','utf8');
const section = (from, to) => {
  const start=s.indexOf(from), end=s.indexOf(to,start+from.length);
  assert(start>=0 && end>start, `board helpers moved: ${from}`);
  return s.slice(start,end);
};
let elements=[], persisted=0;
function element(tag, cls) {
  const e={tag,cls,style:{},children:[],value:'',parentNode:null,
    appendChild(n){this.insertBefore(n,null);},
    insertBefore(n,before){n.remove();this.children.splice(before?this.children.indexOf(before):this.children.length,0,n);n.parentNode=this;},
    remove(){if(this.parentNode){const a=this.parentNode.children;a.splice(a.indexOf(this),1);this.parentNode=null;}},
    replaceChildren(...ns){for(const n of [...this.children])n.remove();for(const n of ns)this.appendChild(n);},
    get firstChild(){return this.children[0]||null;},
    classList:{add(){},remove(){},toggle(){},contains(){return false;}},setAttribute(){},addEventListener(){},focus(){},querySelector(){return null;},
    getBoundingClientRect(){return {right:20,left:0,top:10,width:900,height:700};},
  };
  elements.push(e);return e;
}
const cards={a:{id:'a',title:'First',body:'old'},b:{id:'b',title:'Second',body:''}};
const nodes={a:element('div'),b:element('div')};
const body=element('div'), world=element('div'), itemStage=element('section'), root=element('div');
world.appendChild(nodes.a);world.appendChild(nodes.b);
const fieldDictation={
  active:null, lastScanned:null,
  scan(form){assert.equal(form.parentNode,body,'scan needs the mounted editor');this.lastScanned=form;},
  cancelWithin(form){
    assert.equal(form.parentNode,body,'cancel the capture before detaching its editor');
    if(this.active===form)this.active=null;
  },
};
const ctx=vm.createContext({
  window:{BeeZillaFieldDictation:fieldDictation},
  el:element,kindOf(){return 'note';},NODE_KINDS:{},KIND_LABEL:{note:'Note'},roleOf(){return '';},icon(){return element('icon');},
  nodes,body,world,itemStage,root,bar:{offsetLeft:0,offsetWidth:50},itemView:null,itemTimer:0,autoChat:true,gone:false,readingIntent:0,
  selected:{a:true,b:true},selectedLink:'ab',look:{},CHAT_ID:'chat',maxItem:element('button'),backItem:element('button'),
  clearTimeout,CustomEvent,canvas:{dispatchEvent(){}},document:{addEventListener(){}},screenItem(){},holdWheel(){},
  fitItemStage(){},paintSelection(){},clamp:(x,min,max)=>Math.max(min,Math.min(max,x)),snapshot(){},fillCard(){},
  drawLinks(){},persist(){persisted++;},stopDictation(){},blankStep:null,cardById:id=>cards[id],removeCards(){},say(){},openNode(){},
});
// Exercise production edit, stage and selection logic. Stub DOM presentation only;
// if the wrong card stays selected, the next voice command will target the wrong item.
vm.runInContext([
  section('    function itemButton(', '    // Explicit maximize on the Talk page'),
  section('    function itemLabel(', '    function armItem('),
  section('    function select(id, add)', '    function clearSelection()'),
  section('    function railRight()', '    function placeFly()'),
  section('    var editor = null;', '    // ── Lines ──'),
].join('\n'),ctx);

ctx.openEditor(cards.a);
assert.deepEqual(Object.keys(ctx.selected),['a']);assert.equal(ctx.selectedLink,null);
assert.equal(nodes.a.parentNode,itemStage);
ctx.showItem(cards.a,true);
ctx.openEditor(cards.a);
assert.equal(ctx.itemView.full,true,'reopening the same editor preserves maximize');
elements.filter(e=>e.cls==='wb-ed-body').at(-1).value='unfinished text';
fieldDictation.active=ctx.editor;
ctx.openEditor(cards.b);
assert.equal(cards.a.body,'unfinished text');assert.equal(cards.a.user,true);assert.equal(persisted,1);
assert.deepEqual(Object.keys(ctx.selected),['b']);assert.equal(ctx.itemView.id,'b');assert.equal(ctx.itemView.full,false);
assert.equal(nodes.a.parentNode,world);assert.equal(nodes.b.parentNode,itemStage);assert.equal(world.inert,false);
assert.equal(fieldDictation.active,null,'switching notes cancels the old editor capture');
assert.equal(fieldDictation.lastScanned,ctx.editor,'the replacement editor was scanned');
console.log('opening another card commits the draft and selects the new active card');

ctx.openEditor(cards.a); elements.filter(e=>e.cls==='wb-ed-body').at(-1).value='draft before More';
// The More list became the tool groups' options beside the rail (2026-12-05): opening a group's
// options is the same moment, and must commit the draft the same way.
Object.assign(ctx,{hist:{},keyList:{},closeSell(){},groupById:{agent:{id:'agent',name:'Agent',tools:[]}},flyTitle:{},fly:{hidden:true,style:{},classList:{toggle(){}},setAttribute(){}},flyList:{textContent:'',appendChild(){},querySelector(){return null}},flyItem(){return {}},paintFly(){},flyEsc(){},toolBtns:{},placeFly(){}});
vm.runInContext(section('    function openFly(','    function closeFly()'),ctx);ctx.openFly('agent');
assert.equal(cards.a.body,'draft before More');assert.equal(ctx.fly.hidden,false);assert.equal(persisted,2);
assert.deepEqual(Object.keys(ctx.selected),['a']);
console.log("opening a tool group's options commits the draft and leaves the active selection alone");
