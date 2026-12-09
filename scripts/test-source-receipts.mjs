// Offline acceptance contract; no provider, DB, or real pages.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifySourceCandidates } from "../src/lib/buzzy/source-receipts.ts";

test("a real page read outranks a search lead; invented URLs are never opened", () => {
  assert.deepEqual(classifySourceCandidates(
    ["https://example.invalid/read", "https://example.invalid/lead", "https://example.invalid/invented"],
    [{kind:"search-leads", urls:["https://example.invalid/read", "https://example.invalid/lead"]},
     {kind:"page-read", outcome:"readable", finalUrl:"https://example.invalid/read"}],
  ).map(r => r.status), ["opened", "search-lead", "unverified"]);
});

test("failed reads, empty pages and redirects do not upgrade the requested URL", () => {
  const requested = "https://example.invalid/moved", final = "https://example.org/body";
  const failed = "https://example.invalid/failed", empty = "https://example.invalid/empty";
  assert.deepEqual(classifySourceCandidates([requested,final,failed,empty],[
    {kind:"search-leads",urls:[requested,failed]},
    {kind:"page-read",outcome:"readable",finalUrl:final},
    {kind:"page-read",outcome:"failed",finalUrl:failed},
    {kind:"page-read",outcome:"unreadable",finalUrl:empty},
  ]).map(r=>r.status),["search-lead","opened","search-lead","unverified"]);
});

test("confusable URL variants stay unverified; canonical duplicates collapse", () => {
  const read="https://example.invalid/a?edition=2#verified-section";
  const result=classifySourceCandidates([
    read, "https://EXAMPLE.invalid:443/a?edition=2#verified-section",
    "https://example.invalid/a?edition=1#verified-section",
    "https://example.invalid/a?edition=2#different-section",
    "https://example.invalid.other.invalid/a?edition=2#verified-section",
    "http://example.invalid/a?edition=2#verified-section",
    "https://example.invalid@else.invalid/a",
    "javascript:alert(1)", "not a URL",
  ],[{kind:"page-read",outcome:"readable",finalUrl:read}]);
  assert.deepEqual(result.map(r=>r.status),["opened","unverified","unverified","unverified","unverified"]);
});

test("opening a direct URL needs no prior search, and receipts never carry body text", () => {
  const url="https://example.invalid/direct";
  assert.deepEqual(classifySourceCandidates([url],[{
    kind:"page-read",outcome:"readable",finalUrl:url,body:"SYNTHETIC BODY MUST NOT APPEAR",
  }]),[{url,status:"opened"}]);
  assert.deepEqual(classifySourceCandidates([url],[]),[{url,status:"unverified"}]);
});
