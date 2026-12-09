import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseTalkPngReference, emptyTalkPngReferenceSelection, removeTalkPngReference,
  reviewTalkPngReferenceSelection, setTalkPngReferenceMetadataChoice, setTalkPngReferencesEnabled,
} from "../public/buzzy/chat-image-reference-selection.mjs";

const png = (id) => ({ id, contentType: "image/png" });
const enabled = () => setTalkPngReferencesEnabled(emptyTalkPngReferenceSelection(), true);

test("defaults to off, with no choice or implicit attachment selection", () => {
  const state = emptyTalkPngReferenceSelection();
  assert.deepEqual(state, { enabled: false, assetIds: [], metadata: null });
  assert.deepEqual(chooseTalkPngReference(state, png(1)), { ok: false, code: "references_disabled", state });
  assert.equal(setTalkPngReferenceMetadataChoice(state, "preserve"), state);
  assert.deepEqual(reviewTalkPngReferenceSelection(state), { status: "disabled" });
  assert.deepEqual(reviewTalkPngReferenceSelection(enabled()), { status: "selection_required" });
});

test("accepts one through four explicit unique PNG IDs in selection order, never the fifth", () => {
  let state = enabled();
  for (const id of [9, 2, 7, 4]) {
    const result = chooseTalkPngReference(state, png(id));
    assert.equal(result.ok, true);
    assert.deepEqual(result.state.assetIds, [...state.assetIds, id]);
    state = result.state;
  }
  assert.deepEqual(chooseTalkPngReference(state, png(2)), { ok: true, state });
  assert.deepEqual(chooseTalkPngReference(state, png(5)), { ok: false, code: "too_many_references", state });
  assert.deepEqual(removeTalkPngReference(state, 2).assetIds, [9, 7, 4]);
  assert.deepEqual(state.assetIds, [9, 2, 7, 4]);
});

test("rejects a URL, unsupported media, nonnumeric or unsafe IDs", () => {
  const state = enabled();
  for (const card of [null, { url: "https://example.test/ref.png" }, { id: 1, contentType: "image/svg+xml" },
    png("1"), png(0), png(Infinity), png(Number.MAX_SAFE_INTEGER + 1)]) {
    assert.deepEqual(chooseTalkPngReference(state, card), { ok: false, code: "not_a_png_asset", state });
  }
});

test("metadata choice is explicit and tied to the exact selection; disabling clears all state", () => {
  let state = chooseTalkPngReference(enabled(), png(3)).state;
  assert.deepEqual(reviewTalkPngReferenceSelection(state), { status: "metadata_choice_required" });
  assert.equal(setTalkPngReferenceMetadataChoice(state, "automatic"), state);
  state = setTalkPngReferenceMetadataChoice(state, "strip");
  const old = reviewTalkPngReferenceSelection(state);
  assert.deepEqual(old, { status: "ready_for_review", assetIds: [3], metadata: "strip" });
  assert.equal(Object.isFrozen(old.assetIds), true);
  state = chooseTalkPngReference(state, png(2)).state;
  assert.deepEqual(reviewTalkPngReferenceSelection(state), { status: "metadata_choice_required" });
  state = setTalkPngReferenceMetadataChoice(state, "preserve");
  assert.equal(reviewTalkPngReferenceSelection(state).metadata, "preserve");
  assert.equal(removeTalkPngReference(state, 3).metadata, null);
  assert.deepEqual(setTalkPngReferencesEnabled(state, false), emptyTalkPngReferenceSelection());
  assert.deepEqual(old.assetIds, [3]);
});
