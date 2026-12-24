# Wardrobe

Digital wardrobe on the user's Raspberry Pi. Its address is in `.env` (git-ignored); this repo is public, so keep addresses,
photos and personal data out of it. The app has no login, so never expose it to the internet.

- `app/main.py`: FastAPI + SQLite. `app/static/`: plain JS UI, no build step.
- `tools/wardrobe.py`: the CLI to read and change live data. Use it, not SQL on the Pi.
- Item status: `pending` waits for a product photo, `ready` has one, `source` is a processed photo that the UI hides.
  `retired` clothes stay in the database but are left out of the wardrobe and suggestions.
- `deploy.sh`: copies the code to `~/wardrobe` on the Pi and rebuilds. Live data is `~/wardrobe/data` there; never delete it.
- Tests: `python -m pytest tests`.
- Local run: `WARDROBE_DATA=data python -m uvicorn app.main:app --port 8490`, with `WARDROBE_URL=http://127.0.0.1:8490` for the CLI.

Skills: `/process-clothes` (photos to product shots via Gemini in Chrome), `/suggest-outfits`.
