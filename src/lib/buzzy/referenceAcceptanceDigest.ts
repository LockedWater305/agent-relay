import { createHash } from "node:crypto";
import { checkPngDimensions } from "./pngDimensions";
import type { DispatchResult, ReferenceDispatchBinding, ReferenceDispatchInputs } from "./referenceDispatchBoundary";

const MAX_PNG_BYTES = 32 * 1024 * 1024;
const MAX_DIMENSION_INPUT = 0x7fffffff;
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/**
 * Review only: derives local evidence from the exact claimed binding and the
 * result observed by the trusted dispatcher in the same attempt. This is not
 * an authentication check, provider receipt, remote lookup or authority to
 * accept or resend. The caller must independently match the durable claim and
 * supply its bound output requirements; do not accept these inputs from a client.
 * Nothing is logged, stored or transmitted. Keep the resulting digest private.
 */
export function deriveReferenceAcceptanceDigest(
  binding: Pick<ReferenceDispatchBinding, "fingerprint">,
  minimum: ReferenceDispatchInputs["output"],
  result: DispatchResult,
): string | null {
  const fingerprint = binding?.fingerprint;
  if (typeof fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(fingerprint) ||
      minimum?.format !== "png") return null;
  const { minimumWidth: width, minimumHeight: height } = minimum;
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= MAX_DIMENSION_INPUT) ||
      typeof result !== "object" || result?.status !== "accepted") return null;
  const output = result.output;
  const source = output?.bytes;
  if (output?.contentType !== "image/png" || !(source instanceof Uint8Array) ||
      source.byteLength === 0 || source.byteLength > MAX_PNG_BYTES) return null;
  // Validate and hash the same detached bytes, never raw or mutable provider data.
  const bytes = Buffer.from(source);
  const checked = checkPngDimensions(bytes, { width, height });
  if (!checked.ok) return null;
  return digest(JSON.stringify([
    "buzzy-reference-acceptance-v1", fingerprint, "validated-inline-png", "image/png",
    checked.width, checked.height, bytes.byteLength, digest(bytes),
  ]));
}
