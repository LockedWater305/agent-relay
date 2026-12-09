import { buildImageProviderRequest, readImageProviderResponse } from "./imageProviderProtocol";
import type { ReferenceDispatchOutbound, VerifiedReferenceImage } from "./referenceDispatchBoundary";

type CredentialAlias = ReferenceDispatchOutbound["credential"];
type Resolve = (alias: CredentialAlias) => Promise<(CredentialAlias & { key: string }) | null>;
type Send = (endpoint: string, options: RequestInit) => Promise<Response>;
type Result = { status: "accepted"; output: VerifiedReferenceImage } | "redirect_rejected" | "unknown";

/** Review-only transport adapter. No default credential source or network
 * transport. Call only from the single-winner, exact-reference dispatcher. */
export function createLockedReferenceImageAdapter(resolveCredential: Resolve, send: Send) {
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
      const parsed = await readImageProviderResponse(response, {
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
