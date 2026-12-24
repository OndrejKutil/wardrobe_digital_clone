---
name: process-clothes
description: Turn newly uploaded clothing photos into e-shop style product photos with Gemini in the user's Chrome, and fill in each item's details. Use when the user says to process, generate or clean up new clothes or photos.
---

1. `python tools/wardrobe.py pending --pull` lists waiting items and saves each photo as `inbox/<id>.jpg`.
   None waiting: say so and stop.
2. Read each `inbox/<id>.jpg`. If it shows one garment, use it as is. If it shows the user wearing several pieces:
   - List the distinct garments over all photos and check them against `items`; the same piece often appears twice.
     Dark navy looks black in bad light. If unsure whether two are the same, ask.
   - Crop each garment from its best photos with Pillow. Keep faces and other people out, and paint over name badges.
     Several crops of one garment can go to Gemini together.
   - Add each garment as its own item: `curl -F "file=@crop.jpg" "$URL/api/items"` (URL is `WARDROBE_URL` in `.env`).
   - When its garments are done, `python tools/wardrobe.py photo-done <id>` hides the full photo. Do not delete it.
   - Mirror selfies are reversed: chest logos belong on the wearer's left, the right side of the image. Say so in the
     prompt, or flip the result.

   Then set the details:

   ```bash
   python tools/wardrobe.py set 12 <<'JSON'
   {"name": "Navy oxford shirt", "category": "tops", "type": "shirt", "colors": ["navy"],
    "seasons": ["spring", "autumn"], "pattern": "solid", "material": "cotton", "formality": 3}
   JSON
   ```

   - category: tops, layers (sweater, hoodie, cardigan, vest), outerwear (coats and suit jackets), bottoms, onepiece, shoes, bags, accessories (tie, pocket square, belt)
   - A suit is separate items (jacket, trousers) with the same `set_name`, e.g. "Navy suit". Ties and pocket squares are
     not part of the set.
   - colors, main one first: black white grey navy blue "light blue" green olive beige brown red burgundy pink
     purple yellow orange multi
   - seasons: spring summer autumn winter. formality: 1 lounge/sport, 2 casual, 3 smart casual, 4 business, 5 formal
   - Fill brand and material only when visible (a label, a logo, obvious denim or knit). Leave out guesses.
   - Keep any value the user already entered.
3. Start `python tools/watch_downloads.py` in the background. It copies each download to `inbox/dl/` in order, because
   Chrome opens a "Save as" window and deletes the file when the user cancels it. They can cancel every window.
   Then open up to three tabs on https://gemini.google.com/image, one garment per NEW chat (old images leak into the
   next result). Attach the crop with file_upload on the hidden file input, click into the prompt box, type the prompt,
   press Enter. It takes about 30 seconds. Name the garment and its visible details in the prompt.
   A plain garment the user only describes needs no photo: generate it from text, then `wardrobe.py add FILE`.
   An item with a `redo_note` already has a product photo: reopen its old chat, or attach the current product photo, and ask
   for that one change.
4. Download through the image's "..." menu, one at a time, about 10 seconds apart. Read the result next to the original.
   Check colour, logo and print text, buttons, pockets, collar, length. If something is wrong, correct it in the
   same chat, at most twice, then skip the item and report it. Whiten the background if it is not 255.
5. `python tools/wardrobe.py product <id> <file>`, then delete that `inbox/<id>.jpg`. Upload each item before
   starting the next, so an interrupted run loses nothing: anything not uploaded stays pending.
6. Report: done, skipped and why.

If Gemini shows a login, a captcha or a usage limit, stop and tell the user. Do not work around it.

## Prompt

> Turn this photo into a professional e-commerce product photo of the exact same garment. Keep it faithful: same
> colour, fabric texture, pattern, logos, text, buttons, zips, pockets, stitching and proportions. Do not add,
> remove or redesign anything. Clean and freshly ironed, no wrinkles, lint or stains. Front view, centred,
> laid flat with natural symmetric shape (shoes: a pair, three-quarter side view). No person, mannequin, hanger, props or text.
> Pure white #FFFFFF background filling the whole frame, soft even studio light, only a very faint shadow at the
> edges so that light garments stay visible. The entire garment is in frame. Portrait 4:5.
