// node --test scripts/test-desktop-draft-boundary.mjs
// Pure fixtures only. No account, database, editor, scheduler or runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { inspectDraftBoundary } from "./lib/inspect-draft-boundary.mjs";

const inspect = input => inspectDraftBoundary(JSON.stringify(input));

// Checked against hosted fdf47c1: validateOrchestration accepted both,
// canonicalSpec distinguished them, but toGraphRows returned identical
// data links for the two opposite approval outcomes.
const modern = {
  schema: "beezilla/orchestration", schemaVersion: 1, name: "Review",
  direction: "TD", grid: 16, entry: "n_start", params: [], policy: {}, meta: {},
  nodes: [
    { id: "n_start", type: "start", name: "Begin", x: 0, y: 0, config: {} },
    { id: "n_gate", type: "approval", name: "Review", x: 0, y: 32, config: { prompt: "Use this draft?" } },
    { id: "n_a", type: "end", name: "A", x: 0, y: 64, config: { outputs: {} } },
    { id: "n_b", type: "end", name: "B", x: 64, y: 64, config: { outputs: {} } },
  ],
  edges: [
    { id: "e1", from: { node: "n_start", port: "out" }, to: { node: "n_gate", port: "in" } },
    { id: "e2", from: { node: "n_gate", port: "approved" }, to: { node: "n_a", port: "in" } },
    { id: "e3", from: { node: "n_gate", port: "rejected" }, to: { node: "n_b", port: "in" } },
  ],
};
const reversed = structuredClone(modern);
reversed.edges[1].from.port = "rejected";
reversed.edges[2].from.port = "approved";
const legacy = { title: "Review", nodes: [
  { key: "a", kind: "agent", title: "Write", config: {} },
  { key: "b", kind: "gate", title: "Review", config: {} },
], edges: [{ from: "a", to: "b", kind: "gate" }] };

test("opposite approvals are distinct, never converted into a desktop gate", () => {
  const forward = inspect(modern);
  const other = inspect(reversed);
  assert.equal(forward.mode, "inspection-only");
  assert.equal(forward.format, "orchestrate-v1");
  assert.deepEqual(forward.approvalExits, [
    { step: 2, port: "approved", destination: 3 }, { step: 2, port: "rejected", destination: 4 },
  ]);
  assert.deepEqual(other.approvalExits, [
    { step: 2, port: "rejected", destination: 3 }, { step: 2, port: "approved", destination: 4 },
  ]);
  assert(forward.obstacles.includes("approval-exits-lost-in-flat-rows"));
  assert(forward.obstacles.includes("non-desktop-steps"));
  assert.deepEqual(inspect({ spec: modern }), forward);
  assert.deepEqual(inspect({ ok: true, revision: 7, spec: modern }), forward);
  assert.doesNotMatch(JSON.stringify(forward), /Use this draft|n_gate|n_start|Review|"nodes"|"edges"|"config"/);
});

test("the native desktop validator drops an extra spec, the inspector refuses that ambiguity", () => {
  // Evaluate only the pure constants and validator, not database imports or stores.
  const file = readFileSync(new URL("../src/lib/buzzy/graphs.ts", import.meta.url), "utf8");
  const start = file.indexOf("const NODE_KINDS:");
  const end = file.indexOf("export async function saveGraph(");
  assert(start >= 0 && end > start);
  const source = file.slice(start, end).replace("export function validateGraph", "function validateGraph");
  const validate = vm.runInNewContext(stripTypeScriptTypes(source) + "\nvalidateGraph");
  assert(validate(legacy).ok);
  assert(!validate({ spec: modern }).ok);
  const mixed = { ...legacy, spec: modern };
  const parsed = validate(mixed);
  assert(parsed.ok && !Object.hasOwn(parsed.graph, "spec"));
  assert.equal(inspect(mixed).reason, "ambiguous-envelope");
  assert.equal(inspect({ graph: mixed }).format, "unresolved");
});

test("a legacy gate and a gate link are not an approved/rejected branch", () => {
  const report = inspect(legacy);
  assert.equal(report.format, "desktop-graph");
  assert.deepEqual(report.stepKinds, ["agent", "gate"]);
  assert.deepEqual(report.connectionKinds, { data: 0, review: 0, gate: 1 });
  assert.deepEqual(report.approvalExits, []);
  assert(report.obstacles.includes("gate-is-not-a-two-way-approval"));
  assert.deepEqual(inspect({ ok: true, revision: 4, spec: legacy }), report);
});

test("flags, missing approval exits, conditions and repeated destinations stay distinct", () => {
  const spec = structuredClone(modern);
  spec.nodes.push({ id: "n_check", type: "agent", name: "Private", config: { needsApproval: true, prompt: "private" } });
  spec.edges[2].to.node = "n_a";
  spec.edges[1].condition = "private-condition";
  const report = inspect(spec);
  assert.deepEqual(report.approvalFlags, [5]);
  assert.equal(report.conditionalLinks, 1);
  assert(report.obstacles.includes("multiple-links-between-steps"));
  assert(report.obstacles.includes("approval-flag-is-not-a-gate"));
  assert(!report.obstacles.includes("missing-approval-exit"));
  assert.doesNotMatch(JSON.stringify(report), /private|n_check/i);
  spec.edges.pop();
  assert(inspect(spec).obstacles.includes("missing-approval-exit"));
});

test("mixed, projected, unknown and dangling data never yield partial reports", () => {
  for (const [fixture, change] of [
    [modern, s => s.schemaVersion = 2],
    [modern, s => s.nodes[0].type = "secret-new-step"],
    [modern, s => s.nodes[0].key = "secret-key"],
    [modern, s => s.nodes[1].config.needsApproval = true],
    [modern, s => s.entry = "n_b"],
    [modern, s => s.edges.push(s.edges[0])],
    [modern, s => s.edges[0].from.port = "approved"],
    [modern, s => s.edges[1].to.port = "back"],
    [modern, s => s.edges[1].to.node = "missing"],
    [legacy, s => s.nodes.push(s.nodes[0])],
    [legacy, s => s.nodes[0].config.orchType = "agent"],
    [legacy, s => s.edges[0].kind = "unknown"],
    [legacy, s => s.edges[0].condition = "private"],
    [legacy, s => s.edges[0].to = { node: "b", port: "in" }],
  ]) {
    const bad = structuredClone(fixture);
    change(bad);
    const report = inspect(bad);
    assert.equal(report.format, "unresolved");
    assert.deepEqual(Object.keys(report).sort(), ["format", "mode", "reason"]);
    assert.doesNotMatch(JSON.stringify(report), /private|secret/);
  }
});

test("only bounded JSON is inspected; no file names, URLs, or object coercion", () => {
  for (const input of ["not-a-file.json", "{", null, { toString() { assert.fail(); } }, " ".repeat(1_048_577)]) {
    assert.equal(inspectDraftBoundary(input).format, "unresolved");
  }
  assert.equal(inspect({ ...legacy, nodes: Array(201).fill(legacy.nodes[0]) }).reason, "inspection-limit");
  assert.equal(inspect({ ...legacy, edges: Array(2001).fill(legacy.edges[0]) }).reason, "inspection-limit");
});
