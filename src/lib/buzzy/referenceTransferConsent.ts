import { createHash } from "node:crypto";

type MetadataPolicy = "strip" | "preserve";
type Reference = {
  ownerId: string;
  assetId: number;
  sourceSha256: string;
  assetVersion: string;
  preparedBytes: Uint8Array;
};
type VerifiedServerPlan = {
  ownerId: string;
  attemptId: string;
  purpose: "generate_with_references" | "edit_with_references";
  providerId: string;
  providerDestinationId: string;
  metadataPolicy: MetadataPolicy;
  references: readonly Reference[];
};
type AuthenticatedInteraction = {
  // Construct on the server from an authenticated explicit approval event.
  ownerId: string;
  attemptId: string;
  confirmedFingerprint: string;
  decision: "approve_reference_transfer";
};
type Receipt = Readonly<{ attemptId: string; fingerprint: string }>;
const MiB = 1024 * 1024;
const token = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 256;
const digest = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function fingerprint(plan: VerifiedServerPlan): string | null {
  if (!plan || !token(plan.ownerId) || !token(plan.attemptId)
      || !token(plan.providerId) || !token(plan.providerDestinationId)
      || !["generate_with_references", "edit_with_references"].includes(plan.purpose)
      || !["strip", "preserve"].includes(plan.metadataPolicy)
      || !Array.isArray(plan.references) || plan.references.length < 1 || plan.references.length > 4) return null;
  const ids = new Set<number>();
  let total = 0;
  for (const ref of plan.references) {
    if (!ref || ref.ownerId !== plan.ownerId || !Number.isSafeInteger(ref.assetId) || ref.assetId <= 0
        || ids.has(ref.assetId) || !token(ref.assetVersion)
        || typeof ref.sourceSha256 !== "string" || !/^[0-9a-f]{64}$/.test(ref.sourceSha256)
        || !(ref.preparedBytes instanceof Uint8Array) || !ref.preparedBytes.length
        || ref.preparedBytes.length > 6 * MiB) return null;
    total += ref.preparedBytes.length;
    if (total > 16 * MiB) return null;
    ids.add(ref.assetId);
  }
  const references = plan.references.map((ref) => [ref.assetId, ref.sourceSha256, ref.assetVersion, digest(ref.preparedBytes)]);
  if (plan.metadataPolicy === "preserve" && references.some((ref) => ref[1] !== ref[3])) return null;
  return digest(JSON.stringify([
    "buzzy-reference-transfer-v1", plan.ownerId, plan.attemptId, plan.purpose,
    plan.providerId, plan.providerDestinationId, plan.metadataPolicy,
    references,
  ]));
}

/**
 * Offline one-attempt contract. Both the verified reference plan and the
 * authenticated interaction are privileged server inputs, never model output,
 * file text or raw HTTP data. A fingerprint is not an authorization token.
 * A future persistent deployment must enforce one authoritative instance/atomic
 * claim per attempt across workers, and send only the verified bytes it claims.
 */
export function createReferenceTransferConsent(plan: VerifiedServerPlan) {
  const binding = fingerprint(plan);
  if (!binding) return null;
  const ownerId = plan.ownerId;
  const receipt: Receipt = Object.freeze({ attemptId: plan.attemptId, fingerprint: binding });
  let phase: "pending" | "approved" | "spent" = "pending";
  return Object.freeze({
    receipt,
    approve(event: AuthenticatedInteraction): boolean {
      if (phase !== "pending" || event?.decision !== "approve_reference_transfer" || event.ownerId !== ownerId
          || event.attemptId !== receipt.attemptId || event.confirmedFingerprint !== binding) return false;
      phase = "approved";
      return true;
    },
    claim(current: VerifiedServerPlan): boolean {
      if (phase !== "approved" || fingerprint(current) !== binding) return false;
      phase = "spent";
      return true;
    },
  });
}
