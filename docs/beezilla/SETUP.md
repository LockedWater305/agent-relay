# Setting up BeeZilla

`/buzzy/setup` is eight steps, shown as arrows that fold into each other: Welcome, Privacy, Control, You
first, For you, Your AI, Mode, Background. A person can go back and forth, leave with Later and pick it up
again. Why it works the way it does: `docs/decisions/setup-in-eight-steps.md`.

## Files

| What | Where |
|---|---|
| The words, the modes, the amounts (plain data) | `src/lib/buzzy/setupSteps.ts` |
| What is saved, and who is sent to setup first | `src/lib/buzzy/setup.ts` |
| The route | `src/lib/buzzy/setup.nitro.ts` |
| The page | `public/buzzy/setup.html`, `setup.js`, `setup.css`; the shape is `fold.css` |
| The table, `buzzy_setup` | `migrations/0110_buzzy_setup.sql`. In the account's export (`setup.csv`) and its deletion |

## API

`GET /api/buzzy/setup` answers `{ ok, facts: { local, ownKey }, steps, modes, levels, building,
answers, at, level, finished, mode: { mode, saved }, openAvailable, openSays?, keysOff? }`. It saves nothing, so a look is not a start.

`PUT /api/buzzy/setup` takes `{ step?, level?, finished?: true, later?: true }`, at least one of them, and
answers like GET. What isn't named stays as it was. Anything else is refused with 400 and a plain sentence;
signed out is 401. `keysOff` is there when this BeeZilla has nothing to lock a key with (`canSeal` in
`userKeys.ts`): its words stand on the Your AI step, and no key is asked for.

The mode is saved with `PUT /api/buzzy/privacy` and an AI key with `PUT /api/buzzy/ai-key`, as everywhere
else. The page never keeps a key: the box is emptied once it is saved.

Until someone new has chosen a mode or finished setup, Advocate looks through none of their work and says
to choose one first (`opportunities` in `openBoards.ts`), also after Later. Who had a conversation before
they started setup is not made to wait.

**Choosing Advocate here is a yes.** Saved on this step, it is also the yes to BeeZilla looking through finished
work (`setMode` in `openBoards.ts`, approval `look_through`). The card says so under "Good to know", with what is
left out, that this can miss something, and that Approvals switches it off. Those words are also what a screen
reader ties to the choice and what is said before a spoken yes, so they belong in `aware`. When what the yes
covers changes, change them with it.

A point that is there, but for a part of it, has that part in `later`, shown under it with "Being built".

`window.BeeZillaSetup` lets another part of the page lead someone through (its contract is at the top of
`setup.js`): it can show a step, suggest a choice without saving it, and save one. Open still needs a yes.

## The setting

`BZ_SETUP_FIRST_VISIT=1` sends someone new who asks for Talk to setup first: signed in, setup neither
finished nor put off, no mode chosen, no conversation yet. A Talk address that asks for something
(`?job=`, `?agent=`) is left alone, and so is the page shell's own fetch. Unset, the default, nobody is
sent anywhere.

## The website and the app on a computer

One code serves both (`BZ_RUNTIME=local` is the app): the steps, the mode in Settings and the shapes are the
same files. What differs is said on the page: in the app there is no one to share with, so Open and a
board's Share say why; Lockdown says that nothing goes up to the cloud account; talking counts toward the
AI use. The first-visit setting works in the app too, which knows its owner without a cookie. The app gets
all of it when its release line takes this code in (`docs/parity/functions.json`, `setup.flow`).

## What isn't there yet

The Checkup page shows the background amount and what it comes to right now
([decision](../decisions/a-checkup-that-stays-here.md)). Nothing spends it. When something does, `test-sweep-setup-steps.ts` has to change with
it, and so do the words that say nothing spends it.

## Tests

- `scripts/test-sweep-setup-steps.ts`: the words and their rules, what may be saved, the first visit, and
  that nothing is looked through before a mode is chosen. No database.
- `scripts/test-sweep-setup-page.ts`: the page's script against a small stand-in page.
- `scripts/test-sweep-setup-route.ts`: the real handlers on PGlite, the export and the deletion.
- `scripts/probe-setup.mjs`: a real browser at 1280, 390 and 320 wide (`SHOTS=<folder>` keeps pictures).

Setup is a page of its own, like sign-in: no website header, agents strip or settings corner over the
steps, and links to it load it for real, so `#mode` and `#background` open that step.
