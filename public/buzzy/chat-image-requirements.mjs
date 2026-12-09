/**
 * Build a Talk request with an explicit, per-send native PNG requirement.
 * Deliberately independent of DOM state, prompt wording, and transport.
 */
function readMinimum(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^[0-9]+$/.test(trimmed)) return null;
    value = Number(trimmed);
  }
  return typeof value === "number" && Number.isInteger(value)
    && value >= 1 && value <= 0x7fffffff ? value : null;
}

export function buildChatImageRequest(base, selection) {
  // Drop all stale opt-in data. Callers must explicitly enable this send.
  const body = { ...base };
  delete body.imageRequirements;
  if (selection?.enabled !== true) return { ok: true, body };
  const minimumWidth = readMinimum(selection.minimumWidth);
  const minimumHeight = readMinimum(selection.minimumHeight);
  if (minimumWidth === null || minimumHeight === null) {
    return { ok: false, error: "Enter a whole number greater than zero for both minimum PNG dimensions." };
  }
  return { ok: true, body: { ...body, imageRequirements: { format: "png", minimumWidth, minimumHeight } } };
}
