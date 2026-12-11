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

import numpy as np
from PIL import Image, ImageDraw, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from picx_engine.aitools import (  # noqa: E402
    colorize, deblur, depth, erase, face_parts_mask, make_mask, read_text, restore_faces, select, upscale,
)
from picx_engine.models import Models  # noqa: E402
from picx_engine.stylize import stylize  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "models" / "catalog.json"


def fetch(url: str, dest: Path) -> bytes:
    if not dest.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "picx-model-check"})
        with urllib.request.urlopen(req, timeout=120) as r:
            dest.write_bytes(r.read())
    return dest.read_bytes()


_face_models = None


def _faces() -> Models:
    """picx's bundled face detector, loaded once."""
    global _face_models
    if _face_models is None:
        _face_models = Models(str(ROOT / "engine" / "models"))
    return _face_models


def run(m: dict, model: Path, photo: Path, dest: Path, style_photo: Path) -> None:
    """Run the model on the photo as picx would, and write a picture of the result to look at."""
    r, use = m["recipe"], m["use"]
    shown = ImageOps.exif_transpose(Image.open(photo)).convert("RGB")
    if use == "style":
        stylize(str(photo), str(model), r, str(dest), str(style_photo) if r.get("styleImage") else None)
    elif use == "mask":
        # every part, each in its own colour
        out = shown.copy()
        for i, part in enumerate(m.get("parts", [])):
            if r.get("faces"):
                face_parts_mask(str(photo), str(model), r, [part["classes"]], str(dest), _faces().detect)
            else:
                make_mask(str(photo), str(model), r, [part["classes"]], str(dest))
            mask = Image.open(dest).resize(shown.size)
            hue = Image.new("RGB", shown.size, [(255, 40, 40), (40, 200, 60), (60, 90, 255), (255, 200, 0), (200, 60, 255), (0, 210, 210)][i % 6])
            out = Image.composite(Image.blend(out, hue, 0.5), out, mask.point(lambda v: v // 2))
        out.save(dest)
    elif use == "colorize":
        grey = dest.with_suffix(".grey.jpg")
        shown.convert("L").save(grey)
        colorize(str(grey), str(model), r, str(dest))
    elif use == "erase":
        # a stroke across the upper middle of the picture
        stroke = {"pts": [[0.45, 0.3], [0.55, 0.3]], "r": 0.03, "amount": 1}
        box = erase(str(photo), str(model), r, [stroke], str(dest))
        patch = Image.open(dest)
        shown.paste(patch, (round(box["x"] * shown.width), round(box["y"] * shown.height)), patch)
        shown.save(dest)
    elif use == "select":
        # a click in the middle: the model's best candidate, in red
        r_ = select(str(photo), str(model), r, [{"x": 0.5, "y": 0.55, "on": True}], str(dest))
        mask = Image.open(f"{dest}-{r_['best']}.png").resize(shown.size)
        red = Image.blend(shown, Image.new("RGB", shown.size, (255, 40, 40)), 0.55)
        Image.composite(red, shown, mask).save(dest)
    elif use == "depth":
        depth(str(photo), str(model), r, str(dest))
    elif use == "deblur":
        # the middle of the photo shaken sideways, then fixed: shaken on the left, fixed on the right
        w, h = shown.size
        crop = shown.crop((w // 2 - 128, h // 2 - 128, w // 2 + 128, h // 2 + 128))
        a = np.asarray(crop, np.float32)
        shaken = sum(np.roll(a, dx, axis=1) for dx in range(-5, 6)) / 11
        blurred = dest.with_suffix(".shaken.png")
        Image.fromarray(shaken.astype(np.uint8)).save(blurred)
        deblur(str(blurred), str(model), r, str(dest))
        pair = Image.new("RGB", (512, 256))
        pair.paste(Image.open(blurred), (0, 0))
        pair.paste(Image.open(dest).convert("RGB"), (256, 0))
        pair.save(dest)
    elif use == "restore":
        # the photo made small and soft, as an old photo is; then its faces restored
        w, h = shown.size
        old = shown.resize((w // 4, h // 4), Image.Resampling.BILINEAR).resize((w, h), Image.Resampling.BICUBIC)
        src = dest.with_suffix(".old.jpg")
        old.save(src, quality=70)
        restore_faces(str(src), str(model), r, str(dest), _faces().detect)
        faces = Image.open(dest)
        both = old.copy()
        both.paste(faces, (0, 0), faces)
        pair = Image.new("RGB", (w * 2, h))
        pair.paste(old, (0, 0))
        pair.paste(both, (w, 0))
        pair.save(dest)
    elif use == "text":
        # boxes round the lines read, and what they say
        r_ = read_text(str(photo), str(model), str(model.with_suffix(".2.onnx")), r)
        out = shown.copy()
        d = ImageDraw.Draw(out)
        w, h = out.size
        for line in r_["lines"]:
            x, y, bw, bh = line["box"]
            d.rectangle((x * w, y * h, (x + bw) * w, (y + bh) * h), outline=(255, 40, 40), width=3)
            d.text((x * w, (y + bh) * h + 2), line["text"], fill=(255, 40, 40))
        print(f"  read: {r_['text']!r}")
        out.save(dest)
    elif use == "upscale":
        w, h = shown.size
        crop = dest.with_suffix(".crop.png")
        shown.crop((w // 2 - 80, h // 3 - 80, w // 2 + 80, h // 3 + 80)).save(crop)
        upscale(str(crop), str(model), r, 4, str(dest))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--photos", nargs="*", default=[])
    ap.add_argument("--fill", action="store_true")
    ap.add_argument("--only", nargs="*", default=[], help="model ids to check (default: all)")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    cat = json.loads(CATALOG.read_text())
    photos = [Path(p) for p in a.photos] or [ROOT / "models" / "source.jpg"]
    rows: list[tuple[str, list[Path]]] = []
    ok = True
    for m in cat["models"]:
        if a.only and m["id"] not in a.only:
            continue
        data = fetch(m["url"], out / f"{m['id']}.onnx")
        sha = hashlib.sha256(data).hexdigest()
        if a.fill and set(m["sha256"]) == {"0"}:
            m["sha256"], m["bytes"] = sha, len(data)
        good = sha == m["sha256"] and len(data) == m["bytes"]
        if m.get("extra"):  # a second file (the text reader's recogniser)
            more = fetch(m["extra"]["url"], out / f"{m['id']}.2.onnx")
            good &= hashlib.sha256(more).hexdigest() == m["extra"]["sha256"] and len(more) == m["extra"]["bytes"]
        ok &= good
        results = []
        for i, p in enumerate(photos):
            dest = out / f"{m['id']}-{i}.png"
            try:
                run(m, out / f"{m['id']}.onnx", p, dest, photos[0])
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
