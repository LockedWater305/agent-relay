import { buildImageProviderRequest, readImageProviderResponse } from "./imageProviderProtocol";
import type { ReferenceDispatchOutbound, VerifiedReferenceImage } from "./referenceDispatchBoundary";

type CredentialAlias = ReferenceDispatchOutbound["credential"];
type Resolve = (alias: CredentialAlias) => Promise<(CredentialAlias & { key: string }) | null>;
type Send = (endpoint: string, options: RequestInit) => Promise<Response>;
type Result = { status: "accepted"; output: VerifiedReferenceImage } | "redirect_rejected" | "unknown";

// Match the strict PNG validator's 32 MiB ceiling, allow padded Base64 and a
// bounded 64 KiB JSON envelope. Count decoded response bytes regardless of
// Content-Length or transport encoding.
const MAX_PROVIDER_RESPONSE_BYTES = 4 * Math.ceil((32 * 1024 * 1024) / 3) + 64 * 1024;

async function boundProviderResponse(response: Response, cap: number): Promise<Response | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  try {
    const stated = response.headers.get("content-length");
    if (stated && /^\d+$/.test(stated) && Number(stated) > cap) {
      cancel();
      return null;
    }
    // Do not retain an unbounded array of tiny chunks.
    let buffer = Buffer.alloc(0);
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.byteLength > cap - size) {
        cancel();
        return null;
      }
      const nextSize = size + value.byteLength;
      if (nextSize > buffer.length) {
        const grown = Buffer.allocUnsafe(Math.min(cap, Math.max(nextSize, buffer.length * 2, 16 * 1024)));
        grown.set(buffer.subarray(0, size));
        buffer = grown;
      }
      buffer.set(value, size);
      size = nextSize;
    }
    return new Response(buffer.subarray(0, size), { status: response.status });
  } catch {
    cancel();
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** Review-only transport adapter. No default credential source or network
 * transport. Call only from the single-winner, exact-reference dispatcher. */
export function createLockedReferenceImageAdapter(
  resolveCredential: Resolve,
  send: Send,
  responseByteCap = MAX_PROVIDER_RESPONSE_BYTES,
) {
  // A host may lower the limit (for example for a synthetic fixture), never raise it.
  if (!Number.isSafeInteger(responseByteCap) || responseByteCap <= 0 || responseByteCap > MAX_PROVIDER_RESPONSE_BYTES) {
    throw new RangeError("Invalid locked image response byte cap.");
  }
  return async function sendOnce(request: ReferenceDispatchOutbound): Promise<Result> {
    try {
      const locked = request.credential;
      const credential = await resolveCredential(locked);
      if (!credential || credential.identity !== locked.identity || credential.version !== locked.version
          || typeof credential.key !== "string" || !credential.key.trim() || /[\r\n]/.test(credential.key)) {
        return "unknown";
      }
      const started = Date.now();
      const wire = buildImageProviderRequest(
        { mode: "locked", endpoint: request.endpoint, model: request.model, redirect: "error" },
        credential.key,
        request.effectivePrompt,
        request.references.map(bytes => "data:image/png;base64," + Buffer.from(bytes).toString("base64")),
        AbortSignal.timeout(180_000),
      );
      const response = await send(wire.endpoint, wire.options);
      // Never consume an already-followed response or an explicit redirect.
      if (response.redirected || (response.status >= 300 && response.status < 400)) return "redirect_rejected";
      if (!response.ok) return "unknown";
      const bounded = await boundProviderResponse(response, responseByteCap);
      if (!bounded) return "unknown";
      const parsed = await readImageProviderResponse(bounded, {
        width: request.output.minimumWidth, height: request.output.minimumHeight,
      }, request.model, started);
      if (!parsed.ok || !parsed.bytes || parsed.contentType?.toLowerCase() !== "image/png") return "unknown";
      return { status: "accepted", output: { bytes: parsed.bytes, contentType: "image/png" } };
    } catch {
      // A timed-out or aborted request may have been delivered. Never resend.
      return "unknown";
    }
  };
}
