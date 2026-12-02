import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

// Pure event/state fixtures: execute the actual public handlers with deferred
// responses and plain control objects. No browser, DOM library, server or IPC.
const root = process.env.BZ_NAV_SOURCE_ROOT || fileURLToPath(new URL("../", import.meta.url));
const project = readFileSync(path.join(root, "public/buzzy/project.html"), "utf8");
const talk = readFileSync(path.join(root, "public/buzzy/talk.html"), "utf8");
const projectStart = project.indexOf("  // A project page answers three questions");
const projectEnd = project.indexOf("</script>", projectStart);
assert.ok(projectStart >= 0 && projectEnd > projectStart);
const projectHandler = project.slice(projectStart, projectEnd);
const drawerMarker = talk.indexOf("    // ── Sessions drawer ─");
const drawerEnd = talk.indexOf("    // Handle auth/errors", drawerMarker);
assert.ok(drawerMarker >= 0 && drawerEnd > drawerMarker);
const drawerHandlers = talk.slice(drawerMarker, drawerEnd);

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const sections = ["sources", "deliverables", "activity", "conversation"];
const ids = ["title", "meta", "projectRetry", ...sections];
const loadFailure = "The project details didn't load. Try again, or return to Talk.";
const timeoutFailure = "The project took too long to respond. Try again, or return to Talk.";
assert.match(project, /<button\b[^>]*\bid="projectRetry"[^>]*\bhidden\b[^>]*>Retry project<\/button>/);
function projectData(job, label = job) {
  return {
    project: { id: job, title: label + " title", status: "Deliverable ready", updatedAt: "2026-11-18T00:00:00Z" },
    sources: [{ label: label + " source", kind: "brief" }],
    deliverables: [{ name: label + " file", kind: "text", type: "text/plain", bytes: 5, url: "/file/" + job }],
    turns: [{ surface: label + " turn", created_at: "2026-11-18T00:00:00Z" }],
    messages: [{ content: label + " message", role: "user", created_at: "2026-11-18T00:00:00Z" }],
  };
}

function projectHarness(desktop) {
  const origin = desktop ? "http://127.0.0.1:3210" : "https://hosted.example.invalid";
  let url = new URL("/buzzy/project?job=first", origin), controls = {};
  const requests = [], redirects = [], events = new Map(), timers = new Map();
  let nextTimer = 0;
  const context = vm.createContext({
    URLSearchParams, Date, Promise, AbortController,
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    document: { getElementById(id) { return controls[id] || null; } },
    location: {
      get href() { return url.href; },
      set href(value) { redirects.push(value); url = new URL(value, url); },
      get pathname() { return url.pathname; },
      get search() { return url.search; },
    },
    fetch(href, options) {
      const response = deferred();
      const request = {
        href, options, reject: response.reject, jsonReads: 0,
        respond(status, body) {
          response.resolve({ status, ok: status >= 200 && status < 300, json: () => { request.jsonReads++; return body(); } });
        },
        success(job, label) { request.respond(200, async () => projectData(job, label)); },
        unauthorized() { request.respond(401, async () => { throw new Error("unexpected JSON read"); }); },
      };
      requests.push(request);
      return response.promise;
    },
    addEventListener(type, fn) {
      if (!events.has(type)) events.set(type, []);
      events.get(type).push(fn);
    },
    ...(desktop ? { beezilla: Object.freeze({}) } : {}),
  });
  context.window = context;
  function mount(job, page = "project") {
    Object.values(controls).forEach((node) => { node.isConnected = false; });
    url = new URL("/buzzy/" + page + (job ? "?job=" + job : ""), origin);
    controls = Object.fromEntries(ids.map((id) => [id, { id, isConnected: true, hidden: id === "projectRetry", textContent: "initial " + id, innerHTML: "initial " + id }]));
    if (page === "project") vm.runInContext(projectHandler, context, { filename: "project.html:project-loader", timeout: 1000 });
    return controls;
  }
  return {
    context, requests, redirects, timers, mount,
    expireOnlyDeadline() {
      assert.equal(timers.size, 1);
      const [[id, timer]] = timers;
      assert.equal(timer.ms, 15000);
      timers.delete(id);
      timer.fn();
    },
    visit(href) { url = new URL(href, origin); },
    emit(type) { for (const fn of events.get(type) || []) fn({ type }); },
    async flush() { for (let i = 0; i < 30; i++) await Promise.resolve(); },
  };
}

function snapshot(controls) {
  return Object.fromEntries(ids.map((id) => [id, [controls[id].textContent, controls[id].innerHTML, controls[id].hidden]]));
}

function assertProject(controls, job, label = job) {
  assert.equal(controls.projectRetry.hidden, true);
  assert.equal(controls.title.textContent, label + " title");
  assert.ok(controls.meta.innerHTML.startsWith(job + " · updated "));
  for (const [id, value] of [["sources", "source"], ["deliverables", "file"], ["activity", "turn"], ["conversation", "message"]]) {
    assert.ok(controls[id].innerHTML.includes(label + " " + value), id + " belongs to " + job);
  }
}

function assertRecoverable(controls, message) {
  assert.equal(controls.title.textContent, "Could not load project");
  assert.equal(controls.meta.textContent, message);
  assert.equal(controls.projectRetry.hidden, false);
  for (const id of sections) assert.equal(controls[id].innerHTML, '<p class="empty-note">Project details couldn&#39;t be loaded.</p>');
}

for (const desktop of [false, true]) {
  const mode = desktop ? "desktop origin/bridge" : "hosted origin";

  test(mode + ": a late Project A response cannot overwrite Project B", async () => {
    const h = projectHarness(desktop);
    const a = h.mount("A");
    const b = h.mount("B");
    h.requests[1].success("B");
    await h.flush();
    assertProject(b, "B");
    const settled = snapshot(b), detached = snapshot(a);
    h.requests[0].success("A");
    await h.flush();
    assert.deepEqual(snapshot(b), settled);
    assert.deepEqual(snapshot(a), detached, "retired controls also stay untouched");
    assert.deepEqual(h.redirects, []);
  });

  test(mode + ": a response whose JSON resolves after navigation cannot overwrite the new page", async () => {
    const h = projectHarness(desktop), body = deferred();
    h.mount("A");
    h.requests[0].respond(200, () => body.promise);
    await h.flush();
    const b = h.mount("B");
    h.requests[1].success("B");
    await h.flush();
    body.resolve(projectData("A"));
    await h.flush();
    assertProject(b, "B");
  });

  test(mode + ": an old same-job request cannot write into a fresh Back/Forward mount", async () => {
    const h = projectHarness(desktop);
    h.mount("A");
    h.mount("B");
    const newest = h.mount("A");
    h.requests[2].success("A", "A-new");
    await h.flush();
    assertProject(newest, "A", "A-new");
    const settled = snapshot(newest);
    h.requests[0].success("A", "A-old");
    h.requests[1].success("B");
    await h.flush();
    assert.deepEqual(snapshot(newest), settled, "same URL does not grant ownership to old controls");
  });

  test(mode + ": a retired Project 401 cannot redirect Talk", async () => {
    const h = projectHarness(desktop);
    h.mount("A");
    const current = h.mount(null, "talk"), before = snapshot(current);
    h.requests[0].unauthorized();
    await h.flush();
    assert.deepEqual(h.redirects, []);
    assert.deepEqual(snapshot(current), before);
  });

  test(mode + ": a pending shell destination is not hijacked by the mounted Project's 401", async () => {
    const h = projectHarness(desktop);
    const a = h.mount("A");
    h.visit("/buzzy/library"); // Shell updates URL before the next page is ready.
    h.requests[0].unauthorized();
    await h.flush();
    assert.deepEqual(h.redirects, []);
    assertRecoverable(a, loadFailure);
    a.projectRetry.onclick();
    assert.equal(h.requests.length, 1, "an obsolete address cannot retry");
    h.visit("/buzzy/project?job=A"); // Back retains the still-mounted owner.
    h.emit("popstate");
    a.projectRetry.onclick();
    assert.equal(h.requests[1].href, "/api/buzzy/projects/A");
    h.requests[1].success("A");
    await h.flush();
    assertProject(a, "A");
  });

  test(mode + ": the still-mounted Project may finish while a destination is pending, then survive Back", async () => {
    const h = projectHarness(desktop), a = h.mount("A");
    h.visit("/buzzy/studio?job=B");
    h.requests[0].success("A");
    await h.flush();
    h.visit("/buzzy/project?job=A");
    h.emit("popstate");
    assertProject(a, "A");
    assert.equal(h.requests.length, 1, "no lost completion or duplicate read");
  });

  test(mode + ": minimize-like visibility changes keep the same pending page owner", async () => {
    const h = projectHarness(desktop), a = h.mount("A");
    h.emit("visibilitychange");
    h.requests[0].success("A");
    await h.flush();
    assertProject(a, "A");
    assert.equal(h.requests[0].href, "/api/buzzy/projects/A");
    assert.equal(h.requests[0].options.credentials, "same-origin");
  });

  test(mode + ": active 401 redirects, while a transport error offers a single working retry", async () => {
    const h = projectHarness(desktop), a = h.mount("A");
    h.requests[0].unauthorized();
    await h.flush();
    assert.deepEqual(h.redirects, ["/buzzy/landing"]);
    assert.equal(h.requests[0].jsonReads, 0);
    assert.equal(h.requests[0].options.signal.aborted, true);
    assert.equal(a.projectRetry.hidden, true);
    assert.equal(h.timers.size, 0);
    const b = h.mount("B");
    h.requests[1].reject(new Error("fixture read failed"));
    await h.flush();
    assertRecoverable(b, loadFailure);
    assert.equal(h.timers.size, 0);
    b.projectRetry.onclick();
    b.projectRetry.onclick();
    assert.equal(h.requests.length, 3, "repeated clicks start only one new attempt");
    assert.equal(h.requests[2].href, "/api/buzzy/projects/B");
    assert.equal(b.projectRetry.hidden, true);
    assert.equal(b.meta.textContent, "Loading project details…");
    h.requests[2].success("B");
    await h.flush();
    assertProject(b, "B");
    assert.equal(h.timers.size, 0);
  });

  test(mode + ": a stalled JSON body expires; its late result cannot overwrite a successful retry", async () => {
    const h = projectHarness(desktop), body = deferred(), a = h.mount("A");
    h.requests[0].respond(200, () => body.promise);
    await h.flush();
    assert.equal(h.requests[0].jsonReads, 1);
    h.expireOnlyDeadline();
    await h.flush();
    assert.equal(h.requests[0].options.signal.aborted, true);
    assertRecoverable(a, timeoutFailure);
    a.projectRetry.onclick();
    h.requests[1].success("A", "Retry");
    await h.flush();
    assertProject(a, "A", "Retry");
    body.resolve(projectData("A", "Expired"));
    await h.flush();
    assertProject(a, "A", "Retry");
    assert.equal(h.timers.size, 0);
  });

  test(mode + ": an old read error cannot repaint disconnected controls", async () => {
    const h = projectHarness(desktop), a = h.mount("A");
    h.mount(null, "library");
    const before = snapshot(a);
    h.requests[0].reject(new Error("late failure"));
    await h.flush();
    assert.deepEqual(snapshot(a), before);
  });
}

function drawerHarness() {
  const controls = new Map(), document = { activeElement: null };
  function control(id, parentElement = null, initial = []) {
    const classes = new Set(initial), attributes = {};
    const element = { id, children: [], parentElement, attributes, inert: false, isConnected: true,
      classList: {
        add(name) { classes.add(name); }, remove(name) { classes.delete(name); }, has(name) { return classes.has(name); },
        contains(name) { return classes.has(name); },
      },
      setAttribute(name, value) { attributes[name] = value; },
      focus() { document.activeElement = element; },
      closest(selector) { return selector === "#bzPage" ? controls.get("bzPage") : null; },
      querySelectorAll() { return element.children.filter(child => !child.disabled); },
      getClientRects() { return [{}]; },
    };
    parentElement?.children.push(element);
    controls.set(id, element);
    return element;
  }
  const body = control("body"), page = control("bzPage", body), cache = control("bzPageCache", body);
  const header = control("header", page), main = control("main", page), chat = control("chat", main);
  const opener = control("sessionsToggle", chat), drawer = control("sessionsDrawer", main);
  const overlay = control("sessionsOverlay", main, ["hidden"]), confirmation = control("sessionDeleteConfirm", main);
  const preservedInert = control("preInert", main), close = control("sessionsClose", drawer), last = control("testDelete", drawer);
  const disabled = control("disabled", drawer);
  drawer.inert = preservedInert.inert = disabled.disabled = true;
  document.body = body;
  document.getElementById = id => controls.get(id) || null;
  const timers = new Map();
  let next = 0, loads = 0;
  const context = vm.createContext({
    document,
    loadSessions() { loads++; },
    setTimeout(fn, delay) { assert.equal(delay, 180); timers.set(++next, fn); return next; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(drawerHandlers, context, { filename: "talk.html:sessions-drawer", timeout: 1000 });
  return { context, document, drawer, overlay, timers, opener, cache, header, chat, confirmation, preservedInert, close, last,
    get loads() { return loads; },
    key(key, shiftKey = false) {
      const e = { currentTarget: drawer, key, shiftKey, defaultPrevented: false,
        preventDefault() { e.defaultPrevented = true; }, stopPropagation() {} };
      context.handleSessionsDrawerKeys(e);
      return e.defaultPrevented;
    },
    runTimers() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
    assertOpen() {
      assert.equal(drawer.classList.contains("open"), true);
      assert.equal(drawer.attributes["aria-hidden"], "false");
      assert.equal(overlay.classList.contains("hidden"), false);
    },
  };
}

test("Talk History close then quick reopen keeps its overlay and accessibility state open", () => {
  const h = drawerHarness();
  h.context.openSessionsDrawer();
  h.context.closeSessionsDrawer();
  h.context.openSessionsDrawer();
  h.runTimers();
  h.assertOpen();
  assert.equal(h.loads, 2);
});

test("repeated History closes use only the latest close timer", () => {
  const h = drawerHarness();
  h.context.openSessionsDrawer();
  h.context.closeSessionsDrawer();
  h.context.closeSessionsDrawer();
  assert.equal(h.timers.size, 1);
  assert.equal(h.drawer.attributes["aria-hidden"], "true");
  h.runTimers();
  assert.equal(h.drawer.classList.contains("open"), false);
  assert.equal(h.overlay.classList.contains("hidden"), true);
});

test("History open-close-open-close keeps only the final close and can reopen again", () => {
  const h = drawerHarness();
  h.context.openSessionsDrawer();
  h.context.closeSessionsDrawer();
  h.context.openSessionsDrawer();
  h.context.closeSessionsDrawer();
  assert.equal(h.timers.size, 1);
  h.runTimers();
  h.context.openSessionsDrawer();
  h.assertOpen();
});

test("History contains keyboard focus, restores its opener, and preserves pre-existing inert state", () => {
  const h = drawerHarness();
  h.opener.focus(); h.context.openSessionsDrawer(h.opener);
  assert.equal(h.document.activeElement, h.close);
  assert.equal(h.opener.attributes["aria-expanded"], "true");
  assert.equal(h.header.inert, true); assert.equal(h.chat.inert, true);
  assert.equal(h.overlay.inert, false); assert.equal(h.confirmation.inert, false); assert.equal(h.cache.inert, false);
  assert.equal(h.key("Tab", true), true); assert.equal(h.document.activeElement, h.last);
  assert.equal(h.key("Tab"), true); assert.equal(h.document.activeElement, h.close);
  h.confirmation.open = true;
  assert.equal(h.key("Escape"), false); assert.equal(h.key("Tab", true), false);
  h.confirmation.open = false;
  h.context.openSessionsDrawer(h.opener);
  assert.equal(h.key("Escape"), true); assert.equal(h.document.activeElement, h.opener);
  assert.equal(h.opener.attributes["aria-expanded"], "false"); assert.equal(h.drawer.inert, true);
  assert.equal(h.header.inert, false); assert.equal(h.chat.inert, false); assert.equal(h.preservedInert.inert, true);
  h.runTimers();
  assert.equal(h.overlay.classList.contains("hidden"), true);
});
