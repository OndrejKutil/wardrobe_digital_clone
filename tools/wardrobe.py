"""Command line client for the wardrobe API, used by Claude Code. Standard library only.

  pending [--pull]        items waiting for a product photo; --pull saves the photos to inbox/
  items [--all]           clothes in use, compact; --all adds retired ones and source photos
  add FILE < fields.json  add a garment from an image that already is a product photo
  photo-done ID...        mark photos as processed once their garments are separate items
  set ID < fields.json    update an item's fields
  product ID FILE         upload the generated product photo (marks the item ready)
  outfits                 all outfits
  suggest < outfits.json  add one outfit or a list; they show up as suggestions to keep or drop
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INBOX = ROOT / "inbox"
ENV = ROOT / ".env"
_file = dict(line.strip().split("=", 1) for line in ENV.read_text().splitlines() if "=" in line) if ENV.exists() else {}
BASE = (os.environ.get("WARDROBE_URL") or _file.get("WARDROBE_URL") or "http://127.0.0.1:8490").rstrip("/")


def call(method, path, body=None, content_type="application/json"):
    if body is not None and not isinstance(body, bytes):
        body = json.dumps(body).encode()
    req = urllib.request.Request(BASE + path, data=body, method=method, headers={"Content-Type": content_type})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            data = res.read()
            return json.loads(data) if "json" in res.headers.get("Content-Type", "") else data
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path}: {e.code} {e.read().decode()}")
    except urllib.error.URLError as e:
        sys.exit(f"Cannot reach {BASE}: {e.reason}")


def upload(path, file):
    boundary = uuid.uuid4().hex
    head = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="upload"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n").encode()
    body = head + Path(file).read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    return call("POST", path, body, f"multipart/form-data; boundary={boundary}")


def show(rows):
    drop = ("original_thumb", "product_thumb", "created_at", "original", "product")
    for r in rows if isinstance(rows, list) else [rows]:
        print(json.dumps({k: v for k, v in r.items() if k not in drop and v not in ("", [], None, False)}, ensure_ascii=False))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("pending").add_argument("--pull", action="store_true")
    sub.add_parser("items").add_argument("--all", action="store_true")
    sub.add_parser("add").add_argument("file")
    sub.add_parser("photo-done").add_argument("id", type=int, nargs="+")
    sub.add_parser("set").add_argument("id", type=int)
    s = sub.add_parser("product")
    s.add_argument("id", type=int)
    s.add_argument("file")
    sub.add_parser("outfits")
    sub.add_parser("suggest")
    a = p.parse_args()
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")

    if a.cmd == "pending":
        rows = call("GET", "/api/items?status=pending")
        show(rows)
        if a.pull:
            INBOX.mkdir(exist_ok=True)
            for r in rows:
                file = INBOX / f"{r['id']}.jpg"
                file.write_bytes(call("GET", r["original"]))
                print(file)
        print(f"{len(rows)} pending", file=sys.stderr)
    elif a.cmd == "items":
        show([i for i in call("GET", "/api/items") if a.all or not i["retired"] and i["status"] != "source"])
    elif a.cmd == "add":
        fields = json.load(sys.stdin)
        item = upload("/api/items", a.file)
        call("PATCH", f"/api/items/{item['id']}", fields)
        show(upload(f"/api/items/{item['id']}/product", a.file))
    elif a.cmd == "photo-done":
        for i in a.id:
            show(call("PATCH", f"/api/items/{i}", {"status": "source"}))
    elif a.cmd == "set":
        show(call("PATCH", f"/api/items/{a.id}", json.load(sys.stdin)))
    elif a.cmd == "product":
        show(upload(f"/api/items/{a.id}/product", a.file))
    elif a.cmd == "outfits":
        show(call("GET", "/api/outfits"))
    elif a.cmd == "suggest":
        data = json.load(sys.stdin)
        for o in data if isinstance(data, list) else [data]:
            show(call("POST", "/api/outfits", {**o, "source": "claude", "saved": False}))


if __name__ == "__main__":
    main()
