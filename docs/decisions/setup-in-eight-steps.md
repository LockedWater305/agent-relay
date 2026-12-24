# Setup is eight steps, and the page says what isn't there yet

**Date:** 2026-12-24 · **Status:** implementation choice

This records technical choices made while building `/buzzy/setup`. It sets no prices and quotes no one.

**Choices:**

1. **One set of words.** Every sentence about a step, a mode or an amount is in
   `src/lib/buzzy/setupSteps.ts`. The page and anything that reads it aloud get them from there. A test
   refuses a promise ("always", "will save") and an unmarked plan: what isn't there yet is shown with
   the words "Being built".
2. **The mode has one writer.** Setup chooses a mode through `setMode()`, like Settings, and its own
   table does not hold a mode. Open asks its question there too.
3. **Nothing is preselected.** Advocate is marked Recommended and is not ticked. No amount of background
   help is recommended. The mode has to be picked:
   nothing after it opens, and setup doesn't finish, before the person chose one. **Later** leaves at any
   step and changes nothing. The amount may be left unchosen.
4. **The arrow keys move, Space chooses.** Choosing saves at once, so passing over a choice on the way to
   another must not save it.
5. **The amount is kept, not spent.** No code outside setup reads it, and a test holds that until the work
   it pays for exists.
6. **Nothing is looked through while setup waits.** Someone who has started setup and hasn't chosen a mode
   gets no Advocate opportunities, and their boards and conversations aren't read for it. People who
   never opened setup are not affected.
7. **The first visit is behind a setting.** Without `BZ_SETUP_FIRST_VISIT=1`, nobody is sent to setup.
   With it, an error or a slow answer means Talk.
8. **A save that fails is said.** The page never shows a choice as saved before the account has it. Start
   and Later go on at the second press even if the first could not save, so nobody is stuck.

**In the code:** `docs/beezilla/SETUP.md`.
