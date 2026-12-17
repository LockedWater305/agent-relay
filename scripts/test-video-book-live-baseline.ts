import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const db = new URL(process.env.DATABASE_URL ?? "");
assert.equal(db.href, "postgresql://postgres@127.0.0.1:5432/beezilla_video_book_fixture?sslmode=disable");
const port = await new Promise<number>((resolve) => {
  const socket = createServer();
  socket.listen(0, "127.0.0.1", () => {
    const port = (socket.address() as { port: number }).port;
    socket.close(() => resolve(port));
  });
});
const log = join(mkdtempSync(join(tmpdir(), "vb-pg-baseline-")), "calls.jsonl");
const standin = spawn(process.execPath, ["scripts/standin-video-book-provider.mjs", "--port", String(port), "--log", log,
  "--large-picture-probe", "1"], { stdio: ["ignore", "pipe", "inherit"] });
process.on("exit", () => standin.kill());
await new Promise<void>((resolve, reject) => {
  standin.stdout!.once("data", () => resolve());
  standin.once("error", reject);
  standin.once("exit", (code) => reject(new Error("Local image stand-in exited: " + code)));
});
const base = "http://127.0.0.1:" + port;
Object.assign(process.env, {
  BZ_CHAT_BASE_URL: base + "/v1", BZ_CHAT_KEY: "standin", BZ_CHAT_MODEL: "stand-in",
  BZ_EXTRACT_MODEL: "stand-in", BZ_VISION_MODEL: "stand-in-eyes", BZ_IMAGE_MODEL: "stand-in-image",
  BZ_VOICE_MODEL: "stand-in-voice", BZ_MUSIC_VIA_GATEWAY: base, BZ_DEFAULT_PLAN: "pro", BZ_VB_STARTER_BUDGET: "3",
});
delete process.env.BRAVE_API_KEY;
const fetchLocal = globalThis.fetch;
const web = JSON.parse(readFileSync("scripts/fixtures/video-book-web.json", "utf8")) as { jonah1: string[] };
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === base || url.protocol === "data:") return fetchLocal(input, init);
  if (url.origin === "https://bible-api.com" && url.pathname.toLowerCase().includes("jonah")) {
    return Response.json({ reference: "Jonah 1", verses: web.jonah1.map(text => ({ text })) });
  }
  throw new Error("The baseline test blocks non-fixture traffic");
};
const VB = await import("../src/lib/buzzy/videoBook");
const job = await import("../src/lib/buzzy/videoBookJob");
const { getSql } = await import("../src/lib/db");
try {
  const userId = "vb-postgres-live-baseline";
  const sessionId = "vb-postgres-live-baseline-session";
  const sql = await getSql();
  await sql`INSERT INTO buzzy_sessions (id, user_id) VALUES (${sessionId}, ${userId}) ON CONFLICT DO NOTHING`;
  const words = "Make me a video book of Jonah chapter 1 for kids.";
  const brief = await job.quickBrief(words);
  const started = await job.startVideoBook({ userId, sessionId, words, ask: VB.videoBookAsk(words)!, brief: { ...brief, text: "Jonah 1 (World English Bible)" } });
  await job.settled(started.id);
  const row = (await job.getBook(sql, started.id))!;
  const pictures = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(call => call.kind === "image");
  const saved = row.data.cast.filter(role => !!role.sheet).length + row.data.scenes.flatMap(scene => scene.shots).filter(shot => !!shot.picture).length;
  const stackOverflow = /Maximum call stack size exceeded/i.test(JSON.stringify([row.error, row.data.log]));
  console.log(JSON.stringify({ pictureAttempts: pictures.length, picturesStored: saved, stackOverflow, status: row.status }));
  assert.ok(pictures.length >= 3 && saved >= 3 && !stackOverflow, "baseline did not store three consecutive images without a stack overflow");
  console.log("Postgres delayed image baseline: 1 passed, 0 failed");
  process.exit(0);
} catch (error) {
  console.error(error);
  console.log("Postgres delayed image baseline: 0 passed, 1 failed");
  process.exit(1);
}
