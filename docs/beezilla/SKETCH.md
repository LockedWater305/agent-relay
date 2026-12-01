# BeeZilla Sketch — the art canvas

Status: implemented (phases 0–4), desktop parity pending.
Surface: `/buzzy/sketch?job=<project id>`
Route: `POST/GET /api/buzzy/art` → `src/lib/buzzy/art.nitro.ts`
Provider: `google/gemini-3-pro-image` via `BZ_CHAT_KEY` (override with `BZ_IMAGE_MODEL`)

## What it is

A canvas you compose on, then ask BeeZilla to render. You drop or paste real images,
then draw between them — a line from a car to a road, an arrow showing it driving, a
box around what must stay, a note that says "evening light". Press **Create** and the
model produces the finished image from that composition.

The board is the instruction. The prompt is a caption on top of it, not a substitute.

## Why it is built this way

- **The board is the conditioning.** `Create` flattens images + strokes + notes into a
  single PNG and sends it as an inline reference. A car connected to a road by a drawn
  arrow is a *spatial* instruction; text alone cannot carry it.
- **The drawing is data, not pixels.** Strokes are `{tool, color, width, points}` in
  board coordinates and live in `buzzy_jobs.data.board`. The PNG is an export. Editing
  never destroys what you drew, and a reload restores it from the server, not memory.
- **An image is a deliverable.** Rendered images land in `buzzy_assets` with `job_id`
  set, so the project page and the Library show the same file. Same rule as a track.
- **The harness performs the call.** No "the model may decide to draw": `Create`
  calls `/api/buzzy/art` directly, exactly as the music pre-pass does.
- **Quota is a plan rule, not a prompt rule.** `imagesPerDay`: free 0, starter 60,
  pro 400. A refusal is `402 plan_required` when the plan has no art and
  `429 quota_exhausted` when the day's allowance is gone — never a 5xx.

## Provider shape (measured)

The inference API has **no** `/images/generations` endpoint — it 404s. Image models
answer on `/chat/completions` with `modalities: ["image","text"]`, returning the picture
at `choices[0].message.images[0].image_url.url` as a `data:image/png;base64,…` URL.
One prompt with `google/gemini-3-pro-image` returned 5.2 MB of PNG.

## Board schema (v1)

```json
{
  "version": 1,
  "strokes": [
    {"tool":"pen","color":"#ffd40d","width":3,"points":[{"x":10,"y":10}]},
    {"tool":"arrow","color":"#ffd40d","x1":40,"y1":60,"x2":180,"y2":90},
    {"tool":"rect","color":"#ff6b6b","x1":0,"y1":0,"x2":120,"y2":80},
    {"tool":"text","color":"#ffffff","x1":20,"y1":30,"text":"evening light"}
  ],
  "images": [{"x":40,"y":40,"w":240,"h":160,"url":"/api/buzzy/assets/123"}]
}
```

## API

| Call | Purpose |
|---|---|
| `GET /api/buzzy/art?job=<id>` | board JSON + images already on this project |
| `POST {"action":"save","jobId","board"}` | persist the board |
| `POST {"action":"render","prompt","jobId","refs":[dataUrl]}` | render and store |

### Simultaneous editors and save preconditions

The current editor sends the `boardVersion` from its last confirmed read or save as `baseVersion` on the next save. `null` means no board exists yet. The validator covers board content only: updating a project's title does not create a conflict. The Art handler checks the previous board again in the SQL update, so two editors reading the same base cannot both replace it. The project may of course change again after any one successful save.

A conflicting editor keeps its draft on screen. **Save my version as a separate project** is an explicit choice: it leaves the original untouched and switches this editor to the new project only after its board write is confirmed. Nothing is automatically merged or forked. A copy retains the board's current reference URLs; it is not an embedded backup of externally referenced or browser-local image bytes.

Direct legacy callers that omit `baseVersion` still use the old unguarded API. To receive concurrency protection, read the board, include its validator on every write, and act on HTTP 409 `board_conflict` rather than retrying blindly. A 409 `conflict` without `board_conflict` means the requested database write was not confirmed, not permission to overwrite.

### Large drawings and closing the page

Explicit saves and foreground autosaves are ordinary requests. They do not spend the browser's [shared 64-KiB keepalive body budget](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch). This preserves long strokes and multibyte notes without clipping, compressing or dropping them. On page hide/exit, a small save can use keepalive if its serialized UTF-8 request body fits; larger saves remain ordinary requests. Browsers can still interrupt a pending request on abrupt tab or process exit. For an important board, wait for **Saved to project** before closing it.

### Restoring dropped or pasted local images

The board saves the positions and identifiers of local image references. A browser `blob:` identifier is not a file backup. While those original pixels are still present, choose **Download image pack** and keep the `.bzrefs` file with the project. After reopening the board, choose **Open image pack**. Matching images reappear at their exact saved positions, including after an explicit board fork; unrelated pack entries are ignored. Existing project assets and ordinary image URLs are unchanged. PNG export and the existing explicit Create action use the restored pixels.

If an older board has a missing layer and no pack, **Choose original** on that layer lets you select an original file you still possess. This preserves its position, size and other project metadata. Older boards cannot authenticate the original by content: choose the correct file by eye. Without the original or a pack exported while the pixels were available, expired references cannot be recovered.

Both actions are opt-in and local to the user's device. No file bytes, file names or digests are added to project JSON; the pack is not a new server asset or an automatic cache. A pack contains the local raster pixels themselves: treat it like the original files. The pack is not encrypted, signed, or a backup of the board layout. Its per-image SHA-256 detects corruption, not provenance. Limits: 256 references and 48 MiB combined image payload per pack; PNG, JPEG, GIF, WebP, BMP, AVIF and ICO. A damaged, unrelated or oversized pack does not replace current layers. In a fresh visit the user must open the pack or reselect the original.

Local reference gate (fixture renderer, byte-for-byte file round trip, synthetic image decoder/file chooser):

```sh
node --experimental-vm-modules --test --test-name-pattern='local reference' scripts/test-sketch-local-references.mjs
```

## Phases

| Phase | Scope | State |
|---|---|---|
| 0 | This document | done |
| 1 | `/api/buzzy/art` + `imagesPerDay` quota + `artConfigured()` | done |
| 2 | Deliverable linking (asset → job, status → `Deliverable ready`) | done |
| 3 | Canvas: drop/paste, brush, line, arrow, box, note, move/resize, save/load | done |
| 4 | Board-as-reference render + PNG export | done |
| 5 | Desktop parity in `agent-relay-local` | **open** — desktop routes through its own Nitro runtime and has no art surface yet; declared web-only in `docs/parity/functions.json` |

## Not built yet

- Chat-side `isImageRequest` pre-pass ("draw me a duck") — the canvas is the way in for
  now. The same guard lesson applies when it lands: the harness must perform the call.
- Undo history beyond the last stroke; layer ordering; per-stroke selection/delete.
- Iteration from a *previous render* as the reference (currently the board only).
- Vector export (SVG) of the drawn layer.
