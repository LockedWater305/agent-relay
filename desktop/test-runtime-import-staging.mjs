import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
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
 const root=realpathSync(mkdtempSync(join(tmpdir(),'bz packaging with spaces ')));
 const put=(rel,data)=>{const f=join(root,rel);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,data);return f;};
 for(const rel of required)put(rel,readFileSync(join(repo,rel)));
 put('desktop/dist.mjs', readFileSync(stager));
 put('package.json', '{"version":"0.2.12","dependencies":{}}');
 put('migrations/0001-fixture.sql','select 1;');
 const log = join(root, 'cli-invocations.jsonl');
 const record = "appendFileSync(process.env.BZ_FIXTURE_LOG, JSON.stringify({file:process.argv[1], args:process.argv.slice(2), cwd:process.cwd(), node:process.execPath, env:process.env.NODE_ENV})+'\\n');";
 // Match the bin manifests and JS entry types in the lockfiles. These local
 // fixture CLIs do not build, install, or contact the network.
 put('node_modules/vite/package.json','{"type":"module","bin":{"vite":"bin/vite.js"}}');
 const vite=put('node_modules/vite/bin/vite.js', [
  "import {appendFileSync,mkdirSync,writeFileSync} from 'node:fs';",
  record,
  "if (process.env.BZ_FIXTURE_VITE_EXIT) process.exit(Number(process.env.BZ_FIXTURE_VITE_EXIT));",
  "const dir='.output/server/_libs'; mkdirSync(dir,{recursive:true});",
  "for(const f of ['pglite.data','pglite.wasm','initdb.wasm'])writeFileSync(dir+'/'+f,'staging fixture');"
 ].join('\n'));
 put('desktop/node_modules/electron-builder/package.json','{"bin":{"electron-builder":"cli.js"}}');
 const builder=put('desktop/node_modules/electron-builder/cli.js', [
  "const {appendFileSync,existsSync}=require('node:fs');",
  record,
  "if (!existsSync('stage/MANIFEST.json')) process.exit(17);",
 ].join('\n'));
 const run=(mode, env={})=>spawnSync(process.execPath,['desktop/dist.mjs',mode],{
    cwd:root,encoding:'utf8',env:{
      // Deliberately no PATH entries for Node, npx, npm or node_modules/.bin.
      ...(process.env.SystemRoot ? {SystemRoot:process.env.SystemRoot} : {}),
      PATH:join(root,'empty PATH'),NODE_ENV:'development',BZ_FIXTURE_LOG:log,...env
    }
 });
 const calls=()=>existsSync(log)?readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[];
 return {root,put,vite,builder,run,calls,stage:()=>run('stage'),close:()=>rmSync(root,{recursive:true,force:true})};
}

test('stages the transitive pins module and the staged CLI loads', {skip:process.platform==='win32'},()=>{
 const f=fixture();try{
  const r=f.stage();
  assert.equal(r.status,0,r.stderr);
  assert.deepEqual(f.calls().map(c=>c.file),[f.vite]);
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

test('dist all runs the two installed JavaScript CLIs with the original flags and working directories',()=>{
 const f=fixture();try{
  f.put('publishers.json','{"publishers":[{"keyId":"fixture"}]}');
  const r=f.run('all');
  assert.equal(r.status,0,r.stderr);
  assert.deepEqual(f.calls(),[
   {file:f.vite,args:['build'],cwd:f.root,node:process.execPath,env:'production'},
   {file:f.builder,args:['--win','nsis','--publish','never'],cwd:join(f.root,'desktop'),node:process.execPath,env:'development'},
  ]);
 }finally{f.close();}
});

test('a failed Vite subprocess stops before a packager invocation',()=>{
 const f=fixture();try{
  f.put('publishers.json','{"publishers":[{"keyId":"fixture"}]}');
  const r=f.run('all',{BZ_FIXTURE_VITE_EXIT:'7'});
  assert.notEqual(r.status,0);
  assert.deepEqual(f.calls().map(c=>c.file),[f.vite]);
  assert.equal(existsSync(join(f.root,'desktop/stage/MANIFEST.json')),false);
 }finally{f.close();}
});

test('dist all reports a missing local packager instead of falling back to npx',()=>{
 const f=fixture();try{
  f.put('publishers.json','{"publishers":[{"keyId":"fixture"}]}');
  rmSync(join(f.root,'desktop/node_modules/electron-builder/package.json'));
  const r=f.run('all');
  assert.notEqual(r.status,0);
  assert.match(r.stderr,/electron-builder is not installed/);
  assert.deepEqual(f.calls().map(c=>c.file),[f.vite]);
 }finally{f.close();}
});
