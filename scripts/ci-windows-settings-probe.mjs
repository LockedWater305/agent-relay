// Test-only: bundled app, disposable profile, fake key, no installer or cloud.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

assert.equal(process.platform, "win32");
const portProbe = createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));

const fixture = mkdtempSync(join(tmpdir(), "bee-settings-fixture-"));
let mockAsrRequests = 0, writtenReplies = 0;
const requestedReadouts = [];
const fullReply = "The express stops along the river and continues through the hills. ".repeat(18) + "The last station is Utrecht.";
const mockProvider = createHttpServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") { res.writeHead(404).end(); return; }
  let body = "";
  req.on("data", data => {
    body += data;
    if (body.length > 150000) req.destroy();
  });
  req.on("end", () => {
    try {
      const request = JSON.parse(body);
      const pair = request.messages?.[1]?.content;
      if (Array.isArray(pair) && pair.some(p => p.type === "input_audio" && p.input_audio?.format === "wav")) {
        mockAsrRequests++;
        res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({
          choices: [{message:{content:"Open Bee Zilla dot net, then say Bezella."}}],
        }));
        return;
      }
      if (!request.stream) {
        res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({
          model:"windows-fixture", choices:[{message:{content:"{}"}, finish_reason:"stop"}],
        }));
        return;
      }
      if (request.tools?.length) { res.writeHead(422).end(); return; }
      let delta;
      if (request.modalities?.includes("audio")) {
        const text = request.messages?.at(-2)?.content;
        if (typeof text !== "string" || !text.trim()) { res.writeHead(422).end(); return; }
        requestedReadouts.push(text);
        delta = {audio:{data:"AAAAAA==", transcript:text}};
      } else {
        writtenReplies++;
        delta = {content:fullReply};
      }
      res.writeHead(200, {"content-type":"text/event-stream"});
      res.write("data: " + JSON.stringify({model:"windows-fixture", choices:[{delta}]}) + "\n\n");
      res.end("data: " + JSON.stringify({choices:[{delta:{},finish_reason:"stop"}]}) + "\n\ndata: [DONE]\n\n");
    } catch { res.writeHead(422).end(); }
  });
});
mockProvider.listen(0, "127.0.0.1");
await once(mockProvider, "listening");
const mockBase = "http://127.0.0.1:" + mockProvider.address().port + "/v1";
const output = [];
const env = {
  ...process.env, BZ_DATA_DIR: join(fixture, "data"), BZ_LOG_DIR: join(fixture, "logs"),
  BZ_DISABLE_UPDATES: "1", BZ_CONNECT_DISABLED: "1", BZ_CLOUD_URL: "http://127.0.0.1:1",
  BZ_CHAT_KEY: "", BZ_CHAT_BASE_URL: "", BZ_CHAT_MODEL: "", BZ_RUNTIME: "local",
};
const app = spawn(resolve("dist-desktop/win-unpacked/BeeZilla.exe"), [
  "--user-data-dir=" + join(fixture, "profile"),
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port,
  "--disable-background-networking",
  "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
], { env, stdio: ["ignore", "pipe", "pipe"] });
let launchError;
app.on("error", error => { launchError = error; });
for (const stream of [app.stdout, app.stderr]) stream.on("data", msg => {
  for (const line of String(msg).split(/\r?\n/)) if (/onboarding|settings window opened|loadURL |failed to start/.test(line)) output.push(line.slice(0, 360));
});
const root = "http://127.0.0.1:" + port;
let ws;
try {
  const deadline = Date.now() + 55_000;
  let target;
  while (Date.now() < deadline && !target) {
    if (launchError) throw launchError;
    if (app.exitCode !== null) throw Error("The fixture app exited before Settings opened");
    try {
      const pages = await (await fetch(root + "/json/list", {
        redirect: "error", signal: AbortSignal.timeout(800),
      })).json();
      target = pages.find(row => /^http:\/\/127\.0\.0\.1:\d+\/buzzy\/settings\.html$/.test(row.url));
    } catch {}
    if (!target) await delay(400);
  }
  assert.ok(target, "No dedicated local Settings renderer appeared");
  const url = new URL(target.webSocketDebuggerUrl);
  assert.equal(url.protocol, "ws:");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.port, String(port));
  ws = new WebSocket(url);
  await once(ws, "open", { signal: AbortSignal.timeout(8000) });
  const commandId = 1;
  const response = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Windows renderer save fixture timed out")), 75_000);
    ws.addEventListener("message", event => {
      const data = JSON.parse(event.data);
      if (data.id !== commandId) return;
      clearTimeout(timer);
      if (data.error || data.result?.exceptionDetails) reject(Error("Settings probe evaluation failed"));
      else resolve(data.result?.result?.value);
    });
  });
  const expression = `(async () => {
    const wait = async (read, ms) => {
      const until = Date.now() + ms;
      for (;;) {
        const result = read();
        if (result || Date.now() >= until) return result;
        await new Promise(r => setTimeout(r, 100));
      }
    };
    const get = id => document.getElementById(id);
    const bridge = await wait(() => Boolean(window.beezilla?.settings && get("provider-byok") && get("save-inference")), 8000);
    if (!bridge) return { bridge: false };
    get("provider-byok").click();
    const fill = (id, value) => {
      const field = get(id);
      field.focus();
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    fill("baseUrl", ${JSON.stringify(mockBase)});
    fill("key", "sk-desktop-ci-example-not-a-real-key");
    const before = get("inference-status").textContent;
    const focusStyle = getComputedStyle(get("key"));
    const settingsFocus = focusStyle.outlineStyle === "solid" && parseFloat(focusStyle.outlineWidth) >= 3;
    const logWrap = getComputedStyle(get("logs-path")).overflowWrap === "anywhere";
    const updateButton = get("update-check");
    const disabledStatus = get("update-status");
    updateButton.click();
    const updateFeedback = await wait(() => !updateButton.disabled && disabledStatus.textContent === "Updates are unavailable in this build.", 8000);
    const nativeUpdate = await window.beezilla.updates.status();
    const installed = nativeUpdate?.data?.version;
    const actualUpdateLine = get("update-version").textContent;
    const updateCheckTruthful = Boolean(updateFeedback && nativeUpdate?.ok && typeof installed === "string" && installed
      && actualUpdateLine === "BeeZilla " + installed + " - update status unavailable"
      && disabledStatus.getAttribute("role") === "status" && get("update-install").hidden);

    const save = get("save-inference");
    if (save.hidden || save.disabled) return { bridge, enabled: false, before };
    save.focus();
    const saveFocusBefore = document.activeElement?.id ?? "";
    save.click();
    const after = await wait(() => {
      const text = get("inference-status").textContent;
      return /Saved\\.|Not saved\\.|Could not confirm/.test(text) ? text : "";
    }, 55000);
    const saveFocusAfter = document.activeElement?.id || document.activeElement?.tagName || "";
    // Use only made-up bytes and a loopback provider, never a mic or a live speech service.
    const raw = await fetch("/api/buzzy/transcribe", { method: "POST", headers: {"content-type": "audio/wav"},
      body: new Uint8Array(4096), signal: AbortSignal.timeout(10000) });
    const asr = await raw.json();
    const chat = await fetch("/api/buzzy/chat", { method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({ message:"Tell me a story about a train.", mode:"chat", voice:true }),
      signal: AbortSignal.timeout(45000) });
    const events = (await chat.text()).split("\\n\\n").filter(s => s.startsWith("event: ")).map(s => {
      const lines = s.split("\\n");
      return { kind: lines[0].slice(7), data: JSON.parse(lines[1].slice(6)) };
    });
    const done = events.find(e => e.kind === "done")?.data;
    const chatOk = chat.ok && done?.ok === true;
    const full = chatOk && done.reply === ${JSON.stringify(fullReply)};
    const audio = events.filter(e => e.kind === "audio").length;
    // This is a new synthetic turn on the isolated app, with no selected job.
    const readJobs = async () => {
      const response = await fetch("/api/buzzy/jobs", {signal:AbortSignal.timeout(8000)});
      const body = await response.json();
      return response.ok && Array.isArray(body.jobs) ? body.jobs.length : null;
    };
    const jobsBefore = await readJobs();
    const refusedResp = await fetch("/api/buzzy/chat", { method:"POST", headers:{"content-type":"application/json"},
      body:JSON.stringify({message:"Don’t save this. Continue in chat only.", mode:"chat"}), signal:AbortSignal.timeout(25000) });
    const refused = await refusedResp.json();
    const jobsAfter = await readJobs();
    const noLibrary = refusedResp.ok && refused.ok === true && !refused.draft && !refused.document && !refused.jobId
      && jobsBefore !== null && jobsBefore === jobsAfter;

    // The expected key is synthetic but still never print even the redacted value.
    const status = await window.beezilla.settings.get();

    get("provider-beezilla").click();
    const chooseManaged = get("provider-beezilla").checked && !get("inference-status").textContent.includes("Saved.");
    get("provider-byok").click();
    const providerFeedbackReset = chooseManaged && get("provider-byok").checked && !get("inference-status").textContent.includes("Saved.");

    return { bridge, enabled: true, before, after, saveFocusBefore, saveFocusAfter, settingsFocus, logWrap, updateCheckTruthful, actualUpdateLine, providerFeedbackReset, noLibrary, chatOk, full, audio, complete: done?.voiceIncomplete !== true, recognized: raw.ok && asr.ok === true && asr.text === "Open beezilla.net, then say BeeZilla.", cleared: get("key").value === "", stored: Boolean(status?.ok && status.data?.inference?.provider === 'byok' && status.data?.inference?.baseUrl === ${JSON.stringify(mockBase)} && status.data?.inference?.key) };
  })()`;
  ws.send(JSON.stringify({ id: commandId, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  const result = await response;
  console.log("WINDOWS_SETTINGS_FIXTURE:" + JSON.stringify(result));
  console.log("WINDOWS_SETTINGS_UPDATE_LABEL_FIXTURE:" + JSON.stringify({line: result?.actualUpdateLine, passed: result?.updateCheckTruthful}));
  console.log("WINDOWS_SETTINGS_SAVE_FOCUS_FIXTURE:" + JSON.stringify({before: result?.saveFocusBefore, after: result?.saveFocusAfter}));
  assert.equal(result?.saveFocusBefore, "save-inference", "The disposable fixture did not start with focus on Save intelligence");
  assert.equal(result?.saveFocusAfter, "key", "Settings lost keyboard focus after a confirmed Save");
  assert.equal(result?.bridge, true, "The sandboxed window lacks the native Settings bridge");
  assert.equal(result.enabled, true, "Save is not enabled after entering a draft");
  assert.match(result.before, /Not saved yet/);
  assert.equal(result.settingsFocus, true, "Focus outline not visible in the actual Windows Settings renderer");
  assert.equal(result.logWrap, true, "The Windows Settings log path cannot wrap");
  assert.equal(result.providerFeedbackReset, true, "The prior save message must not be presented as a new provider selection's outcome");
  assert.equal(result.updateCheckTruthful, true, "The native disabled updater must announce unavailability, not up to date or ready to install");
  assert.match(result.after, /^Saved\..*No further save is needed/);
  assert.equal(result.cleared, true, "Saved fake text should be removed from the input");
  assert.equal(result.stored, true, "The local Settings bridge did not return the saved configuration");
  assert.equal(result.recognized, true, "The exact Windows app did not correct the synthetic recorder text");
  assert.equal(mockAsrRequests, 1, "Exactly one synthetic ASR request is expected");
  assert.equal(result.chatOk, true, "The local voice turn did not settle");
  assert.equal(result.noLibrary, true, "A declined save was incorrectly treated as work for the Library");
  assert.equal(result.full, true, "The written voice reply lost part of the complete answer");
  assert.equal(writtenReplies, 1, "The answer was generated more than once");
  assert.ok(result.complete && result.audio >= 2 && result.audio === requestedReadouts.length, "The local voice route lost or duplicated playback");
  assert.equal(requestedReadouts.join(""), fullReply, "The reader did not request every part of the final visible text in order");
  // Check the actual desktop Talk renderer, with no microphone requested.
  const targets = await (await fetch(root + "/json/list", { redirect: "error", signal: AbortSignal.timeout(4000) })).json();
  const page = targets.find(row => /^http:\/\/127\.0\.0\.1:\d+\/buzzy\/talk(?:[?#].*)?$/.test(row.url));
  assert.ok(page, "The first-run Talk window is missing");
  const talkUrl = new URL(page.webSocketDebuggerUrl);
  assert.equal(talkUrl.protocol, "ws:");
  assert.equal(talkUrl.hostname, "127.0.0.1");
  assert.equal(talkUrl.port, String(port));
  ws.close();
  ws = new WebSocket(talkUrl);
  await once(ws, "open", { signal: AbortSignal.timeout(8000) });
  const talkExpression = `(async () => {
    const by = id => document.getElementById(id);
    let until = Date.now() + 8000;
    while (Date.now() < until && (!by("chatInput") || by("chatInput").disabled)) await new Promise(r=>setTimeout(r,100));
    const box = by("chatInput"), voice = by("voiceToggle"), end = by("voiceStageEnd");
    if (!box || !voice || !end) return { valid: false };
    const draft = "Fixture draft stays here.";
    box.value = draft;
    box.dispatchEvent(new Event("input", {bubbles:true}));
    if (voice.getAttribute("aria-pressed") !== "true") voice.click();
    const active = voice.getAttribute("aria-pressed") === "true" && !by("voiceStage").hidden;
    end.focus();
    end.click();
    return {valid:true, active, off: voice.getAttribute("aria-pressed")==="false",
      closed: Boolean(by("voiceStage").hidden || by("voiceStage").classList.contains("hidden")),
      focused: document.activeElement === voice, draftPreserved: box.value === draft};
  })()`;
  const checked = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Desktop Talk End fixture timed out")), 16_000);
    ws.addEventListener("message", event => {
      const reply = JSON.parse(event.data);
      if (reply.id !== 2) return;
      clearTimeout(timer);
      if (reply.error || reply.result?.exceptionDetails) reject(Error("Desktop Talk End evaluation failed"));
      else resolve(reply.result?.result?.value);
    });
  });
  ws.send(JSON.stringify({id:2, method:"Runtime.evaluate", params:{expression:talkExpression, awaitPromise:true, returnByValue:true}}));
  const ui = await checked;
  console.log("WINDOWS_TALK_END_FIXTURE:" + JSON.stringify(ui));
  assert.deepEqual(ui, {valid:true, active:true, off:true, closed:true, focused:true, draftPreserved:true});
  // Exercise actual native local Library and Sketch with no existing real data.
  let cid = 2;
  function cdp(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++cid;
      const timer = setTimeout(() => { ws.removeEventListener("message", receive); reject(Error(method + " timed out")); }, 12000);
      function receive(event) {
        const msg = JSON.parse(event.data);
        if (msg.id !== id) return;
        clearTimeout(timer);
        ws.removeEventListener("message", receive);
        if (msg.error || msg.result?.exceptionDetails) reject(Error(method + " failed"));
        else resolve(msg.result);
      }
      ws.addEventListener("message", receive);
      ws.send(JSON.stringify({id, method, params}));
    });
  }


  // The separate Talk window may not be foreground when Settings just finished.
  await cdp("Page.bringToFront");
  async function talkState(expression) {
    return (await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true})).result.value;
  }
  // A narrow CSS viewport equivalent to a 960x640 window at 200% zoom.
  // This checks the packaged renderer, not the native menu accelerator.
  await cdp("Emulation.setDeviceMetricsOverride",{width:480,height:320,deviceScaleFactor:1,mobile:false});
  try {
    const narrow = await talkState(`(async () => {
      const viewport = {width:window.innerWidth,height:window.innerHeight};
      const controls = {};
      for (const id of ["chatInput","micBtn","chatSend"]) {
        const el = document.getElementById(id);
        if (!el) { controls[id] = {visible:false,focused:false,uncovered:false}; continue; }
        el.scrollIntoView({block:"nearest",inline:"nearest"});
        el.focus();
        await new Promise(requestAnimationFrame);
        const b=el.getBoundingClientRect();
        const visible=b.width>0&&b.height>0&&b.left>=-1&&b.right<=innerWidth+1&&b.top>=-1&&b.bottom<=innerHeight+1;
        const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
        controls[id]={visible,focused:document.activeElement===el,uncovered:!!hit&&el.contains(hit)};
      }
      return {viewport,nav:!!document.querySelector("#bzNav"),controls};
    })()`);
    console.log("WINDOWS_TALK_NARROW_REFLOW_FIXTURE:" + JSON.stringify(narrow));
    assert.deepEqual(narrow.viewport,{width:480,height:320});
    assert.equal(narrow.nav,true);
    for (const id of ["chatInput","micBtn","chatSend"]) assert.deepEqual(narrow.controls[id],{visible:true,focused:true,uncovered:true},id);
  } finally {
    await cdp("Emulation.clearDeviceMetricsOverride");
  }
  // Send actual Windows keystrokes, never CDP keyboard events, and only to this disposable app.
  async function verifyNativeZoom() {
    const appPid = app.pid;
    assert.ok(Number.isSafeInteger(appPid) && appPid > 0);
    const allowedKeys = new Set(["{F9}", "^0", "^+=", "^-", "{TAB}"]);
    const keys = key => {
      assert.ok(allowedKeys.has(key));
      const lines = [
        "$ErrorActionPreference = \"Stop\"",
        "Add-Type -TypeDefinition @'",
        "using System;",
        "using System.Runtime.InteropServices;",
        "public static class BeeZoom {",
        "  [DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow();",
        "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);",
        "}",
        "'@",
        "$owner = [uint32]0",
        "[void][BeeZoom]::GetWindowThreadProcessId([BeeZoom]::GetForegroundWindow(), [ref]$owner)",
        `if ($owner -ne ${appPid}) { exit 42 }`,
        "$shell = New-Object -ComObject WScript.Shell",
        "[void][BeeZoom]::GetWindowThreadProcessId([BeeZoom]::GetForegroundWindow(), [ref]$owner)",
        `if ($owner -ne ${appPid}) { exit 42 }`,
        `$shell.SendKeys('${key}')`,
      ].join("\n");
      const ps = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(lines,"utf16le").toString("base64")], {encoding:"utf8",timeout:8000,windowsHide:true});
      if (ps.status === 42) return false;
      assert.equal(ps.status, 0, "Native BeeZilla keyboard probe could not send a key");
      return true;
    };
    const unavailable = reason => console.log("WINDOWS_TALK_NATIVE_ZOOM_UNAVAILABLE:" + reason);
    const waitFor = async read => {
      for (let i=0;i<12;i++) {
        const v = await read();
        if (v) return v;
        await delay(100);
      }
      return false;
    };
    await cdp("Page.bringToFront");
    const initial = await talkState("document.getElementById(\"chatInput\").focus(); document.hasFocus()");
    if (!initial) return unavailable("Talk is not focused on this runner");
    await talkState("window.__nativeZoomKey=false; window.addEventListener(\"keydown\", e=>{if(e.isTrusted && e.key===\"F9\")window.__nativeZoomKey=true;}, {once:true}); true");
    if (!keys("{F9}")) return unavailable("BeeZilla does not own the foreground window");
    if (!await waitFor(() => talkState("window.__nativeZoomKey===true"))) return unavailable("Talk did not receive the OS keyboard sentinel");
    const scale = () => talkState("window.devicePixelRatio");
    const press = key => assert.ok(keys(key), "BeeZilla lost the foreground during native keyboard testing");
    const changed = async (predicate, label) => {
      const observed = await waitFor(async () => { const v=await scale(); return predicate(v) && v; });
      assert.ok(observed, label);
      return observed;
    };
    const start = await scale();
    assert.ok(Number.isFinite(start) && start > 0);
    try {
      press("^+=");
      const first = await changed(v=>v>start*1.04, "Ctrl+Plus did not zoom the actual Talk window");
      press("^-");
      const lowered = await changed(v=>v<first*0.96, "Ctrl+Minus did not zoom out");
      press("^0");
      await changed(v=>Math.abs(v-start)<0.02, "Ctrl+0 did not reset zoom");
      let enlarged = start;
      for (let attempts=0;enlarged/start<1.95 && attempts<12;attempts++) {
        const old=enlarged;
        press("^+=");
        enlarged=await changed(v=>v>old*1.02, "Native zoom stopped before 200%");
      }
      assert.ok(enlarged/start>=1.95, "Native zoom could not reach 200%");
      const observed = await talkState("window.__zoomFocus=[]; document.addEventListener(\"focusin\", e=>window.__zoomFocus.push(e.target.id)); document.getElementById(\"chatInput\").focus(); document.activeElement.id");
      assert.equal(observed,"chatInput");
      const visited = new Set([observed]);
      for (let i=0;i<24 && !(visited.has("micBtn")&&visited.has("chatSend"));i++) {
        press("{TAB}");
        await delay(100);
        for (const id of await talkState("window.__zoomFocus.slice()")) visited.add(id);
      }
      assert.ok(visited.has("micBtn") && visited.has("chatSend"), "Native Tab could not reach both Mic and Send at 200% zoom");
      console.log("WINDOWS_TALK_NATIVE_ZOOM_FIXTURE:" + JSON.stringify({increase:first/start,decrease:lowered/first,zoom:enlarged/start,micByTab:true,sendByTab:true}));
    } finally {
      press("^0");
      await changed(v=>Math.abs(v-start)<0.02, "Ctrl+0 did not restore the original zoom");
    }
  }
  await verifyNativeZoom();
  const history = await talkState(`(async () => {
    const toggle=document.getElementById("sessionsToggle"), drawer=document.getElementById("sessionsDrawer");
    const close=document.getElementById("sessionsClose"), start=document.getElementById("drawerNewChat");
    const overlay=document.getElementById("sessionsOverlay");
    toggle.focus();
    const closed=drawer.inert && drawer.getAttribute("aria-hidden")==="true" && toggle.getAttribute("aria-expanded")==="false";
    close.focus();
    const noClosedFocus=document.activeElement===toggle;
    toggle.click();
    const openFocused=document.activeElement===close && !drawer.inert && toggle.getAttribute("aria-expanded")==="true";
    start.focus();
    const headerFocusable=document.activeElement===start;
    start.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
    const restored=document.activeElement===toggle && drawer.inert && toggle.getAttribute("aria-expanded")==="false";
    toggle.click(); close.click(); toggle.click();
    await new Promise(resolve=>setTimeout(resolve,240));
    const rapid=document.activeElement===close && !drawer.inert && !overlay.hidden;
    close.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
    return {closed,noClosedFocus,openFocused,headerFocusable,restored,rapid};
  })()`);
  console.log("WINDOWS_TALK_HISTORY_FIXTURE:" + JSON.stringify(history));
  const runtime = new URL(page.url).origin;
  assert.match(runtime, /^http:\/\/127\.0\.0\.1:\d+$/);

  const recentReady = await talkState(`(async () => {
    const r=await fetch("/api/buzzy/jobs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:"fixture-recent-native",title:"Fixture recent title",status:"In progress",data:{}})});
    if(!r.ok || typeof showRecentWork!=="function")return false;
    showRecentWork();
    const end=Date.now()+8000;
    while(Date.now()<end) {
      if(document.querySelector('.rw-rename[aria-label="Rename Fixture recent title"]'))return true;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    return false;
  })()`);
  assert.equal(recentReady,true,"No synthetic Recent work item appeared in the packaged app");
  const recent=await talkState(`(async () => {
    const rename=document.querySelector('.rw-rename[aria-label="Rename Fixture recent title"]');
    const row=rename.closest(".rw-recent");
    const deleteButton=row.querySelector(".rw-delete"), open=row.querySelector(".rw-open");
    const siblingActions=Boolean(open && deleteButton && !open.contains(rename) && !open.contains(deleteButton));
    const tick=()=>new Promise(r=>setTimeout(r,30));
    rename.focus();
    rename.click();
    const dialog=document.querySelector("dialog.rw-edit[open]");
    const input=dialog.querySelector("input");
    const editorFocused=document.activeElement===input && input.value==="Fixture recent title";
    input.value="Should not stick";
    dialog.querySelector(".secondary").click();
    await tick();
    const cancelled=document.activeElement===rename && row.querySelector(".rw-title").textContent==="Fixture recent title";
    rename.click();
    const second=document.querySelector("dialog.rw-edit[open]");
    second.querySelector("input").value="Fixture renamed safely";
    second.querySelector('button[value="save"]').click();
    const end=Date.now()+6500;
    while(Date.now()<end && row.querySelector(".rw-title").textContent!=="Fixture renamed safely")await tick();
    const res=await fetch("/api/buzzy/jobs");
    const body=await res.json();
    const persisted=res.ok && body.jobs?.some(j=>j.id==="fixture-recent-native" && j.title==="Fixture renamed safely");
    const updatedLabels=rename.getAttribute("aria-label")==="Rename Fixture renamed safely" && deleteButton.getAttribute("aria-label")==="Delete Fixture renamed safely";
    return {siblingActions,editorFocused,cancelled,persisted,updatedLabels};
  })()`);
  console.log("WINDOWS_RECENT_WORK_FIXTURE:"+JSON.stringify(recent));
  assert.deepEqual(recent,{siblingActions:true,editorFocused:true,cancelled:true,persisted:true,updatedLabels:true});


  async function waitForPath(path, selector) {
    await cdp("Page.navigate",{url:runtime+path});
    const until = Date.now()+10000;
    while (Date.now()<until) {
      try {
        const r = await cdp("Runtime.evaluate",{expression:"location.pathname === "+JSON.stringify(new URL(runtime+path).pathname)+" && !!document.querySelector("+JSON.stringify(selector)+")",returnByValue:true});
        if (r?.result?.value) return;
      } catch {}
      await delay(200);
    }
    throw Error("Did not reach " + path);
  }
  await waitForPath("/buzzy/library", "#docsSearch");
  const library = (await cdp("Runtime.evaluate",{
    expression:`(function () {
      const box = document.getElementById("docsSearch"), result = document.getElementById("docsSearchResult");
      box.focus();
      box.value = "no fixture matches this private name";
      box.dispatchEvent(new Event("input",{bubbles:true}));
      const shown = result.textContent === "No matches in loaded names.";
      box.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
      return {shown, cleared: box.value==="" && result.textContent==="", focused: document.activeElement===box};
    })()`, returnByValue:true})).result.value;

  // A fixture file in the disposable browser profile, not a live Library document.
  await cdp("Runtime.evaluate",{
    expression:`localStorage.setItem("bz_docs_v1", JSON.stringify({"fixture-copy":[{name:"fixture-copy.md",md:"Sample fixture text",createdAt:1,updatedAt:1}]}))`,
    returnByValue:true,
  });
  await waitForPath("/buzzy/library?job=fixture-copy", "[data-open='fixture-copy.md']");
  const copy = (await cdp("Runtime.evaluate",{
    expression:`(async function () {
      const tick = () => new Promise(r => setTimeout(r,25));
      document.querySelector("[data-open='fixture-copy.md']").click();
      const button = document.querySelector("#docCopy"), feedback = document.querySelector("#docCopyStatus");
      let mode = "pending", calls = 0, release, received;
      Object.defineProperty(navigator, "clipboard", {configurable:true,value:{writeText(text) {
        calls++; received=text;
        if (mode==="denied") return Promise.reject(new Error("fixture denied"));
        return new Promise(resolve => { release=resolve; });
      }}});
      button.focus();
      button.click();
      button.click();
      const pending = calls===1 && feedback.textContent==="Copying…" && button.getAttribute("aria-disabled")==="true";
      release();
      await tick();
      const copied = feedback.textContent==="Text copied." && received==="Sample fixture text" && button.getAttribute("aria-disabled")==="false";
      mode="denied";
      button.click();
      await tick();
      const denied=feedback.textContent.startsWith("Could not copy") && button.getAttribute("aria-disabled")==="false";
      const focus=document.activeElement===button, live=feedback.getAttribute("aria-live")==="polite";
      delete navigator.clipboard;
      return {pending,copied,denied,focus,live};
    })()`, awaitPromise:true, returnByValue:true})).result.value;
  console.log("WINDOWS_LIBRARY_COPY_FIXTURE:" + JSON.stringify(copy));
  assert.deepEqual(copy,{pending:true,copied:true,denied:true,focus:true,live:true});

  await waitForPath("/buzzy/sketch", "[data-tool='pen'][aria-pressed]");
  const sketch = (await cdp("Runtime.evaluate",{
    expression:`(function () {
      const brush = document.querySelector("[data-tool='pen']");
      const select = document.querySelector("[data-tool='select']");
      const initial = select.getAttribute("aria-pressed")==="true" && brush.getAttribute("aria-pressed")==="false";
      brush.click();
      return {initial, one:document.querySelectorAll("[data-tool][aria-pressed='true']").length===1};
    })()`, returnByValue:true})).result.value;
  const ax = await cdp("Accessibility.getFullAXTree");
  const brush = ax.nodes?.find(n=>n.role?.value==="button" && n.name?.value==="Brush");
  const pressed = brush?.properties?.find(prop=>prop.name==="pressed")?.value?.value;
  console.log("WINDOWS_LIBRARY_SKETCH_FIXTURE:" + JSON.stringify({library, sketch, pressed}));
  assert.deepEqual(library,{shown:true,cleared:true,focused:true});
  assert.deepEqual(sketch,{initial:true,one:true});
  assert.ok(pressed===true || pressed==="true", "Brush isn't reported selected in the native Chromium accessibility tree");

  await waitForPath("/buzzy/graph", "#new");
  const graph = (await cdp("Runtime.evaluate",{
    expression:`(function () {
      const find = s => document.querySelector(s);
      find("#new").click();
      find("[data-add='agent']").click();
      find("[data-add='gate']").click();
      const link = find("#linkBtn");
      link.click();
      find("[data-key='n1']").click();
      const title = find("#f-title");
      title.focus();
      title.value="Draft-only fixture title";
      title.dispatchEvent(new Event("input",{bubbles:true}));
      title.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
      const returned = link.getAttribute("aria-pressed")==="false" && document.activeElement===link && find("#status").textContent==="Link cancelled.";
      find("[data-key='n2']").click();
      return {returned, noEdge:find("#edges").querySelectorAll("line").length===0, editor:document.activeElement?.id==="f-title"};
    })()`, returnByValue:true})).result.value;
  console.log("WINDOWS_GRAPH_ESCAPE_FIXTURE:" + JSON.stringify(graph));
  assert.deepEqual(graph,{returned:true,noEdge:true,editor:true});


  // Intercept fixture-only art requests at Chromium's network layer before
  // loading each Sketch document. No fixture board reaches a real write handler.
  const pixel="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Rr8kAAAAASUVORK5CYII=";
  const board={version:1,strokes:[{id:"road",tool:"line",x1:10,x2:100,y1:20,y2:20}],images:[{x:5,y:20,w:40,h:40,url:pixel},{x:210,y:140,w:110,h:50,url:pixel}]};
  // Seed only the disposable runtime. The ready path must read through the real API.
  const seeded=await talkState(`(async () => {
    const create=await fetch("/api/buzzy/jobs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:"fixture-sketch-ready",title:"Synthetic board",status:"In progress",data:{}})});
    const saved=await fetch("/api/buzzy/art",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"save",jobId:"fixture-sketch-ready",board:${JSON.stringify(board)}})});
    const written=await saved.json();
    return {created:create.ok,saved:saved.ok && written.saved===true};
  })()`);
  assert.deepEqual(seeded,{created:true,saved:true},"Could not write only the isolated Sketch fixture");
  const reads={pending:0,failed:0,ready:0}, posts=[];
  let activeSketch="", interceptError=null;
  function fulfill(id,status,obj) {
    return cdp("Fetch.fulfillRequest",{requestId:id,responseCode:status,responseHeaders:[{name:"Content-Type",value:"application/json; charset=utf-8"}],body:Buffer.from(JSON.stringify(obj)).toString("base64")});
  }
  async function artFixture(event) {
    const message=JSON.parse(event.data);
    if(message.method!=="Fetch.requestPaused")return;
    const item=message.params, req=item.request, url=new URL(req.url);
    try {
      const kind=String(url.searchParams.get("job")||"").replace(/^fixture-sketch-/,"");
      if(url.origin===runtime && url.pathname==="/api/buzzy/art" && req.method==="GET" && Object.hasOwn(reads,kind)) {
        reads[kind]++;
        if(kind==="pending") return; // Leave the fixture read in flight until this document is left.
        if(kind==="failed") await fulfill(item.requestId,503,{ok:false,error:"synthetic"});
        else await cdp("Fetch.continueRequest",{requestId:item.requestId});
        return;
      }
      if(url.origin===runtime && url.pathname==="/api/buzzy/art" && req.method==="POST" && activeSketch) {
        const payload=JSON.parse(req.postData||"{}");
        posts.push(payload);
        if (activeSketch==="ready" && payload.action==="save" && payload.jobId==="fixture-sketch-ready") {
          await cdp("Fetch.continueRequest",{requestId:item.requestId});
        } else {
          await fulfill(item.requestId,409,{ok:false,error:"unexpected fixture write"});
        }
        return;
      }
      await cdp("Fetch.continueRequest",{requestId:item.requestId});
    } catch(err) { interceptError=err; }
  }
  function onSketchRequest(event) { void artFixture(event); }
  ws.addEventListener("message",onSketchRequest);
  await cdp("Fetch.enable",{patterns:[{urlPattern:runtime+"/api/buzzy/art*",requestStage:"Request"}]});
  async function sketchSnapshot() {
    if(interceptError)throw interceptError;
    const state=await talkState(`({disabled:document.getElementById("save").disabled,notice:document.getElementById("savedFlag").textContent,images:document.querySelectorAll(".img-wrap").length})`);
    return {...state,posts:posts.length,reads:reads[activeSketch]};
  }
  async function waitForSketch(check) {
    const expires=Date.now()+8000;
    let result;
    while(Date.now()<expires) {
      result=await sketchSnapshot();
      if(check(result)) return result;
      await delay(100);
    }
    throw Error("Sketch fixture "+activeSketch+" state not reached: "+JSON.stringify(result));
  }
  try {
    activeSketch="pending";
    await waitForPath("/buzzy/sketch?job=fixture-sketch-pending","#save");
    await waitForSketch(x=>x.disabled && x.reads===1 && x.notice==="Loading board…");
    await talkState(`window.dispatchEvent(new Event("pagehide"))`);
    await delay(120);
    const pendingBlocked=(await sketchSnapshot()).posts===0;

    activeSketch="failed";
    await waitForPath("/buzzy/sketch?job=fixture-sketch-failed","#save");
    await waitForSketch(x=>x.disabled && x.reads===1 && x.notice.startsWith("Could not load this board"));
    await talkState(`window.dispatchEvent(new Event("pagehide"))`);
    await delay(120);
    const failedBlocked=(await sketchSnapshot()).posts===0;

    activeSketch="ready";
    await waitForPath("/buzzy/sketch?job=fixture-sketch-ready","#save");
    await waitForSketch(x=>!x.disabled && x.reads===1 && x.images===2);
    const openedWithoutEdits=posts.length;
    await talkState(`window.dispatchEvent(new Event("pagehide"))`);
    await delay(150);
    const cleanHidden=posts.length===openedWithoutEdits;
    const imagePoint=await talkState(`(() => {
      document.querySelector("[data-tool='select']").click();
      const rect=document.querySelectorAll(".img-wrap")[1].getBoundingClientRect();
      return {x:rect.x+25,y:rect.y+20};
    })()`);
    await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...imagePoint,button:"left",buttons:1,clickCount:1});
    await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:imagePoint.x+35,y:imagePoint.y,button:"left",buttons:1});
    await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",x:imagePoint.x+35,y:imagePoint.y,button:"left",buttons:0,clickCount:1});
    const pictureIdentity=await talkState(`Array.from(document.querySelectorAll(".img-wrap")).map(el=>el.style.left).join(",")==="5px,245px"`);
    const boardPoint=await talkState(`(() => {
      document.querySelector("[data-tool='line']").click();
      const b=document.getElementById("board").getBoundingClientRect();
      return {x:b.x+50,y:b.y+90};
    })()`);
    await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...boardPoint,button:"left",buttons:1,clickCount:1});
    await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:boardPoint.x+60,y:boardPoint.y+15,button:"left",buttons:1});
    await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",x:boardPoint.x+60,y:boardPoint.y+15,button:"left",buttons:0,clickCount:1});
    await talkState(`document.getElementById("save").click()`);
    await waitForSketch(x=>x.posts>0 && x.notice==="Saved to project");
    const req=posts.at(-1);
    const validSaved=req?.action==="save" && req?.jobId==="fixture-sketch-ready" &&
        req.board.strokes.length===2 && req.board.images.length===2 &&
        req.board.images[0].x===5 && req.board.images[1].x===245 &&
        req.board.images.every(image=>!Object.hasOwn(image,"id"));
    const persisted=await talkState(`(async () => {
      const r=await fetch("/api/buzzy/art?job=fixture-sketch-ready");
      const d=await r.json();
      return r.ok && d?.board?.strokes?.length===2 && d.board.images.length===2 && d.board.images[0].x===5 && d.board.images[1].x===245;
    })()`);

    const previouslySaved=posts.length;
    await talkState(`window.dispatchEvent(new Event("pagehide"))`);
    await delay(150);
    const confirmedHidden=posts.length===previouslySaved;
    const hidden={cleanHidden,confirmedHidden};
    console.log("WINDOWS_SKETCH_BACKGROUND_FIXTURE:"+JSON.stringify(hidden));
    assert.deepEqual(hidden,{cleanHidden:true,confirmedHidden:true});
    const outcome={pendingBlocked,failedBlocked,validSaved,pictureIdentity,persisted};
    console.log("WINDOWS_SKETCH_LOAD_SAFETY_FIXTURE:"+JSON.stringify(outcome));
    assert.deepEqual(outcome,{pendingBlocked:true,failedBlocked:true,validSaved:true,pictureIdentity:true,persisted:true});
  } finally {
    ws.removeEventListener("message",onSketchRequest);
    await cdp("Fetch.disable");
  }
  assert.deepEqual(history,{closed:true,noClosedFocus:true,openFocused:true,headerFocusable:true,restored:true,rapid:true});




} catch (error) {
  console.error(output.slice(-15).join("\n"));
  throw error;
} finally {
  if (ws) ws.close();
  mockProvider.closeAllConnections();
  await new Promise(resolve => mockProvider.close(resolve));
  if (app.pid && app.exitCode === null) spawnSync("taskkill.exe", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore", timeout: 8000 });
  try { rmSync(fixture, { recursive: true, force: true, maxRetries: 3 }); } catch { /* disposable hosted runner */ }
}
