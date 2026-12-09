/** Node offline fixture: node scripts/test-talk-png-ui.mjs */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const load = (path) => readFile(new URL(path, import.meta.url), "utf8");
const html = await load("../public/buzzy/talk.html");
const client = await load("../public/buzzy/chat-image-requirements.mjs");

assert.match(html, /<details id="chatImageOptions" class="chat-image-options">\s*<summary[^>]+>Image options<\/summary>/);
assert.match(html, /<fieldset id="chatPngFields"[^>]+ disabled>/);
assert.match(html, /<label for="chatPngWidth">Minimum width \(px\)<\/label>/);
assert.match(html, /<label for="chatPngHeight">Minimum height \(px\)<\/label>/);
assert.match(html, /<p id="chatPngError"[^>]+ role="alert" hidden>/);
assert.match(html, /onclick = function \(\) \{ sendChatMessage\(true\); \}/);
assert.match(html, /e\.preventDefault\(\);\s+sendChatMessage\(true\);\s+}\s+}\);/);

const start = html.indexOf("    var pendingExecute = false;");
const end = html.indexOf("    function checkAuthAndEnableInput()", start);
assert.ok(start > 0 && end > start);
const url = (str) => "data:text/javascript;base64," + Buffer.from(str).toString("base64");
const src = html.slice(start, end).replace('"/buzzy/chat-image-requirements.mjs"', JSON.stringify(url(client)));

// Run the exact composer send block with DOM nodes and Fetch replaced by fixtures.
// Using the old no-stream path intentionally exercises its bounded retry.
const fixture = await import(url(`
  const elements = {};
  const calls = [];
  let replies = [];
  let sessions = 0;
  const node = () => ({
    value:"",checked:false,open:false,focus(){this.focused=true;},
    appendChild(){},classList:{add(){},remove(){}}
  });
  const document = { getElementById(id) {return elements[id] ??= node();}, createElement:node };
  const window = {};
  const chatState = { messages:[],slots:{},mode:"chat" };
  const voice = { mic:false,replies:false };
  const CHAT_BASE = "/api/buzzy/chat";
  const ReadableStream = undefined;
  const setInterval = () => 1;
  const readThisBody = () => null;
  const ensureChatSession = async () => { sessions++; };
  const setChatMascot = () => {};
  const renderChatMessages = () => {};
  const renderSlotChecklist = () => {};
  const paintContext = () => {};
  const logVoiceMetrics = () => {};
  const selectedModel = () => undefined;
  const activeCompanyId = () => undefined;
  const getAuthHeaders = () => ({});
  const fetch = async (target, opts) => {
    calls.push([target, opts.body]);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (typeof reply === "function") return { json: async () => reply() };
    return {json:async () => reply};
  };
  ${src}
  export { document, sendChatMessage, syncChatImageOptions, calls, sessions };
  export const setReplies = (items) => { replies = items.slice(); };
`));
const el = (id) => fixture.document.getElementById(id);
const input = el("chatInput");
const enabled = el("chatPngEnabled");
const width = el("chatPngWidth");
const height = el("chatPngHeight");
const panel = el("chatImageOptions");
const validImage = {kind:"image",contentType:"image/png",url:"/api/buzzy/assets/17"};

input.value = "Ordinary question";
fixture.setReplies([{ok:true,reply:"Ordinary answer"}]);
await fixture.sendChatMessage(true);
assert.equal(fixture.sessions,1);
assert.ok(!Object.hasOwn(JSON.parse(fixture.calls.at(-1)[1]), "imageRequirements"));

enabled.checked = true;
fixture.syncChatImageOptions();
assert.equal(el("chatPngFields").disabled,false);
assert.equal(el("chatImageSummary").textContent,"Image options (on)");
width.value="1672"; height.value="bad"; input.value="Bethlehem at dawn";
await fixture.sendChatMessage(true);
assert.equal(fixture.sessions,1);
assert.equal(fixture.calls.length,1);
assert.equal(el("chatPngError").hidden,false);
assert.equal(width.focused,true);
assert.equal(input.value,"Bethlehem at dawn");

height.value="941"; panel.open=true;
fixture.setReplies([new Error("transport failure"), {ok:true, reply:"The render was too short.",artifacts:[]}]);
await fixture.sendChatMessage(true);
assert.equal(fixture.calls.length,3);
assert.equal(fixture.calls.at(-1)[1],fixture.calls.at(-2)[1]);
assert.deepEqual(JSON.parse(fixture.calls.at(-1)[1]).imageRequirements,{format:"png",minimumWidth:1672,minimumHeight:941});
assert.equal(enabled.checked,true);
assert.equal(height.value,"941");

input.value="Voice transcript";
fixture.setReplies([{ok:true,reply:"Voice response"}]);
await fixture.sendChatMessage();
assert.ok(!Object.hasOwn(JSON.parse(fixture.calls.at(-1)[1]), "imageRequirements"));
assert.equal(enabled.checked,true);

input.value="Provider rejection";
fixture.setReplies([{ok:false,error:"quota refused",code:"quota"}]);
await fixture.sendChatMessage(true);
assert.equal(enabled.checked,true);
assert.equal(width.value,"1672");

input.value="Try again and finish";
fixture.setReplies([{ok:true,reply:"The fixture returned a PNG.",artifacts:[validImage]}]);
await fixture.sendChatMessage(true);
assert.equal(enabled.checked,false);
assert.equal(width.value,"");
assert.equal(height.value,"");
assert.equal(panel.open,false);
assert.equal(el("chatPngFields").disabled,true);
assert.equal(el("chatImageSummary").textContent,"Image options");

input.value="Ordinary later send";
fixture.setReplies([{ok:true,reply:"Ordinary answer"}]);
await fixture.sendChatMessage(true);
assert.ok(!Object.hasOwn(JSON.parse(fixture.calls.at(-1)[1]), "imageRequirements"));
console.log("Talk composer PNG DOM-fixture checks passed");
