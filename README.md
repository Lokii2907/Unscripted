# MarundhuMitra — See. Hear. Take safely.
Unscripted '26 · Track 02 · Care for Patients Who Can't Read

## Run
```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```
| Service  | URL                          |
|----------|------------------------------|
| Frontend | http://127.0.0.1:5173        |
| Backend  | http://127.0.0.1:8000 (`/docs`, `/health`) |

Deep links: `#pharmacist`, `#patient`, `#caregiver`. Logs: `backend/.cache/*.log`.
Python is always invoked as `C:\mm\.venv\Scripts\python.exe -m ...` (Device Guard blocks `pip.exe` / `uvicorn.exe`).

## 2-minute demo script
1. **Pharmacist Console → Load Demo Sample.** 3 medicines appear with blister packs and amber flags.
2. Tick **Reviewed** on each flag (the publish button stays disabled until you do), then **Approve & Publish to Patient**.
3. **Patient Screen** (zero text): tap the speaker (ElevenLabs Tamil; browser TTS fallback). Use the round buttons under the phone frame to force
   green / amber / red, or tap the image icon and pick `sample/strips/strip_pan40.png` (right strip for Pan, evening/morning slot) vs
   `strip_wrong_example.png` (wrong) for a **real Gemini Vision** check. Select the Pan card first (morning slot). Tap the big ✓ or ✕.
4. **Caregiver Dashboard**: events, wrong-strip alert with expected vs shown thumbnails, adherence.

## Endpoints
`GET /health` · `GET /demo-sample` · `POST /analyze-rx` (Gemini → rules + Adaption → voice + blister packs) · `POST /verify-strip` ·
`POST /tts` · plus `POST /preview`, `POST /publish`, `GET /published`, `POST|GET /events`, `POST /events/clear`, `POST /reset`.

## Design notes
- Keys live only in `.env`, read by the backend. The browser never sees them.
- `UNCERTAIN` is the fail-safe: any verification error, non-strip photo, or low confidence never turns into a green MATCH.
- The patient's ✓ is blocked while the last strip check was a MISMATCH.
- `/demo-sample` uses a curated reading of sample Rx #1 (so the demo can't fail) but still runs the live rule engine, Adaption and strip generator.
- Patient view: no text nodes, no SVG `<text>`, no toasts (verified by an automated browser test).
# Unscripted
