// A person with plenty of finished work, a team, and a busy community. Stand-in files only.
import { person, upload, conversation, putBoard, card, pictures, mails, ORIGIN } from "./harness.mjs";
export function wav(seconds = 2, f = 330) {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(2 * Math.PI * f * i / rate) * Math.abs(Math.sin(i / 2600))), 44 + i * 2);
  return b;
}
const HUES = [[12, "Harbour at dawn"], [200, "Blue whale"], [90, "Garden plan"], [280, "Night market"], [40, "Bakery poster"], [330, "Rose window"], [160, "Forest path"], [230, "Storm over the bay"]];
export async function drawn(browser) {
  const out = await pictures(browser);
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } }); const p = await ctx.newPage();
  let i = 0;
  for (const [h, name] of HUES) {
    const w = i % 3 === 0 ? 900 : i % 3 === 1 ? 640 : 900, hh = i % 3 === 0 ? 560 : i % 3 === 1 ? 880 : 900; i++;
    await p.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="hsl(${h},70%,62%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360},60%,22%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.66}" cy="${hh * 0.3}" r="${hh * 0.12}" fill="hsl(${h},90%,85%)"/><path d="M0 ${hh} L${w * 0.3} ${hh * 0.5} L${w * 0.55} ${hh * 0.8} L${w * 0.75} ${hh * 0.55} L${w} ${hh} Z" fill="hsl(${(h + 30) % 360},45%,18%)"/></svg></body>`);
    out[name] = await p.locator("svg").first().screenshot({ type: "png" });
  }
  await ctx.close(); return out;
}
export async function clip(browser) {
  const ctx = await browser.newContext(); const page = await ctx.newPage(); await page.goto(ORIGIN + "/buzzy/login");
  const b64 = await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 640; c.height = 360; const g = c.getContext("2d");
    const rec = new MediaRecorder(c.captureStream(24), { mimeType: "video/webm" }); const parts = []; rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    const t0 = performance.now(); let raf = 0;
    const draw = () => { const t = (performance.now() - t0) / 1800; g.fillStyle = "#7ec8f0"; g.fillRect(0, 0, 640, 360); g.fillStyle = "#3f8f3a"; g.fillRect(0, 300, 640, 60); g.fillStyle = "#6b4423"; g.fillRect(290, 20, 60, 300); g.fillStyle = "#b5651d"; g.beginPath(); g.ellipse(330, 290 - (t % 1) * 260, 16, 24, 0, 0, 7); g.fill(); raf = requestAnimationFrame(draw); };
    draw(); rec.start(200); await new Promise((r) => setTimeout(r, 1800)); rec.stop(); await new Promise((r) => (rec.onstop = r)); cancelAnimationFrame(raf);
    const buf = new Uint8Array(await new Blob(parts, { type: "video/webm" }).arrayBuffer()); let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s);
  });
  await ctx.close(); return Buffer.from(b64, "base64");
}
const photoCard = (id, title, asset, x) => card(id, title, "", { kind: "photo", url: `/api/buzzy/assets/${asset}`, contentType: "image/png", x, y: 40 });
const songCard = (id, title, asset, x) => card(id, title, "", { kind: "track", url: `/api/buzzy/assets/${asset}`, contentType: "audio/wav", x, y: 40 });
export const DOCS = [
  { id: "d1", type: "letter", status: "accepted", title: "Letter to the landlord", content: "# Letter to the landlord\n\nDear Ms. Okafor,\n\nThe heating in unit 4 has been off since **Monday**. Please send someone this week, or tell me when I can have it fixed myself.\n\n- Radiator in the hall\n- Radiator in the bedroom", updated_at: new Date(Date.now() - 4e6).toISOString() },
  { id: "d2", type: "business_plan", status: "draft", title: "Bakery business plan", content: "## Summary\n\nA corner bakery that opens at six and sells out by noon. Three breads, one cake of the day, coffee.\n\n## Money\n\nRent, flour, two people.", updated_at: new Date(Date.now() - 9e6).toISOString() },
];
export const BOOKS = [
  { id: "vb_ABCdef123456", title: "The Fall of the Roman Republic", format: "videobook", status: "done", madeSeconds: 372, line: "Ready", scenes: 9, scenesDone: 9, minutes: 6, cover: "", updatedAt: new Date(Date.now() - 2e6).toISOString() },
  { id: "vb_SOUNDonly123", title: "Ruth 1: Naomi Returns", format: "audiobook", status: "done", madeSeconds: 512, line: "Ready", scenes: 4, scenesDone: 4, minutes: 8, cover: null, updatedAt: new Date(Date.now() - 3e6).toISOString() },
];
/** o: { viewport, touch, dpr } for Sam's own window; lite: fewer shared boards. */
export async function rich(browser, o = {}) {
  const pics = await drawn(browser), film = await clip(browser);
  const sam = await person(browser, "Sam Owner", o);
  const made = {};
  const names = Object.keys(pics).filter((n) => !["drone", "valley", "bread"].includes(n));
  for (const n of names.slice(0, 7)) made[n] = await upload(sam, pics[n], n.toLowerCase().replace(/ /g, "-") + ".png");
  made.lofi = await upload(sam, wav(3, 262), "Lo-fi - piano - instrumental.wav", "audio/wav");
  made.old = await upload(sam, wav(2, 392), "music-2026-12-22-09-12-33.mp3", "audio/wav");
  made.film = await upload(sam, film, "squirrel-up-a-tree.webm", "video/webm");
  made.glb = await upload(sam, Buffer.from("glTF\x02\0\0\0\x0c\0\0\0", "binary"), "desk-lamp.glb", "model/gltf-binary");
  made.csv = await upload(sam, Buffer.from("item,price\nbread,4\ncake,28\n"), "price-list.csv", "text/csv");
  // the community
  const makers = [];
  for (const who of ["Harper Maker", "Priya Singh", "Tomas Reyes"]) {
    const m = await person(browser, who); await m.api("PUT", "/api/buzzy/privacy", { mode: "open", confirm: true }); makers.push(m);
  }
  const shared = [];
  const count = o.lite ? 4 : 34;
  for (let i = 0; i < count; i++) {
    const m = makers[i % 3]; const n = names[i % names.length];
    const cards = i % 5 === 4 ? [card("t1", "Notes for the club evening " + i, "Bring the drone and the spare motors.", { x: 40, y: 40 }), card("t2", "Who brings what", "Coffee, cups", { x: 340, y: 40 })]
      : i % 7 === 3 ? [songCard("s1", "Folk / guitar / vocals", await upload(m, wav(2, 200 + i * 9), "Folk - guitar - vocals.wav", "audio/wav"), 40), card("t3", "Harvest song " + i, "For the opening", { x: 400, y: 40 })]
      : [card("t1", ["Kyber drone, technical design", "Poster for the spring fair", "Logo ideas for a bakery"][i % 3] + " " + (i + 1), "A technical design for a drone with a camera and a battery.", { x: 40, y: 40 }), photoCard("p1", "picture.png", await upload(m, pics[n], n.toLowerCase().replace(/ /g, "-") + ".png"), 400)];
    const id = await conversation(m, "Board " + i); await putBoard(m, id, cards); shared.push([m, id]);
  }
  return { sam, makers, shared, pics, film, made };
}
/** Puts `who` in sam's team, for real: an invite, accepted. */
export async function join(sam, who, name) {
  const inv = await sam.api("POST", "/api/buzzy/team/invite", { email: mails[name], role: "member" });
  const token = inv.json.inviteUrl.split("token=")[1];
  const ok = await who.api("POST", "/api/buzzy/team/accept", { token });
  if (ok.status >= 300) throw new Error("not in the team: " + JSON.stringify(ok));
}
/** Papers and books, which the server only makes with a model: answered here. */
export async function papers(p, made) {
  await p.context.route(/\/api\/buzzy\/documents(\?|$)/, (r) => {
    const o = new URL(r.request().url()).searchParams.get("owner");
    return r.fulfill({ json: { documents: !o || o === "self" ? DOCS : [{ id: "td1", type: "report", status: "draft", title: "Harvest report", content: "# Harvest report\n\nTwo tonnes more than last year, and the late frost cost us the plums.", updated_at: new Date(Date.now() - 5e6).toISOString() }] } });
  });
  await p.context.route(/\/api\/buzzy\/video-books(\?|$)/, (r) => r.fulfill({ json: { ok: true, books: BOOKS.map((b, i) => ({ ...b, cover: i === 0 && made ? `/api/buzzy/assets/${made["Night market"]}` : null })) } }));
}
