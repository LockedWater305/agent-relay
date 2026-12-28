"""Spoken takes from free voices, the way BeeZilla's own voice is asked for them: one phrase for each part.
   takes.py <folder>   writes <folder>/<voice>/in-two-three-four.wav and the others, pcm16 24 kHz mono."""
import subprocess, sys, wave, os, numpy as np
from hear import listen, to16k, ROUND
out = sys.argv[1]
phrases = [w.split("-") for w in ["in-two-three-four", "hold-two-three-four", "out-two-three-four", "in-two-three-four-five", "hold-two-three-four-five", "out-two-three-four-five"]]
def write(path, x, rate):
    n = int(len(x) * 24000 / rate); y = np.interp(np.arange(n) * rate / 24000, np.arange(len(x)), x)
    with wave.open(path, "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
from piper import PiperVoice, SynthesisConfig
# How drawn out: as somebody counts who leads a breath. Ryan is hasty: at 1.15 his "hold" lasted 0.18 s (BeeZilla's own: 0.6).
for name, slow in {"en_US-lessac-medium": 1.15, "en_US-hfc_female-medium": 1.15, "en_US-ryan-medium": 1.9, "en_GB-alba-medium": 1.15}.items():
    subprocess.run([sys.executable, "-m", "piper.download_voices", name], check=True)
    v = PiperVoice.load(name + ".onnx"); os.makedirs(f"{out}/{name}", exist_ok=True)
    def say(w):
        got = list(v.synthesize(w.capitalize() + ".", syn_config=SynthesisConfig(length_scale=slow)))
        return np.concatenate([c.audio_float_array for c in got]), got[0].sample_rate
    # These voices say every word a little differently each time, and now and then so that the ear writes "alt" for "out" or "four" for
    # "hold", with nothing cut at all. So the whole words, a second apart, have to be understood before our cutting is judged by them.
    best = (-1, None, "")
    for turn in range(6):
        made = {tuple(p): [say(w) for w in p] for p in phrases}
        rate = made[tuple(phrases[0])][0][1]; row = np.zeros(int(16.5 * rate), np.float32)
        for i, first in enumerate(["in", "hold", "out", "hold"]):
            for k, (x, _) in enumerate(made[(first, "two", "three", "four")]): at = int((i * 4 + k + 0.25) * rate); x = x[:rate]; row[at:at + len(x)] += x[:len(row) - at]
        hit, heard = listen(to16k(row, rate), ROUND)
        if hit > best[0]: best = (hit, made, heard)
        if hit == len(ROUND): break
    print(f"{name}: whole words a second apart, {best[0]} of {len(ROUND)} understood after {turn + 1} tries: {best[2]}")
    for p, said in best[1].items():
        # Each word its own sentence, with an uneven silence after it: no voice keeps time.
        parts = []
        for i, (x, rate) in enumerate(said): parts += [x, np.zeros(int(rate * [0.30, 0.42, 0.22, 0.36, 0.28][i % 5]))]
        write(f"{out}/{name}/{'-'.join(p)}.wav", np.concatenate(parts), rate)
    print(name, "done")
