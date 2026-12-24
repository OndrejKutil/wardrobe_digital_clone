import io
import os
import tempfile

os.environ["WARDROBE_DATA"] = tempfile.mkdtemp()

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.main import MEDIA, app

c = TestClient(app)


def picture(size=(400, 500), box=(150, 200, 250, 300), **save):
    img = Image.new("RGB", size, "white")
    ImageDraw.Draw(img).rectangle(box, fill="navy")
    buf = io.BytesIO()
    img.save(buf, save.pop("format", "PNG"), **save)
    return buf.getvalue()


def add():
    r = c.post("/api/items", files={"file": ("a.png", picture())})
    assert r.status_code == 201
    return r.json()["id"]


def test_item_lifecycle():
    i = add()
    assert i in [x["id"] for x in c.get("/api/items?status=pending").json()]
    r = c.patch(f"/api/items/{i}", json={"name": "Shirt", "category": "tops", "colors": ["navy"]}).json()
    assert (r["name"], r["colors"], r["status"]) == ("Shirt", ["navy"], "pending")
    r = c.post(f"/api/items/{i}/product", files={"file": ("p.png", picture())}).json()
    assert r["status"] == "ready" and r["name"] == "Shirt"
    img = Image.open(io.BytesIO(c.get(r["product"]).content))
    assert img.width < 120  # white border trimmed
    again = c.post(f"/api/items/{i}/product", files={"file": ("p.png", picture())}).json()
    assert c.get(r["product"]).status_code == 404 and c.get(again["product"]).status_code == 200


def test_exif_is_dropped_and_rotation_applied():
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x010F] = "PhoneMaker"
    r = c.post("/api/items", files={"file": ("a.jpg", picture(format="JPEG", exif=exif))}).json()
    img = Image.open(io.BytesIO(c.get(r["original"]).content))
    assert img.size == (500, 400) and not dict(img.getexif())


def test_rejects_bad_input():
    assert c.post("/api/items", files={"file": ("a.txt", b"hello")}).status_code == 400
    i = add()
    assert c.patch(f"/api/items/{i}", json={"category": "hats"}).status_code == 422
    assert c.patch(f"/api/items/{i}", json={"original": "x"}).status_code == 422
    assert c.patch("/api/items/99999", json={"name": "x"}).status_code == 404


def test_outfits():
    a, b = add(), add()
    assert c.post("/api/outfits", json={"name": "x", "item_ids": [a, 99999]}).status_code == 404
    assert c.get("/api/outfits").json() == []  # rolled back
    o = c.post("/api/outfits", json={"name": "x", "item_ids": [b, a], "saved": False, "source": "claude"}).json()
    assert o["item_ids"] == [b, a] and o["saved"] is False
    o = c.patch(f"/api/outfits/{o['id']}", json={"saved": True}).json()
    assert o["saved"] is True and o["name"] == "x" and o["item_ids"] == [b, a]
    c.delete(f"/api/items/{a}")
    assert c.get("/api/outfits").json()[0]["item_ids"] == [b]
    c.delete(f"/api/items/{b}")
    assert c.get("/api/outfits").json() == []


def test_delete_removes_files():
    before = len(list(MEDIA.iterdir()))
    i = add()
    assert len(list(MEDIA.iterdir())) == before + 2
    assert c.delete(f"/api/items/{i}").status_code == 204
    assert len(list(MEDIA.iterdir())) == before


def test_retire_favorite_and_source():
    i = add()
    assert c.patch(f"/api/items/{i}", json={"retired": True}).json()["retired"] is True
    assert c.patch(f"/api/items/{i}", json={"status": "source"}).json()["retired"] is True
    assert i not in [x["id"] for x in c.get("/api/items?status=pending").json()]
    assert c.patch(f"/api/items/{i}", json={"set_name": "Navy suit"}).json()["set_name"] == "Navy suit"
    o = c.post("/api/outfits", json={"name": "x", "item_ids": [i]}).json()
    assert o["favorite"] is False
    assert c.patch(f"/api/outfits/{o['id']}", json={"favorite": True}).json()["favorite"] is True


def test_old_database_is_migrated(tmp_path):
    import sqlite3, subprocess, sys
    con = sqlite3.connect(tmp_path / "wardrobe.db")
    con.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, original TEXT)")
    con.execute("INSERT INTO items (original) VALUES ('x')")
    con.commit()
    con.close()
    for _ in range(2):  # starting twice must be safe
        subprocess.run([sys.executable, "-c", "import app.main"], check=True,
                       env={**os.environ, "WARDROBE_DATA": str(tmp_path)})
    con = sqlite3.connect(tmp_path / "wardrobe.db")
    assert con.execute("SELECT original, retired, set_name FROM items").fetchall() == [("x", 0, "")]
    con.close()


def test_cache_headers():
    item = c.post("/api/items", files={"file": ("a.png", picture())}).json()
    assert "immutable" in c.get(item["original"]).headers["cache-control"]
    assert c.get("/").headers["cache-control"] == "no-cache"
    assert c.get("/media/missing.jpg").headers["cache-control"] == "no-cache"
