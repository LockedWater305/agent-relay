import { createHash } from "node:crypto";
import { createReferenceTransferConsent } from "./referenceTransferConsent";
import { checkPngDimensions } from "./pngDimensions";

type Plan = Parameters<typeof createReferenceTransferConsent>[0];
export type ReferenceDispatchTarget = Readonly<{ endpoint: string; model: string }>;
export type ReferenceDispatchInputs = Readonly<{
  /** The already resolved provider-visible prompt; do not trim or rewrite it. */
  effectivePrompt: string;
  output: Readonly<{ format: "png"; minimumWidth: number; minimumHeight: number }>;
  /** Opaque aliases from server configuration, never a key or hash of a key. */
  credential: Readonly<{ identity: string; version: string }>;
}>;
type Request = Readonly<{ ownerId: string; attemptId: string }>;
/** Canonical IDs from trusted account/job/session resolution only. The current
 * data model uses jobId as its project identifier. This is not an auth proof. */
export type VerifiedReferenceDispatchScope = Readonly<{
  ownerId: string;
  jobId: string | null;
  sessionId: string | null;
}> & (Readonly<{ stance: "personal"; companyId: null }> |
      Readonly<{ stance: "company"; companyId: string }>);
export type ReferenceDispatchBinding = Request & Readonly<{
  fingerprint: string;
  scope: VerifiedReferenceDispatchScope;
}>;
type ClaimResult = "won" | "blocked" | "reconcile_only";
export type VerifiedReferenceImage = Readonly<{ contentType: "image/png"; bytes: Uint8Array }>;
type Accepted = Readonly<{ status: "accepted"; output: VerifiedReferenceImage }>;
type TransportResult = Accepted | "redirect_rejected" | "unknown";
export type DispatchResult = Accepted | "blocked" | "reconcile_only";

export type ReferenceDispatchOutbound = ReferenceDispatchTarget & ReferenceDispatchInputs & Readonly<{
  redirect: "error"; purpose: Plan["purpose"]; references: readonly Uint8Array[];
}>;

type Dependencies = {
  /** Authenticate access and return current server-owned, validated, prepared bytes
   * and a target from trusted configuration, not a request-supplied URL.
   * Independently verify the canonical project/job, session and company stance;
   * callers cannot pick the effective scope. Asset rows alone do not prove company membership. */
  loadVerified: (request: Request) => Promise<Readonly<{ plan: Plan; target: ReferenceDispatchTarget; inputs: ReferenceDispatchInputs; scope: VerifiedReferenceDispatchScope }> | null>;
  /** Atomically match the exact owner/attempt/fingerprint and canonical scope tuple, explicit live approval
   * and current asset eligibility; transition to irrevocable sending before "won".
   * A claimed/uncertain attempt must never return "won" again. */
  claimDurably: (binding: ReferenceDispatchBinding) => Promise<ClaimResult>;
  /** Adapter must use the exact request, never follow redirects or retry internally,
   * and report accepted only for a definitive response. Resolve only the bound
   * credential identity/version (never fall back to the current default). No default transport. */
  sendOnce: (request: ReferenceDispatchOutbound) => Promise<TransportResult>;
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

function snapshotInputs(raw: ReferenceDispatchInputs): ReferenceDispatchInputs | null {
  if (!raw) return null;
  const effectivePrompt = raw.effectivePrompt;
  const output = raw.output;
  const credential = raw.credential;
  // The shared image serializer truncates at 4000 UTF-16 code units. Reject
  // anything longer so the exact accepted prompt cannot be rewritten there.
  if (typeof effectivePrompt !== "string" || !effectivePrompt.trim() || effectivePrompt.length > 4000 ||
      !output || !credential) return null;
  const { format, minimumWidth, minimumHeight } = output;
  const { identity, version } = credential;
  if (format !== "png" ||
      ![minimumWidth, minimumHeight].every(value => Number.isSafeInteger(value) && value > 0 && value <= 0x7fffffff) ||
      ![identity, version].every(value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(value))) return null;
  return Object.freeze({
    effectivePrompt,
    output: Object.freeze({ format, minimumWidth, minimumHeight }),
    credential: Object.freeze({ identity, version }),
  });
}

const canonicalId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value);

function snapshotVerifiedScope(raw: VerifiedReferenceDispatchScope, owner: string): VerifiedReferenceDispatchScope | null {
  if (!raw || !canonicalId(owner)) return null;
  const { ownerId, jobId, sessionId, stance, companyId } = raw;
  if (ownerId !== owner || (jobId !== null && !canonicalId(jobId)) ||
      (sessionId !== null && !canonicalId(sessionId)) || (jobId === null && sessionId === null)) return null;
  if (stance === "personal" && companyId === null) return Object.freeze({ ownerId, jobId, sessionId, stance, companyId });
  if (stance === "company" && canonicalId(companyId)) return Object.freeze({ ownerId, jobId, sessionId, stance, companyId });
  return null;
}

/** Build the exact v3 approval binding. A previous fingerprint is not
 * upgraded or accepted as consent for a different dispatch contract. */
export function bindReferenceDispatch(
  plan: Plan,
  rawTarget: ReferenceDispatchTarget,
  rawInputs: ReferenceDispatchInputs,
  rawScope: VerifiedReferenceDispatchScope,
): ReferenceDispatchBinding | null {
  const target = canonicalTarget(rawTarget);
  const inputs = snapshotInputs(rawInputs);
  const prepared = createReferenceTransferConsent(plan)?.receipt;
  const scope = snapshotVerifiedScope(rawScope, plan?.ownerId);
  if (!target || !inputs || !prepared || !scope) return null;
  const fingerprint = createHash("sha256").update(JSON.stringify([
    "buzzy-reference-dispatch-v3", prepared.fingerprint, target.endpoint, target.model,
    inputs.effectivePrompt, [inputs.output.format, inputs.output.minimumWidth, inputs.output.minimumHeight],
    [inputs.credential.identity, inputs.credential.version],
    [scope.ownerId, scope.jobId, scope.sessionId, scope.stance, scope.companyId],
  ])).digest("hex");
  return Object.freeze({ ownerId: plan.ownerId, attemptId: plan.attemptId, fingerprint, scope });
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
    const requested = Object.freeze({ ownerId: request.ownerId, attemptId: request.attemptId });
    if (![requested.ownerId, requested.attemptId].every(x => typeof x === "string" && x.trim() && x.length <= 256)) return "blocked";
    const verified = await loadVerified(requested);
    if (!verified || verified.plan.ownerId !== requested.ownerId || verified.plan.attemptId !== requested.attemptId) return "blocked";
    // Bound the trusted loader's bytes before allocating our detached snapshot.
    const target = canonicalTarget(verified.target);
    const inputs = snapshotInputs(verified.inputs);
    const scope = snapshotVerifiedScope(verified.scope, requested.ownerId);
    if (!target || !inputs || !scope || !createReferenceTransferConsent(verified.plan)) return "blocked";
    const plan: Plan = { ...verified.plan, references: verified.plan.references.map(ref => ({
      ...ref, preparedBytes: Buffer.from(ref.preparedBytes),
    })) };
    const exact = bindReferenceDispatch(plan, target, inputs, scope);
    if (!exact) return "blocked";
    binding = exact;
    outbound = Object.freeze({
      ...target, ...inputs, redirect: "error", purpose: plan.purpose,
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
    const sent = await sendOnce(outbound);
    if (typeof sent !== "object" || sent?.status !== "accepted" || sent.output?.contentType !== "image/png"
        || !(sent.output.bytes instanceof Uint8Array) || sent.output.bytes.byteLength > 32 * 1024 * 1024) {
      return "reconcile_only";
    }
    const bytes = Buffer.from(sent.output.bytes);
    if (!checkPngDimensions(bytes, { width: outbound.output.minimumWidth, height: outbound.output.minimumHeight }).ok) {
      return "reconcile_only";
    }
    return Object.freeze({ status: "accepted", output: Object.freeze({ contentType: "image/png", bytes }) });
  } catch {
    // A provider timeout may follow delivery. Never resend here.
    return "reconcile_only";
  }
}
