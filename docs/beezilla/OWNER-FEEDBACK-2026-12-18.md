# BeeZilla — recent product feedback and handoff (18 Dec 2026)

Documentation only. This consolidates product expectations and the latest reviewed fixes; it does not authorize a new release. Use the LockedWater305 fork for contributions; do not publish, deploy, upload a release or change upstream directly. The video-book work was closed by the release reviewer. Desktop follow-up is separate. Keep the existing screen rules and product principles.

## P0: desktop and online should feel like one product

- Bring the local Windows desktop app to the same feature and interface level as online. Make sign-in usable without requiring access to a developer board or sending a user to an unhelpful login link. Test through an authorized test account; never need anyone's real password.
- Match the site's visual system rather than introducing rounded controls or a different interface. Settings should clearly communicate whether a change is being edited, saved or applied. One logical destination per function; multiple entry points should converge on the same screen.
- In orchestration/new-conversation areas, advocate and related module controls should not cover the text input. Use a smaller separate row beneath the input, with an option to fold it away.
- Voice/cloud recognition should correctly recognize the BeeZilla product name and site; a request for the full reply should not be shortened into a brief summary.
- Verify the packaged app, not just a development server or string/markup tests: Talk song reply exactly one playable audio player, code example fully intact, Talk/Library/Sketch/Planner/Settings open without errors. Use screenshots or a real recording and report the Windows version.
- Evidence: `slack/AR-1216-03` at `2f472f945846d766d6d65c188e7114f31c6b1631`, combines typed-brief and audio-player cleanup. Prior Windows CI reported 66 markup, 7 packaged and 7 native checks passing. Full signed-in visual proof remains unverified here. Do not treat that branch as public shipping or a successful sign-in.

## P0 regression requirements for video books (already reviewed, don't reopen gratuitously)

The current handoff base is `beezilla/video-book-fixes` at `1ad01ebf852937ffac73f14ef9ed218c378f4fde`, incorporating tested fixes into upstream review #814. Reviewer confirmed real local Ruth 1 and Jonah 1 exact-text runs, correct speakers and passing tests. Preserve that behavior.

- Fixed text: size from source word count (roughly 150 words/minute). Preserve every source word and its punctuation. Do not change a text to fit model plans. Do not cut a scene inside an open quote; a continuation retains its source speaker, including a split speech tag and a trailing clause. Spoken tags belong to the narrator.
- Attribute speech from the *subject* of the reporting verb before or after a quotation. Explicit source speaker wins over a model suggestion or scene cast filtering. Resolve source pronouns from the previous speaker where possible, otherwise use the contextual model hint. Divine titles or the divine person's word can speak when the source assigns speech to them; an angel/man/Son distinguished from the divine title is not automatically God. Never put the divine voice in a crowd or read a human's prayer in the divine voice. For a genuine shared reply, use only supported real cast members/group or a neutral crowd, never guess dead/absent roles. Test unfamiliar texts too, not fixed book-specific keywords.
- Audiobook: skip costly deep research for word-for-word texts except bounded pronunciation needs. For exact-text video books, deep research capped at a tenth of what remains; idea books retain ordinary research. No pictures, sheets/storyboard, watching language, or movie cost estimate for an audiobook. Use plain short sentences in Talk (no literal markdown or repetitive acceptance lines).
- Budget counts reserve each paid call before issuing it; refund when the provider clearly didn't charge (e.g. HTTP 500 or no response), retain charge when the provider answered but its response could not be used. Planning estimates and actual ledger use the same per-call unit. Failed active book control words and money must reach the book; a separate deliverable goes to its own maker. Consecutive visual shots should not repeat the same subject.
- Maintain genuine end-to-end regression cases: Ruth, Jonah, Acts 4, Genesis 1/16, Exodus 3 and Ezekiel; full test-video-book and test:ci, typecheck, budget/refit, turn routing and image continuation. Report passed/failed/skipped counts; do not describe isolated tests as the full suite. If a provider/network/Windows prerequisite is unavailable, state precisely what remains unverified.

## General audio and production guidance

Prefer real auditioned audio assets with explicit rights and origin/credit. Game-effect production must not fall back to improvised synthesized code sounds; recorded BeeZilla effects or properly licensed references should be listened to in context. Avoid duplicate players and UI claims that do not match actual generation or delivery. Keep consent and account boundaries intact.

See [screen rules](../BEEZILLA-SCREEN-RULES.md), [video book overview](VIDEO-BOOK.md), and [desktop parity](../parity/PARITY.md). This note is a developer handoff; the open desktop checks are priorities, not a claim they have been shipped.
