import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = await readFile(new URL("../src/lib/buzzy/voiceTools.ts", import.meta.url),"utf8");
const lead = "https://fixture-source.org/permits";
const final = "https://fixture-source.org/public/rates";
const signed = "https://fixture-source.org/public/rates?signature=synthetic";
const direct = "https://fixture-source.org/workspaces/group-a/draft";
const fakeProse = "https://fixture-source.org/only-in-prose";
const hit = (url) => ({ url, title: "Synthetic source", snippet: "Mention " + fakeProse });

async function run({hits, page, message = "Look up the permit fee"}) {
  const calls = [];
  const deps = {
    searchAvailable: () => true,
    webSearch: async () => { calls.push("search"); return {ok:true,results:hits.map(hit)}; },
    readWebPage: async (url) => {
      calls.push(url);
      return {ok:true,path:"http",finalUrl:final,text:"The fee is 17. See " + fakeProse,chars:20,...page};
    },
  };
  const code = stripTypeScriptTypes(source)
    .replace(/^import .* from "\.\/search";$/m,"const {webSearch, searchAvailable} = deps;")
    .replace(/^import .* from "\.\/webpage";$/m,"const {readWebPage} = deps;")
    .replace(/^export /gm,"");
  const lookup = new Function("deps",code+"\nreturn buildVoiceWebContext;")(deps);
  return { result:await lookup(message), calls };
}

test("prepass credits an independently indexed exact guarded final URL, not redirect target prose",async()=>{
  const {result,calls}=await run({hits:[lead,final,signed]});
  assert.deepEqual(calls,["search",lead]);
  assert.deepEqual(result.sourceEvents,[
    {kind:"search-leads",urls:[lead,final]},{kind:"page-read",outcome:"readable",finalUrl:final},
  ]);
  assert.ok(result.block.includes(fakeProse));
  assert.doesNotMatch(JSON.stringify(result.sourceEvents),/only-in-prose|signature/);
  assert.doesNotMatch(JSON.stringify(result.calls),/fixture-source/);
});

test("unindexed redirect, browser fallback, failed, empty, and signed reads never promote a lead",async()=>{
  for(const [hits,page] of [
    [[lead],{}],[[lead,final],{path:"browser"}],[[lead,final],{ok:false,error:"fixture error"}],
    [[lead,final],{text:"   "}],[[lead,signed],{finalUrl:signed}],
  ]) {
    const {result,calls}=await run({hits,page});
    assert.deepEqual(calls,["search",lead]);
    assert.deepEqual(result.sourceEvents,[{kind:"search-leads",urls:hits.includes(final)?[lead,final]:[lead]}]);
  }
});

test("owner-provided clean path and no-lookup turns supply no source events",async()=>{
  const opened=await run({hits:[],page:{finalUrl:direct},message:"Open "+direct});
  assert.deepEqual(opened.calls,[direct]);
  assert.equal(opened.result.sourceEvents,undefined);
  const skipped=await run({hits:[],message:"Write a short story"});
  assert.deepEqual(skipped.calls,[]);
  assert.equal(skipped.result.sourceEvents,undefined);
});
