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
assert.match(html, /id="chatPngWidth"[^>]+aria-describedby="chatPngError"/);
assert.match(html, /id="chatPngHeight"[^>]+aria-describedby="chatPngError"/);
const sseStart = html.indexOf("    function streamTextTurn(");
const sseEnd = html.indexOf("    // Both modes are the same free-form chat box.", sseStart);
assert.ok(sseStart > 0 && sseEnd > sseStart);
const sse = html.slice(sseStart, sseEnd);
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
    attrs:{},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},
    hasAttribute(k){return k in this.attrs;},
    appendChild(){},insertBefore(){},classList:{add(){},remove(){}}
  });
  const document = { getElementById(id) {return elements[id] ??= node();}, createElement:node };
  const window = {};
  const chatState = { messages:[],slots:{},mode:"chat" };
  const voice = { mic:false,replies:false };
  const CHAT_BASE = "/api/buzzy/chat";
  let ReadableStream;
  export const enableSse = () => { ReadableStream = globalThis.ReadableStream; };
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
    if (reply instanceof Response) return reply;
    if (typeof reply === "function") return { json: async () => reply() };
    return {json:async () => reply};
  };
  ${sse}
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
assert.equal(height.focused,true);
assert.equal(height.attrs["aria-invalid"],"true");
assert.equal(width.hasAttribute("aria-invalid"),false);
width.value="bad"; height.value="941";
await fixture.sendChatMessage(true);
assert.equal(width.focused,true);
assert.equal(width.attrs["aria-invalid"],"true");
assert.equal(height.hasAttribute("aria-invalid"),false);
assert.equal(fixture.sessions,1);
assert.equal(fixture.calls.length,1);
width.value="1672";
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
// Exercise the modern browser path with the real Talk SSE parser and Response/ReadableStream.
function sseResponse(...frames) {
  const input = frames.map(([event, data]) => "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n").join("");
  const bytes = new TextEncoder().encode(input);
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 17)); // Split across an SSE frame.
      controller.enqueue(bytes.slice(17));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}
fixture.enableSse();
enabled.checked=true; panel.open=true; width.value="2560"; height.value="1440";
fixture.syncChatImageOptions();

let before = fixture.calls.length;
input.value="Stream breaks";
fixture.setReplies([sseResponse(["text",{t:"Starting"}], ["error",{error:"Stream failed"}])]);
await fixture.sendChatMessage(true);
assert.equal(fixture.calls.length,before+1); // No blind retry once the SSE request starts.
assert.equal(enabled.checked,true);
assert.equal(width.value,"2560");
let streamBody=JSON.parse(fixture.calls.at(-1)[1]);
assert.equal(streamBody.stream,true);
assert.deepEqual(streamBody.imageRequirements,{format:"png",minimumWidth:2560,minimumHeight:1440});

before=fixture.calls.length;
input.value="Stream returns no PNG";
fixture.setReplies([sseResponse(["done",{ok:true,reply:"No file.",artifacts:[]}])]);
await fixture.sendChatMessage(true);
assert.equal(fixture.calls.length,before+1);
assert.equal(enabled.checked,true);
assert.equal(height.value,"1440");

before=fixture.calls.length;
input.value="Stream sends PNG";
fixture.setReplies([sseResponse(["text",{t:"Preparing PNG."}],["done",{ok:true,reply:"PNG attached.",artifacts:[validImage]}])]);
await fixture.sendChatMessage(true);
assert.equal(fixture.calls.length,before+1);
assert.equal(enabled.checked,false);
assert.equal(width.value,"");
assert.equal(height.value,"");
assert.equal(panel.open,false);
console.log("Talk composer PNG fallback and SSE fixture checks passed");
