"""MarundhuMitra FastAPI backend.

Run (from project root):
    C:\\mm\\.venv\\Scripts\\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000

All API keys are read from ../.env and never leave the server.
"""
from __future__ import annotations

import base64
import difflib
import hashlib
import io
import json
import logging
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
from pydantic import BaseModel

from . import strip_generator as sg

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env", encoding="utf-8")

log = logging.getLogger("marundhumitra")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

SAMPLE_DIR = ROOT / "sample"
STRIP_DIR = SAMPLE_DIR / "strips"
CACHE_DIR = ROOT / "backend" / ".cache"
GEN_STRIPS = CACHE_DIR / "strips"
TTS_DIR = CACHE_DIR / "tts"
for _d in (STRIP_DIR, GEN_STRIPS, TTS_DIR):
    _d.mkdir(parents=True, exist_ok=True)

GEMINI_KEY = os.getenv("GEMINI_API_KEY", "")
ADAPTION_KEY = os.getenv("ADAPTION_API_KEY", "")
ELEVEN_KEY = os.getenv("ELEVENLABS_API_KEY", "")
ELEVEN_VOICE = os.getenv("ELEVENLABS_VOICE_ID", "EXAVITQu4vr4xnSDxMaL").strip()   # default "Sarah" (premade, free-tier safe); switch freely via .env
ELEVEN_MODEL = os.getenv("ELEVENLABS_MODEL", "eleven_multilingual_v2").strip()   # also: eleven_v3, eleven_turbo_v2_5, eleven_flash_v2_5
GEMINI_MODELS = [m.strip() for m in os.getenv("GEMINI_MODELS", "gemini-3.5-flash,gemini-3.6-flash,gemini-3.5-flash-lite").split(",") if m.strip()]
# strip verification is latency-sensitive: try the lite model first
GEMINI_VERIFY_MODELS = [m.strip() for m in os.getenv("GEMINI_VERIFY_MODELS", "gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.6-flash").split(",") if m.strip()]
ADAPTION_MODEL = os.getenv("ADAPTION_MODEL", "gemma-4-31b-it")

# --------------------------------------------------------------------------- clients (lazy)
_gemini = None
_adaption = None


def gemini_client():
    global _gemini
    if _gemini is None:
        from google import genai
        from google.genai import types
        _gemini = genai.Client(api_key=GEMINI_KEY, http_options=types.HttpOptions(timeout=60_000))
    return _gemini


def adaption_client():
    global _adaption
    if _adaption is None:
        from adaption import Adaption
        _adaption = Adaption(api_key=ADAPTION_KEY)
    return _adaption


app = FastAPI(title="MarundhuMitra API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:4173", "http://localhost:4173"]
    # deployed frontend(s), comma-separated, e.g. ALLOWED_ORIGINS=https://unscripted-nu.vercel.app
    + ["https://unscripted-nu.vercel.app"]
    + [o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$",
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/sample", StaticFiles(directory=str(SAMPLE_DIR)), name="sample")
app.mount("/strips", StaticFiles(directory=str(GEN_STRIPS)), name="strips")


@app.on_event("startup")
def _startup():
    try:
        sync_sample_strips()
    except Exception as e:  # never block startup on cosmetics
        log.warning("sample strip sync failed: %s", e)


# --------------------------------------------------------------------------- image helpers
def prep_image(raw: bytes, max_side: int = 1600) -> bytes:
    try:
        im = Image.open(io.BytesIO(raw))
        im = ImageOps.exif_transpose(im).convert("RGB")
    except Exception as e:
        raise HTTPException(400, f"Could not read image: {e}")
    if max(im.size) > max_side:
        im.thumbnail((max_side, max_side), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=88)
    return buf.getvalue()


def thumb_data_url(raw: bytes, side: int = 220) -> str:
    im = Image.open(io.BytesIO(raw))
    im = ImageOps.exif_transpose(im).convert("RGB")
    im.thumbnail((side, side), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=72)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


# --------------------------------------------------------------------------- Gemini
class RxMed(BaseModel):
    medicine_name: str
    form: Literal["tablet", "capsule", "syrup", "injection", "other"]
    strength: str
    raw_shorthand: str
    timing_slots: list[Literal["morning", "afternoon", "night", "as_needed"]]
    food_rule: Literal["before_food", "after_food", "with_food", "any"]
    duration: str
    confidence: float
    unclear_fields: list[str]


class RxRead(BaseModel):
    patient_name: str
    rx_date: str
    medicines: list[RxMed]
    strip_medicine_name: str
    legibility_note: str


EXTRACT_PROMPT = """You are a careful clinical-transcription assistant for Indian pharmacies.
Read the prescription image (often handwritten, English with Tamil/Hindi context, clinic-specific abbreviations).
Extract EVERY medicine line.

Rules:
- Expand prefixes in the name field only as written: T./Tab. = tablet, C./Cap. = capsule, Syp. = syrup, Inj. = injection.
- medicine_name = brand or generic as best you can read it, WITHOUT the Tab./Cap. prefix and WITHOUT the strength.
- NEVER guess a strength or timing you cannot read. Use an empty string for strength and add "strength" to unclear_fields.
- raw_shorthand = the dosing notation exactly as written (e.g. "1-0-1", "BD", "TDS", "0-1-0", "HS", "SOS").
  If the page has Morning/Afternoon/Night columns (Tamil: காலை / மதியம் / இரவு), convert tick-marks into a x-x-x pattern.
- timing_slots: choose from morning, afternoon, night, as_needed. 1-0-1 = morning+night; BD = morning+night; TDS = morning+afternoon+night; HS = night; SOS = as_needed.
- food_rule: AC/BBF/before food = before_food; PC/after food = after_food; with food = with_food; not written = any.
- duration: as written (e.g. "5 days", "x15d" -> "15 days"). Empty if absent.
- confidence: 0.0-1.0 for how sure you are of the whole line. Below 0.6 if handwriting is hard to read.
- unclear_fields: list any of name, strength, timing, food, duration that are doubtful.
- If a second image of a medicine strip/box is provided, put the medicine name printed on it in strip_medicine_name (else empty string).
- Ignore doctor/hospital letterhead, vitals, diagnosis and advice lines (e.g. "RIA 1 week", "review").
Return JSON only."""


def _gemini_generate(parts, schema, system: str | None = None, temperature: float = 0.1, models: list[str] | None = None, timeout_ms: int | None = None):
    from google.genai import types
    last_err = None
    for model in (models or GEMINI_MODELS):
        try:
            resp = gemini_client().models.generate_content(
                model=model,
                contents=parts,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=schema,
                    system_instruction=system,
                    temperature=temperature,
                    http_options=types.HttpOptions(timeout=timeout_ms) if timeout_ms else None,
                ),
            )
            data = json.loads(resp.text)
            log.info("gemini ok model=%s", model)
            return data, model
        except Exception as e:  # try the next model
            last_err = e
            log.warning("gemini model %s failed: %s", model, str(e)[:200])
    raise RuntimeError(f"all Gemini models failed: {last_err}")


def gemini_read_rx(rx_jpeg: bytes, strip_jpeg: bytes | None) -> dict:
    from google.genai import types
    parts = [types.Part.from_bytes(data=rx_jpeg, mime_type="image/jpeg")]
    if strip_jpeg:
        parts.append(types.Part.from_bytes(data=strip_jpeg, mime_type="image/jpeg"))
    parts.append("Image 1 is the prescription." + (" Image 2 is a photo of a medicine strip/box." if strip_jpeg else ""))
    data, model = _gemini_generate(parts, RxRead, system=EXTRACT_PROMPT)
    data["_model"] = model
    return data


# --------------------------------------------------------------------------- rule engine (shorthand + safety)
SLOT_ORDER = ["morning", "afternoon", "night"]
ABBREV_SLOTS = {
    "od": ["morning"], "qd": ["morning"], "mane": ["morning"],
    "bd": ["morning", "night"], "bid": ["morning", "night"],
    "tds": ["morning", "afternoon", "night"], "tid": ["morning", "afternoon", "night"], "qid": ["morning", "afternoon", "night"],
    "hs": ["night"], "nocte": ["night"],
    "sos": ["as_needed"], "prn": ["as_needed"],
}
BRAND_TO_GENERIC = {
    "pan": "pantoprazole", "pantop": "pantoprazole", "pantocid": "pantoprazole",
    "dolo": "paracetamol", "crocin": "paracetamol", "calpol": "paracetamol",
    "glycomet": "metformin", "omez": "omeprazole", "telma": "telmisartan", "amlong": "amlodipine",
    "azithral": "azithromycin", "myoril": "thiocolchicoside", "ecosprin": "aspirin",
    "cetzine": "cetirizine", "okacet": "cetirizine", "montair": "montelukast",
}
GENERICS = ["pantoprazole", "paracetamol", "metformin", "omeprazole", "telmisartan", "amlodipine", "azithromycin", "thiocolchicoside",
            "aspirin", "cetirizine", "montelukast", "diclofenac", "ibuprofen", "aceclofenac", "atorvastatin", "amoxicillin",
            "glimepiride", "metoprolol", "clopidogrel", "levothyroxine", "ondansetron", "naproxen", "etoricoxib"]
NSAIDS = {"diclofenac", "ibuprofen", "aceclofenac", "naproxen", "etoricoxib", "aspirin"}
MAX_SINGLE_MG = {"paracetamol": 1000, "ibuprofen": 800, "diclofenac": 100, "metformin": 1000, "telmisartan": 80, "amlodipine": 10,
                 "pantoprazole": 80, "omeprazole": 40, "atorvastatin": 80, "cetirizine": 10, "thiocolchicoside": 8, "glimepiride": 4}

FLAG_TEXT = {
    "PHARMACIST_VERIFY_REQUIRED": ("amber", "Adaption: pharmacist verification required before publishing."),
    "ILLEGIBLE_STRENGTH_DO_NOT_GUESS": ("amber", "Strength is illegible — do not guess; confirm with the prescriber."),
    "HIGH_SINGLE_DOSE_WARNING": ("red", "High single dose — confirm with the prescriber."),
    "STOMACH_IRRITATION_FLAG_PREFER_AFTER_FOOD": ("amber", "May irritate the stomach — prefer after food."),
    "HYPOGLYCEMIA_RISK_IF_SKIPPED_MEAL": ("amber", "Risk of low blood sugar if a meal is skipped."),
    "MAX_DAILY_LIMIT_4_TABLETS": ("amber", "Maximum 4 tablets per day."),
    "COMPLETE_FULL_COURSE": ("info", "Patient must complete the full course."),
    "SHORT_COURSE_3_DAYS": ("info", "Short 3-day course."),
    "DAILY_BP_CONTROL": ("info", "Daily use for blood-pressure control."),
    "DROWSINESS_POSSIBLE": ("info", "May cause drowsiness."),
    "DO_NOT_STOP_ABRUPTLY": ("amber", "Do not stop abruptly."),
    "BLEEDING_PRECAUTION_NOTE": ("info", "Bleeding precaution."),
    "TAKE_BEFORE_BREAKFAST_WITH_WATER": ("info", "Take before breakfast with water."),
    "WEEKLY_DOSE_NOT_DAILY": ("amber", "Weekly dose, not daily."),
}


def generic_of(name: str) -> str:
    n = re.sub(r"[^a-z0-9 ]", " ", (name or "").lower())
    words = n.split()
    for g in GENERICS:
        if g in n:
            return g
    for w in words:
        if w in BRAND_TO_GENERIC:
            return BRAND_TO_GENERIC[w]
    return ""


def parse_pattern(s: str) -> tuple[list[str], dict]:
    """'1-0-1' -> (['morning','night'], {'morning':1,'night':1}); abbreviations handled too."""
    s = (s or "").lower()
    m = re.search(r"(\d)\s*[-–—]\s*(\d)\s*[-–—]\s*(\d)(?:\s*[-–—]\s*(\d))?", s)
    if m:
        counts = [int(m.group(1)), int(m.group(2)), int(m.group(3))]
        if m.group(4) and int(m.group(4)):
            counts[2] = max(counts[2], int(m.group(4)))
        slots = [SLOT_ORDER[i] for i, c in enumerate(counts) if c > 0]
        return slots, {SLOT_ORDER[i]: c for i, c in enumerate(counts) if c > 0}
    for tok in re.findall(r"[a-z]+", s):
        if tok in ABBREV_SLOTS:
            sl = ABBREV_SLOTS[tok]
            return sl, {x: 1 for x in sl}
    return [], {}


def parse_food(s: str, fallback: str) -> str:
    t = " " + (s or "").lower() + " "
    if re.search(r"\b(ac|bbf|before)\b", t):
        return "before_food"
    if re.search(r"\b(pc|af|after)\b", t):
        return "after_food"
    return fallback


def strength_mg(strength: str) -> float | None:
    m = re.search(r"(\d+(?:\.\d+)?)\s*(mg|mcg|g)\b", (strength or "").lower())
    if not m:
        return None
    v = float(m.group(1))
    return v * 1000 if m.group(2) == "g" else v / 1000 if m.group(2) == "mcg" else v


def code_to_flag(code: str, source: str = "adaption") -> dict:
    code = str(code).strip()
    if code.startswith("DUPLICATE_ACTIVE_INGREDIENT"):
        ing = code.replace("DUPLICATE_ACTIVE_INGREDIENT_", "").title()
        return {"level": "red", "code": code, "message": f"Duplicate active ingredient ({ing}) — confirm intent.", "source": source}
    lvl, msg = FLAG_TEXT.get(code, ("amber", code.replace("_", " ").capitalize()))
    return {"level": lvl, "code": code, "message": msg, "source": source}


def normalize_med(raw: dict, idx: int) -> dict:
    """Deterministic normalisation of one extracted medicine (shorthand -> slots/food/counts)."""
    name = (raw.get("medicine_name") or "").strip()
    form = raw.get("form") or "tablet"
    shorthand = (raw.get("raw_shorthand") or "").strip()
    g_slots = [s for s in (raw.get("timing_slots") or []) if s in SLOT_ORDER + ["as_needed"]]
    p_slots, counts = parse_pattern(shorthand)
    flags: list[dict] = []
    slots = p_slots or g_slots
    if p_slots and g_slots and set(p_slots) != set(g_slots):
        flags.append({"level": "amber", "code": "SLOT_CONFLICT", "source": "rules",
                      "message": f"Shorthand '{shorthand}' and the extracted timing disagree — using the shorthand; please confirm."})
    slots = [s for s in SLOT_ORDER if s in slots] + (["as_needed"] if "as_needed" in slots else [])
    food = parse_food(shorthand, raw.get("food_rule") or "any")
    if raw.get("food_rule") in ("before_food", "after_food", "with_food") and food == "any":
        food = raw["food_rule"]
    conf = float(raw.get("confidence") or 0)
    unclear = list(raw.get("unclear_fields") or [])
    strength = (raw.get("strength") or "").strip()
    gen = generic_of(name)
    return {
        "id": f"m{idx + 1}",
        "medicine_name": name,
        "generic": gen,
        "form": form if form in ("tablet", "capsule") else ("capsule" if "cap" in form else "tablet"),
        "strength": strength,
        "raw_shorthand": shorthand,
        "timing_slots": slots,
        "slot_counts": {s: counts.get(s, 1) for s in slots},
        "food_rule": food,
        "duration": (raw.get("duration") or "").strip(),
        "confidence": conf,
        "unclear_fields": unclear,
        "flags": flags,
    }


def rule_flags(meds: list[dict]) -> None:
    """Append deterministic safety flags in place."""
    by_generic: dict[str, list[dict]] = {}
    for m in meds:
        fl = m["flags"]
        if m["confidence"] < 0.6 or m["unclear_fields"]:
            what = ", ".join(m["unclear_fields"]) or "reading"
            fl.append({"level": "amber", "code": "HANDWRITING_UNCLEAR", "source": "rules",
                       "message": f"Handwriting unclear ({what}); AI confidence {int(m['confidence'] * 100)}%. Verify before publishing."})
        if not m["strength"]:
            fl.append({"level": "amber", "code": "STRENGTH_MISSING", "source": "rules",
                       "message": "Strength not readable/written — do not guess; confirm with the prescriber."})
        if not m["timing_slots"]:
            fl.append({"level": "red", "code": "TIMING_MISSING", "source": "rules",
                       "message": "No dose timing found — add morning/afternoon/night before publishing."})
        if "as_needed" in m["timing_slots"]:
            fl.append({"level": "amber", "code": "AS_NEEDED", "source": "rules",
                       "message": "As-needed (SOS) dose is not shown on the zero-text schedule — counsel the patient verbally."})
        g = m["generic"]
        if g:
            by_generic.setdefault(g, []).append(m)
            if g in NSAIDS and m["food_rule"] == "before_food":
                fl.append({"level": "amber", "code": "NSAID_BEFORE_FOOD", "source": "rules",
                           "message": "NSAID marked before food — stomach irritation risk; prefer after food."})
            mg = strength_mg(m["strength"])
            if mg and g in MAX_SINGLE_MG and mg > MAX_SINGLE_MG[g]:
                fl.append({"level": "red", "code": "HIGH_SINGLE_DOSE", "source": "rules",
                           "message": f"{mg:g} mg exceeds the usual maximum single dose for {g} ({MAX_SINGLE_MG[g]} mg)."})
    for g, group in by_generic.items():
        if len(group) > 1:
            names = " + ".join(x["medicine_name"] for x in group)
            for m in group:
                m["flags"].append({"level": "red", "code": f"DUPLICATE_ACTIVE_INGREDIENT_{g.upper()}", "source": "rules",
                                   "message": f"Duplicate active ingredient ({g.title()}): {names}."})


# --------------------------------------------------------------------------- Adaption (shorthand normaliser + voice drafts)
_FEWSHOT_IDX = [0, 2, 5, 8, 9, 10, 15, 17]
_fewshot_cache: list[dict] | None = None

ADAPTION_SYSTEM = (
    "You normalise Indian prescription lines into a strict JSON object for a pharmacy safety tool. "
    "Input format: 'Tab./Cap. Name Strength | shorthand | AC/PC/any | duration'. "
    "Output ONLY a JSON object with keys schedule (list of {slot, food, dose}), flags (list of UPPER_SNAKE_CASE codes), "
    "tamil_voice and hindi_voice (warm, short, colloquial spoken instructions). Never invent a strength that is not given; "
    "use ILLEGIBLE_STRENGTH_DO_NOT_GUESS when it is missing. Follow the examples exactly."
)


def _fewshot() -> list[dict]:
    global _fewshot_cache
    if _fewshot_cache is None:
        rows = []
        p = ROOT / "marundhumitra_rx.jsonl"
        if p.exists():
            for line in p.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    rows.append(json.loads(line))
        _fewshot_cache = [rows[i] for i in _FEWSHOT_IDX if i < len(rows)]
    return _fewshot_cache


def adaption_line(m: dict) -> str:
    prefix = "Cap." if m["form"] == "capsule" else "Tab."
    strength = m["strength"] or "[illegible strength]"
    food = {"before_food": "AC", "after_food": "PC"}.get(m["food_rule"], "any")
    pattern = m["raw_shorthand"] or "-".join(str(m["slot_counts"].get(s, 0)) for s in SLOT_ORDER)
    return f"{prefix} {m['medicine_name']} {strength} | {pattern} | {food} | {m['duration'] or 'unspecified'}"


def adaption_normalise(m: dict) -> dict | None:
    msgs = [{"role": "system", "content": ADAPTION_SYSTEM}]
    for row in _fewshot():
        msgs.append({"role": "user", "content": row["input"]})
        msgs.append({"role": "assistant", "content": row["target"]})
    msgs.append({"role": "user", "content": adaption_line(m)})
    try:
        r = adaption_client().chat.completions.create(model=ADAPTION_MODEL, messages=msgs, max_tokens=900, temperature=0.1, timeout=40)
        txt = r.choices[0].message.content or ""
        a, b = txt.find("{"), txt.rfind("}")
        data = json.loads(txt[a:b + 1])
        if not isinstance(data.get("flags"), list):
            data["flags"] = []
        return data
    except Exception as e:
        log.warning("adaption failed for %s: %s", m["medicine_name"], str(e)[:200])
        return None


def apply_adaption(meds: list[dict]) -> str:
    """Run Adaption on all meds in parallel; merge flags + voice drafts. Returns 'ok' | 'partial' | 'fallback'."""
    if not ADAPTION_KEY:
        return "fallback"
    with ThreadPoolExecutor(max_workers=4) as ex:
        results = list(ex.map(adaption_normalise, meds))
    ok = 0
    for m, res in zip(meds, results):
        if not res:
            continue
        ok += 1
        have = {f["code"] for f in m["flags"]}
        for code in res.get("flags", []):
            f = code_to_flag(code, "adaption")
            # skip Adaption flags that merely repeat a rule-engine flag
            covered = (
                f["code"] in have
                or (f["code"].startswith("DUPLICATE_ACTIVE") and any(x.startswith("DUPLICATE_ACTIVE") for x in have))
                or (f["code"] == "ILLEGIBLE_STRENGTH_DO_NOT_GUESS" and "STRENGTH_MISSING" in have)
                or (f["code"] == "STOMACH_IRRITATION_FLAG_PREFER_AFTER_FOOD" and "NSAID_BEFORE_FOOD" in have)
                or (f["code"] == "HIGH_SINGLE_DOSE_WARNING" and "HIGH_SINGLE_DOSE" in have)
            )
            if not covered:
                m["flags"].append(f)
        m["adaption"] = {
            "tamil_voice": res.get("tamil_voice", ""),
            "hindi_voice": res.get("hindi_voice", ""),
            "schedule": res.get("schedule", []),
        }
    return "ok" if ok == len(meds) else ("partial" if ok else "fallback")


# --------------------------------------------------------------------------- Tamil / Hindi voice templates
# Everyday spoken language, short sentences (each ends with its own full stop so the TTS pauses naturally):
#   "<time of day>. <food rule>. <colour> card ... one tablet take."
TA_SLOT_HEAD = {"morning": "காலை நேரம்.", "afternoon": "மதிய நேரம்.", "night": "இரவு நேரம்."}
HI_SLOT_HEAD = {"morning": "सुबह का समय।", "afternoon": "दोपहर का समय।", "night": "रात का समय।"}
TA_FOOD = {"after_food": "சாப்பிட்ட பிறகு.", "before_food": "சாப்பிடுவதற்கு முன்.", "with_food": "சாப்பாட்டோடு சேர்த்து.", "any": ""}
HI_FOOD = {"after_food": "खाने के बाद।", "before_food": "खाने से पहले।", "with_food": "खाने के साथ।", "any": ""}
TA_COLOR = {"green": "பச்சை கலர்", "blue": "நீல கலர்", "pink": "பிங்க் கலர்", "orange": "ஆரஞ்சு கலர்", "purple": "ஊதா கலர்",
            "red": "சிவப்பு கலர்", "gold": "தங்க கலர்", "silver": "சில்வர் கலர்"}
HI_COLOR = {"green": "हरे", "blue": "नीले", "pink": "गुलाबी", "orange": "नारंगी", "purple": "बैंगनी", "red": "लाल", "gold": "सुनहरे", "silver": "सिल्वर"}
TA_NUM = {1: "ஒரு", 2: "ரெண்டு", 3: "மூணு"}
HI_NUM = {1: "एक", 2: "दो", 3: "तीन"}
TA_NEXT = "அடுத்த மாத்திரை."
HI_NEXT = "अगली दवा।"

ALERTS = {
    "MATCH": {
        "ta": "சரியா இருக்கு. இந்த மாத்திரையை எடுத்துக்கோங்க.",
        "hi": "ठीक है। यह दवा ले सकते हैं।",
    },
    "UNCERTAIN": {
        "ta": "சரியா தெரியலை. அட்டையை கேமராவுக்கு கிட்ட பிடிச்சு, வெளிச்சத்துல மறுபடி காட்டுங்க.",
        "hi": "साफ़ नहीं दिख रहा। पत्ते को कैमरे के पास पकड़ें, और रोशनी में फिर दिखाएं।",
    },
    "MISMATCH": {
        "ta": "நிறுத்துங்க! இது வேற மாத்திரை. இதை சாப்பிடாதீங்க. வீட்டுல இருக்கிறவங்ககிட்ட, இல்லன்னா மருந்துக் கடையில கேளுங்க.",
        "hi": "रुकिए! यह दूसरी दवा है। इसे मत खाइए। घर वालों से, या दवा की दुकान पर पूछिए।",
    },
}


def voice_line(med: dict, slot: str) -> dict:
    n = max(1, min(3, int(med.get("slot_counts", {}).get(slot, 1))))
    ck = med.get("style", {}).get("color_key", "silver")
    food = med.get("food_rule", "any")
    cap = med.get("form") == "capsule"
    ta_noun = "கேப்சூல்" if cap else "மாத்திரை"
    hi_noun = "कैप्सूल" if cap else ("गोली" if n == 1 else "गोलियां")
    ta_body = " ".join(x for x in [TA_FOOD.get(food, ""), f"{TA_COLOR.get(ck, '')} அட்டையில் இருக்கிற {TA_NUM[n]} {ta_noun} எடுத்துக்கோங்க."] if x)
    hi_body = " ".join(x for x in [HI_FOOD.get(food, ""), f"{HI_COLOR.get(ck, '')} रंग के पत्ते की {HI_NUM[n]} {hi_noun} लें।"] if x)
    return {"ta": f"{TA_SLOT_HEAD[slot]} {ta_body}", "hi": f"{HI_SLOT_HEAD[slot]} {hi_body}", "ta_body": ta_body, "hi_body": hi_body}


# --------------------------------------------------------------------------- strips attach
def _strip_url(style: sg.StripStyle, seed: str) -> str:
    key = hashlib.sha1(f"{seed}|{style.color_key}|{style.shape}|{style.pill_a}|{style.pill_b}|{style.cols}x{style.rows}".encode()).hexdigest()[:16]
    path = GEN_STRIPS / f"{key}.png"
    if not path.exists():
        path.write_bytes(sg.strip_png_bytes(style, seed, popped=1))
    return f"/strips/{key}.png"


def attach_visuals(meds: list[dict]) -> None:
    used: set = set()
    for m in meds:
        st = sg.pick_style(m["medicine_name"], m["form"], m["generic"], avoid_colors=used)
        used.add(st.color_key)
        m["style"] = st.public()
        m["strip_url"] = _strip_url(st, m["medicine_name"] + "|" + m["form"])
        m["voice"] = {s: voice_line(m, s) for s in m["timing_slots"] if s in SLOT_ORDER}


def build_scripts(meds: list[dict]) -> dict:
    """One script per time of day: say the time once, then each medicine as its own short sentence group."""
    scripts = {}
    for sl in SLOT_ORDER:
        lines = [m["voice"][sl] for m in meds if sl in m.get("voice", {})]
        if not lines:
            continue
        ta = [TA_SLOT_HEAD[sl]]
        hi = [HI_SLOT_HEAD[sl]]
        for i, ln in enumerate(lines):
            if i:
                ta.append(TA_NEXT); hi.append(HI_NEXT)
            ta.append(ln["ta_body"]); hi.append(ln["hi_body"])
        scripts[sl] = {"ta": " ".join(ta), "hi": " ".join(hi)}
    return scripts


def build_analysis(extracted: dict, source: str, warnings: list[str], uploaded_strip: bytes | None = None) -> dict:
    meds = [normalize_med(m, i) for i, m in enumerate(extracted.get("medicines", []))]
    rule_flags(meds)
    attach_visuals(meds)
    adaption_status = apply_adaption(meds)
    if adaption_status != "ok":
        warnings.append("Adaption normalisation was unavailable for some lines; rule-based safety checks and templated voice were used.")
    # match an uploaded strip photo to a medicine by name
    sname = (extracted.get("strip_medicine_name") or "").strip().lower()
    if uploaded_strip and meds:
        best, score = None, 0.0
        for m in meds:
            r = difflib.SequenceMatcher(None, sname, m["medicine_name"].lower()).ratio() if sname else 0
            if r > score:
                best, score = m, r
        target = best if best and score > 0.5 else (meds[0] if len(meds) == 1 else None)
        if target:
            target["reference_thumb"] = thumb_data_url(uploaded_strip, 320)
    return {
        "patient_name": extracted.get("patient_name", ""),
        "rx_date": extracted.get("rx_date", ""),
        "legibility_note": extracted.get("legibility_note", ""),
        "medicines": meds,
        "scripts": build_scripts(meds),
        "sources": {"extraction": source, "adaption": adaption_status},
        "warnings": warnings,
    }


# --------------------------------------------------------------------------- state
STATE_LOCK = threading.Lock()
STATE: dict = {"published": None, "events": [], "version": 0}


def _now() -> dict:
    n = datetime.now(timezone.utc).astimezone()
    return {"ts": n.isoformat(timespec="seconds"), "epoch": int(n.timestamp() * 1000)}


# --------------------------------------------------------------------------- endpoints
@app.get("/health")
def health():
    return {
        "status": "ok",
        "time": _now()["ts"],
        "keys": {"gemini": bool(GEMINI_KEY), "adaption": bool(ADAPTION_KEY), "elevenlabs": bool(ELEVEN_KEY)},
        "gemini_models": GEMINI_MODELS,
        "adaption_model": ADAPTION_MODEL,
        "published": bool(STATE["published"]),
        "events": len(STATE["events"]),
        "tts": {"voice": ELEVEN_VOICE, "model": ELEVEN_MODEL, **TTS_STATS},
    }


DEMO_EXTRACTION = {
    "patient_name": "Mr. S. (47 yrs)",
    "rx_date": "20/11/26",
    "legibility_note": "Curated reading of sample prescription #1 (Deepam Hospitals). Handwriting is hard to read — verify each line.",
    "strip_medicine_name": "",
    "medicines": [
        {"medicine_name": "Myoril", "form": "capsule", "strength": "4 mg", "raw_shorthand": "1-0-1", "timing_slots": ["morning", "night"],
         "food_rule": "any", "duration": "5 days", "confidence": 0.7, "unclear_fields": ["food"]},
        {"medicine_name": "Pan", "form": "tablet", "strength": "40 mg", "raw_shorthand": "1-0-0 BBF", "timing_slots": ["morning"],
         "food_rule": "before_food", "duration": "5 days", "confidence": 0.85, "unclear_fields": []},
        {"medicine_name": "Tendocare Forte", "form": "tablet", "strength": "", "raw_shorthand": "0-1-0", "timing_slots": ["afternoon"],
         "food_rule": "any", "duration": "15 days", "confidence": 0.5, "unclear_fields": ["timing", "strength"]},
    ],
}


def sync_sample_strips() -> list[str]:
    """Write sample/strips/*.png from the SAME pipeline the demo medicines use, so
    uploading strip_pan40.png really is a 'correct strip' for the demo Pan prescription.
    Also writes one deliberately wrong strip for the mismatch demo."""
    meds = [normalize_med(m, i) for i, m in enumerate(DEMO_EXTRACTION["medicines"])]
    attach_visuals(meds)
    names = ["strip_myoril.png", "strip_pan40.png", "strip_tendocare.png"]
    for m, fname in zip(meds, names):
        (STRIP_DIR / fname).write_bytes((GEN_STRIPS / Path(m["strip_url"]).name).read_bytes())
    used = {m["style"]["color_key"] for m in meds}
    wrong = sg.pick_style("Dolo wrong", "tablet", "paracetamol", avoid_colors=used)
    sg.write_strip_file(STRIP_DIR / "strip_wrong_example.png", wrong, "Dolo wrong", popped=2)
    return names + ["strip_wrong_example.png"]


@app.get("/demo-sample")
def demo_sample():
    """Guaranteed 1-click demo: curated reading of sample Rx #1 -> same pipeline (rules + Adaption + visuals)."""
    imgs = sorted([p for p in SAMPLE_DIR.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png")])
    rx_url = "/sample/" + imgs[0].name if imgs else ""
    # prefer the Deepam/Dr Muthukumar sheet (no suffix) when present
    for p in imgs:
        if "(" not in p.name:
            rx_url = "/sample/" + p.name
    analysis = build_analysis(json.loads(json.dumps(DEMO_EXTRACTION)), "curated-demo", [])
    analysis["rx_image_url"] = rx_url.replace(" ", "%20")
    analysis["sample_strips"] = [f"/sample/strips/{p.name}" for p in sorted(STRIP_DIR.glob("*.png"))]
    analysis["sample_rx_images"] = ["/sample/" + p.name.replace(" ", "%20") for p in imgs]
    return analysis


@app.post("/analyze-rx")
def analyze_rx(rx: UploadFile = File(...), strip: Optional[UploadFile] = File(None)):
    rx_jpeg = prep_image(rx.file.read())
    strip_jpeg = prep_image(strip.file.read()) if strip is not None and strip.filename else None
    warnings: list[str] = []
    try:
        extracted = gemini_read_rx(rx_jpeg, strip_jpeg)
        source = f"gemini:{extracted.pop('_model', '')}"
        if not extracted.get("medicines"):
            warnings.append("Gemini found no medicine lines — please add them manually.")
    except Exception as e:
        log.error("gemini extraction failed: %s", e)
        extracted = json.loads(json.dumps(DEMO_EXTRACTION))
        extracted["legibility_note"] = "Gemini Vision was unavailable — showing the demo reading, NOT your uploaded image."
        source = "fallback-demo"
        warnings.append("Gemini Vision call failed or timed out; showing demo data instead of your prescription. Retry or edit manually.")
    out = build_analysis(extracted, source, warnings, strip_jpeg)
    out["rx_thumb"] = thumb_data_url(rx_jpeg, 520)
    return out


class PreviewReq(BaseModel):
    medicines: list[dict]


@app.post("/preview")
def preview(req: PreviewReq):
    """Recompute blister visuals + spoken lines for pharmacist edits (no flags touched)."""
    meds = []
    for i, m in enumerate(req.medicines):
        m = dict(m)
        m["id"] = m.get("id") or f"m{i + 1}"
        slots = [s for s in m.get("timing_slots", []) if s in SLOT_ORDER]
        m["timing_slots"] = slots
        m["slot_counts"] = {s: int((m.get("slot_counts") or {}).get(s, 1) or 1) for s in slots}
        m["generic"] = generic_of(m.get("medicine_name", "")) or m.get("generic", "")
        m["form"] = m.get("form") if m.get("form") in ("tablet", "capsule") else "tablet"
        meds.append(m)
    attach_visuals(meds)
    return {"medicines": [{"id": m["id"], "style": m["style"], "strip_url": m["strip_url"], "voice": m["voice"], "generic": m["generic"]} for m in meds],
            "scripts": build_scripts(meds)}


# ---- verification
class VerifyOut(BaseModel):
    is_medicine_strip: bool
    verdict: Literal["MATCH", "UNCERTAIN", "MISMATCH"]
    confidence: float
    detected_name: str
    same_appearance: bool
    reason: str


VERIFY_SYSTEM = """You verify that a patient is about to take the RIGHT medicine strip.
You get: (1) a REFERENCE image for the expected medicine and (2) a LIVE photo of the strip the patient is holding.
The REFERENCE is a schematic illustration generated by the app (no text, stylised card + foil). A real photographed strip will have
different printed artwork, so do NOT call a mismatch merely because real-world artwork looks different from the illustration.
Decision procedure:
0. is_medicine_strip = false if the live image is not a blister strip / medicine box / bottle (e.g. a paper, a face, a table). Then verdict = UNCERTAIN.
1. If the medicine name printed on the live strip is legible, compare it with the expected name / generic (brand vs generic equivalents are OK). A different drug => MISMATCH; the same drug => MATCH.
2. If no text is legible, compare tablet/capsule SHAPE and COLOUR with the reference. If the live image is itself a flat app-generated illustration
   (no photographic texture, no text), the card colour and foil are also decisive. Clearly different => MISMATCH. Clearly the same => MATCH.
3. If the photo is blurry, too dark, cropped, or you cannot decide => UNCERTAIN. Never answer MATCH unless you are confident.
confidence is 0.0-1.0. detected_name is what you read on the live strip (empty if unreadable). reason is one short English sentence."""


def gemini_verify(live_jpeg: bytes, ref_png: bytes | None, expected_name: str, expected_strength: str, generic: str) -> dict:
    from google.genai import types
    parts = []
    if ref_png:
        parts += [types.Part.from_bytes(data=ref_png, mime_type="image/png"), "Image 1: REFERENCE strip (expected medicine)."]
    parts += [types.Part.from_bytes(data=live_jpeg, mime_type="image/jpeg"), "Image 2: LIVE photo from the patient." if ref_png else "LIVE photo from the patient."]
    parts.append(f"Expected medicine: {expected_name} {expected_strength}".strip() + (f" (generic: {generic})" if generic else "") + ".")
    data, model = _gemini_generate(parts, VerifyOut, system=VERIFY_SYSTEM, temperature=0.0, models=GEMINI_VERIFY_MODELS, timeout_ms=15_000)
    data["_model"] = model
    return data


def _log_event(kind: str, med: dict | None, slot: str, verdict: str, detail: str, thumb: str = "") -> dict:
    ev = {
        "id": f"e{int(time.time() * 1000)}{len(STATE['events'])}",
        **_now(),
        "version": (STATE["published"] or {}).get("version", 0),   # which published schedule this belongs to
        "kind": kind,                       # taken | skipped | mismatch
        "medicine_id": (med or {}).get("id", ""),
        "medicine_name": (med or {}).get("medicine_name", ""),
        "strip_url": (med or {}).get("strip_url", ""),
        "slot": slot,
        "verdict": verdict,
        "detail": detail,
        "thumb": thumb,
    }
    with STATE_LOCK:
        STATE["events"].append(ev)
        STATE["events"] = STATE["events"][-200:]
    return ev


def _find_med(mid: str) -> dict | None:
    pub = STATE["published"]
    if pub:
        for m in pub["medicines"]:
            if m["id"] == mid:
                return m
    return None


@app.post("/verify-strip")
def verify_strip(
    strip: Optional[UploadFile] = File(None),
    medicine_id: str = Form(""),
    slot: str = Form(""),
    language: str = Form("ta"),
    simulate: str = Form(""),
    expected_name: str = Form(""),
    expected_strength: str = Form(""),
    log_event: bool = Form(True),
):
    med = _find_med(medicine_id)
    name = expected_name or (med or {}).get("medicine_name", "")
    strength = expected_strength or (med or {}).get("strength", "")
    generic = (med or {}).get("generic", "")
    ref_png = None
    if med and med.get("strip_url"):
        p = GEN_STRIPS / Path(med["strip_url"]).name
        if p.exists():
            ref_png = p.read_bytes()

    thumb = ""
    result: dict
    sim = (simulate or "").lower()
    if sim in ("match", "uncertain", "mismatch"):
        verdict = sim.upper()
        if sim == "mismatch":
            wrong = STRIP_DIR / "strip_wrong_example.png"
            thumb = thumb_data_url(wrong.read_bytes()) if wrong.exists() else ""
        elif ref_png:
            thumb = thumb_data_url(ref_png)
        result = {"verdict": verdict, "confidence": {"match": 0.97, "uncertain": 0.4, "mismatch": 0.95}[sim], "detected_name": "",
                  "reason": f"Presenter-simulated {sim} (demo control).", "source": "simulated"}
    else:
        if strip is None or not strip.filename:
            raise HTTPException(400, "Provide a strip image or simulate=match|uncertain|mismatch")
        live = prep_image(strip.file.read(), 1280)
        thumb = thumb_data_url(live)
        try:
            g = gemini_verify(live, ref_png, name, strength, generic)
            verdict = g["verdict"]
            if not g.get("is_medicine_strip", True):
                verdict = "UNCERTAIN"
            if verdict == "MATCH" and (g["confidence"] < 0.6 or not g.get("same_appearance", True) and not g.get("detected_name")):
                verdict = "UNCERTAIN"
            if verdict == "MISMATCH" and g["confidence"] < 0.5:
                verdict = "UNCERTAIN"
            result = {"verdict": verdict, "confidence": g["confidence"], "detected_name": g.get("detected_name", ""),
                      "reason": g.get("reason", ""), "source": f"gemini:{g.get('_model', '')}"}
        except Exception as e:
            log.error("verify failed: %s", e)
            # never fail open: if we cannot verify, the patient is told to re-show / ask for help
            result = {"verdict": "UNCERTAIN", "confidence": 0.0, "detected_name": "", "reason": "Verification service unavailable.", "source": "fallback"}

    verdict = result["verdict"]
    alert = ALERTS[verdict]
    if verdict == "MISMATCH" and log_event:
        _log_event("mismatch", med, slot, verdict, result["reason"] or "Wrong strip shown", thumb)
    return {**result, "tamil_alert": alert["ta"], "hindi_alert": alert["hi"], "alert": alert[language if language in ("ta", "hi") else "ta"],
            "thumb": thumb, "medicine_id": medicine_id}


# ---- TTS
class TTSReq(BaseModel):
    text: str
    lang: Literal["ta", "hi"] = "ta"


class TTSReport(BaseModel):
    lang: str = "ta"
    reason: str = ""
    chars: int = 0


TTS_STATS = {"elevenlabs": 0, "cache": 0, "fallback": 0, "browser_speech": 0, "last_error": "", "last_ok_ms": 0}
_LANG_CODE_MODELS = ("eleven_turbo_v2_5", "eleven_flash_v2_5")   # these accept an explicit language_code


class TTSError(RuntimeError):
    pass


def tts_prepare(text: str, lang: str) -> str:
    """Tidy text for speech: one space between sentences, always end on a full stop (a missing final stop is what
    makes some voices clip the last syllable), and never cut mid-sentence when shortening."""
    t = re.sub(r"\s+", " ", text or "").strip()
    if len(t) > 900:
        cut = max(t.rfind(c, 0, 900) for c in (".", "।", "!", "?"))
        t = t[: cut + 1] if cut > 200 else t[:900]
    if t and t[-1] not in ".।!?":
        t += "।" if lang == "hi" else "."
    return t


def _tts_path(text: str, lang: str) -> Path:
    return TTS_DIR / (hashlib.sha1(f"{ELEVEN_VOICE}|{ELEVEN_MODEL}|{lang}|{text}".encode("utf-8")).hexdigest()[:20] + ".mp3")


def synthesize(text: str, lang: str) -> tuple[bytes, str]:
    """Returns (mp3 bytes, source) where source is 'cache' or 'elevenlabs'. Raises TTSError on any failure."""
    text = tts_prepare(text, lang)
    p = _tts_path(text, lang)
    if p.exists():
        TTS_STATS["cache"] += 1
        log.info("TTS OK [cache] lang=%s chars=%d voice=%s model=%s", lang, len(text), ELEVEN_VOICE, ELEVEN_MODEL)
        return p.read_bytes(), "cache"
    if not ELEVEN_KEY:
        raise TTSError("no ELEVENLABS_API_KEY configured")
    body = {"text": text, "model_id": ELEVEN_MODEL}
    if ELEVEN_MODEL in _LANG_CODE_MODELS:
        body["language_code"] = lang
    if ELEVEN_MODEL == "eleven_v3":
        body["voice_settings"] = {"stability": 0.5}
    else:
        body["voice_settings"] = {"stability": 0.55, "similarity_boost": 0.75, "style": 0.1, "use_speaker_boost": True}
    t0 = time.time()
    try:
        r = httpx.post(
            f"https://api.elevenlabs.io/v1/text-to-speech/{ELEVEN_VOICE}",
            params={"output_format": "mp3_44100_128"},
            headers={"xi-api-key": ELEVEN_KEY, "Content-Type": "application/json"},
            json=body, timeout=40,
        )
    except httpx.HTTPError as e:
        raise TTSError(f"network error: {type(e).__name__}") from e
    if r.status_code != 200:
        try:
            d = r.json().get("detail", {})
            why = d.get("code") or d.get("status") or str(d)[:80]
        except Exception:
            why = r.text[:80]
        raise TTSError(f"ElevenLabs HTTP {r.status_code}: {why}")
    p.write_bytes(r.content)
    TTS_STATS["elevenlabs"] += 1
    TTS_STATS["last_ok_ms"] = int((time.time() - t0) * 1000)
    log.info("TTS OK [elevenlabs] lang=%s chars=%d bytes=%d %.2fs voice=%s model=%s", lang, len(text), len(r.content), time.time() - t0, ELEVEN_VOICE, ELEVEN_MODEL)
    return r.content, "elevenlabs"


@app.post("/tts")
def tts(req: TTSReq):
    if not req.text.strip():
        raise HTTPException(400, "empty text")
    try:
        audio, source = synthesize(req.text, req.lang)
        return Response(content=audio, media_type="audio/mpeg",
                        headers={"Cache-Control": "public, max-age=86400", "X-TTS-Source": source, "X-TTS-Voice": ELEVEN_VOICE, "X-TTS-Model": ELEVEN_MODEL,
                                 "Access-Control-Expose-Headers": "X-TTS-Source, X-TTS-Voice, X-TTS-Model"})
    except TTSError as e:
        TTS_STATS["fallback"] += 1
        TTS_STATS["last_error"] = str(e)
        log.warning("TTS FALLBACK [browser speech will be used] lang=%s reason=%s", req.lang, e)
        return JSONResponse(status_code=503, headers={"X-TTS-Source": "fallback", "Access-Control-Expose-Headers": "X-TTS-Source"},
                            content={"fallback": True, "lang": req.lang, "reason": str(e), "detail": "ElevenLabs unavailable; use browser speechSynthesis"})


@app.post("/tts/report")
def tts_report(rep: TTSReport):
    """The browser tells us when it actually spoke with speechSynthesis, so the server log shows the whole story."""
    TTS_STATS["browser_speech"] += 1
    log.warning("TTS BROWSER-SPEECH used by client lang=%s chars=%d reason=%s", rep.lang, rep.chars, rep.reason[:120] or "elevenlabs unavailable")
    return {"ok": True}


def _prewarm(texts: list[tuple[str, str]]):
    for text, lang in texts:
        try:
            synthesize(text, lang)
        except TTSError as e:
            log.info("TTS prewarm stopped: %s", str(e)[:100])
            break


# ---- publish / events (shared state for the three views)
class PublishReq(BaseModel):
    language: Literal["ta", "hi"] = "ta"
    patient_name: str = ""
    medicines: list[dict]


@app.post("/publish")
def publish(req: PublishReq):
    meds = []
    for i, m in enumerate(req.medicines):
        m = dict(m)
        m["id"] = m.get("id") or f"m{i + 1}"
        slots = [s for s in m.get("timing_slots", []) if s in SLOT_ORDER]
        m["timing_slots"] = slots
        m["slot_counts"] = {s: int((m.get("slot_counts") or {}).get(s, 1) or 1) for s in slots}
        m["generic"] = m.get("generic") or generic_of(m.get("medicine_name", ""))
        meds.append(m)
    # rebuild visuals + spoken lines from the approved (possibly edited) data, keeping colours distinct
    attach_visuals(meds)
    pub = {
        "language": req.language,
        "patient_name": req.patient_name,
        "medicines": meds,
        "scripts": build_scripts(meds),
        "alerts": ALERTS,
        **_now(),
    }
    with STATE_LOCK:
        STATE["version"] += 1
        pub["version"] = STATE["version"]
        STATE["published"] = pub
    texts = [(s[req.language], req.language) for s in pub["scripts"].values()] + [(a[req.language], req.language) for a in ALERTS.values()]
    threading.Thread(target=_prewarm, args=(texts,), daemon=True).start()
    return pub


@app.get("/published")
def get_published():
    return STATE["published"] or {"medicines": [], "version": 0}


class EventReq(BaseModel):
    medicine_id: str = ""
    slot: str = ""
    kind: Literal["taken", "skipped"]
    verdict: str = ""
    detail: str = ""
    thumb: str = ""


@app.post("/events")
def post_event(req: EventReq):
    med = _find_med(req.medicine_id)
    return _log_event(req.kind, med, req.slot, req.verdict, req.detail, req.thumb)


@app.get("/events")
def get_events():
    return {"events": list(reversed(STATE["events"])), "count": len(STATE["events"])}


@app.post("/events/clear")
def clear_events():
    with STATE_LOCK:
        STATE["events"] = []
    return {"ok": True}


@app.post("/reset")
def reset():
    with STATE_LOCK:
        STATE["events"] = []
        STATE["published"] = None
    return {"ok": True}
