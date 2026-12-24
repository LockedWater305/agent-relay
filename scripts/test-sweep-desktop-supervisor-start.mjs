// The start of the app's runtime, with a stand-in launcher (desktop/supervisor.mjs).
//  - A runtime that was killed leaves runtime.json behind, and the next one takes the same port. The
//    window must get the new token: with the old one every page came up signed out.
//  - A launcher that dies is reported at once, not after the whole wait.
//
// Run: node scripts/test-sweep-desktop-supervisor-start.mjs   (run by run-sweep-tests.mjs)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RuntimeSupervisor } from "../desktop/supervisor.mjs";

const root = mkdtempSync(join(tmpdir(), "bz-supervisor-"));
const dataDir = join(root, "data");
mkdirSync(join(root, "scripts"));
mkdirSync(dataDir);
const launcher = (code) => writeFileSync(join(root, "scripts/beezilla-local.mjs"), code);

// Answers like a runtime that is up, for whoever asks on this port.
const server = createServer((_req, res) => res.end("{}"));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const { port } = server.address();
const handshake = (token, pid) => JSON.stringify({ pid, host: "127.0.0.1", port, token });

try {
  writeFileSync(join(dataDir, "runtime.json"), handshake("from-the-killed-one", 1));
  launcher(`import { writeFileSync } from "node:fs";
    setTimeout(() => writeFileSync(process.env.BZ_DATA_DIR + "/runtime.json",
      JSON.stringify({ pid: process.pid, host: "127.0.0.1", port: ${port}, token: "new" })), 900);
    setInterval(() => {}, 1000);`);
  const up = new RuntimeSupervisor({ root, dataDir });
  const rt = await up.start({ timeoutMs: 15_000 });
  up.child.kill("SIGKILL");
  assert.equal(rt.token, "new", "the window was handed the killed runtime's token");
  console.log("  ok   the token of a killed runtime is never handed to the window");

  rmSync(join(dataDir, "runtime.json"), { force: true });
  launcher("process.exit(3);");
  const began = Date.now();
  await assert.rejects(new RuntimeSupervisor({ root, dataDir }).start({ timeoutMs: 15_000 }), /process exited/);
  assert.ok(Date.now() - began < 8_000, `it took ${Date.now() - began} ms to say the runtime had died`);
  console.log("  ok   a launcher that dies is reported at once");
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
