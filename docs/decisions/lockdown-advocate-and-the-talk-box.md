# Lockdown stays out of the Hive; Advocate asks before it offers your skills; BeeZilla speaks first

**Date:** 2026-12-23 · **Status:** the rules are decided, nothing here is built yet · Adds to
[The modes do what they say](the-modes-do-what-they-say.md); everything there stands until this is built.

**Owner's words:** "When you use lockdown mode, literally nothing goes to the hive. That's the end of
story. You don't interact with it, it doesn't interact with you." · On selling to another install: "It
isn't the hive. It happens in the hive." · "Rather than you coming to a blank screen, Beezilla is
constantly engaging you with what you need." In full: [the prompts](../beezilla/prompts/2026-12-23-lockdown-advocate-and-the-hive.md).

This is a short summary. **Rules:**

1. **Lockdown: nothing goes to the Hive and nothing comes from it.** No asking between agents, no
   studying, no offers out or in. Today's code differs: `ask_bzilla` and `ask_agent` stay on in Lockdown
   (`egress: false` in `toolRegistry.ts`). Messages still reach the AI provider that answers.
2. **Advocate: BeeZilla looks for something the person is good at** that could be packaged as an
   orchestration and sold to another install for honey. It asks the person first. Nothing is offered
   without a yes. Today Advocate only matches the person's work with boards shared in Open.
3. **It asks at a good moment.** The person's request is answered first; then one waiting question, in
   one short line. After a no, that question is dropped.
4. **Anonymous by default.** The owner's starting point is a random number for one session, and "if
   there's a better way to keep people anonymous, we should do that". Recommended: a new random number
   for **every offer**, not every session, so two offers can't be tied to one person. A number alone is
   not enough: offers use fixed fields with no free writing, and track records show as ranges.
5. **The talk box.** The BeeZilla at the top left, just under the Hive, has a talk box over the page,
   big enough for its question. Hovering makes it poof away in little clouds; the question is kept, and
   pressing BeeZilla's face brings it back and answers it. On a phone: tap to answer, X to put it away.
   On a keyboard: Tab reaches it, Esc puts it away. With reduced motion it fades, without clouds.

**Open, waiting on the owner** (no code may be written from these):

| Question | Recommended |
|---|---|
| May agents ask each other directly, or only through BeeZilla? | none yet; the code allows both |
| Does Advocate ask once before it starts studying someone's work? | Yes: everyone starts on Advocate |
| May an offer say what the person is bad at? | No: say only what they are looking for |
| Does BeeZilla's server see what is traded? | Yes at first, and say so plainly |
| How often may BeeZilla speak first? | One question at a time, three new ideas a day at most |
| When do sales and prices open? | After the separate yes in [CR-50](CR-50-ORCHESTRATION-STORE.md) |
