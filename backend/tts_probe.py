r"""Render the same Tamil/Hindi line with several ElevenLabs voices/models so you can LISTEN and choose.

    C:\mm\.venv\Scripts\python.exe -m backend.tts_probe                # default shortlist
    C:\mm\.venv\Scripts\python.exe -m backend.tts_probe --lang hi
    C:\mm\.venv\Scripts\python.exe -m backend.tts_probe --voices Sarah=EXAVITQu4vr4xnSDxMaL MyVoice=<voice_id> --models eleven_v3

MP3s are written to sample/tts_probe/. Pick the one that sounds clearest, then set in .env:
    ELEVENLABS_VOICE_ID=<id>      ELEVENLABS_MODEL=<model>
"""
import argparse
import os
import re
import sys
from pathlib import Path

import httpx
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env", encoding="utf-8")

PREMADE = {  # free-tier-safe premade voices
    "Sarah": "EXAVITQu4vr4xnSDxMaL", "Alice": "Xb7hH8MSUJpSbSDYk0k2", "Lily": "pFZP5JQG7iQjIQuC4Bku",
    "Laura": "FGY2WhTYpPnrIDTdsKH5", "George": "JBFqnCBsd6RMkjVDRZzb",
}
LINES = {
    "ta": "காலை நேரம். சாப்பிட்ட பிறகு. பச்சை கலர் அட்டையில் இருக்கிற ஒரு மாத்திரை எடுத்துக்கோங்க.",
    "hi": "सुबह का समय। खाने के बाद। हरे रंग के पत्ते की एक गोली लें।",
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lang", choices=["ta", "hi"], default="ta")
    ap.add_argument("--voices", nargs="*", help="Name=voice_id pairs (default: 5 premade voices)")
    ap.add_argument("--models", nargs="*", default=["eleven_multilingual_v2", "eleven_v3"])
    ap.add_argument("--text", help="custom text instead of the built-in line")
    a = ap.parse_args()
    key = os.getenv("ELEVENLABS_API_KEY", "")
    if not key:
        sys.exit("ELEVENLABS_API_KEY missing in .env")
    voices = dict(v.split("=", 1) for v in a.voices) if a.voices else PREMADE
    out = ROOT / "sample" / "tts_probe"
    out.mkdir(parents=True, exist_ok=True)
    text = a.text or LINES[a.lang]
    for model in a.models:
        for name, vid in voices.items():
            body = {"text": text, "model_id": model, "voice_settings": {"stability": 0.5} if model == "eleven_v3" else {"stability": 0.55, "similarity_boost": 0.75, "style": 0.1, "use_speaker_boost": True}}
            if model in ("eleven_turbo_v2_5", "eleven_flash_v2_5"):
                body["language_code"] = a.lang
            r = httpx.post(f"https://api.elevenlabs.io/v1/text-to-speech/{vid}", params={"output_format": "mp3_44100_128"},
                           headers={"xi-api-key": key}, json=body, timeout=60)
            f = out / f"{a.lang}_{name}_{re.sub('eleven_', '', model)}.mp3"
            if r.status_code == 200:
                f.write_bytes(r.content)
                print(f"OK   {f.name:42s} voice_id={vid} model={model}")
            else:
                print(f"FAIL {name} {model}: HTTP {r.status_code} {r.text[:100]}")


if __name__ == "__main__":
    main()
