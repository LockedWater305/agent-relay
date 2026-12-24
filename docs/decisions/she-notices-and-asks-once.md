# BeeZilla notices in your own work, and asks

**Date:** 2026-12-24 · **Status:** implementation choice, for the owner to confirm or change · Builds on
[trading in the Hive is practice first](trading-in-the-hive-is-practice-first.md),
[the Hive's screens](the-hives-screens.md) and [the modes do what they say](the-modes-do-what-they-say.md).

**Before:** the Hive did only what somebody typed into one of its forms. Nothing led there from a person's
own work.

**What holds:**

1. **The yes comes first, once.** Nothing is looked through before it. Picking Advocate on setup's own page
   is that yes. Everybody else on Advocate is asked once in the question bar, when they have at least three
   conversations. Not today asks again another day; a no is final. The answer is the approval "Look through
   your work" (`look_through`), a plain Yes or No on the Approvals page. "Opportunities for you" stays as it
   was, with or without it.
2. **Sorted first.** Only conversations the private sorting lets through are counted, the same ones as for
   "Opportunities for you". The sorting misses things, and the question says so.
3. **Fixed rules, no AI, no web, on BeeZilla's server.** Two sorts of idea:
   - *You make these:* three or more finished files of one of the Hive's twelve kinds of work, from two or
     more conversations. The person's own saved flows and recipes of that kind count along.
   - *Others may do this faster or for less:* one kind asked for in three or more conversations.
   With fewer than three finished files in all, nothing is said.
4. **No profile.** The counts last as long as the thought. Kept are: the one idea that waits (kind of work,
   sort, when; for a draft also its steps, and under a standing yes what the web said), and which kinds were
   answered about. An idea goes after an answer, in Lockdown, after a no
   in Approvals, and after 30 days. A no is final for that kind of work; a yes is forgotten after 30 days.
5. **One at a time, three a day at most,** and only after something new was said. The Hive's own questions
   come first. The bar comes when BeeZilla opens and right after an answer, never during one.
6. **A yes to an offer sends nothing.** It opens the Hive's form, filled in with a usual price, and shows the
   exact words others would see. It goes out on the Hive's own yes (`hive_offer`).
7. **A yes to a look is the Hive's yes for one look** (`hive_look`), so it isn't asked twice. What came back
   is told in the same bar. With a standing yes to looking, BeeZilla looks and tells; with a never, she
   doesn't bring it up.
8. **Others never hear why.** What goes out is still put together from the catalogue only. That somebody
   asks for something often is said to that person and to nobody else.
9. **What an offer is made with.** The person can pick one of their own flows or recipes, see its steps and
   keep it with the offer. The offer holds a pointer, not a copy. It isn't in anything others get. Ones a
   rule finds private aren't in the list.
10. **Lockdown:** never asked, nothing looked through, the waiting idea deleted. In Open none of this runs.
11. **The web, on her own idea, waits for a yes.** For a kind of work asked for in three or more
    conversations, after the Hive's own ideas: "Search the web for faster ways to make infographics?" The
    words that go out are fixed for each kind and shown in the question. A yes there is for one search;
    "Search the web" (`web_search`) in Approvals can say yes to all of them, or never. Once a day at most,
    and a search that fails counts. A search somebody asks for in the chat is their own ask and doesn't
    wait for this, which the approval says. Without a search service nobody is asked.
12. **What the web says is a stranger's text.** Three titles with their https addresses, cut short, cleaned
    of hidden letters and of anything that gives orders, shown as plain text and never given to an AI. After
    a press it is shown and not kept. Under a standing yes it waits until it is heard, for a day at most, and
    goes with a never or Lockdown.
13. **A recipe from finished work.** When three or more answers finished one kind of work, BeeZilla puts
    together its usual steps from which tools ran in those answers: what at least half of them used, in the
    usual order, under ten fixed names. No title, prompt, file name or client is read for it. "Keep" makes
    it one of the person's own recipes. The offer's form lists the draft too, shows its steps and never picks
    it by itself; picking it keeps it. When making the piece is the only step on record, there is no draft.
14. **Passed over.** When a made-up buyer picks somebody else's offer, the person hears it in the Hive's
    list, once a day at most for each kind. It says that the other asked for less or is rated higher only when
    that is so by what both offers showed, and it has no numbers in it.

**What this isn't yet**

- A draft holds the kinds of steps, not how somebody does them: the log of an answer has no more than that
  without reading their words. Steps from earlier answers in the same conversation aren't in it.
- Not counted: uploads, files made from a card on the board or in the studios, 3D models and videos (they
  finish after the turn). Boards are used for the sorting, not counted as pieces.
- The addresses a web search brings back are text in the bar, not links to press.
- Old ideas, and what the web said, are cleared when somebody's BeeZilla looks; there is no timer. What is
  over isn't shown in the meantime.

**In the code:** `src/lib/buzzy/notice.ts` (every number is at its top), `hive/madeWith.ts`, `myWork()` in
`openBoards.ts`, `hive/route.ts` (question, preview, flows), `webLook.ts` (the search), `hive/move.ts`
(passed over), migrations 0113 and 0116; `ask-bar.js`, `hive-offers.js`
and `approvals.html` in `public/buzzy`.

**Checks:** `scripts/test-sweep-notice.ts`, `test-sweep-notice-more.ts`, `test-sweep-hive-passed-over.ts` and `scripts/probe-hive-screens.mjs notice`.
