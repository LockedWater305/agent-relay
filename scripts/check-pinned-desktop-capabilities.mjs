#!/usr/bin/env node
// Read-only. Run in a clone that has both commits:
// node scripts/check-pinned-desktop-capabilities.mjs [--repo=/path/to/clone]
//   [--web=<full Git SHA>] [--desktop=<full Git SHA>]
//   [--resources=/path/to/BeeZilla/resources] [--stage-manifest=/path/to/MANIFEST.json]
// Exit 0: no contradictions in the sampled source register or supplied package.
// Exit 1: stale/missing declaration or missing package content. Exit 2: bad inputs.
// This checks source markers and package contents, never behavior or Windows acceptance.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const PIN = {
  web: '3bf15ce27a10e15e2533a5f659c42da07e9cfe36',
  desktop: 'b018ccc1f3d7bec0009b3c71a21de302e94afc49',
};

const ROUTER = 'src/lib/buzzy/chat.nitro.ts';
const TALK = 'public/buzzy/talk.html';
const REGISTER = 'docs/parity/functions.json';
const CAPABILITIES = {
  'nav.canonical': [['public/buzzy/common.js', 'renderHeader'], [TALK, 'bzNav']],
  'voice.input': [['src/lib/buzzy/asr.ts', 'transcribeAudio'], [ROUTER, '/api/buzzy/transcribe'], [TALK, 'startRecording']],
  'listen.mode': [[TALK, 'bz_listen_mode']],
  'assets.shelf': [['migrations/0048_buzzy_assets.sql', 'buzzy_assets'], [ROUTER, '/api/buzzy/assets']],
  'graphs.whiteboard': [['src/lib/buzzy/graphs.ts', 'saveGraph'], [ROUTER, '/api/buzzy/graphs'], ['public/buzzy/graph.html', '/api/buzzy/graphs']],
};

const REQUIRED_PACKAGE_FILES = [
  'app.asar', 'app/.output/server/index.mjs', 'app/public/buzzy/talk.html',
  'app/scripts/beezilla-local.mjs', 'app/scripts/migrate.mjs', 'app/publishers.json',
];
const PGLITE_FILES = ['pglite.data', 'pglite.wasm', 'initdb.wasm'];
const PGLITE_LOCATIONS = ['app/.output/server/_libs', 'app/node_modules/@electric-sql/pglite/dist'];

function compare(web, desktop, register) {
  if (!Array.isArray(register?.functions)) throw new Error('Desktop parity register has no functions array');
  return Object.entries(CAPABILITIES).map(([id, markers]) => {
    const missing = (read) => markers.filter(([file, marker]) => !read(file)?.includes(marker));
    const missingWeb = missing(web);
    const missingDesktop = missing(desktop);
    const declarations = register.functions.filter((entry) => entry.id === id);
    const declared = declarations.length === 1 ? declarations[0].state : null;
    const expected = !missingWeb.length
      ? (!missingDesktop.length ? 'both' : 'web-only')
      : (!missingDesktop.length ? 'desktop-only' : null);
    // A declared behavioral drift may remain valid even if source markers exist.
    const matches = declared !== null && expected !== null &&
      (declared === expected || (declared === 'drift' && expected === 'both'));
    return { id, declared, expected, matches, missingWeb, missingDesktop };
  });
}

function missingPackageFiles(has) {
  return [
    ...REQUIRED_PACKAGE_FILES.filter((name) => !has(name)),
    ...PGLITE_FILES.filter((name) => !PGLITE_LOCATIONS.some((loc) => has(loc + '/' + name)))
      .map((name) => 'PGLite runtime asset: ' + name),
  ];
}

function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitReader(repo, sha) {
  if (!/^[\da-f]{40}$/.test(sha)) throw new Error('Pin must be a full lower-case Git SHA: ' + sha);
  if (git(repo, 'rev-parse', '--verify', sha + '^{commit}').trim() !== sha) {
    throw new Error('Could not resolve pinned commit: ' + sha);
  }
  const cache = new Map();
  return (path) => {
    if (!cache.has(path)) {
      // A missing tree entry is not the same as a failed git show.
      const found = git(repo, 'ls-tree', sha, '--', path).trim();
      cache.set(path, found.startsWith('100') ? git(repo, 'show', sha + ':' + path) : null);
    }
    return cache.get(path);
  };
}

function selfTest() {
  const files = new Map();
  for (const entries of Object.values(CAPABILITIES)) {
    for (const [path, word] of entries) files.set(path, (files.get(path) || '') + '\n' + word);
  }
  const reader = (path) => files.get(path);
  const register = { functions: Object.keys(CAPABILITIES).map((id) => ({ id, state: 'both' })) };
  assert.ok(compare(reader, reader, register).every((row) => row.matches));
  register.functions[0].state = 'web-only';
  assert.equal(compare(reader, reader, register)[0].matches, false);
  assert.equal(compare(reader, (key) => key === 'public/buzzy/common.js' ? null : reader(key), register)[0].matches, true);
  assert.equal(compare(reader, reader, { functions: [] })[0].matches, false);
  assert.equal(missingPackageFiles(() => true).length, 0);
  assert.equal(missingPackageFiles(() => false).length, REQUIRED_PACKAGE_FILES.length + PGLITE_FILES.length);
  assert.deepEqual(missingPackageFiles((name) => !name.startsWith(PGLITE_LOCATIONS[0])), []);
  console.log('Desktop capability diagnostic self-test passed (7 assertions).');
}

function run(args) {
  if (args.length === 1 && args[0] === '--self-test') return selfTest();
  const keys = new Set(['repo', 'web', 'desktop', 'resources', 'stage-manifest']);
  const opts = {};
  for (const arg of args) {
    const parsed = /^--([a-z-]+)=(.+)$/.exec(arg);
    if (!parsed || !keys.has(parsed[1]) || opts[parsed[1]]) throw new Error('Invalid/duplicate argument: ' + arg);
    opts[parsed[1]] = parsed[2];
  }
  const webSha = opts.web || PIN.web;
  const desktopSha = opts.desktop || PIN.desktop;
  const web = gitReader(opts.repo || '.', webSha);
  const desktop = gitReader(opts.repo || '.', desktopSha);
  const rows = compare(web, desktop, JSON.parse(desktop(REGISTER) || 'null'));
  const has = (path) => {
    try { return statSync(join(opts.resources, path)).isFile(); }
    catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false; throw error; }
  };
  const missing = opts.resources ? missingPackageFiles(has) : null;
  const manifest = opts['stage-manifest'] ? JSON.parse(readFileSync(opts['stage-manifest'], 'utf8')) : null;
  if (manifest && (typeof manifest !== 'object' || Array.isArray(manifest))) throw new Error('Invalid stage manifest');
  const shell = desktop('desktop/preload.cjs') ?? '';
  console.log(JSON.stringify({
    webSha, desktopSha, registerSource: desktopSha + ':' + REGISTER, rows,
    desktopPreload: {
      folderPickerMarker: /showOpenDialog|selectFolder|pickFolder/.test(shell),
      localReadMarker: /files:read|readLocalFile/.test(shell),
      localWriteMarker: /files:write|writeLocalFile/.test(shell),
      evidence: 'Candidate API markers on the pinned preload only; not a complete permission audit.',
    },
    payload: missing === null ? { status: 'not-inspected' } : { status: missing.length ? 'missing-files' : 'sampled-files-present', missing },
    manifest: manifest ? { version: manifest.version ?? null, stagedAt: manifest.stagedAt ?? null, sourcePinVerified: false } : null,
    nativeWindowsAcceptance: 'not-run',
    note: 'A stage manifest with version/time alone does not identify the source commit. File presence is not offline inference or installed behavior.',
  }, null, 2));
  if (rows.some((row) => !row.matches) || missing?.length) process.exitCode = 1;
}

try { run(process.argv.slice(2)); }
catch (error) {
  console.error('Desktop capability diagnostic:', error.message);
  process.exitCode = 2;
}
