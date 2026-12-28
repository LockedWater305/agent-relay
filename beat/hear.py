"""An independent ear: writes down a recording and says whether the counts are all there, in order.
   hear.py <recording.wav> <rounds> [<folder with the takes it was made from>]
   The takes are heard as well, one after the other: a word nobody could make out before it was cut is not the cutter's fault."""
import difflib, json, os, re, sys, wave
import numpy as np
from faster_whisper import WhisperModel
m = WhisperModel("small.en", device="cpu", compute_type="int8")
SAY = {"2": "two", "to": "two", "too": "two", "3": "three", "4": "four", "for": "four", "5": "five", "inn": "in", "and": "in", "old": "hold", "holds": "hold", "whole": "hold", "pout": "out"}
PART = lambda first: [first, "two", "three", "four"]
ROUND = PART("in") + PART("hold") + PART("out") + PART("hold")
def read(path):
    with wave.open(path) as w: rate, x = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
    return to16k(x, rate)
def to16k(x, rate): return np.interp(np.arange(int(len(x) * 16000 / rate)) * rate / 16000, np.arange(len(x)), x).astype(np.float32)
PROMPT = "In, two, three, four. Hold, two, three, four. Out, two, three, four. Hold, two, three, four."
def words(x, prompt):
    segs, _ = m.transcribe(x, word_timestamps=True, beam_size=5, condition_on_previous_text=False, vad_filter=False, initial_prompt=prompt)
    return [SAY.get(t, t) for s in segs for t in (re.sub(r"[^a-z0-9]", "", w.word.lower()) for w in s.words) if t]
# The better of two listenings: told what to expect this ear sometimes skips the first phrase and makes one up at the end.
def listen(x, want):
    return max(((sum(b.size for b in difflib.SequenceMatcher(None, want, h, autojunk=False).get_matching_blocks()), " ".join(h)) for h in (words(x, PROMPT), words(x, None))), key=lambda t: t[0])
# One round at a time: given a minute of the same words over and over, this ear skips a phrase now and then by itself.
def score(name, parts, want):
    best = [listen(x, want) for x in parts]; hit = sum(b[0] for b in best)
    print(f"heard ({name}):", " / ".join(b[1] for b in best)[:1200])
    print(f"HEARD {name}: {hit} of {len(want) * len(parts)} counts in order")
    return hit / (len(want) * len(parts))
if __name__ == "__main__":
    rounds = int(sys.argv[2]) if len(sys.argv) > 2 else 4
    raw = 1.0
    if len(sys.argv) > 3:
        one = [np.concatenate([read(os.path.join(sys.argv[3], f"{w}-two-three-four.wav")), np.zeros(8000, np.float32)]) for w in ("in", "hold", "out", "hold")]
        raw = score("takes as spoken", [np.concatenate(one)], ROUND)
    whole, first = read(sys.argv[1]), json.load(open(os.path.splitext(sys.argv[1])[0] + ".json"))["counts"][0]["at"] - 0.5
    cut = score("on the beat", [whole[int((first + 16 * r) * 16000):int((first + 16 * (r + 1)) * 16000)] for r in range(rounds)], ROUND)
    sys.exit(0 if cut >= min(0.95, raw - 0.03) else 1)
