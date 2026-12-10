// node --test scripts/test-live-clarification.mjs (Node with type stripping)
import test from "node:test";
import assert from "node:assert/strict";
import {
  asksForParallelClarification, canClarifyDuring, skipsParallelClarification, splitLiveClarification,
} from "../src/lib/buzzy/liveClarification.ts";

const none = { publicResearch: false, localDraft: false };
const all = { publicResearch: true, localDraft: true };
const allowed = () => true;

test("independent research already on the turn and explicitly requested local drafts are eligible", () => {
  assert(canClarifyDuring(["search_my_work", "calculate"], allowed, none));
  assert(canClarifyDuring(["web_search"], allowed, all));
  assert(canClarifyDuring(["render_document", "render_sheet"], allowed, all));
  assert(!canClarifyDuring(["read_web_page"], allowed, none));
  assert(!canClarifyDuring(["render_presentation"], allowed, none));
});

test("one missing or disallowed operation prevents the affordance for the batch", () => {
  assert(!canClarifyDuring([], allowed, all));
  assert(!canClarifyDuring(["calculate", "render_document"], name => name !== "render_document", all));
  for (const action of ["use_browser", "schedule_job", "run_orchestration", "start_code_project", "generate_music",
    "write_paper_cards", "launch", "publish", "send", "make_agent", "approve", "add_idea_board_card"]) {
    assert(!canClarifyDuring(["calculate", action], allowed, all), action);
  }
});

test("one optional preference is separate from normal prose and never becomes an approval", () => {
  const question = "Should the later summary emphasize costs or timelines?";
  assert.deepEqual(splitLiveClarification("Checking the figures.\nOPTIONAL_FOLLOW_UP: " + question), { prose: "Checking the figures.", question });
  assert.deepEqual(splitLiveClarification("Is the draft ready?"), { prose: "Is the draft ready?", question: null });
  for (const q of ["May I publish this?", "What is your password?", "Who is your recipient?", "How should I proceed? Either way?",
    "Should I use <b>this</b>?", "Would you like https://example.test?", "Would you approve publishing?"]) {
    assert.equal(splitLiveClarification("OPTIONAL_FOLLOW_UP: " + q).question, null, q);
  }
  assert.deepEqual(splitLiveClarification("OPTIONAL_FOLLOW_UP: " + question + "\nOPTIONAL_FOLLOW_UP: Any other preference?"), { prose: "", question: null });
});

test("while-working request is not worded as an upfront interview; explicit opt-out wins", () => {
  for (const input of ["Draft a doc and ask me questions while you work.", "Please ask questions as you continue."]) {
    assert(asksForParallelClarification(input), input);
    assert(!skipsParallelClarification(input), input);
  }
  assert(!asksForParallelClarification("Ask me a few questions first."));
  assert(skipsParallelClarification("Draft a local checklist, no questions please."));
});
