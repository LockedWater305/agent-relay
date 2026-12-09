import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve, delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const repo = fileURLToPath(new URL('../', import.meta.url));
const required = ['desktop/package.json','desktop/main.mjs','desktop/supervisor.mjs',
 'desktop/settings.mjs','desktop/preload.cjs','desktop/connect.mjs','desktop/paths.mjs',
 'desktop/logger.mjs','scripts/beezilla-local.mjs','scripts/migrate.mjs','bin/beezilla.mjs',
 'scripts/lib/parent-watchdog.cjs','scripts/lib/inference.mjs','scripts/lib/search-keys.mjs',
 'scripts/lib/music-keys.mjs','scripts/lib/pins.mjs'];
const stager = process.env.BZ_STAGE_TEST_INPUT || resolve(repo,'desktop/dist.mjs');

function fixture() {
 const root=mkdtempSync(join(tmpdir(),'bz-closure-'));
 const put=(rel,data)=>{const f=join(root,rel);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,data);return f;};
 for(const rel of required)put(rel,readFileSync(join(repo,rel)));
 put('desktop/dist.mjs', readFileSync(stager));
 put('package.json', '{"version":"0.2.12","dependencies":{}}');
 put('migrations/0001-fixture.sql','select 1;');
 // Build process is deliberately a stub; this test exercises the actual stage
 // entry point and the actual CLI modules, not the Vite or NSIS build.
 const vite=put('fake-vite.cjs', [
  "const {mkdirSync,writeFileSync}=require('node:fs');",
  "const dir='.output/server/_libs'; mkdirSync(dir,{recursive:true});",
  "for(const f of ['pglite.data','pglite.wasm','initdb.wasm'])writeFileSync(dir+'/'+f,'staging fixture');"
 ].join('\n'));
 const shim=put('fixture-bin/npx', '#!/bin/sh\n[ "$*" = "vite build" ] || exit 9\nexec "$BZ_FIXTURE_NODE" "$BZ_FIXTURE_VITE"\n');
 chmodSync(shim,0o755);
 const stage=()=>spawnSync(process.execPath,['desktop/dist.mjs','stage'],{
    cwd:root,encoding:'utf8',env:{...process.env,PATH:join(root,'fixture-bin')+delimiter+process.env.PATH,BZ_FIXTURE_NODE:process.execPath,BZ_FIXTURE_VITE:vite}
 });
 return {root,put,stage,close:()=>rmSync(root,{recursive:true,force:true})};
}

test('stages the transitive pins module and the staged CLI loads', {skip:process.platform==='win32'},()=>{
 const f=fixture();try{
  const r=f.stage();
  assert.equal(r.status,0,r.stderr);
  assert.ok(existsSync(join(f.root,'desktop/stage/app/scripts/lib/pins.mjs')));
  const cli=spawnSync(process.execPath,['desktop/stage/app/bin/beezilla.mjs','--help'],{cwd:f.root,encoding:'utf8'});
  assert.match(cli.stdout + cli.stderr,/beezilla <command>/);
  assert.doesNotMatch(cli.stdout + cli.stderr,/ERR_MODULE_NOT_FOUND/);
 }finally{f.close();}
});

test('missing transitive runtime import stops staging before a success manifest', {skip:process.platform==='win32'},()=>{
 const f=fixture();try{
  rmSync(join(f.root,'scripts/lib/pins.mjs'));
  const r=f.stage();
  assert.notEqual(r.status,0);
  assert.match(r.stderr,/runtime script import is missing: bin\/beezilla\.mjs imports \.\.\/scripts\/lib\/pins\.mjs/);
  assert.equal(existsSync(join(f.root,'desktop/stage/MANIFEST.json')),false);
 }finally{f.close();}
});
