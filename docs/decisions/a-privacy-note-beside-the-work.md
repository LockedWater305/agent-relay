# A privacy note beside the work

**Date:** 2026-12-24 · **Status:** implementation choice

**Why:** some ways of setting BeeZilla up send what a person writes somewhere they may not have thought
of. They should hear that once, in plain words, with a way to change it, and then get on with their work.

**Decision:** where BeeZilla sees a privacy risk, it leaves a note.

1. **Where.** A small square-cornered card titled "Privacy considerations", outside
   [the bounding box](the-bounding-box.md), low on the left. A red line that carries the word "Privacy"
   joins it to the Chat card. Red alone already means that something failed, so the word is always with it.
   It comes in on the same side as the yellow line from "How it works", because that is the only strip a
   phone keeps free beside the chat, and because BeeZilla's own steps are drawn on the other side.
2. **When.** After the first finished answer it applies to, once per kind of risk. Not during an answer,
   and not while the board is folded away.
3. **What it says.** What the risk is, and how to be more private. It informs and refuses nothing.
4. **What it never does.** It covers nothing (it steps aside for cards, its line runs under them), moves
   neither the view nor the focus, and never repeats what somebody said. A kind is a way of being set up,
   never a subject; the code that chooses it reads the saved address of the AI and nothing else.
5. **It isn't part of the board.** It is no card, so it is not saved, shared, exported or told to an AI. The
   account keeps which kinds were shown and when; that is in the account's export and its deletion.
6. **Its way out and back.** Its X, or Esc. Settings has the same words under "Privacy considerations".
7. **What we may promise.** "Where we see a privacy risk, we leave a note." Never that one always comes.

**The first kinds**

| Kind | When | What it says |
|---|---|---|
| `google-key` | A key for Google's Gemini API answers | What Google's terms say about keys with and without billing, with their date |
| `other-ai` | Any other AI company answers on the person's own key | What they write goes to that company, under its terms |

An AI on the person's own computer or network has no note of these kinds.

**Google's terms** are told as what the terms say, with their date, in one constant (`GOOGLE` in
`key-check.js`). **Read the terms page again before each release** and change the line with it. As read on
December 23, 2026, the terms make one exception: in the European Economic Area, Switzerland and the United
Kingdom the rules for paid use also hold without billing. The line says so.

**The quiet line.** Both places where a key is typed (the key box on Talk, and setup's Your AI step) show
that line as soon as the address or the key's shape is Google's, before anything is saved.

**A key typed into the chat** is held before it goes anywhere, because it would reach the AI and stay in
the conversation. Talk keeps the words in the box, says that an AI key has its own box, and offers "Open the
key box" and "Send anyway". It looks at the words in the page only (`looksLikeKey`), and can miss a key.
Chats on a card of the board and Live voice aren't looked at.

**In the code:** `holdsKey` in `talk.html`, `src/lib/buzzy/privacyNotes.ts` (which kind, once), `migrations/0112_buzzy_privacy_notes.sql`,
`public/buzzy/privacy-note.js` and `.css`, `public/buzzy/key-check.js`, `board.beside` in `whiteboard.js` (the
layer and the numbers it lends). Guarded by `scripts/test-sweep-privacy-note.ts` and the real-browser
`scripts/probe-privacy-note.mjs`.
