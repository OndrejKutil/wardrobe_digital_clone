"""Wardrobe: a small API over SQLite and an image folder, plus the static UI."""
import io
import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Literal

import pillow_heif
from fastapi import FastAPI, File, HTTPException, Response, UploadFile
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageChops, ImageOps
from pydantic import BaseModel, ConfigDict, Field

pillow_heif.register_heif_opener()  # iPhone photos

DATA = Path(os.environ.get("WARDROBE_DATA", "data")).resolve()
MEDIA = DATA / "media"
MEDIA.mkdir(parents=True, exist_ok=True)
STATIC = Path(__file__).parent / "static"

Category = Literal["tops", "layers", "outerwear", "bottoms", "onepiece", "shoes", "bags", "accessories"]
# pending: waits for a product photo. ready: has one. source: a photo whose garments became their own items.
Status = Literal["pending", "ready", "source"]
Season = Literal["spring", "summer", "autumn", "winter"]
Color = Literal["black", "white", "grey", "navy", "blue", "light blue", "green", "olive", "beige",
                "brown", "red", "burgundy", "pink", "purple", "yellow", "orange", "multi"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  category TEXT,
  type TEXT NOT NULL DEFAULT '',
  colors TEXT NOT NULL DEFAULT '[]',
  seasons TEXT NOT NULL DEFAULT '[]',
  pattern TEXT NOT NULL DEFAULT '',
  material TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  formality INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  redo_note TEXT NOT NULL DEFAULT '',
  original TEXT NOT NULL,
  product TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS outfits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  occasion TEXT NOT NULL DEFAULT '',
  seasons TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'me',
  saved INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS outfit_items (
  outfit_id INTEGER NOT NULL REFERENCES outfits(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (outfit_id, item_id)
);
"""


@contextmanager
def db():
    con = sqlite3.connect(DATA / "wardrobe.db", timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        with con:  # commit, or roll back on an exception
            yield con
    finally:
        con.close()


with db() as _con:
    _con.executescript(SCHEMA)
    for _table, _column, _type in (("items", "retired", "INTEGER NOT NULL DEFAULT 0"),
                                   ("outfits", "favorite", "INTEGER NOT NULL DEFAULT 0"),
                                   ("items", "set_name", "TEXT NOT NULL DEFAULT ''")):
        if _column not in [c["name"] for c in _con.execute(f"PRAGMA table_info({_table})")]:
            _con.execute(f"ALTER TABLE {_table} ADD COLUMN {_column} {_type}")


# ---------- images ----------

def read_image(upload: UploadFile) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(upload.file.read()))
        img = ImageOps.exif_transpose(img)
        if img.mode in ("RGBA", "LA", "P"):
            img = img.convert("RGBA")
            white = Image.new("RGBA", img.size, "white")
            img = Image.alpha_composite(white, img)
        return img.convert("RGB")
    except Exception as exc:
        raise HTTPException(400, f"{upload.filename}: not a readable image") from exc


def trim(img: Image.Image) -> Image.Image:
    """Crop a near-white border so every garment fills its tile equally."""
    diff = ImageChops.difference(img, Image.new("RGB", img.size, "white")).convert("L")
    box = diff.point(lambda p: 255 if p > 14 else 0).getbbox()
    if not box:
        return img
    pad = round(max(box[2] - box[0], box[3] - box[1]) * 0.03)
    return img.crop((max(box[0] - pad, 0), max(box[1] - pad, 0),
                     min(box[2] + pad, img.width), min(box[3] + pad, img.height)))


def store(img: Image.Image, max_side: int) -> str:
    """Save a full image and a thumbnail. Re-encoding also drops EXIF, GPS included."""
    name = uuid.uuid4().hex
    full = img.copy()
    full.thumbnail((max_side, max_side))
    full.save(MEDIA / f"{name}.jpg", quality=90)
    img = img.copy()
    img.thumbnail((640, 640))
    img.save(MEDIA / f"{name}_t.jpg", quality=84)
    return name


def unlink(*names):
    for name in names:
        if name:
            (MEDIA / f"{name}.jpg").unlink(missing_ok=True)
            (MEDIA / f"{name}_t.jpg").unlink(missing_ok=True)


# ---------- models ----------

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ItemPatch(Strict):
    name: str = ""
    category: Category | None = None
    type: str = ""
    colors: list[Color] = []
    seasons: list[Season] = []
    pattern: str = ""
    material: str = ""
    brand: str = ""
    formality: int | None = Field(None, ge=1, le=5)
    notes: str = ""
    status: Status = "pending"
    retired: bool = False
    set_name: str = ""  # pieces that belong together, such as a suit, share this
    redo_note: str = ""


class OutfitIn(Strict):
    name: str = Field(min_length=1)
    item_ids: list[int] = Field(min_length=1)
    occasion: str = ""
    seasons: list[Season] = []
    note: str = ""
    source: Literal["me", "claude"] = "me"
    saved: bool = True
    favorite: bool = False


class OutfitPatch(Strict):
    name: str = Field("x", min_length=1)
    item_ids: list[int] = Field([1], min_length=1)
    occasion: str = ""
    seasons: list[Season] = []
    note: str = ""
    saved: bool = True
    favorite: bool = False


def item_out(row) -> dict:
    d = dict(row)
    d["retired"] = bool(d["retired"])
    d["colors"], d["seasons"] = json.loads(d["colors"]), json.loads(d["seasons"])
    for key in ("original", "product"):
        name = d[key]
        d[key] = f"/media/{name}.jpg" if name else None
        d[f"{key}_thumb"] = f"/media/{name}_t.jpg" if name else None
    return d


def get_item_row(con, item_id: int):
    row = con.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    if not row:
        raise HTTPException(404, f"No item {item_id}")
    return row


def outfits_out(con, outfit_id: int | None = None) -> list[dict]:
    where, args = ("WHERE id = ?", (outfit_id,)) if outfit_id is not None else ("", ())
    rows = con.execute(f"SELECT * FROM outfits {where} ORDER BY id DESC", args).fetchall()
    if outfit_id is not None and not rows:
        raise HTTPException(404, f"No outfit {outfit_id}")
    members: dict[int, list[int]] = {}
    for r in con.execute("SELECT outfit_id, item_id FROM outfit_items ORDER BY position"):
        members.setdefault(r["outfit_id"], []).append(r["item_id"])
    return [{**dict(r), "seasons": json.loads(r["seasons"]), "saved": bool(r["saved"]), "favorite": bool(r["favorite"]),
             "item_ids": members.get(r["id"], [])} for r in rows]


def set_members(con, outfit_id: int, item_ids: list[int]):
    ids = list(dict.fromkeys(item_ids))
    for item_id in ids:
        get_item_row(con, item_id)
    con.execute("DELETE FROM outfit_items WHERE outfit_id = ?", (outfit_id,))
    con.executemany("INSERT INTO outfit_items VALUES (?, ?, ?)",
                    [(outfit_id, item_id, n) for n, item_id in enumerate(ids)])


def update(con, table: str, row_id: int, fields: dict):
    # Column names come from the pydantic models, never from the request.
    if fields:
        values = [json.dumps(v) if isinstance(v, list) else v for v in fields.values()]
        con.execute(f"UPDATE {table} SET {', '.join(f'{k} = ?' for k in fields)} WHERE id = ?",
                    (*values, row_id))


# ---------- API ----------

app = FastAPI(title="Wardrobe")


@app.middleware("http")
async def cache_headers(request, call_next):
    """Images never change under one name. Everything else is checked on each load, so updates show at once."""
    res = await call_next(request)
    image = request.url.path.startswith("/media/") and res.status_code == 200
    res.headers["Cache-Control"] = "private, max-age=31536000, immutable" if image else "no-cache"
    return res


@app.get("/api/health")
def health():
    with db() as con:
        con.execute("SELECT 1")
    return {"ok": True}


@app.get("/api/items")
def list_items(status: Status | None = None):
    with db() as con:
        rows = con.execute("SELECT * FROM items WHERE ? IS NULL OR status = ? ORDER BY id DESC",
                           (status, status)).fetchall()
        return [item_out(r) for r in rows]


@app.post("/api/items", status_code=201)
def add_item(file: UploadFile = File()):
    """One photo makes one item. The UI sends a batch as separate requests."""
    name = store(read_image(file), 2000)
    with db() as con:
        cur = con.execute("INSERT INTO items (original) VALUES (?)", (name,))
        return item_out(get_item_row(con, cur.lastrowid))


@app.patch("/api/items/{item_id}")
def patch_item(item_id: int, patch: ItemPatch):
    with db() as con:
        get_item_row(con, item_id)
        update(con, "items", item_id, patch.model_dump(exclude_unset=True))
        return item_out(get_item_row(con, item_id))


@app.post("/api/items/{item_id}/product")
def set_product(item_id: int, file: UploadFile = File()):
    with db() as con:
        old = get_item_row(con, item_id)["product"]
    name = store(trim(read_image(file)), 1600)
    with db() as con:
        con.execute("UPDATE items SET product = ?, status = 'ready', redo_note = '' WHERE id = ?",
                    (name, item_id))
        out = item_out(get_item_row(con, item_id))
    unlink(old)
    return out


@app.delete("/api/items/{item_id}", status_code=204)
def delete_item(item_id: int):
    with db() as con:
        row = get_item_row(con, item_id)
        con.execute("DELETE FROM items WHERE id = ?", (item_id,))
        con.execute("DELETE FROM outfits WHERE id NOT IN (SELECT outfit_id FROM outfit_items)")
    unlink(row["original"], row["product"])
    return Response(status_code=204)


@app.get("/api/outfits")
def list_outfits():
    with db() as con:
        return outfits_out(con)


@app.post("/api/outfits", status_code=201)
def add_outfit(outfit: OutfitIn):
    with db() as con:
        cur = con.execute(
            "INSERT INTO outfits (name, occasion, seasons, note, source, saved, favorite) VALUES (?,?,?,?,?,?,?)",
            (outfit.name, outfit.occasion, json.dumps(outfit.seasons), outfit.note, outfit.source, outfit.saved,
             outfit.favorite))
        set_members(con, cur.lastrowid, outfit.item_ids)
        return outfits_out(con, cur.lastrowid)[0]


@app.patch("/api/outfits/{outfit_id}")
def patch_outfit(outfit_id: int, patch: OutfitPatch):
    fields = patch.model_dump(exclude_unset=True)
    item_ids = fields.pop("item_ids", None)
    with db() as con:
        outfits_out(con, outfit_id)
        update(con, "outfits", outfit_id, fields)
        if item_ids is not None:
            set_members(con, outfit_id, item_ids)
        return outfits_out(con, outfit_id)[0]


@app.delete("/api/outfits/{outfit_id}", status_code=204)
def delete_outfit(outfit_id: int):
    with db() as con:
        outfits_out(con, outfit_id)
        con.execute("DELETE FROM outfits WHERE id = ?", (outfit_id,))
    return Response(status_code=204)


@app.get("/api/export")
def export():
    """Everything but the pictures, as one JSON document."""
    with db() as con:
        items = [item_out(r) for r in con.execute("SELECT * FROM items ORDER BY id")]
        return {"items": items, "outfits": outfits_out(con)}


app.mount("/media", StaticFiles(directory=MEDIA), name="media")
app.mount("/", StaticFiles(directory=STATIC, html=True), name="ui")
