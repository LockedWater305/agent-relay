/**
 * Pure, review-only prototype. Build events only from trusted server-side tool
 * responses for this turn, never from model prose or client-supplied receipts.
 * The answer can suggest candidate URLs, but never choose their evidence class.
 * This does not validate a claim against a page, call the network, or change Talk.
 */
export type SourceEvent =
  | { kind: "search-leads"; urls: readonly string[] }
  | { kind: "page-read"; outcome: "readable" | "unreadable" | "failed"; finalUrl: string };

export type SourceStatus = "opened" | "search-lead" | "unverified";
export type SourceReceipt = { url: string; status: SourceStatus };

function canonicalUrl(value: string): string | null {
  if (typeof value !== "string") return null;
  const input = value.trim();
  if (!/^https?:\/\//i.test(input) || /[\u0000-\u0020\u007f]/.test(input)) return null;
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** 'Opened' means readable page content was returned at this final URL, not that its claims are true. */
export function classifySourceCandidates(
  candidates: readonly string[],
  trustedEvents: readonly SourceEvent[],
): SourceReceipt[] {
  const leads = new Set<string>();
  const opened = new Set<string>();
  for (const event of trustedEvents) {
    if (event.kind === "search-leads") {
      for (const value of event.urls) {
        const url = canonicalUrl(value);
        if (url) leads.add(url);
      }
    } else if (event.kind === "page-read" && event.outcome === "readable") {
      // A redirect's requested URL is not itself the final page read. It can
      // still have a separate search-lead receipt when it came from a search.
      const url = canonicalUrl(event.finalUrl);
      if (url) opened.add(url);
    }
  }
  const receipts = new Map<string, SourceReceipt>();
  for (const value of candidates) {
    const url = canonicalUrl(value);
    if (!url || receipts.has(url)) continue;
    const status = opened.has(url) ? "opened" : leads.has(url) ? "search-lead" : "unverified";
    receipts.set(url, { url, status });
  }
  return [...receipts.values()];
}
