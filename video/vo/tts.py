"""Voice the demo with Kokoro (open-weight neural TTS, Apache-2.0), fully offline after the first model download.

    <venv>/python video/vo/tts.py [--voice af_heart] [--only key1,key2]

Writes video/vo/out/<key>.wav (24 kHz mono, silence-trimmed) and video/vo/out/durations.json (ms per key).
"""
import argparse
import json
import pathlib
import re

import numpy as np
import soundfile as sf
from kokoro import KPipeline

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / "out"
SR = 24000


def trim(a: np.ndarray, thresh: float = 0.004, pad_ms: int = 40) -> np.ndarray:
    idx = np.where(np.abs(a) > thresh)[0]
    if idx.size == 0:
        return a
    pad = int(SR * pad_ms / 1000)
    return a[max(0, idx[0] - pad): min(a.size, idx[-1] + pad)]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice")
    ap.add_argument("--speed", type=float)
    ap.add_argument("--only")
    args = ap.parse_args()
    script = json.loads((HERE / "script.json").read_text(encoding="utf-8"))
    voice = args.voice or script["voice"]
    speed = args.speed or script.get("speed", 1.0)
    only = set(args.only.split(",")) if args.only else None
    OUT.mkdir(exist_ok=True)
    dur_path = OUT / "durations.json"
    durations = json.loads(dur_path.read_text()) if dur_path.exists() else {}

    pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")
    for line in script["lines"]:
        key = line["key"]
        if only and key not in only:
            continue
        text = line.get("say", line["text"])
        parts = []
        # "..." marks a deliberate dramatic pause (Kokoro alone barely pauses on it)
        segs = [s for s in re.split(r"\s*\.\.\.\s*", text) if s.strip()]
        for k, seg in enumerate(segs):
            if k:
                parts.append(np.zeros(int(SR * 0.45), dtype=np.float32))
            for _, _, audio in pipe(seg, voice=voice, speed=speed, split_pattern=r"\n+"):
                a = audio.numpy() if hasattr(audio, "numpy") else np.asarray(audio)
                parts.append(trim(a.astype(np.float32), pad_ms=60))
                parts.append(np.zeros(int(SR * 0.18), dtype=np.float32))  # breath between sentence chunks
        a = trim(np.concatenate(parts))
        sf.write(OUT / f"{key}.wav", a, SR, subtype="PCM_16")
        durations[key] = round(a.size / SR * 1000)
        print(f"{key:6s} {durations[key] / 1000:5.1f}s  {text[:70]}")
    dur_path.write_text(json.dumps(durations, indent=1))
    print(f"total voice: {sum(durations.values()) / 1000:.1f}s")


if __name__ == "__main__":
    main()
