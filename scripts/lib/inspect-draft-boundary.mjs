/**
 * Offline diagnostic for the desktop 0.3.x / Orchestrate v1 boundary.
 * Pass one JSON string, never a path or a URL. Reports structural obstacles,
 * NOT validity, equivalence, authority, or readiness to run. No conversion.
 * Only public enum values, counts and one-based positions leave this module.
 * Do not derive an executable or restorable document from a report.
 */
const desktopKinds = new Set(["agent", "skill", "model", "review", "gate"]);
const exits = new Map([
  ["start", ["out"]], ["trigger", ["out"]], ["agent", ["out"]], ["tool", ["out"]],
  ["decision", ["out"]], ["parallel", ["out"]], ["subflow", ["out"]],
  ["loop", ["body", "exit"]], ["approval", ["approved", "rejected"]],
  ["end", []], ["note", []],
]);
const record = x => !!x && typeof x === "object" && !Array.isArray(x);
const named = x => typeof x === "string" && x.trim().length > 0;
const hasAny = (x, keys) => keys.some(key => Object.hasOwn(x, key));
const stop = reason => ({ mode: "inspection-only", format: "unresolved", reason });

export function inspectDraftBoundary(json) {
  if (typeof json !== "string" || json.length > 1_048_576) return stop("input-limit-or-type");
  let doc;
  try { doc = JSON.parse(json); } catch { return stop("invalid-json"); }
  if (!record(doc)) return stop("not-a-draft");

  // Accept bare drafts, the hosted {spec} post and exact revision responses.
  // Never prefer either half of {title,nodes,edges,spec}: the two editors
  // would interpret the same object differently.
  if (Object.hasOwn(doc, "spec")) {
    const keys = Object.keys(doc);
    const revision = keys.length === 3 && doc.ok === true &&
      Number.isInteger(doc.revision) && doc.revision > 0 && doc.revision <= 2147483647;
    if ((!revision && keys.length !== 1) || !record(doc.spec)) return stop("ambiguous-envelope");
    doc = doc.spec;
  }
  if (hasAny(doc, ["spec", "graph"])) return stop("ambiguous-envelope");
  const modern = hasAny(doc, ["schema", "schemaVersion"]);
  if (modern && (doc.schema !== "beezilla/orchestration" || doc.schemaVersion !== 1)) {
    return stop("unsupported-schema");
  }
  if (modern ? Object.hasOwn(doc, "title") : hasAny(doc, ["name", "entry", "params", "policy"])) {
    return stop("mixed-format");
  }
  if (!named(modern ? doc.name : doc.title) || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) {
    return stop("missing-draft-fields");
  }
  if (!doc.nodes.length || doc.nodes.length > 200 || doc.edges.length > 2000) return stop("inspection-limit");

  const byId = new Map();
  const stepKinds = [];
  const approvalFlags = [];
  const approvalExits = [];
  const connectionKinds = { data: 0, review: 0, gate: 0 };
  for (const n of doc.nodes) {
    if (!record(n) || hasAny(n, modern ? ["key", "kind"] : ["id", "type"])) return stop("mixed-step");
    const id = modern ? n.id : n.key;
    const kind = modern ? n.type : n.kind;
    if (!named(id) || byId.has(id) ||
        (modern ? !/^n_[A-Za-z0-9_]+$/.test(id) || !exits.has(kind)
          : !desktopKinds.has(kind) || id.length > 60 || id !== id.trim())) return stop("unrecognized-step");
    if (n.config != null && !record(n.config)) return stop("unrecognized-config");
    const config = n.config ?? {};
    if (hasAny(config, ["orchType", "orchConfig"])) return stop("projected-rows");
    if (Object.hasOwn(config, "needsApproval")) {
      if (!modern || !["agent", "tool"].includes(kind) || typeof config.needsApproval !== "boolean") {
        return stop("unrecognized-approval-flag");
      }
      if (config.needsApproval) approvalFlags.push(stepKinds.length + 1);
    }
    stepKinds.push(kind);
    byId.set(id, { kind, position: stepKinds.length, entry: kind === "start" || (kind === "trigger" && config.mode === "entry") });
  }
  if (modern && (!byId.get(doc.entry)?.entry || !stepKinds.includes("end"))) return stop("missing-entry-or-end");

  const edgeIds = new Set();
  const endpoints = new Set();
  let conditionalLinks = 0, loopRoutes = 0, repeatedPairs = 0;
  for (const e of doc.edges) {
    if (!record(e)) return stop("unrecognized-link");
    const a = byId.get(modern ? e.from?.node : e.from);
    const b = byId.get(modern ? e.to?.node : e.to);
    if (!a || !b) return stop("unresolved-endpoint");
    if (modern) {
      if (!named(e.id) || edgeIds.has(e.id) || Object.hasOwn(e, "kind")) return stop("unrecognized-link");
      edgeIds.add(e.id);
      const port = e.from.port;
      if (!exits.get(a.kind).includes(port) || ["start", "trigger", "note"].includes(b.kind) ||
          !(e.to.port === "in" || (b.kind === "loop" && e.to.port === "back"))) return stop("unrecognized-port");
      if (e.condition != null && typeof e.condition !== "string") return stop("unrecognized-condition");
      if (named(e.condition)) conditionalLinks++;
      if (a.kind === "loop" || e.to.port === "back") loopRoutes++;
      if (a.kind === "approval") approvalExits.push({ step: a.position, port, destination: b.position });
    } else {
      if (hasAny(e, ["condition", "port", "label", "id"]) ||
          !["data", "review", "gate"].includes(e.kind)) return stop("unrecognized-link");
      connectionKinds[e.kind]++;
    }
    const pair = a.position + ":" + b.position;
    if (endpoints.has(pair)) repeatedPairs++;
    endpoints.add(pair);
  }

  const obstacles = modern ? ["preserve-v1-entry-policy-and-ports"] : ["no-v1-entry-or-end-contract"];
  if (modern && stepKinds.some(kind => !desktopKinds.has(kind))) obstacles.push("non-desktop-steps");
  if (stepKinds.includes("gate") || connectionKinds.gate) obstacles.push("gate-is-not-a-two-way-approval");
  if (stepKinds.includes("approval")) {
    obstacles.push("approval-exits-lost-in-flat-rows");
    if (stepKinds.some((kind, i) => kind === "approval" && ["approved", "rejected"].some(port =>
      !approvalExits.some(route => route.step === i + 1 && route.port === port)))) obstacles.push("missing-approval-exit");
  }
  if (approvalFlags.length) obstacles.push("approval-flag-is-not-a-gate");
  if (conditionalLinks) obstacles.push("conditional-routing");
  if (loopRoutes) obstacles.push("loop-routing");
  if (repeatedPairs) obstacles.push("multiple-links-between-steps");
  return {
    mode: "inspection-only", format: modern ? "orchestrate-v1" : "desktop-graph",
    stepKinds, linkCount: doc.edges.length, approvalFlags, approvalExits, obstacles,
    ...(modern ? { conditionalLinks, loopRoutes } : { connectionKinds }),
  };
}
