# MarundhuMitra — Complete Project Specification & Build Guide
**Event:** Unscripted '26 Buildathon (VIT Chennai) | **Track 02:** Care for Patients Who Can't Read  
**System Role:** End-to-end instruction & verification blueprint for Claude Code

---

## 1. Core Objective
**MarundhuMitra** eliminates dangerous medication errors among non-literate, semi-literate, and elderly patients in India—without requiring them to read a single word, letter, or number.

Today, printed and handwritten Indian prescriptions rely on dense English text and clinical shorthand (`1-0-1`, `BD`, `TDS`, `AC`, `PC`, `SOS`, `HS`), while tablet strips look nearly identical. Instead of forcing patients to decode text or rely on family members at every dose, MarundhuMitra turns a doctor's prescription and pill strip into:
1. **A pharmacist-verified, safety-checked schedule** (catching duplicate active ingredients, dangerous doses, and illegible handwriting before anything reaches the patient).
2. **A strict Zero-Text visual + voice patient experience** using universally understood icons, realistic tablet blister-pack visuals, colloquial **Tamil and Hindi spoken audio**, and **live camera strip verification**.
3. **A real-time caregiver safety loop** that logs confirmed doses and immediately alerts family members on skipped doses or wrong-strip scans.

---

## 2. End-to-End Process Flow (5 Stages)

### Stage 1: Pharmacist Scan & Safety Audit (Human-in-the-Loop Gate)
* **Input:** Pharmacist or clinic assistant uploads/captures a photo of the doctor's prescription (and optionally the physical tablet strips). If no strip photo is provided, the system automatically generates a realistic visual blister-pack reference image tailored to each extracted medicine's form (tablet/capsule), color, and count.
* **AI Extraction & Normalization:**
  * **Gemini Vision (`google-genai`)** reads the prescription image and extracts structured fields (`medicine_name`, `strength`, `raw_shorthand`, `timing_slots`, `food_rule`, `duration`, `unclear_fields`).
  * **Adaption (`adaption` SDK)** normalizes Indian prescription shorthand (`1-0-1`, `BD`, `TDS`, `AC`, `PC`, `SOS`, `HS`), runs clinical safety checks (flagging duplicate active ingredients like double Telmisartan, high single doses, stomach-irritation warnings, or illegible strengths), and drafts warm, natural spoken instructions in **Tamil** and **Hindi** (referencing `marundhumitra_rx.jsonl` patterns).
* **Safety Gate:** Nothing is published to the patient screen until the pharmacist reviews any red/amber flags, edits unclear fields if needed, and clicks **"Approve & Publish to Patient"**.

### Stage 2: Zero-Text Visual Medication Schedule (Patient View)
* **Hard Constraint:** **ZERO words, letters, or numbers** may appear anywhere inside the Patient View—no labels, no headers, no timestamps, no medicine names, no numbers like `1` or `500mg`.
* **Visual Language:**
  * **Time of Day:** Morning Sun icon, Afternoon Sun icon, Night Moon icon.
  * **Meal Rule:** Full Meal Plate icon (`after_food`) vs. Empty Plate with Cross icon (`before_food`).
  * **Dosage & Pill Identity:** Realistic tablet blister-pack photo + visual pill-count icons (e.g., 1 pill graphic = take 1).

### Stage 3: Spoken Local-Language Guidance (ElevenLabs)
* Tapping the oversized **Speaker Button** plays warm, clear spoken instructions in **Tamil** (or **Hindi**) generated via **ElevenLabs (`eleven_multilingual_v2`)**—explaining *which strip to pick up, when to take it, and whether to take it before or after food*.
* Includes a reliable browser `speechSynthesis` fallback so audio never fails even on spotty venue Wi-Fi.

### Stage 4: Live Camera Pill-Strip Verification (Gemini Vision)
* Before swallowing a pill, the patient taps the **Camera Check Button** and holds their tablet strip up to the camera (or uploads/simulates a strip photo during demo).
* **Gemini Vision** compares the live strip image against the approved reference medicine/strip and returns one of three immediate visual + audio states:
  * **`MATCH` (Bright Green Border + Chime + Tamil Confirmation):** Safe to take.
  * **`UNCERTAIN` (Amber Border + Gentle Tamil Prompt):** Lighting/angle unclear—hold strip closer.
  * **`MISMATCH` (Bright Red Border + Urgent Tamil Warning Audio):** Wrong medicine strip—stop and check with caregiver/pharmacist.

### Stage 5: Dose Confirmation & Caregiver Alert Loop
* Patient taps the oversized **Green Checkmark** (dose taken) or **Red Cross** (skipped / confused / wrong strip).
* **Caregiver Dashboard** updates immediately with a clear, high-contrast timeline showing taken doses, skipped doses, and any `MISMATCH` safety alerts along with the exact tablet strip thumbnail and timestamp.

---

## 3. Technical Stack & Existing Workspace Assets

### Workspace Directory (`~\desktop\marundhumitra`)
* `.env` — Contains `ADAPTION_API_KEY`, `GEMINI_API_KEY`, and `ELEVENLABS_API_KEY`.
* `marundhumitra_rx.jsonl` — 20-row custom dataset of Indian prescription shorthand, safety flags, and Tamil/Hindi voice strings already uploaded to Adaption.
* `sample/` — Sample prescription images for instant testing and offline/online demo fallback.
* `6b1c2086337be_marundhumitra_unscript*.pptx` — Round 1 pitch deck for reference.

### Windows Environment & Execution Rules (MANDATORY)
* **Python Virtual Environment:** Always execute Python commands using the pre-configured short-path virtual environment at `C:\mm\.venv\Scripts\python.exe` (e.g., `C:\mm\.venv\Scripts\python.exe -m pip install ...` and `C:\mm\.venv\Scripts\python.exe -m uvicorn ...`).
* **Device Guard Workaround:** Never invoke bare `pip.exe` or `uvicorn.exe` directly, as Windows Device Guard blocks unsigned `.exe` wrappers in `Scripts\`. Always use `python -m <module>`.
* **Security:** Load all API keys strictly from `.env` on the backend; never expose secret keys in client-side frontend code.

---

## 4. Required Implementation Deliverables for Claude Code

1. **Automatic Tablet & Blister-Pack Image Generator (`backend/strip_generator.py` + Frontend SVG fallback):**
   * Generates crisp, realistic blister-pack PNG/DataURL images for every extracted medicine (varying foil color, pill shape—round, oval, capsule—pill color, and blister grid) so every medicine card and patient card has a distinct visual strip reference even without an uploaded strip photo.
   * Pre-generates 3 sample strip PNGs into `sample/strips/` for instant demo loading.

2. **FastAPI Backend (`backend/main.py`):**
   * `GET /health` — Health check endpoint.
   * `GET /demo-sample` — Loads a sample prescription from `sample/` + generated strip images for a guaranteed 1-click end-to-end demo.
   * `POST /analyze-rx` — Runs Gemini Vision OCR -> Adaption shorthand normalization, safety flagging, and Tamil/Hindi voice text generation -> attaches generated blister-pack reference images. Includes graceful fallback logic if an external call times out.
   * `POST /verify-strip` — Compares live/uploaded strip photo against expected medicine using Gemini Vision (`MATCH` | `UNCERTAIN` | `MISMATCH` + `tamil_alert`).
   * `POST /tts` — Generates playable Tamil/Hindi MP3 audio via ElevenLabs (`eleven_multilingual_v2`), with browser TTS fallback.

3. **High-Legibility React / Vite Frontend (`frontend/`):**
   * **Design System:** Clean off-white background (`#F8FAFC`), deep slate high-contrast text (`#0F172A`), large readable fonts (`16px+` body, `20px+` headings), generous spacing, and WCAG AAA contrast.
   * **Top Role Switcher (3 Views):**
     1. **Pharmacist Console:** Upload Rx + strip photo (or click **"Load Demo Sample"**), edit extracted medicines, inspect red/amber safety flags, preview generated blister packs, and click **"Approve & Publish to Patient"**.
     2. **Zero-Text Patient Screen:** **Strictly zero text, letters, or numbers** anywhere in the patient viewport—only visual time/meal icons, tablet strip photo, Speaker button (Tamil/Hindi audio), Camera Strip-Check button (Green/Amber/Red state), and oversized Green Check / Red Cross buttons. Also includes quick stage-demo trigger buttons (icon-only or in a separate presenter bar outside the patient frame) to test Match vs. Mismatch live.
     3. **Caregiver Dashboard:** Clean, high-contrast adherence log displaying confirmed vs. skipped/mismatch events, strip thumbnails, and alert badges.