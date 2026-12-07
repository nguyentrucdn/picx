"""Dev-only: measure how often photos land in the right topic, on Open Images V7 validation photos (CC BY 2.0).

    uv run python scripts/eval_topics.py --cache DIR [--write-bank] [--sheets]

Photos stay in DIR: they are never shipped or committed. --write-bank makes data/bank.npz, the embeddings of 1,000
photos taken at random and left out of the measurement. --sheets saves contact sheets of each topic's matches.
"""

import argparse
import csv
import random
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from picx_engine.imaging import load_preview
from picx_engine.matching import match, topics
from picx_engine.models import Models

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://storage.googleapis.com/openimages/"
FILES = {
    "classes.csv": BASE + "v7/oidv7-class-descriptions.csv",
    "labels.csv": BASE + "v7/oidv7-val-annotations-human-imagelabels.csv",
    "images.csv": BASE + "2018_04/validation/validation-images-with-rotation.csv",
}
MAX_PHOTOS, PER_TOPIC, RANDOM, BANK = 4000, 60, 1700, 1000

# Open Images classes that mean the photo belongs in the topic.
CLASSES = {
    "beach": ["Beach"], "mountains": ["Mountain"], "lakes-rivers": ["Lake", "River"], "waterfalls": ["Waterfall"],
    "forest": ["Forest"], "snow": ["Snow"], "sunsets": ["Sunset"], "fireworks": ["Fireworks"], "flowers": ["Flower"],
    "plants": ["Garden", "Houseplant"], "dogs": ["Dog"], "cats": ["Cat"], "birds": ["Bird"],
    "wildlife": ["Wildlife", "Elephant", "Lion", "Deer", "Monkey"], "sea-life": ["Fish", "Underwater"],
    "food": ["Food"], "desserts": ["Cake", "Dessert"], "drinks": ["Drink", "Cocktail", "Wine"],
    "birthdays": ["Birthday", "Birthday cake"], "weddings": ["Wedding", "Bride"],
    "christmas": ["Christmas", "Christmas tree", "Christmas decoration"], "sports": ["Sports"],
    "swimming": ["Swimming", "Swimming pool"], "camping": ["Camping", "Tent"], "cycling": ["Cycling", "Bicycle"],
    "cars": ["Car"], "trains": ["Train"], "airplanes": ["Airplane"], "boats": ["Boat"],
 "bridges": ["Suspension bridge", "Arch bridge", "Cable-stayed bridge"], "landmarks": ["Landmark", "Monument", "Historic site"],
    "interiors": ["Room", "Living room", "Interior design"], "babies": ["Baby"], "groups": ["Social group", "Team"],
 "documents": ["Document"], "screenshots": ["Screenshot"],
}


def rows(path):
    with path.open(encoding="utf-8") as f:
        yield from csv.DictReader(f)


def fetch(url, dest):
    if dest.exists():
        return True
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "picx-build"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = r.read()
        tmp = dest.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(dest)
        return True
    except Exception:  # noqa: BLE001 — photos get taken down
        return False


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--write-bank", action="store_true")
    ap.add_argument("--sheets", action="store_true")
    a = ap.parse_args()
    cache = Path(a.cache)
    (cache / "photos").mkdir(parents=True, exist_ok=True)
    for name, url in FILES.items():
        assert fetch(url, cache / name), url

    mid = {}
    for r in rows(cache / "classes.csv"):
        mid.setdefault(r["DisplayName"], r["LabelName"])
    of = {mid[c]: k for k, cs in CLASSES.items() for c in cs if c in mid}
    yes, no = defaultdict(set), defaultdict(set)
    for r in rows(cache / "labels.csv"):
        k = of.get(r["LabelName"])
        if k:
            (yes if float(r["Confidence"]) >= 0.5 else no)[k].add(r["ImageID"])
    url = {r["ImageID"]: r["Thumbnail300KURL"] for r in rows(cache / "images.csv") if r["Thumbnail300KURL"]}

    rng = random.Random(7)
    everything = sorted(url)
    rng.shuffle(everything)
    rand = everything[:RANDOM]
    chosen = dict.fromkeys(rand)
    for k in CLASSES:
        c = sorted(yes[k] & url.keys())
        rng.shuffle(c)
        chosen.update(dict.fromkeys(c[:PER_TOPIC]))
    ids = list(chosen)[:MAX_PHOTOS]
    with ThreadPoolExecutor(16) as ex:
        got = list(ex.map(lambda i: fetch(url[i], cache / "photos" / f"{i}.jpg"), ids))
    ids = [i for i, g in zip(ids, got) if g]

    emb_file = cache / "emb.npz"
    emb = dict(np.load(emb_file)) if emb_file.exists() else {}
    m = Models(str(ROOT / "models"))
    for i in ids:
        if i not in emb:
            img = load_preview(str(cache / "photos" / f"{i}.jpg"))
            if img is not None:
                emb[i] = m.embed(img)
    np.savez(emb_file, **emb)
    ids = [i for i in ids if i in emb]
    in_bank = [i for i in rand if i in emb][:BANK]
    if a.write_bank:
        np.savez_compressed(
            ROOT / "src" / "picx_engine" / "data" / "bank.npz", bank=np.stack([emb[i] for i in in_bank]).astype(np.float16)
        )
    ids = [i for i in ids if i not in set(in_bank)]
    X = np.stack([emb[i] for i in ids])
    print(f"{len(ids)} photos measured, {len(in_bank)} in the bank")

    limits = [0.0, 0.01, 0.015, 0.02, 0.025, 0.03, 0.035, 0.04, 0.05]
    print(f"{'topic':14} {'pos':>4} " + " ".join(f"{f'>={t}':>17}" for t in limits) + "   right/wrong/unlabelled recall%")
    tot = {t: [0, 0, 0] for t in limits}
    for tp in topics():
        s = match(X, tp.vec)
        pos = sum(i in yes[tp.key] for i in ids)
        cells = []
        for t in limits:
            hit = [ids[j] for j in np.flatnonzero(s >= t)]
            r = sum(i in yes[tp.key] for i in hit)
            w = sum(i in no[tp.key] and i not in yes[tp.key] for i in hit)
            u = len(hit) - r - w
            for n, v in enumerate((r, w, u)):
                tot[t][n] += v
            cells.append(f"{r:3}/{w:2}/{u:3} {100 * r / max(pos, 1):4.0f}%".rjust(17))
        own = s >= tp.min
        r = sum(i in yes[tp.key] for i, o in zip(ids, own) if o)
        w = sum(i in no[tp.key] and i not in yes[tp.key] for i, o in zip(ids, own) if o)
        print(f"{tp.key:14} {pos:4} own {tp.min}: {r}/{w}/{own.sum() - r - w} {100 * r / max(pos, 1):.0f}% | " + " ".join(cells))
        if a.sheets:
            (cache / "sheets").mkdir(exist_ok=True)
            # unlabelled matches, the weakest first: where mistakes are
            order = [j for j in np.argsort(s) if s[j] >= 0.01 and ids[j] not in yes[tp.key]][:40]
            sheet = Image.new("RGB", (8 * 150, 5 * 165), "white")
            for n, j in enumerate(order):
                im = Image.open(cache / "photos" / f"{ids[j]}.jpg").convert("RGB")
                im.thumbnail((146, 146))
                sheet.paste(im, (n % 8 * 150, n // 8 * 165))
                ImageDraw.Draw(sheet).text((n % 8 * 150 + 2, n // 8 * 165 + 150), f"{s[j]:.3f}{' NO' if ids[j] in no[tp.key] else ''}", "black")
            sheet.save(cache / "sheets" / f"{tp.key}.jpg")
    print("total          " + " ".join(f"{t}:{tot[t]}" for t in limits))


if __name__ == "__main__":
    main()
