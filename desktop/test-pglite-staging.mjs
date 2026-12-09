// Tests the actual PGLite staging block in a disposable directory without building an installer.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,existsSync,cpSync,statSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
const src=readFileSync(process.argv[2] ?? fileURLToPath(new URL('./dist.mjs', import.meta.url)), 'utf8');
const start=src.indexOf('  const libs = join(APP, ".output"');
const stop=src.indexOf('  const migrations =',start);
assert.ok(start>=0&&stop>start);
const stageAssets=new Function('APP','join','existsSync','mkdirSync','cpSync','statSync',src.slice(start,stop));
const assets=['pglite.data','pglite.wasm','initdb.wasm'];
const fixturePayload = (name) => Buffer.from('fixture payload for ' + name);
let results=[];
function trial(name,setup,shouldPass){
 const app=mkdtempSync(join(tmpdir(),'bee-staged-fixture-'));
 const pkg=join(app,'node_modules/@electric-sql/pglite/dist');
 const libs=join(app,'.output/server/_libs');
 mkdirSync(libs,{recursive:true});
 try{
   setup(pkg,libs);
   let error=null;try{stageAssets(app,join,existsSync,mkdirSync,cpSync,statSync)}catch(e){error=e;}
   assert.equal(!!error,!shouldPass,error?.message??'gate incorrectly accepted the incomplete stage');
   if(shouldPass)for(const f of assets)assert.ok(readFileSync(join(libs,f)).equals(fixturePayload(f)),f+" was not restored");
   results.push([name,true]);
 }catch(e){results.push([name,false,e.message]);}finally{rmSync(app,{force:true,recursive:true});}
}
function real(dst,keys=assets){mkdirSync(dst,{recursive:true});for(const f of keys)writeFileSync(join(dst,f),fixturePayload(f));}
trial('all assets already bundled',(_,libs)=>real(libs),true);
trial('copy all installed dependency assets',(pkg)=>real(pkg),true);
trial('reject partial dependency',pkg=>real(pkg,assets.slice(0,2)),false);
trial('reject empty dependency dist directory',pkg=>mkdirSync(pkg,{recursive:true}),false);
trial('repair empty staged WASM when dependency is available',(pkg,libs)=>{real(pkg);real(libs);writeFileSync(join(libs,'pglite.wasm'),'');},true);
trial('reject empty staged WASM without source',(_,libs)=>{real(libs);writeFileSync(join(libs,'pglite.wasm'),'');},false);
for(const r of results)console.log(r[1]?'PASS':'FAIL',r[0],r[2]??'');
if(results.some(r=>!r[1]))process.exitCode=1;
