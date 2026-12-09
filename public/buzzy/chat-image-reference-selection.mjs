// Local-only state for a future explicit, per-turn reference control.
// No upload, fetching, serialization into chat bodies, or provider transfer.
export const MAX_TALK_PNG_REFERENCES = 4;

export function emptyTalkPngReferenceSelection() {
  return Object.freeze({ enabled: false, assetIds: Object.freeze([]), metadata: null });
}

export function setTalkPngReferencesEnabled(state, enabled) {
  if (enabled === false) return emptyTalkPngReferenceSelection();
  if (enabled !== true || state.enabled) return state;
  return Object.freeze({ ...emptyTalkPngReferenceSelection(), enabled: true });
}

export function chooseTalkPngReference(state, asset) {
  if (!state.enabled) return { ok: false, code: "references_disabled", state };
  const id = asset?.id;
  // The UI card media type is only a hint. A future server must verify actual
  // bytes, MIME and session ownership, and never rely on this check.
  if (asset?.contentType !== "image/png" || !Number.isSafeInteger(id) || id <= 0) {
    return { ok: false, code: "not_a_png_asset", state };
  }
  if (state.assetIds.includes(id)) return { ok: true, state };
  if (state.assetIds.length >= MAX_TALK_PNG_REFERENCES) {
    return { ok: false, code: "too_many_references", state };
  }
  // New selection revokes the metadata choice; its scope was the previous set.
  return { ok: true, state: Object.freeze({
    ...state, assetIds: Object.freeze([...state.assetIds, id]), metadata: null,
  }) };
}

export function removeTalkPngReference(state, id) {
  if (!state.enabled || !state.assetIds.includes(id)) return state;
  return Object.freeze({
    ...state, assetIds: Object.freeze(state.assetIds.filter((selected) => selected !== id)), metadata: null,
  });
}

export function setTalkPngReferenceMetadataChoice(state, choice) {
  if (!state.enabled || !state.assetIds.length || !["strip", "preserve", null].includes(choice)) return state;
  return Object.freeze({ ...state, metadata: choice });
}

export function reviewTalkPngReferenceSelection(state) {
  if (!state.enabled) return { status: "disabled" };
  if (!state.assetIds.length) return { status: "selection_required" };
  if (state.metadata === null) return { status: "metadata_choice_required" };
  // This is a local review snapshot, NOT transfer consent or a request body.
  return Object.freeze({ status: "ready_for_review", assetIds: state.assetIds, metadata: state.metadata });
}
