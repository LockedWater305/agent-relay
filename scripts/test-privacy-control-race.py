"""Chromium/loopback regression for the real Talk privacy control; no accounts or egress.
Requires Python Playwright and a Chromium binary. From the repository:
  CHROMIUM_BIN=/path/to/chromium python scripts/test-privacy-control-race.py
The rest of Talk and the actual account service are deliberately not loaded.
"""
import json
import os
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread
from time import monotonic
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


class ExtractControl(HTMLParser):
    """Copy the actual privacy controls, including all nested button labels and SVGs."""
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.depth = 0
        self.parts = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if self.depth or "talk-privacy" in attrs.get("class", "").split() or attrs.get("id") == "privacyChip":
            self.parts.append(self.get_starttag_text())
            self.depth += 1

    def handle_endtag(self, tag):
        if self.depth:
            self.parts.append(f"</{tag}>")
            self.depth -= 1

    def handle_data(self, data):
        if self.depth:
            self.parts.append(data)

    def handle_entityref(self, name):
        self.handle_data(f"&{name};")

    def handle_charref(self, name):
        self.handle_data(f"&#{name};")


ROOT = Path(__file__).resolve().parents[1]
control = ExtractControl()
control.feed((ROOT / "public/buzzy/talk.html").read_text())
markup = "".join(control.parts)
assert all(marker in markup for marker in ('id="privacyBtn"', 'id="privacyPop"', 'id="privacyYes"', 'id="privacyChip"'))
HTML = ('<!doctype html><meta charset="utf-8"><style>.hidden{display:none}</style>' + markup +
        '<script src="/privacy.js"></script>').encode()
JS = (ROOT / "public/buzzy/privacy.js").read_bytes()

# Wait for the actual response handlers, not wall-clock sleeps. The timer ticks after
# response consumers' promise callbacks. The GET marker is on its JSON body read.
OBSERVE = """
window.__testRead = false; window.__testWrites = 0;
const json = Response.prototype.json;
Response.prototype.json = function(...args) {
  return json.apply(this,args).then(value => {
    if (this.headers.get('x-fixture-snapshot') === '1') setTimeout(()=>window.__testRead = true,0);
    return value;
  });
};
const nativeFetch = window.fetch.bind(window);
window.fetch = (...args) => nativeFetch(...args).then(r => {
  if ((args[1]||{}).method === 'PUT') setTimeout(()=>window.__testWrites++,0);
  return r;
});
"""


class Fixture:
    def __init__(self, mode, fail=False):
        self.mode, self.fail = mode, fail
        self.get_started, self.release_get = Event(), Event()
        self.put_started, self.release_put = Event(), Event()
        self.puts, self.external = [], []

    def handler(self):
        state = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def respond(self, body, kind="application/json", status=200, snapshot=False):
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(data)))
                if snapshot:
                    self.send_header("X-Fixture-Snapshot", "1")
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                if self.path == "/":
                    self.respond(HTML, "text/html")
                elif self.path == "/privacy.js":
                    self.respond(JS, "application/javascript")
                elif self.path == "/api/buzzy/privacy":
                    mode = state.mode
                    state.get_started.set()
                    if not state.release_get.wait(8):
                        return self.send_error(504)
                    self.respond({"ok": True, "saved": True, "mode": mode, "sharing": mode == "open"}, snapshot=True)
                else:
                    self.send_error(404)

            def do_PUT(self):
                if self.path != "/api/buzzy/privacy":
                    return self.send_error(404)
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                state.puts.append(payload)
                state.put_started.set()
                if not state.release_put.wait(8):
                    return self.send_error(504)
                if state.fail:
                    return self.respond({"ok": False}, status=503)
                state.mode = payload["mode"]
                self.respond({"ok": True})
        return Handler


def check(browser, name, initial, choose, expected, writes, *, order="normal", answer=None, fail=False):
    f = Fixture(initial, fail)
    if order == "normal":
        f.release_get.set()
    if order != "during":
        f.release_put.set()
    server = ThreadingHTTPServer(("127.0.0.1", 0), f.handler())
    Thread(target=server.serve_forever, daemon=True).start()
    context = browser.new_context(service_workers="block")
    try:
        origin = f"http://127.0.0.1:{server.server_port}"
        def guard(route):
            if urlsplit(route.request.url).netloc != urlsplit(origin).netloc or urlsplit(route.request.url).scheme != "http":
                f.external.append(route.request.url)
                route.abort()
            else:
                route.continue_()
        context.route("**/*", guard)
        context.add_init_script(OBSERVE)
        page = context.new_page()
        page.set_default_timeout(5000)
        page.goto(origin, wait_until="domcontentloaded")
        # Drive Playwright's event loop until the pending API request reaches the server.
        page.wait_for_function("window.bzPrivacy !== undefined")
        if order == "normal":
            page.wait_for_function("window.__testRead")
        else:
            # Expecting the request via page events avoids blocking the routed GET.
            deadline = monotonic() + 5
            while not f.get_started.is_set():
                assert monotonic() < deadline, "GET never started"
                page.wait_for_timeout(10)
        page.locator("#privacyBtn").click()
        page.locator(f'[role=radio][data-mode="{choose}"]').click()
        if answer:
            page.locator("#privacy" + answer).click()
        if order == "during":
            deadline = monotonic() + 5
            while not f.put_started.is_set():
                assert monotonic() < deadline, "PUT never started"
                page.wait_for_timeout(10)
            f.release_get.set()
            page.wait_for_function("window.__testRead")
            f.release_put.set()
        if writes:
            page.wait_for_function("window.__testWrites === 1")
        if order == "after":
            f.release_get.set()
            page.wait_for_function("window.__testRead")
        assert f.external == [], (name, f.external)
        assert f.puts == writes, (name, f.puts)
        assert f.mode == expected, (name, f.mode)
        displayed = page.locator("#privacyBtn").get_attribute("data-mode")
        assert displayed == page.evaluate("window.bzPrivacy()") == expected, (name, displayed, expected)
        if fail:
            assert "still shared" in page.locator("#privacyDesc").inner_text()
        print(f"PASS {name}")
    finally:
        f.release_put.set()
        f.release_get.set()
        context.close()
        server.shutdown()
        server.server_close()


def main():
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN") or None, headless=True,
            args=["--disable-background-networking", "--disable-component-update", "--no-first-run"])
        lock = [{"mode": "lockdown"}]
        try:
            check(browser, "ordinary Lockdown", "advocate", "lockdown", "lockdown", lock)
            check(browser, "declining Open sends nothing", "lockdown", "open", "lockdown", [], answer="No")
            check(browser, "affirming Open sends explicit consent", "lockdown", "open", "open",
                  [{"mode": "open", "confirm": True}], answer="Yes")
            check(browser, "stale Advocate after successful Lockdown", "advocate", "lockdown", "lockdown", lock, order="after")
            check(browser, "stale Open after successful Lockdown", "open", "lockdown", "lockdown", lock, order="after")
            check(browser, "stale Advocate during successful Lockdown", "advocate", "lockdown", "lockdown", lock, order="during")
            check(browser, "failed exit still warns about sharing", "open", "lockdown", "open", lock, order="during", fail=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
