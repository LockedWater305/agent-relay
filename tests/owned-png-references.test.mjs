import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { registerHooks } from "node:module";

// Match the app bundler's extensionless local TS import in this Node fixture.
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "./pngDimensions" && /\/(?:ownedPngReferences|scrubPngReferenceMetadata)\.ts$/.test(context.parentURL || "")
      ? "./pngDimensions.ts" : specifier, context);
  },
});
const { prepareOwnedPngReferences } = await import("../src/lib/buzzy/ownedPngReferences.ts");
const { scrubPngReferenceMetadata } = await import("../src/lib/buzzy/scrubPngReferenceMetadata.ts");
hook.deregister();

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunk(type, body) {
  const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)]);
  bytes.writeUInt32BE(body.length);
  let crc = 0xffffffff;
  for (const value of bytes.subarray(4, -4)) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  bytes.writeUInt32BE((crc ^ 0xffffffff) >>> 0, bytes.length - 4);
  return bytes;
}
function png(pixel, extra = []) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  return Buffer.concat([
    signature, chunk("IHDR", header), ...extra, chunk("IDAT", deflateSync(Buffer.from([0, pixel]))), chunk("IEND", Buffer.alloc(0))
  ]);
}
const owner = "synthetic-owner";
const a = png(17), b = png(18);
const row = (id, body, overrides = {}) => ({ id, body, bytes: body.length, content_type: "image/png", owner, ...overrides });
const unavailable = { ok: false, code: "references_unavailable" };
const invalid = { ok: false, code: "invalid_reference_selection" };

function fakeStore(rows, { bypassSqlGate = false } = {}) {
  let calls = 0;
  let bodiesReturned = 0;
  return {
    get calls() { return calls; },
    get bodiesReturned() { return bodiesReturned; },
    async query(sql, params) {
      calls++;
      assert.match(sql, /WHERE a\.user_id = \$1 AND a\.content_type = 'image\/png'/);
      assert.match(sql, /a\.bytes BETWEEN 1 AND \$3/);
      assert.match(sql, /octet_length\(a\.body\) = a\.bytes/);
      assert.match(sql, /HAVING count\(\*\) = \(SELECT count\(\*\) FROM selected\) AND sum\(actual_bytes\) <= \$4/);
      assert.match(sql, /a\.id = e\.id AND a\.user_id = \$1/);
      assert.ok(!sql.includes(owner));
      const [userId, selected, eachLimit, totalLimit] = params;
      assert.equal(eachLimit, 6 * 1024 * 1024);
      assert.equal(totalLimit, 16 * 1024 * 1024);
      if (bypassSqlGate) return rows;
      const ids = JSON.parse(selected);
      const eligible = rows.filter((r) => ids.includes(r.id) && r.owner === userId
        && r.content_type === "image/png" && r.bytes > 0 && r.bytes <= eachLimit && r.bytes === r.body.length);
      if (eligible.length !== ids.length || eligible.reduce((n, r) => n + r.bytes, 0) > totalLimit) return [];
      bodiesReturned += eligible.length;
      return eligible;
    }
  };
}

test("only two explicitly selected synthetic PNGs serialize in selection order", async () => {
  const store = fakeStore([row(1, a), row(2, b), row(3, png(19))]);
  const result = await prepareOwnedPngReferences(store, owner, [2, 1]);
  assert.deepEqual(result, { ok: true, referenceImages: [b, a].map((item) => "data:image/png;base64," + item.toString("base64")) });
  assert.equal(store.calls, 1);
  assert.equal(store.bodiesReturned, 2);
});

test("foreign and missing IDs both deny the full set and return no database bodies", async () => {
  const store = fakeStore([row(1, a), row(2, b, { owner: "someone-else" })]);
  assert.deepEqual(await prepareOwnedPngReferences(store, owner, [1, 2]), unavailable);
  assert.deepEqual(await prepareOwnedPngReferences(store, owner, [1, 3]), unavailable);
  assert.equal(store.bodiesReturned, 0);
});

test("malformed, absent and oversized selections fail before any lookup", async () => {
  const store = fakeStore([]);
  for (const ids of [undefined, null, [], [1, 1], ["1"], [0], [-1], [1.1], [Infinity],
    [Number.MAX_SAFE_INTEGER + 1], [1, 2, 3, 4, 5], ["https://host.example/reference.png"]]) {
    assert.deepEqual(await prepareOwnedPngReferences(store, owner, ids), invalid);
  }
  assert.deepEqual(await prepareOwnedPngReferences(store, "", [1]), invalid);
  assert.equal(store.calls, 0);
});

test("storage metadata and actual length enforce individual and aggregate caps", async () => {
  for (const rows of [
    [row(1, a, { content_type: "image/svg+xml" })],
    [row(1, a, { bytes: a.length - 1 })],
    [row(1, Buffer.alloc(6 * 1024 * 1024 + 1))],
    [1, 2, 3].map((id) => row(id, Buffer.alloc(6 * 1024 * 1024))),
  ]) {
    for (const bypassSqlGate of [false, true]) {
      const store = fakeStore(rows, { bypassSqlGate });
      assert.deepEqual(await prepareOwnedPngReferences(store, owner, rows.map((r) => r.id)), unavailable);
      assert.equal(store.bodiesReturned, 0);
    }
  }
});

test("forged, truncated, corrupted, animated and non-PNG image bytes never serialize", async () => {
  const changed = Buffer.from(a);
  changed[42] ^= 1;
  for (const body of [Buffer.from("<svg/>"), a.subarray(0, 33), changed,
    png(14, [chunk("acTL", Buffer.alloc(8))]), Buffer.concat([a, Buffer.from([0])])]) {
    const store = fakeStore([row(1, a), row(2, body)]);
    assert.deepEqual(await prepareOwnedPngReferences(store, owner, [1, 2]), unavailable);
  }
});

test("unexpected or repeated result IDs cannot substitute for a selected row", async () => {
  for (const rows of [[row(1, a), row(1, a)], [row(1, a), row(4, b)]]) {
    assert.deepEqual(await prepareOwnedPngReferences(fakeStore(rows, { bypassSqlGate: true }), owner, [1, 2]), unavailable);
  }
});

test("PGlite enforces actual BYTEA ownership, ordering and caps on the real asset schema", async () => {
  const { readFile } = await import("node:fs/promises");
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite("memory://", { parsers: { 20: Number } });
  try {
    await db.exec(await readFile(new URL("../migrations/0048_buzzy_assets.sql", import.meta.url), "utf8"));
    const insert = async (id, user, body, bytes = body.length, mime = "image/png") => {
      await db.query(`
        INSERT INTO buzzy_assets (id, user_id, sha256, filename, rel_path, bytes, body, content_type)
        VALUES ($1, $2, $3, 'fixture.png', 'fixture.png', $4, $5, $6)
      `, [id, user, "fixture-" + id, bytes, body, mime]);
    };
    const files = [a, b, png(19), png(20), png(21)];
    for (let i = 0; i < files.length; i++) await insert(i + 1, owner, files[i]);
    await insert(6, "other", png(22));
    const observedRows = [];
    const sql = {
      async query(text, values) {
        const { rows } = await db.query(text, values);
        observedRows.push(rows);
        return rows;
      },
    };
    for (const selection of [[4], [2, 1], [3, 2, 4], [4, 2, 1, 3]]) {
      assert.deepEqual(await prepareOwnedPngReferences(sql, owner, selection), {
        ok: true,
        referenceImages: selection.map((id) => "data:image/png;base64," + files[id - 1].toString("base64")),
      });
      const rows = observedRows.pop();
      assert.deepEqual(rows.map(({ id }) => id).sort(), [...selection].sort());
      assert.ok(rows.every(({ body }) => body instanceof Uint8Array));
    }
    const mib = 1024 * 1024;
    await insert(10, owner, Buffer.alloc(6 * mib + 1));
    await insert(11, owner, Buffer.alloc(6 * mib + 1), a.length);
    for (const id of [12, 13, 14]) await insert(id, owner, Buffer.alloc(6 * mib));
    await insert(15, owner, a, a.length, "image/svg+xml");
    for (const selection of [[1, 6], [1, 99], [1, 10], [1, 11], [12, 13, 14], [1, 15]]) {
      assert.deepEqual(await prepareOwnedPngReferences(sql, owner, selection), unavailable);
      assert.deepEqual(observedRows.pop(), [], "rejected selection must return zero bodies from the database");
    }
  } finally {
    await db.close();
  }
});

function pngParts(bytes) {
  const data = Buffer.from(bytes);
  const parts = [];
  for (let i = 8; i < data.length;) {
    const length = data.readUInt32BE(i);
    parts.push([data.toString("ascii", i + 4, i + 8), data.subarray(i, i + length + 12)]);
    i += length + 12;
  }
  return parts;
}

test("scrub preserves original IDAT and transparency while removing private ancillary chunks", () => {
  const gamma = chunk("gAMA", Buffer.from([0, 0, 177, 143]));
  const transparency = chunk("tRNS", Buffer.from([0, 17]));
  const secret = Buffer.from("synthetic location and author");
  const file = png(17, [gamma, transparency, ...["tEXt", "zTXt", "iTXt", "eXIf", "iCCP", "vpAg", "pHYs"]
    .map((name) => chunk(name, secret))]);
  const safe = scrubPngReferenceMetadata(file);
  assert.ok(safe);
  assert.deepEqual(pngParts(safe), pngParts(file).filter(([type]) =>
    ["IHDR", "IDAT", "IEND", "gAMA", "tRNS"].includes(type)));
  assert.ok(!Buffer.from(safe).includes(secret));
  assert.deepEqual(scrubPngReferenceMetadata(safe), safe);
});

test("scrub preserves valid palette and RGB tRNS; rejects illegal alpha semantics or chunk placement", () => {
  function sample(color, chunks, row) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(1, 0);
    header.writeUInt32BE(1, 4);
    header[8] = 8;
    header[9] = color;
    const data = chunk("IDAT", deflateSync(Buffer.from(row)));
    return Buffer.concat([signature, chunk("IHDR", header), ...chunks, data, chunk("IEND", Buffer.alloc(0))]);
  }
  const palette = chunk("PLTE", Buffer.from([0, 0, 0, 255, 255, 255]));
  const p = sample(3, [palette, chunk("tRNS", Buffer.from([0, 128]))], [0, 1]);
  assert.deepEqual(scrubPngReferenceMetadata(p), p);
  const rgb = sample(2, [chunk("tRNS", Buffer.from([0, 1, 0, 2, 0, 3]))], [0, 1, 2, 3]);
  assert.deepEqual(scrubPngReferenceMetadata(rgb), rgb);
  const bad = [
    sample(3, [palette, chunk("tRNS", Buffer.alloc(3))], [0, 1]),
    sample(3, [chunk("tRNS", Buffer.from([0])), palette], [0, 1]),
    sample(2, [chunk("tRNS", Buffer.from([1, 1, 0, 2, 0, 3]))], [0, 1, 2, 3]),
    sample(6, [chunk("tRNS", Buffer.alloc(6))], [0, 1, 2, 3, 4]),
    png(17, [chunk("tRNS", Buffer.alloc(2)), chunk("tRNS", Buffer.alloc(2))]),
    png(17, [chunk("sRGB", Buffer.from([4]))]),
    a.subarray(0, 33),
  ];
  const parts = pngParts(a);
  bad.push(Buffer.concat([signature, parts[0][1], parts[1][1], chunk("tRNS", Buffer.alloc(2)), parts[2][1]]));
  for (const bytes of bad) assert.equal(scrubPngReferenceMetadata(bytes), null);
});
