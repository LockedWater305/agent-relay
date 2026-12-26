"""Spoken takes from free voices, the way BeeZilla's own voice is asked for them: one phrase for each part.
   takes.py <folder>   writes <folder>/<voice>/in-two-three-four.wav and the others, pcm16 24 kHz mono."""
import subprocess, sys, wave, os, numpy as np
out = sys.argv[1]
phrases = [w.split("-") for w in ["in-two-three-four", "hold-two-three-four", "out-two-three-four", "in-two-three-four-five", "hold-two-three-four-five", "out-two-three-four-five"]]
def write(path, x, rate):
    n = int(len(x) * 24000 / rate); y = np.interp(np.arange(n) * rate / 24000, np.arange(len(x)), x)
    with wave.open(path, "wb") as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes((np.clip(y, -1, 1) * 32767).astype("<i2").tobytes())
from piper import PiperVoice, SynthesisConfig
for name in ["en_US-lessac-medium", "en_US-hfc_female-medium", "en_US-ryan-medium", "en_GB-alba-medium"]:
    subprocess.run([sys.executable, "-m", "piper.download_voices", name], check=True)
    v = PiperVoice.load(name + ".onnx"); os.makedirs(f"{out}/{name}", exist_ok=True)
    for words in phrases:
        # Each word its own sentence, with an uneven silence after it: no voice keeps time.
        parts, rate = [], 22050
        for i, w in enumerate(words):
            for c in v.synthesize(w.capitalize() + ".", syn_config=SynthesisConfig(length_scale=1.15)):
                rate = c.sample_rate; parts.append(c.audio_float_array)
            parts.append(np.zeros(int(rate * [0.30, 0.42, 0.22, 0.36, 0.28][i % 5])))
        write(f"{out}/{name}/{'-'.join(words)}.wav", np.concatenate(parts), rate)
    print(name, "done")
