# MarundhuMitra — Claude Code Rules

## Project Context
- Hackathon: Unscripted '26 — Track 02 ("Care for Patients Who Can't Read").
- Full specification is in `PROJECT_SPEC.md` and the `.pptx` deck in this folder.
- API keys (`ADAPTION_API_KEY`, `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`) are in `.env`. Never hardcode secrets or expose them in frontend code.
- Sample prescription images are in `sample/`, and the Adaption dataset is `marundhumitra_rx.jsonl`.

## Windows Execution & Self-Healing Rules
- ALWAYS invoke Python tools via `C:\mm\.venv\Scripts\python.exe -m ...` (e.g., `C:\mm\.venv\Scripts\python.exe -m pip install ...` and `C:\mm\.venv\Scripts\python.exe -m uvicorn ...`). Never run bare `pip.exe` or `uvicorn.exe` (Windows Device Guard blocks them).
- If any package, import, build step, or endpoint test fails, automatically diagnose the error, install the missing dependency or apply a fallback, and retry until verified.

## Hard Product Constraints
- Auto-generate realistic tablet blister-pack visuals (and save sample PNGs to `sample/strips/`) so missing physical tablet photos never block the demo.
- **Zero-Text Patient View:** Strictly ZERO words, letters, or numbers anywhere on the patient screen—only icons, blister-pack photos, audio playback, camera strip check, and green check / red cross buttons.
- Maintain high-contrast, legible typography and spacing on the Pharmacist and Caregiver screens.