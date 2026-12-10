import assert from "node:assert/strict";
import { isMusicContinuation, priorMusicBrief } from "../src/lib/buzzy/musicFollowup";
import { musicRequestSeconds } from "../src/lib/buzzy/musicDuration";
const user = (content: string) => ({ role: "user", content });
const assistant = (content: string) => ({ role: "assistant", content });
const brief = "Make me a 30-second instrumental track with a clean electric guitar and bass.";
const music = [user(brief), assistant("Track ready.")];
for (const ask of ["Make me a second one.", "Can you make another one?", "Compose another track in the same style.", "Give me another."]) {
  assert.equal(priorMusicBrief(ask, music), brief);
  assert.equal(musicRequestSeconds(priorMusicBrief(ask, music) ?? ""), 30);
}
assert.equal(priorMusicBrief("Make a third one.", music), null, "do not infer from unrecognized directions");
assert.equal(priorMusicBrief("Make another one.", [...music, user("Make another one."), assistant("Second track ready.")]), brief);
for (const ask of ["Don't make another one.", "Maybe another one someday.", "How do I make another one?", "Make another document.", "Make a second one on Suno.", "Make another one about dogs."]) {
  assert.equal(isMusicContinuation(ask), false, ask);
}
assert.equal(priorMusicBrief("Make another one", [...music, user("Would this work in a trailer?"), assistant("Yes.")]), null);
assert.equal(priorMusicBrief("Make another one", [...music, user("Make another one.")]), null, "unfinished turn");
assert.equal(priorMusicBrief("Make another one", [user("Make a song on https://studio.example.test/."), assistant("Website result.")]), null);
assert.equal(priorMusicBrief("Make another one", []), null, "no same-conversation evidence");
console.log("music follow-up: explicit repeat orders, inherited duration, and conversation boundaries passed");
