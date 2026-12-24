# Wardrobe

A digital copy of your wardrobe that runs at home on a Raspberry Pi. Photograph your clothes, turn the photos into clean
product shots with AI, and put outfits together on your phone.

- **Clothes** by category, with search and filters for colour and season. Retire what you no longer wear.
- **Outfits** laid out as a flat lay. Build them by hand, shuffle for ideas, save your favourites.
- **Claude Code does the AI part.** `/process-clothes` finds the garments in new photos and creates product shots with
  Gemini in your browser. `/suggest-outfits` proposes combinations that you keep or drop in the app.

FastAPI, SQLite and plain JavaScript. No build step and no accounts.

## Run it

```bash
docker compose up -d --build     # http://localhost:8490
```

Everything lives in `./data` (the database and the images), so that is the folder to back up.

**There is no login.** Keep it on your home network or a VPN such as Tailscale.

To run it on a Pi, copy `.env.example` to `.env`, fill in the address, and run `./deploy.sh`.

## Develop

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt pytest httpx
python -m pytest tests
python -m uvicorn app.main:app --reload --port 8490
```

`python tools/wardrobe.py --help` lists the commands that Claude uses.
