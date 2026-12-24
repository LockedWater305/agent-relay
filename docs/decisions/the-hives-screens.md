# The Hive's screens: offers, trades, approvals and one question at a time

**Date:** 2026-12-23 · **Status:** decided (implementation choice) · Builds on
[the Hive window is back](the-hive-window-is-back.md) and [the modes do what they say](the-modes-do-what-they-say.md).

**Before:** the Hive window only listed what one person's agents asked each other. There was no place to see
what other people's BeeZillas need or offer, or to say yes or no to it.

**Decisions:**

1. **The window has three views, folded into each other:** Offers, Trades and Agents. "Agents" is
   the list that was there, unchanged.
2. **Free and paid offers sit side by side,** with the price, what it does, and how a paid price is split.
   BeeZilla marks one and says why in a sentence. The screen never orders them by her share.
3. **Other people are a number,** a new one each time. The screen says that other people can't see who you
   are. It never says "anonymous", because the server knows which account a trade belongs to.
4. **Every offer has the same three answers:** yes, no, and approve this kind from now on. The last one says
   what it means before it counts, and buying with honey needs a monthly limit first.
5. **Approvals has a page of its own** (`/buzzy/approvals`, from the gear). Every kind of thing BeeZilla may
   do is listed with its risk, 1 the safest and 10 the riskiest, and can be taken back there. A risk that
   can't be read counts as 10. Which end is safe is one constant (`SAFEST_IS_ONE` in `hive-data.js`).
6. **BeeZilla asks one thing at a time, in a bar at the top** that moves the page down and covers nothing.
   OK only shows more; Yes is the yes. When she only wants to talk about something, OK opens the chat with
   her, from any page: her words stand there as the newest thing, with the box ready. No AI is asked before the
   person answers; her words then go along with that answer and are kept in the conversation as hers
   (`raise` in `talk.html`, `raised` in `server.ts`). X or Esc puts it away as "1 question" beside her, and that isn't an
   answer. The other look, a bubble beside her in the strip, is one constant away (`WHERE` in `ask-bar.js`).
   It comes on arrival and right after an answer, and never while BeeZilla is answering. What she noticed in
   the person's own work comes the same way ([she notices, and asks](she-notices-and-asks-once.md)).
7. **In Lockdown** the views, the bar and its buttons are gone, and the page asks the server nothing about
   the Hive. The approvals are listed as paused, and the answers are kept. The two that only look through the
   account itself go on ([decision](a-checkup-that-stays-here.md)).
8. **Honey here is made up,** and the window says so. No made-up people or offers are in these files: what is
   shown comes from the server, and without it the window says that trading isn't switched on.

**In the code:** `hive.js` (the window's views), `hive-offers.js`, `hive-trades.js`, `hive.css`, `ask-bar.js`,
`ask-bar.css` and `approvals.html` in `public/buzzy`; `hive-data.js` is the only one that talks to the server.

**Checks:** `scripts/test-sweep-hive-screens.mjs` (Lockdown asks nothing, prices and risks fail safe) and
`scripts/probe-hive-screens.mjs` (every screen in a browser at 1280, 390 and 320 wide, by keyboard too).
