# The mode is a main setting, with its sign beside the gear

**Date:** 2026-12-24 · **Status:** decided (implementation choice)

**Why:** Lockdown, Advocate and Open hold for everything a person does in BeeZilla: every message, every
maker, every board, the Hive. On the Talk bar the choice looked like an option for the next message, and on
the Idea Board it took room between the board's own tools. A choice this wide belongs where a person looks
for choices that hold everywhere, and the answer has to stay in view wherever they are.

**Decision:**

1. **One place.** The mode is the first section of Settings, on every page: Lockdown, Advocate, Open, in
   that order, as three controls that fold into each other, each in its own colour. Under them stands the
   sentence of the mode that is on. Choosing Open asks its question right there.
2. **One sign.** A button beside the gear shows the mode's icon and word in its colour, on every page that
   has the gear. Pressing it opens Settings at the mode. On a phone it is the icon alone, on top of the
   gear, in the column the pages already keep clear; its word is in its label.
3. **Nothing on the Talk bar or the Idea Board.** The paper clip stays where it was.
4. **Nobody's mode changes.** How a mode is stored, saved and defaulted is as it was.

**What this changes in** [The modes do what they say](the-modes-do-what-they-say.md): only the place. "The
slider" there is now the row in Settings; the small pill that kept the mode in view is replaced by the sign.
The words, what each mode does, the default, and the yes that Open needs are unchanged. Lockdown that did
not reach the account still says so, now under the row, and BeeZilla goes on trying, on the next pages too.

**Two small things that got more honest on the way:** the page no longer says "saved in this browser only"
when two quick choices failed and the account is still on Open (it says the boards are still shared), and a
choice made while the page was still loading is not overwritten by the account's older answer.

**In the code:** `public/buzzy/privacy.js` (the words, the saving, `window.BeeZillaMode`; loaded once per
document by `nav.js`, or by Talk itself), `public/buzzy/mode-setting.js` and `mode-setting.css` (the setting,
the sign, and `--bz-dock-w` / `--bz-dock-h`, which everything that keeps clear of the corner reads), `nav.js`
(`window.BeeZillaSettings`, the "bz:settings" and "bz:settings-esc" events), `pilot.js` ("switch to
Lockdown"). Guarded by `scripts/test-sweep-mode-setting.mjs`, `scripts/test-privacy-words.mjs`,
`scripts/test-mode-colors.mjs`, and the real-browser `scripts/probe-mode-in-settings.mjs`.
