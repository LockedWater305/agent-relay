/**
 * No page on another site can make BeeZilla do anything for the person signed in here: every
 * writing route that shares a board, changes setup, deletes a conversation, trades in the Hive or
 * keeps a standing answer refuses a request that names another site, before it looks at who asks.
 * Our own pages pass on every address they are served from, the desktop app's among them.
 *
 * Run: npx tsx scripts/test-sweep-same-origin.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { H3 } from "h3";

delete process.env.DATABASE_URL; // only ever the embedded database

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};
console.log("\nRequests from other sites\n");

const WRITES: [file: string, method: string, path: string][] = [
  ["boardShare", "POST", "/api/buzzy/board-shares"],
  ["boardShare", "DELETE", "/api/buzzy/board-shares/bs_1"],
  ["setup", "PUT", "/api/buzzy/setup"],
  ["privacyNotes", "POST", "/api/buzzy/privacy-notes"],
  ["conversations", "DELETE", "/api/buzzy/conversations/s_1"],
  ["hiveTrading", "POST", "/api/buzzy/hive/needs"],
  ["approvals", "PUT", "/api/buzzy/approvals/hive_seek"],
  ["checkup", "POST", "/api/buzzy/checkup"],
  ["checkup", "POST", "/api/buzzy/checkup/daily"],
  ["boardNodes", "POST", "/api/buzzy/nodes/api-call"],
];
const ask = async (file: string, method: string, path: string, headers: Record<string, string>) => {
  const app = new H3();
  app.all("/**", (await import(`../src/lib/buzzy/${file}.nitro.ts`)).default);
  const body = method === "GET" ? undefined : JSON.stringify({});
  const res = await app.fetch(new Request(`http://127.0.0.1:8090${path}`, { method, headers: { host: "127.0.0.1:8090", ...headers }, body }));
  return { status: res.status, code: (JSON.parse((await res.text()) || "{}") as { code?: string }).code };
};

for (const [file, method, path] of WRITES) {
  // boardNodes.nitro.ts asks who it is first; signed out it says 401 either way.
  if (file !== "boardNodes") await ok(`${method} ${path} from another site: refused, whatever it calls its body`, async () => {
    for (const type of ["text/plain", "application/json"]) {
      for (const origin of ["https://elsewhere.example", "null", "http://127.0.0.1:9999", "http://127.0.0.1.elsewhere.example:8090"]) {
        assert.deepEqual(await ask(file, method, path, { origin, "content-type": type }), { status: 403, code: "bad_origin" }, `${origin} ${type}`);
      }
    }
  });
  await ok(`${method} ${path} from our own pages: only asked to sign in`, async () => {
    const ours: Record<string, string>[] = [
      {},                                                                    // no page at all: the app's own calls, scripts
      { origin: "http://127.0.0.1:8090" },
      { host: "localhost:3000", origin: "http://localhost:3000" },           // the desktop app's window
      { host: "beezilla.example", origin: "https://BeeZilla.example" },
      { host: "10.0.0.4:8080", "x-forwarded-host": "beezilla.example, inner.example", origin: "https://beezilla.example" }, // behind the proxy
    ];
    for (const headers of ours) assert.deepEqual(await ask(file, method, path, headers), { status: 401, code: "signed_out" }, JSON.stringify(headers));
  });
}
await ok("looking is not refused: a link on another site may still open a page here", async () => {
  for (const [file, path] of [["boardShare", "/api/buzzy/board-shares"], ["setup", "/api/buzzy/setup"], ["hiveTrading", "/api/buzzy/hive/market"]] as const) {
    assert.equal((await ask(file, "GET", path, { origin: "https://elsewhere.example" })).status, 401, path);
  }
});
await ok("one check, in one file", () => {
  for (const file of new Set(WRITES.map(([f]) => f))) {
    const src = readFileSync(`src/lib/buzzy/${file}.nitro.ts`, "utf8");
    assert.match(src, /import \{ refuseOtherSite \} from "\.\/sameOrigin";/, file);
    assert.doesNotMatch(src, /x-forwarded-host/, `${file} has its own copy`);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
