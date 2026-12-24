#!/usr/bin/env bash
# Copy the app to the Pi and rebuild it there. Never touches ~/wardrobe/data's contents.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] && . ./.env
PI="${WARDROBE_PI:?Set WARDROBE_PI in .env, see .env.example}"
tar cz --exclude=__pycache__ app Dockerfile docker-compose.yml requirements.txt .dockerignore |
  ssh "$PI" 'mkdir -p ~/wardrobe/data && tar xz -C ~/wardrobe && cd ~/wardrobe && docker compose up -d --build'
