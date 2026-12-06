"""Voice QA: transcribe every clip with Whisper and diff it against the script (catches mispronunciations).

    <venv>/python video/vo/qa.py
"""
import difflib
import json
import pathlib
import re

import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel

HERE = pathlib.Path(__file__).resolve().parent
script = json.loads((HERE / "script.json").read_text(encoding="utf-8"))
model = WhisperModel("small.en", device="cpu", compute_type="int8")
norm = lambda s: re.sub(r"[^a-z0-9 ]+", " ", s.lower()).split()

worst = []
for line in script["lines"]:
    wav = HERE / "out" / f"{line['key']}.wav"
    if not wav.exists():
        continue
    a, sr = sf.read(str(wav), dtype="float32")
    a16 = np.interp(np.arange(0, len(a), sr / 16000), np.arange(len(a)), a).astype(np.float32)
    segs, _ = model.transcribe(a16, beam_size=5, language="en")
    heard = " ".join(s.text.strip() for s in segs)
    ref = norm(line.get("say", line["text"]).replace("-", " "))
    got = norm(heard.replace("-", " "))
    ratio = difflib.SequenceMatcher(None, ref, got).ratio()
    worst.append((ratio, line["key"]))
    flag = "  " if ratio > 0.9 else "!!"
    print(f"{flag} {line['key']:6s} {ratio:.2f}  heard: {heard}")
print("lowest:", sorted(worst)[:4])
