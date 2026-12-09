import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as selection from "../public/buzzy/chat-image-reference-selection.mjs";

const talk = readFileSync(new URL("../public/buzzy/talk.html", import.meta.url), "utf8");
const source = talk.match(/\/\/ Local reference preview\.[\s\S]+?(?=\/\/ End local reference preview\.)/)[0];

class Element {
  constructor(tag = "") { this.tag = tag; this.value = ""; this.textContent = ""; this.children = []; this.events = {}; }
  get options() { return this.children; }
  replaceChildren() { this.children = []; }
  appendChild(child) { this.children.push(child); }
  setAttribute(key, value) { this[key] = value; }
  focus() { this.focused = true; }
  addEventListener(type, handler) { this.events[type] = handler; }
  emit(type) { return this.events[type]({ currentTarget: this }); }
}

test("Talk local preview chooses only stored PNG cards, safely displays names, and resets without sending", async () => {
  const elements = Object.fromEntries(
    [...talk.matchAll(/id="(chatRef[^"]+)"/g)].map(([, id]) => [id, new Element()])
  );
  assert.match(talk, /Local preview only\. Sending references to an external image provider is not available/);
  assert.match(talk, /<fieldset id="chatRefFields"[^>]+hidden disabled>/);
  assert.doesNotMatch(source, /\b(?:fetch|sendBeacon|XMLHttpRequest|WebSocket)\b/);

  const hostile = '<img src="https://example.test/no.png">';
  const messages = [
    { asset: { id: 8, type: "image/png", name: hostile, url: "/api/buzzy/assets/8" } },
    { asset: { id: 4, type: "image/png", name: "second.png", url: "/api/buzzy/assets/4" } },
    { asset: { id: 3, type: "image/jpeg", name: "wrong.jpg", url: "/api/buzzy/assets/3" } },
    { asset: { id: 2, type: "image/png", name: "foreign URL", url: "https://example.test/2" } },
  ];
  const document = { getElementById: (id) => elements[id], createElement: (tag) => new Element(tag) };
  const launch = new Function("document", "chatState", "selection",
    source.replace('await import("/buzzy/chat-image-reference-selection.mjs")', 'await Promise.resolve(selection)')
      + "wireLocalChatReferences(); return { resetLocalChatReferences, state: () => localChatRefState };"
  );
  const mounted = launch(document, { messages }, selection);
  const enabled = elements.chatRefEnabled;
  const candidate = elements.chatRefCandidate;
  const list = elements.chatRefList;
  enabled.checked = true;
  await enabled.emit("change");
  assert.deepEqual(candidate.options.map(({ value }) => value), ["", "8", "4"]);
  for (const id of ["4", "8"]) {
    candidate.value = id;
    candidate.emit("change");
    elements.chatRefAdd.emit("click");
  }
  assert.deepEqual(list.children.map((item) => item.children[0].textContent), ["second.png", hostile]);
  assert.deepEqual(mounted.state().assetIds, [4, 8]);
  assert.match(elements.chatRefStatus.textContent, /2 of 4.*Nothing will be sent/);
  elements.chatRefMetadata.value = "strip";
  elements.chatRefMetadata.emit("change");
  assert.equal(mounted.state().metadata, "strip");
  list.children[0].children[1].emit("click");
  assert.deepEqual(mounted.state().assetIds, [8]);
  assert.equal(elements.chatRefMetadata.value, "");
  mounted.resetLocalChatReferences();
  assert.equal(enabled.checked, false);
  assert.equal(elements.chatRefFields.disabled, true);
  assert.equal(list.children.length, 0);
});

test("reference state never enters the existing typed request or upload body", () => {
  const send = talk.match(/async function sendChatMessage\([\s\S]+?(?=\/\/ Wire up chat events)/)[0];
  assert.match(send, /input\.value = "";\s+resetLocalChatReferences\(\);/);
  assert.doesNotMatch(send, /localChatRefState|imageReferenceAssetIds|referenceImages|chatRefMetadata/);
  const upload = talk.match(/function submitMedia\([\s\S]+?(?=function renderMediaCard)/)[0];
  assert.match(upload, /body: file\s*\}/);
  assert.doesNotMatch(upload, /localChatRefState|imageReferenceAssetIds|referenceImages/);
});
