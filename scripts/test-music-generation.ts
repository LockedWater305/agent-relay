// No credentials, app account, live provider, or paid requests. The provider
// fixture answers with consecutive controlled MP3 frames or an explicit error.
// Run: npx tsx scripts/test-music-generation.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isMusicRequest, videoAsk, declinesGeneratedMusic } from "../src/lib/buzzy/intent";
import { generateMusic, musicConfigured, directMusicConfigured } from "../src/lib/buzzy/music";
import { mp3DurationMs, musicRequestSeconds } from "../src/lib/buzzy/musicDuration";

const requests = [
  ["Make me a song.", 120],
  ["Make a full track with a 3-second intro and a 5-second preview at the end.", 120],
  ["Make a full-length audio clip.", 120],
  ["Make a full track that lasts 30 seconds.", 30],
  ["Compose a three-minute soundtrack.", 180],
  ["Compose a two-and-a-half-minute anthem.", 150],
  ["Make me a 2.5-minute song.", 150],
  ["Make a track, one minute and 30 seconds.", 90],
  ["Make a 90-second orchestral jazz song.", 90],
  ["Make a song with a 3-second intro. Total length: 1:30.", 90],
  ["Make a track with intro length 3 seconds.", 120],
  ["Make 30 seconds of upbeat music.", 30],
  ["Make a track. 30 seconds.", 30],
  ["Make music for 40 seconds.", 40],
  ["Make a 3-second jingle.", 3],
  ["Make a music loop.", 20],
  ["Make a short folk song.", 20],
  ["Make a preview of a full song.", 20],
  ["Make a twenty minute song. Duration 25 minutes.", 300],
  ["Make a 30 second piece of music.",30],
  ["Compose a three-minute piece of music.",180],
  ["Make me a piece of music that's 30 seconds long.",30],
  ["Make me a track that is three minutes long.",180],
  ["Make a 30s song.",30],
  ["Make a score that lasts two minutes and 30s.",150],
  ["Compose a 3-minute piece of music with a 15-second intro.",180],
  ["Make a track based on my old song, make it exactly 30 seconds long.",30],
  ["Make a song at 130 BPM with 30 lines of lyrics and a 15-second intro.",120],
  ["Make a full piece of music for 15 seconds each.",120],
  ["Make a full piece of music 15 seconds per verse.",120],
  ["Make a piece of music that is 15 seconds for each verse.",120],
  ["Make a full song inspired by a three-minute reference track.",120],
  ["My previous track is three minutes long. Make a new song.",120],
  ["Use the reference track's length of 15 seconds as context. Compose a full song.",120],
  ["Make a 30-second piece of music inspired by the previous track that is three minutes long.",30],
  ["Make me a song. The uploaded track runtime is 3 minutes.",120],
  ["The 15-second reference track is attached. Make a new song.",120],
] as const;
for (const [brief, seconds] of requests) {
  assert.equal(musicRequestSeconds(brief), seconds, brief);
  console.log("PASS duration:", brief, seconds);
}
for (const brief of ["Make me a song.", "Make me a 2.5-minute song.", "Render a full-length audio clip.", "Can you compose a lullaby?"]) {
  assert.equal(isMusicRequest(brief), true, brief);
}
for (const brief of ["What is a song?", "How do I make a song?", "Write lyrics for a song.", "Write a prompt for a song.", "Make music recommendations."]) {
  assert.equal(isMusicRequest(brief), false, brief);
}
for (const brief of ["Make a 30-second soundtrack for my video.", "Compose a three-minute score for my video game.", "Make me an audio clip.", "Make an audio clip for a slideshow video."]) {
  assert.equal(isMusicRequest(brief), true, brief);
  assert.equal(videoAsk(brief), null, `don't let video steal an explicit audio request: ${brief}`);
}
for (const brief of ["Make a music video.", "Make a music-themed video.", "Make a video with a song.", "Make a clip of a drummer playing music.", "Make a video about music."]) {
  assert.equal(isMusicRequest(brief), false, brief);
  assert.ok(videoAsk(brief), `preserve real video requests: ${brief}`);
}
for (const brief of ["Don't make a song.", "I don't want a song.", "Make no music.", "Write only the lyrics.", "Write the song's lyrics.", "Write lyrics for a song.", "Can you show me how to make a song?"]) {
  assert.equal(isMusicRequest(brief), false, brief);
  assert.equal(declinesGeneratedMusic(brief), true, `optional tool cannot charge for: ${brief}`);
}
for (const brief of ["Don't forget to make a song.", "Make a no-vocals instrumental track.", "Make a song without drums.", "No video, make me a song.", "Write the lyrics, then make the song."]) {
  assert.equal(isMusicRequest(brief), true, brief);
  assert.equal(declinesGeneratedMusic(brief), false, brief);
}
assert.equal(musicRequestSeconds("a full song", 3), 3, "an explicit API option is allowed to ask for a short jingle");
assert.equal(musicRequestSeconds("a full song", Infinity), 120);
assert.equal(musicRequestSeconds("a full song", NaN), 120);
assert.equal(musicRequestSeconds("a full song", -99), 120);
console.log("PASS explicit routing, non-generation requests and explicit length settings");

// 48 kHz, MPEG1 Layer III, 192 kbps, each frame is 576 bytes and 24 ms.
function fixtureMp3(seconds: number, advertisedFrames?: number): Buffer {
  const frameCount = Math.round(seconds / .024);
  const frame = Buffer.alloc(576);
  frame.set([0xff, 0xfb, 0xb4, 0x00]);
  const bytes = Buffer.alloc(frameCount * frame.length);
  for (let i = 0; i < frameCount; i++) frame.copy(bytes, i * frame.length);
  if (advertisedFrames !== undefined) {
    bytes.write("Xing", 36);
    bytes.writeUInt32BE(1, 40);
    bytes.writeUInt32BE(advertisedFrames, 44);
  }
  return bytes;
}

const track = fixtureMp3(120), clip = fixtureMp3(3);
assert.equal(mp3DurationMs(track), 120000);
assert.equal(mp3DurationMs(clip), 3000);
assert.equal(mp3DurationMs(track.subarray(0, track.length - 1)), null, "truncated final frame");
assert.equal(mp3DurationMs(fixtureMp3(3, 5000)), null, "Xing frame count cannot stand in for missing bytes");
assert.equal(mp3DurationMs(Buffer.from("<html>Sorry!</html>")), null);
console.log("PASS MP3 structure and duration checks");

const savedEnv = { BZ_ELEVEN_KEY: process.env.BZ_ELEVEN_KEY, BZ_MUSIC_VIA_GATEWAY: process.env.BZ_MUSIC_VIA_GATEWAY, BZ_CHAT_KEY: process.env.BZ_CHAT_KEY };
const liveFetch = globalThis.fetch;
const calls: Array<{ body: Record<string, unknown>; url: string }> = [];
let fixture = new Response(new Uint8Array(clip), { headers: { "content-type": "audio/mpeg", "x-bz-seconds": "120" } });
try {
  process.env.BZ_ELEVEN_KEY = "fixture-direct-key";
  delete process.env.BZ_MUSIC_VIA_GATEWAY;
  delete process.env.BZ_CHAT_KEY;
  globalThis.fetch = async (url, options) => {
    const target = new URL(String(url));
    assert.ok(["api.elevenlabs.io", "fixture.invalid"].includes(target.hostname), "unexpected provider, no request is sent");
    const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
    calls.push({ url: String(target), body });
    return fixture;
  };
  const short = await generateMusic("Make a full track with a 3-second intro.");
  assert.equal(short.ok, false);
  if (short.ok) throw new Error("the partial clip was accepted");
  assert.equal(short.code, "music_too_short");
  assert.match(short.error, /3\.0 seconds.*120 seconds/);
  assert.equal(calls[0]!.body.music_length_ms, 120000);
  assert.equal(new URL(calls[0]!.url).searchParams.get("output_format"), "mp3_48000_192");
  assert.equal(calls.length, 1, "partial output does not trigger a second paid request");
  console.log("PASS direct provider rejects the 3-second clip without retry or success");

  for (const [brief, seconds] of [
    ["Make a 30-second soundtrack for my video.", 30],
    ["Make a three-minute song.", 180],
    ["Make a 30 second piece of music.", 30],
    ["Compose a three-minute piece of music.", 180],
    ["Make me a piece of music that's 30 seconds long.", 30],
    ["Make me a track that is three minutes long.", 180],
  ] as const) {
    fixture = new Response(new Uint8Array(fixtureMp3(15)));
    const before = calls.length;
    const truncated = await generateMusic(brief);
    assert.ok(!truncated.ok && truncated.code === "music_too_short");
    assert.match(truncated.error, new RegExp(`15\\.0 seconds.*${seconds} seconds`));
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1)!.body.music_length_ms, seconds * 1000);
    fixture = new Response(new Uint8Array(fixtureMp3(seconds)));
    const complete = await generateMusic(brief);
    assert.ok(complete.ok);
    assert.equal(complete.durationMs, seconds * 1000);
  }
  console.log("PASS direct 30s and 180s requests reject 15s and accept only full outputs");

  fixture = new Response(new Uint8Array(track));
  const full = await generateMusic("Make me a song");
  assert.ok(full.ok);
  assert.equal(full.durationMs, 120000);
  assert.equal(full.contentType, "audio/mpeg");
  fixture = new Response(new Uint8Array(clip));
  const jingle = await generateMusic("Make a 3-second jingle");
  assert.ok(jingle.ok);
  assert.equal(jingle.durationMs, 3000);
  fixture = new Response("<html>not audio</html>", { headers: { "content-type": "audio/mpeg" } });
  assert.deepEqual((await generateMusic("Make a song")).ok, false);
  fixture = new Response(new Uint8Array(track), { status: 206 });
  assert.equal((await generateMusic("Make me a song")).ok, false);
  console.log("PASS real-duration result, deliberate 3s jingle, bogus HTTP 200 and HTTP 206");

  process.env.BZ_MUSIC_VIA_GATEWAY = "https://fixture.invalid";
  process.env.BZ_CHAT_KEY = "fixture-managed-token";
  delete process.env.BZ_ELEVEN_KEY;
  assert.equal(musicConfigured(), true);
  assert.equal(directMusicConfigured(), false);
  fixture = new Response(new Uint8Array(clip), { headers: { "x-bz-seconds": "120" } });
  const managed = await generateMusic("Make me a full song");
  assert.ok(!managed.ok && managed.code === "music_too_short", "do not trust the proxy's advertised duration");
  assert.equal(calls.at(-1)!.body.seconds, 120);
  for (const [brief, seconds] of [
    ["Make a 30-second soundtrack.", 30],
    ["Make a three-minute song.", 180],
    ["Make a 30 second piece of music.", 30],
    ["Compose a three-minute piece of music.", 180],
  ] as const) {
    fixture = new Response(new Uint8Array(fixtureMp3(15)), { headers: { "x-bz-seconds": String(seconds) } });
    const before = calls.length;
    const truncated = await generateMusic(brief);
    assert.ok(!truncated.ok && truncated.code === "music_too_short");
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1)!.body.seconds, seconds);
    fixture = new Response(new Uint8Array(fixtureMp3(seconds)));
    const complete = await generateMusic(brief);
    assert.ok(complete.ok);
    assert.equal(complete.durationMs, seconds * 1000);
  }
  console.log("PASS managed gateway keeps 30s and 180s, rejecting actual 15s despite the proxy header");
  fixture = new Response(JSON.stringify({ error: "Music quota reached", code: "quota_exhausted" }), { status: 429 });
  assert.deepEqual(await generateMusic("Make me a track"), { ok: false, code: "quota_exhausted", error: "Music quota reached" });
  delete process.env.BZ_CHAT_KEY;
  const before = calls.length;
  assert.equal(musicConfigured(), false);
  const unsigned = await generateMusic("Make me a track");
  assert.ok(!unsigned.ok && unsigned.code === "not_configured");
  assert.equal(calls.length, before, "no signed token, no provider call");
  console.log("PASS managed-only route, quota error and missing token");
} finally {
  globalThis.fetch = liveFetch;
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

// The same backend governs typed and voice chat, while the HTTP direct and
// managed endpoints also have to pass the byte check before returning audio.
const chat = readFileSync("src/lib/buzzy/server.ts", "utf8");
const endpoint = readFileSync("src/lib/buzzy/chat.nitro.ts", "utf8");
const gateway = readFileSync("src/lib/music-gateway.nitro.ts", "utf8");
assert.match(chat, /if \(!appPlan && nativeMusicAsk\)/);
assert.match(chat, /kind: "output", id: musicFlowId, title: "Music".*contentType: "audio\/mpeg"/);
assert.match(chat, /if \(!made.ok\) return fail\(made\);\s*const stamp/);
assert.match(chat, /if \(settledMusic\) \{[\s\S]{0,170}else try/);
assert.match(chat, /else if \(musicRefusal\) response\.music = \{ ok: false, flowId: musicFlowId, code: musicRefusal.code, error: musicRefusal.error \}/);
assert.doesNotMatch(chat, /Ask me to make the track and I'll generate it now/);
assert.match(endpoint, /if \(voice\) \{[\s\S]+?onFlow: \(f\) => send\("flow", f\)/);
assert.match(endpoint, /if \(body.stream === true\) \{[\s\S]+?onFlow: \(f\) => send\("flow", f\)/);
assert.match(endpoint, /const r = await gatedMusic\(user.id, String\(body.prompt/);
assert.match(gateway, /const made = await gatedMusic[\s\S]+?"x-bz-seconds": String\(made.durationMs/);
console.log("PASS typed/voice routing, same live Music card, and shared provider validation at both HTTP routes");
