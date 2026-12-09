import { createHash } from "node:crypto";
import { createReferenceTransferConsent } from "./referenceTransferConsent";

type Plan = Parameters<typeof createReferenceTransferConsent>[0];
export type ReferenceDispatchTarget = Readonly<{ endpoint: string; model: string }>;
type Request = Readonly<{ ownerId: string; attemptId: string }>;
export type ReferenceDispatchBinding = Request & Readonly<{ fingerprint: string }>;
type ClaimResult = "won" | "blocked" | "reconcile_only";
type TransportResult = "accepted" | "redirect_rejected" | "unknown";
export type DispatchResult = "accepted" | "blocked" | "reconcile_only";

type Dependencies = {
  /** Authenticate access and return current server-owned, validated, prepared bytes
   * and a target from trusted configuration, not a request-supplied URL. */
  loadVerified: (request: Request) => Promise<Readonly<{ plan: Plan; target: ReferenceDispatchTarget }> | null>;
  /** Atomically match the exact owner/attempt/fingerprint, explicit live approval
   * and current asset eligibility; transition to irrevocable sending before "won".
   * A claimed/uncertain attempt must never return "won" again. */
  claimDurably: (binding: ReferenceDispatchBinding) => Promise<ClaimResult>;
  /** Adapter must use the exact request, never follow redirects or retry internally,
   * and report accepted only for a definitive response. No default transport. */
  sendOnce: (request: ReferenceDispatchTarget & Readonly<{
    redirect: "error"; purpose: Plan["purpose"]; references: readonly Uint8Array[];
  }>) => Promise<TransportResult>;
};

function canonicalTarget(raw: ReferenceDispatchTarget): ReferenceDispatchTarget | null {
  if (!raw || typeof raw.endpoint !== "string" || raw.endpoint.length > 1024 ||
      !/^https:\/\//i.test(raw.endpoint) || /[\s\\?#]/.test(raw.endpoint) ||
      typeof raw.model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(raw.model)) return null;
  try {
    const endpoint = new URL(raw.endpoint);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) return null;
    return Object.freeze({ endpoint: endpoint.href, model: raw.model });
  } catch {
    return null;
  }
}

/** Build the exact approval binding, extending the prepared v1 binding with the
 * canonical endpoint/model. Not itself a permission or an approval decision. */
export function bindReferenceDispatch(plan: Plan, rawTarget: ReferenceDispatchTarget): ReferenceDispatchBinding | null {
  const target = canonicalTarget(rawTarget);
  const v1 = createReferenceTransferConsent(plan)?.receipt;
  if (!target || !v1) return null;
  const fingerprint = createHash("sha256").update(JSON.stringify([
    "buzzy-reference-dispatch-v1", v1.fingerprint, target.endpoint, target.model,
  ])).digest("hex");
  return Object.freeze({ ownerId: plan.ownerId, attemptId: plan.attemptId, fingerprint });
}

/** Standalone review boundary: never called by a route and never opens a socket.
 * Reconciliation, durable storage and authenticated asset resolution are upstream. */
export async function dispatchExactReference(
  request: Request,
  { loadVerified, claimDurably, sendOnce }: Dependencies,
): Promise<DispatchResult> {
  let binding: ReferenceDispatchBinding;
  let outbound: Parameters<Dependencies["sendOnce"]>[0];
  try {
    const scope = Object.freeze({ ownerId: request.ownerId, attemptId: request.attemptId });
    if (![scope.ownerId, scope.attemptId].every(x => typeof x === "string" && x.trim() && x.length <= 256)) return "blocked";
    const verified = await loadVerified(scope);
    if (!verified || verified.plan.ownerId !== scope.ownerId || verified.plan.attemptId !== scope.attemptId) return "blocked";
    // Bound the trusted loader's bytes before allocating our detached snapshot.
    const target = canonicalTarget(verified.target);
    if (!target || !createReferenceTransferConsent(verified.plan)) return "blocked";
    const plan: Plan = { ...verified.plan, references: verified.plan.references.map(ref => ({
      ...ref, preparedBytes: Buffer.from(ref.preparedBytes),
    })) };
    const exact = bindReferenceDispatch(plan, target);
    if (!exact) return "blocked";
    binding = exact;
    outbound = Object.freeze({
      ...target, redirect: "error", purpose: plan.purpose,
      references: Object.freeze(plan.references.map(ref => ref.preparedBytes)),
    });
  } catch {
    return "blocked";
  }

  try {
    const claim = await claimDurably(binding);
    if (claim !== "won") return claim === "reconcile_only" ? claim : "blocked";
  } catch {
    // A persistence timeout may follow a committed claim. No transport/retry.
    return "reconcile_only";
  }

  try {
    return await sendOnce(outbound) === "accepted" ? "accepted" : "reconcile_only";
  } catch {
    // A provider timeout may follow delivery. Never resend here.
    return "reconcile_only";
  }
}
