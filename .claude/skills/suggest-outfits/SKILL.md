---
name: suggest-outfits
description: Suggest outfits from the user's own wardrobe and send them to the app. Use when the user asks for outfits, what to wear, or what goes with a garment.
---

1. `python tools/wardrobe.py items` and `python tools/wardrobe.py outfits`. Saved outfits show the user's taste, `favorite` ones most;
   do not repeat an existing combination.
2. Use what the user said (occasion, weather, a garment to build around). If they said nothing, make 5 for the
   current season across different occasions. Do not ask first.
3. Compose from item ids that exist. Items with the same `set_name` (a suit) are worn together, with a shirt; add a tie,
   pocket square and belt when the occasion is formal. Each outfit needs tops + bottoms or a onepiece, and shoes if there are any.
   Keep formality within about one step, one or two accent colours, at most one busy pattern. For winter add a layer
   or outerwear. If the names leave doubt about a pairing, look at the pictures (`product` or `original` paths in `/api/items`).
4. Send them. They appear under Suggestions, where the user keeps or drops each one:

   ```bash
   python tools/wardrobe.py suggest <<'JSON'
   [{"name": "Friday dinner", "item_ids": [12, 4, 9], "occasion": "dinner", "seasons": ["autumn", "winter"],
     "note": "The burgundy knit is the only colour, so everything else stays dark."}]
   JSON
   ```

   `note` is one plain sentence on why it works.
5. List them briefly. If the wardrobe lacks something that would unlock many outfits, say so in one line.
