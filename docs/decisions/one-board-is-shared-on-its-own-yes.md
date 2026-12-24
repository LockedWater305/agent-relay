# One board is shared on its own yes

**Date:** 2026-12-24 · **Status:** implementation choice

**What it is.** Every open Idea Board has a **Share** button with three choices: **By link** (anyone
who has the link), **My business** (the people on the owner's team, signed in) and **The world**
(everyone signed in to BeeZilla). The privacy mode is one setting for the whole account; Share is about
the one board in front of you.

| | Lockdown | Advocate | Open |
|---|---|---|---|
| By link | off, with the reason; a live link stops at once | on, after this board's yes | on, after its yes |
| My business | off, with the reason; stops at once | on, after its yes, once there is someone on the team | the same |
| The world | off, with the reason | built and switched off: "Not open yet" | Open already shows every board, so one board isn't separate |

The BeeZilla app on a computer has no public address, so there all three are off and say so.

**What it changes in [the modes do what they say](the-modes-do-what-they-say.md).** Until now only
Open could share anything, page links included. From now on **a person in Advocate may share one board
after a yes of its own**. Everything else about the three modes stays, and so do the sentences that
describe them (`MODE_WORDS`, `CONFIRM_OPEN`): in Advocate nobody sees a board its owner did not share,
and leaving Open still stops what Open shows at once. A board shared by itself in Advocate is not part
of what Open shows, so it stays shared until its owner stops it or switches to Lockdown.

**How it works**

1. **A yes counts for the mode it was given in.** Each share remembers it (`made_in`). A yes given in
   Open covers Open only. One given in Advocate, the narrower mode, also covers Open. Every link made
   before this was made in Open, so **no older link starts working again by itself in Advocate**: that
   takes a new yes, which turns the same address back on.
2. **Lockdown stops every link and shared board, and they stay off afterwards until a new yes**
   (`paused_at`). They are stopped before the mode is written. If that fails, Lockdown is written all
   the same, and since every read checks the mode they are closed either way. Leaving Lockdown stops
   them once more first; if that fails, the person stays in Lockdown. Pausing deletes nothing.
3. **What is shared is a copy**, the one a link always had: the words of the cards and the
   conversation, never files, Memory, Library or account details. Later changes stay private until
   Update. Stop empties the copy.
4. **My business is checked on every read**: signed in, an active member of the owner's team, and the
   owner's yes still counting. Anyone else gets exactly what a wrong address gives. The page shows the
   owner's first name, never an email. Members find such boards under "Shared with me" in Share.
5. **The world is complete and refused by the server** unless the deployment sets `BZ_SHARE_WORLD=1`,
   whatever a page sends. Who may see what, reporting a board and taking one down need to be settled
   before it is opened.
6. **A mode that can't be read is a closed one.**

**In the code:** `src/lib/buzzy/boardShareRules.ts` (the table, as one pure function),
`boardShare.ts` and `boardShare.nitro.ts` (`/api/buzzy/board-shares`, `/buzzy/b/<id>`),
`pageShare.ts` (links), `setMode` in `openBoards.ts`, `migrations/0111_buzzy_board_sharing.sql`,
`public/buzzy/board-share.js` and `.css`, and `page-share.js` for the link's own window.

**Checks:** `scripts/test-sweep-board-share-choices.ts` (the table, cell by cell),
`scripts/test-sweep-board-sharing.ts` and `scripts/test-page-share.ts` (on a database),
`scripts/test-sweep-board-share-panel.mjs` (what is asked and sent) and
`scripts/probe-board-share.mjs` (a real browser, at 1280, 390 and 320 wide).
