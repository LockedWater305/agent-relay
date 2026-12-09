import { checkPngDimensions } from "./pngDimensions";
import type { ArtOptions, ArtResult } from "./art";

/** Legacy intentionally keeps fetch's previous redirect default; a separately
 * audited caller can supply a locked target and fail closed on redirects. */
export type ImageRequestTarget = Readonly<{
  endpoint: string;
  model: string;
}> & ({ readonly mode: "legacy" } | { readonly mode: "locked"; readonly redirect: "error" });

export function buildImageProviderRequest(
  target: ImageRequestTarget,
  key: string,
  prompt: string,
  references: readonly string[],
  signal: AbortSignal,
): { endpoint: string; options: RequestInit } {
  const content: Array<Record<string, unknown>> = [{ type: "text", text: prompt.slice(0, 4000) }];
  for (const ref of references.slice(0, 4)) {
    if (typeof ref === "string" && ref.startsWith("data:image/")) {
      content.push({ type: "image_url", image_url: { url: ref } });
    }
  }
  const options: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: target.model,
      messages: [{ role: "user", content }],
      modalities: ["image", "text"],
    }),
    signal,
  };
  if (target.mode === "locked") options.redirect = "error";
  return { endpoint: target.endpoint, options };
}

export async function readImageProviderResponse(
  res: Response,
  minimum: ArtOptions["minimumPngDimensions"],
  model: string,
  started: number,
): Promise<ArtResult> {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      code: res.status === 402 ? "provider_plan_required" : "provider_error",
      error: `provider ${res.status}: ${text.slice(0, 300)}`,
      ms: Date.now() - started,
    };
  }

  const body = (await res.json().catch(() => null)) as
    | { choices?: Array<{ message?: { images?: Array<{ image_url?: { url?: string } }> } }> }
    | null;
  const url = body?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  if (!url) {
    return { ok: false, code: "no_image", error: "the provider answered without an image", ms: Date.now() - started };
  }

  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(url);
  if (!m) {
    return { ok: false, code: "no_image", error: "image was not inlined as base64", ms: Date.now() - started };
  }
  const bytes = Buffer.from(m[2]!, "base64");
  if (!bytes.byteLength) {
    return { ok: false, code: "no_image", error: "decoded image was empty", ms: Date.now() - started };
  }
  if (minimum) {
    if (m[1]!.toLowerCase() !== "image/png") {
      return { ok: false, code: "invalid_png", error: "the provider did not return a PNG", ms: Date.now() - started };
    }
    const checked = checkPngDimensions(bytes, minimum);
    if (!checked.ok) {
      const error = checked.code === "image_too_small"
        ? `the provider returned ${checked.width}×${checked.height}; this image requires at least ${minimum.width}×${minimum.height} native pixels`
        : "the provider returned an invalid PNG header";
      return { ok: false, code: checked.code, error, ms: Date.now() - started };
    }
  }
  return { ok: true, bytes, contentType: m[1]!, ms: Date.now() - started, model: model };
}
