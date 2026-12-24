# BeeZilla desktop and hosted parity

What each BeeZilla feature does inside the app: [docs/beezilla/DESKTOP-APP.md](../docs/beezilla/DESKTOP-APP.md).

This file describes the desktop review based on the Windows 0.3.7 source. Hosted main and the desktop package have different release paths. A shared page or navigation link doesn't establish that its underlying feature works offline.

## What's shared and what differs

| Area | Desktop behavior |
|---|---|
| Site address | The desktop runtime serves its app on loopback. Hosted BeeZilla, Dev Boards and other sites use separate host routing. Connecting an account targets BeeZilla at `beezilla.net/buzzy/login` by default, not Dev Boards. |
| Signing in | The app uses a local profile and can open BeeZilla sign-in. The optional browser approval route is session-only. First-time email-only pairing also requires the separate hosted login change. Successful local fixtures are not proof of real account sign-in. |
| Inference | Managed inference uses a short-lived gateway credential, not the hosted provider's key. An owner can separately configure their own key. Local pages do not make managed inference available offline. |
| Settings | Desktop owns the local settings, logs and microphone bridge. Managed sign-in, an own key and unsaved edits have separate status. No extra Save is required after a confirmed connection. |
| Pages | The app serves the website's pages. What only the app has hangs on its bridge (`window.beezilla`): the account menu and the gear connect or disconnect the BeeZilla account and lead to the app's Settings window, an expired sign-in is renewed once and the turn sent again, dictation always records, and the Library previews a CSV. The installer's page and the website's sign-in pages are left out (`BZ_RUNTIME=local`, `src/lib/buzzy/pages.nitro.ts`). |
| Links | `desktop/links.mjs`: BeeZilla's own pages and files open in a window of the app, the web and mail in the person's own programs, anything else nowhere. |
| Updates | A hosted deployment doesn't update an installed desktop copy. Desktop checks the configured release feed, downloads only on request and installs a downloaded update through **Restart and install**. A failed check is not confirmation that the app is current. |
| Navigation | The desktop page renderer supplies the canonical row in `src/lib/buzzy/pages.nitro.ts`. Packaged smoke checks the served links and pages. It does not test every account, billing, file or provider feature behind those links. |
| Local drafts and history | Library and Orchestrate work with local drafts. Orchestrate is the website's editor with its list of versions; the older workflow page and its read-only viewer are gone. |
| Voice | Talk is the website's page. The app's window has the browser's speech recogniser but no service behind it, so the app records and `/api/buzzy/transcribe` writes the words out. |

## Code and database boundaries

- Preserve the shared intent, access and entitlement rules. Test desktop behavior through its local entry point rather than assuming equivalent UI means equivalent permissions.
- One `migrations/` folder serves both. Two files belong to one side: `scripts/migrate.mjs` never runs `0055_local_graph_revisions.sql` on the website's database, and in the app `src/lib/db.ts` records `0055_stale_sweep_backfill.sql`, a repair of the website's own board, without running it. Graph history has one table shape on both (`0063_buzzy_graph_revisions.sql`). Never rename or edit a file an installed app has run: `scripts/test-sweep-desktop-upgrade.ts` lists them, and opens the databases of older apps to prove they come up to date in place.
- PGlite stays on 0.5.x (Postgres 18) until there is a way to carry an installed app's data folder over: 0.6.0 is Postgres 19 and cannot open it.
- The desktop history migration preserves an existing authored head. It cannot reconstruct unsaved or missing versions.
- Keep review-only patches and test fixtures separate from installer, update feed, and website publication.

## Verify without publishing

Use the version-pinned dependency steps from [desktop CI](../.github/workflows/desktop.yml). It runs on eligible pushes to main or `feat/**`, matching pull requests, or manual dispatch; it is not attached to every review branch. The workflow stages the runtime with a **test-only** publisher fixture, packages a directory with `--publish never`, and exercises that staged runtime with `node desktop/smoke.mjs`. `desktop/dist.mjs all` creates a local Windows installer and must not substitute for the directory-only smoke test. Never use the test publisher fixture for a release.

`desktop/smoke.mjs` ends with two scripts that use the packaged app as a person would, without calling any AI: `smoke-features.mjs` (first start to last, Lockdown, the practice Hive, keys, a crash, a folder with 0.3.7's schema) and `smoke-window.mjs` (the window itself, with small pictures in the log between `BEGIN PICTURE` and `END PICTURE`). What still takes a person at a real PC or Mac, and how to run a branch there without publishing: [the test sheet](../docs/beezilla/DESKTOP-TEST-SHEET.md).

The [desktop review notes](../docs/beezilla-desktop-parity-release-notes.md) list exact build results and unverified checks. The unpacked Windows tests use disposable profiles, synthetic requests and disabled updates. They do not verify a signed installer, a real-account login, a desktop upgrade, or a physical screen reader.
