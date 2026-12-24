# Setting up BeeZilla by talking

On `/buzzy/setup`, "Talk me through it" reads a step out, listens to the answer, says what it
understood, and waits for a yes. The step's own buttons stay where they are and work the whole time.

## What happens to the sound

| | |
|---|---|
| Listening | The page records one piece of speech (16 kHz WAV) and posts it to `POST /api/buzzy/transcribe`, the route the Talk page's recorder uses. That route sends it to the model in `BZ_ASR_MODEL` (Gemini Flash Lite unless changed) through `BZ_CHAT_BASE_URL`, on BeeZilla's key (in Lockdown with an own key: on that key). BeeZilla stores neither the sound nor the words, only how long it took. The AI company has rules of its own |
| The browser's speech recognition | Never used, in any mode: it sends sound to the browser's maker. So Lockdown needs no exception, and a mode that can't be read is no risk |
| Reading aloud | A voice on the device (`speechSynthesis`, only voices with `localService: true`). With none, the words stay on screen and it listens straight away |
| Cost | On the website the route needs a sign-in and has no daily count. In the app on a computer, a call counts toward the account's daily AI use (the inference gateway) |

The notice before the first use says this in plain words, and in Lockdown it adds that talking still
sends the voice out while the buttons don't. In Lockdown with an AI key of their own, the sound goes to
that key's account, or nowhere: with a key that can't do voice, the page says why and never opens the
microphone (`src/lib/buzzy/voiceAccount.ts`, `window.bzVoiceOff()`).

**Why a voice on the device (implementation choice).** No route reads a given text aloud: BeeZilla's
own voice only comes with a chat turn, which would write words of its own, keep a conversation and
cost money. The Talk page never uses the device's voice; this page differs because every word it
says is already on the screen. A route that says one setup sentence through `readAloud`
(`src/lib/buzzy/voiceReadout.ts`) could take its place: only `speak()` in `setup-talk.js` changes.

## The rules it keeps

- **Nothing before "Start talking".** No microphone, no voice, no request.
- **It never hears itself.** The microphone's track is off while a step is read.
- **The microphone is let go** by Stop, Esc, Pause, typing in any text box, hiding the tab, leaving,
  opening another page, the Talk button at the top, and a minute without words (noise doesn't count).
- **A choice is suggested, then saved.** A mode or an amount is saved after a clear yes. "Okay" only
  gets the question again. "Not", "maybe" and leftover words never choose.
- **Open needs a press.** A spoken yes gets a sentence that asks for one; this file never sends
  Open to be saved.
- **A key is never spoken.** The step says so. On every step, words that look like a key (`key-check.js`), one
  spelled out, or what follows "my key is" aren't shown and nothing is done with them; on the AI step no words it
  can't place are shown. No text box is ever read.
- **Explanations are written sentences, never a model's:** the page's own (`GET /api/buzzy/setup`: points first,
  then its title, first lines and last line), or a short answer to an ordinary question, on any step
  (`setupAnswers` in `setupSteps.ts`: what BeeZilla is, how it makes money, whether it sells data, where data is
  kept, a chat subscription, which AI to pick). They say what is so today and have to change when that does.
  "Does Google train on my data?" gets the words in `key-check.js`, which stand nowhere else.
- **A mode has to be picked,** as on the page: "next" on that step says so, and there is no way past it by voice.
- **"Later" isn't guessed.** It could mean this step or all of setup, so it says which button leaves.
- **When something fails** there is one plain sentence, and the buttons go on working.

## Where it lives

| | |
|---|---|
| What a sentence means, no page or network in it | `public/buzzy/setup-match.js` `matchSay` |
| Notice, microphone, reading, what is done | `public/buzzy/setup-talk.js`, `setup-talk.css` |
| The steps, the buttons, the saving | `public/buzzy/setup.js`, through `window.BeeZillaSetup` |

Tests: `node scripts/test-sweep-setup-match.mjs` (over 200 sentences against the real steps),
`node scripts/test-sweep-setup-talk.mjs` (a whole made-up page), and in a browser
`node scripts/probe-setup-talk.mjs`. They use a stand-in for the transcriber, so they don't show how
well real speech is written down. Before it goes live: once through all the steps on a laptop's
speakers, and once on an iPhone.
