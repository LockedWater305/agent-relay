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
      + "chatState.messages.forEach(m => localChatRefUploads.add(m.asset)); wireLocalChatReferences(); return { resetLocalChatReferences, state: () => localChatRefState };"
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

test("old visible or historical cards cannot cross a scope change during a delayed module import", async () => {
  const elements = Object.fromEntries(
    [...talk.matchAll(/id="(chatRef[^"]+)"/g)].map(([, id]) => [id, new Element()])
  );
  const document = { getElementById: (id) => elements[id], createElement: (tag) => new Element(tag) };
  let resolveModule;
  const modulePromise = new Promise((resolve) => { resolveModule = resolve; });
  const launch = new Function("document", "chatState", "modulePromise",
    source.replace('await import("/buzzy/chat-image-reference-selection.mjs")', 'await modulePromise')
      + "wireLocalChatReferences(); return { changeLocalChatReferenceScope, confirmLocalChatReferenceAccount, register: (card) => localChatRefUploads.add(card) };"
  );
  const card = (id, name) => ({ id, name, type: "image/png", url: "/api/buzzy/assets/" + id });
  const oldAsset = card(7, "old private.png");
  const currentAsset = card(8, "current.png");
  const historical = card(9, "historical.png");
  const chatState = { messages: [{ asset: oldAsset }] };
  const mounted = launch(document, chatState, modulePromise);
  mounted.confirmLocalChatReferenceAccount({ id: "account-a" });
  mounted.register(oldAsset);
  const enabled = elements.chatRefEnabled;
  const candidate = elements.chatRefCandidate;
  enabled.checked = true;
  const pending = enabled.emit("change");
  mounted.changeLocalChatReferenceScope();
  chatState.messages = [{ asset: oldAsset }, { asset: currentAsset }, { asset: historical }];
  mounted.register(currentAsset);
  resolveModule(selection);
  await pending;
  assert.equal(enabled.checked, false);
  assert.equal(elements.chatRefFields.hidden, true);
  assert.equal(candidate.options.length, 0);
  enabled.checked = true;
  await enabled.emit("change");
  assert.deepEqual(candidate.options.map(({ textContent }) => textContent), ["Select an uploaded PNG", "current.png"]);
  candidate.value = "8";
  candidate.emit("change");
  elements.chatRefAdd.emit("click");
  elements.chatRefMetadata.value = "preserve";
  elements.chatRefMetadata.emit("change");
  mounted.confirmLocalChatReferenceAccount({ id: "account-b" });
  assert.equal(elements.chatRefFields.hidden, true);
  assert.equal(elements.chatRefMetadata.value, "");
  assert.equal(elements.chatRefList.children.length, 0);
  enabled.checked = true;
  await enabled.emit("change");
  assert.deepEqual(candidate.options.map(({ textContent }) => textContent), ["No eligible visible PNG upload cards"]);
});

test("confirmed Talk transitions invalidate local reference scope; upload completions are also scope-bound", () => {
  assert.match(talk, /function newChatNow\(\) \{\s+changeLocalChatReferenceScope\(\);/);
  assert.match(talk, /changeLocalChatReferenceScope\(\);\s+chatState\.sessionId = s\.id;/);
  assert.match(talk, /if \(\(chatState\.boundCompanyId \|\| null\) !== id\) changeLocalChatReferenceScope\(\);/);
  assert.match(talk, /if \(user\) confirmLocalChatReferenceAccount\(user\);\s+if \(!user\)/);
  assert.match(talk, /function submitMedia\(file\) \{\s+var referenceScope = localChatRefScope;/);
  assert.match(talk, /if \(!res \|\| referenceScope !== localChatRefScope\) return;[\s\S]*?localChatRefUploads\.add\(card\);/);
});

test("actual Talk upload and sessions-list 401 handlers clear current preview but ignore stale responses", async () => {
  const upload = talk.match(/function submitMedia\([\s\S]+?(?=function renderMediaCard)/)[0];
  const list = talk.match(/async function loadSessions\([\s\S]+?(?=async function openSession)/)[0];
  for (const action of ["upload", "sessions"]) for (const stale of [false, true]) {
    const elements = Object.fromEntries(
      [...talk.matchAll(/id="(chatRef[^"]+)"/g)].map(([, id]) => [id, new Element()])
    );
    elements.sessionsList = new Element();
    const document = { getElementById: (id) => elements[id], createElement: (tag) => new Element(tag) };
    let respond;
    const fakeFetch = () => new Promise((resolve) => { respond = resolve; });
    const errors = [];
    const state = { messages: [] };
    const launch = new Function("document", "chatState", "selection", "fetch", "window",
      "SESSIONS_BASE", "renderChatMessages", "sessionsError",
      source.replace('await import("/buzzy/chat-image-reference-selection.mjs")', 'await Promise.resolve(selection)')
        + upload + list
        + "wireLocalChatReferences(); return { submitMedia, loadSessions, changeLocalChatReferenceScope, register: (card) => localChatRefUploads.add(card) };"
    );
    const mounted = launch(document, state, selection, fakeFetch, {}, "/api/fake", () => {}, (error) => errors.push(error));
    async function select(id, name) {
      const asset = { id, name, type: "image/png", url: "/api/buzzy/assets/" + id };
      state.messages.push({ asset });
      mounted.register(asset);
      elements.chatRefEnabled.checked = true;
      await elements.chatRefEnabled.emit("change");
      elements.chatRefCandidate.value = String(id);
      elements.chatRefCandidate.emit("change");
      elements.chatRefAdd.emit("click");
      elements.chatRefMetadata.value = "preserve";
      elements.chatRefMetadata.emit("change");
    }
    await select(4, "old.png");
    const pending = action === "upload"
      ? mounted.submitMedia({ name: "synthetic.png", type: "image/png" }) : mounted.loadSessions();
    if (stale) {
      mounted.changeLocalChatReferenceScope();
      await select(8, "new.png");
    }
    respond({ status: 401, ok: false, json: () => { throw Error("401 body is not needed"); } });
    await pending;
    assert.equal(elements.chatRefFields.hidden, !stale);
    assert.equal(elements.chatRefMetadata.value, stale ? "preserve" : "");
    assert.deepEqual(elements.chatRefList.children.map((li) => li.children[0].textContent), stale ? ["new.png"] : []);
    assert.equal(errors.length, action === "sessions" && !stale ? 1 : 0);
  }
});
