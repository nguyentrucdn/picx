"""Check every model in models/catalog.json: download it, compare size and sha256, run it on test photos, and make a
contact sheet to look at. Development only.

    uv run python scripts/check_models.py --out /some/scratch/dir [--photos a.jpg b.jpg] [--fill]

--fill writes the measured bytes and sha256 back into the catalog for entries whose sha256 is all zeros (new entries).
"""

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from picx_engine.stylize import stylize  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "models" / "catalog.json"


def fetch(url: str, dest: Path) -> bytes:
    if not dest.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "picx-model-check"})
        with urllib.request.urlopen(req, timeout=120) as r:
            dest.write_bytes(r.read())
    return dest.read_bytes()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--photos", nargs="*", default=[])
    ap.add_argument("--fill", action="store_true")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    cat = json.loads(CATALOG.read_text())
    photos = [Path(p) for p in a.photos] or [ROOT / "models" / "source.jpg"]
    rows: list[tuple[str, list[Path]]] = []
    ok = True
    for m in cat["models"]:
        data = fetch(m["url"], out / f"{m['id']}.onnx")
        sha = hashlib.sha256(data).hexdigest()
        if a.fill and set(m["sha256"]) == {"0"}:
            m["sha256"], m["bytes"] = sha, len(data)
        good = sha == m["sha256"] and len(data) == m["bytes"]
        ok &= good
        results = []
        for i, p in enumerate(photos):
            dest = out / f"{m['id']}-{i}.png"
            try:
                stylize(str(p), str(out / f"{m['id']}.onnx"), m["recipe"], str(dest), str(photos[0]) if m["recipe"].get("styleImage") else None)
                results.append(dest)
            except Exception as e:  # noqa: BLE001
                ok = False
                print(f"  {m['id']}: {type(e).__name__}: {e}")
        print(f"{'ok ' if good else 'BAD'} {m['id']}  {len(data)} bytes  sha256 {sha}")
        rows.append((m["id"], results))
    if a.fill:
        CATALOG.write_text(json.dumps(cat, indent=2, ensure_ascii=False) + "\n")
    cell = 220
    sheet = Image.new("RGB", (cell * (1 + max(1, len(photos))), cell * len(rows)), "white")
    d = ImageDraw.Draw(sheet)
    for r, (mid, results) in enumerate(rows):
        d.text((8, r * cell + cell // 2), mid, fill="black")
        for c, f in enumerate(results):
            im = Image.open(f)
            im.thumbnail((cell - 8, cell - 8))
            sheet.paste(im, ((c + 1) * cell + 4, r * cell + 4))
    sheet.save(out / "contact-sheet.jpg", quality=88)
    print(f"contact sheet: {out / 'contact-sheet.jpg'}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
