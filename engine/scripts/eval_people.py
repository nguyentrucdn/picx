"""Dev-only: measure how well faces are grouped by person, on freely licensed Wikimedia Commons photos of public officials.

    uv run python scripts/eval_people.py --cache DIR

Only photos tagged as showing that person, with one face in them (or one much bigger than the others), are used. They stay in DIR: never shipped or
committed. Limits are chosen on half of the people and reported on the other half.
"""

import argparse
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

from picx_engine.faces import FaceReader
from picx_engine.imaging import load_preview
from picx_engine.people import decide

ROOT = Path(__file__).resolve().parent.parent
UA = {"User-Agent": "picx-build"}
PER_PERSON = 20
PEOPLE = """Angela Merkel|Barack Obama|Emmanuel Macron|Justin Trudeau|Jacinda Ardern|Ursula von der Leyen|Narendra Modi
Shinzo Abe|Moon Jae-in|Cyril Ramaphosa|Paul Kagame|Michelle Bachelet|Dilma Rousseff|Luiz Inácio Lula da Silva
Christine Lagarde|Kristalina Georgieva|Ban Ki-moon|António Guterres|Kofi Annan|Tsai Ing-wen|Lee Hsien Loong
Joko Widodo|Nancy Pelosi|Kamala Harris|Condoleezza Rice|Hillary Clinton|Theresa May|David Cameron|Nicola Sturgeon
Sanna Marin|Mette Frederiksen|Erna Solberg|Mark Rutte|Pedro Sánchez|Volodymyr Zelenskyy|Donald Tusk|Olaf Scholz
Ngozi Okonjo-Iweala|Ellen Johnson Sirleaf|Uhuru Kenyatta|Nguyễn Xuân Phúc|Sheikh Hasina|Aung San Suu Kyi|Rishi Sunak""".replace("\n", "|").split("|")


def get(url):
    for wait in (0, 5, 20):
        time.sleep(wait)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            err = e
    print("skip", url[:100], err)
    return None


def api(host, **q):
    d = get(f"https://{host}/w/api.php?" + urllib.parse.urlencode({"format": "json", **q}))
    return json.loads(d) if d else {}


def photos_of(name):
    hit = api("www.wikidata.org", action="wbsearchentities", search=name, language="en", limit=1).get("search")
    if not hit:
        return []
    r = api(
        "commons.wikimedia.org", action="query", generator="search", gsrnamespace=6, gsrlimit=50,
        gsrsearch=f"haswbstatement:P180={hit[0]['id']} filetype:bitmap", prop="imageinfo", iiprop="url|mime", iiurlwidth=960,
    )
    infos = [p["imageinfo"][0] for p in r.get("query", {}).get("pages", {}).values() if p.get("imageinfo")]
    return [i["thumburl"] for i in infos if i.get("mime") == "image/jpeg"][:PER_PERSON]


def measure(faces, join, margin):
    """Share of grouped faces that are in their group's main person, groups per person, share of faces grouped."""
    vecs, photo, clear, quality, label = faces
    person = np.zeros(len(vecs), int)
    while True:
        joins, new = decide(vecs, photo, clear, quality, person, set(), join, margin)
        for i, p in joins.items():
            person[i] = p
        for g in new:
            person[g] = person.max() + 1
        if not new:
            break
    right, mains, mixed = 0, [], 0
    for p in range(1, person.max() + 1):
        n = np.bincount(label[person == p])
        right += n.max()
        mixed += n.sum() != n.max()
        mains.append(int(n.argmax()))
    big = sum((person == p).sum() >= 5 for p in range(1, person.max() + 1))
    grouped = (person > 0).sum()
    return right / max(grouped, 1), len(mains) / len(set(label)), grouped / len(vecs), mixed, big / len(set(label)), person


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    cache = Path(ap.parse_args().cache)
    cache.mkdir(parents=True, exist_ok=True)
    reader = FaceReader(str(ROOT / "models"))
    rows = []
    for n, name in enumerate(PEOPLE):
        d = cache / f"{n:02}"
        if not d.exists():
            d.mkdir()
            for k, u in enumerate(photos_of(name)):
                data = get(u)
                if data:
                    (d / f"{k:02}.jpg").write_bytes(data)
                time.sleep(0.3)
        for f in sorted(d.glob("*.jpg")):
            img = load_preview(str(f))
            found = reader.read(img) if img is not None else []
            # the photo is of this person: one face, or one much bigger than the rest
            if found and (len(found) == 1 or found[0].box[2] >= 1.5 * max(x.box[2] for x in found[1:])):
                rows.append((n, str(f), found[0]))
    by = {n: sum(r[0] == n for r in rows) for n in range(len(PEOPLE))}
    keep = [n for n in by if by[n] >= 3]
    print(len(keep), "people with 3 or more usable photos;", sum(by[n] for n in keep), "faces")

    def pick(people):
        r = [x for x in rows if x[0] in people]
        lab = {p: i for i, p in enumerate(people)}
        return (
            np.stack([x[2].vec for x in r]), np.arange(len(r)), np.array([x[2].clear for x in r]),
            np.array([x[2].quality for x in r]), np.array([lab[x[0]] for x in r]),
        ), [x[1] for x in r]

    everyone, files_e = pick(keep)
    tune, files_t = pick(keep[::2])
    test, files_h = pick(keep[1::2])
    for join in (0.36, 0.4, 0.43, 0.45, 0.48, 0.5, 0.53, 0.56):
        for margin in (0.0, 0.05):
            a, b = measure(tune, join, margin), measure(test, join, margin)
            show = lambda m: f"right {m[0]:.3f} groups/person {m[1]:.2f} (5+: {m[4]:.2f}) grouped {m[2]:.2f} mixed {m[3]}"  # noqa: E731
            print(f"{join:.2f} {margin:.2f}  tune: {show(a)}   held out: {show(b)}   everyone: {show(measure(everyone, join, margin))}")
    sim = everyone[0] @ everyone[0].T
    other = everyone[4][:, None] != everyone[4][None, :]
    print("different people, similarity 99th / 99.9th percentile and highest:", np.quantile(sim[other], [0.99, 0.999, 1]).round(3))
    for nm, (faces, files) in (("everyone", (everyone, files_e)),):
        *_, person = measure(faces, 0.48, 0.05)
        for p in range(1, person.max() + 1):
            lab = faces[4][person == p]
            if len(set(lab)) > 1:
                m = np.bincount(lab).argmax()
                print(nm, "mixed:", [files[i] for i in np.flatnonzero((person == p) & (faces[4] != m))], "in group of", m, f"({len(lab)})")


if __name__ == "__main__":
    main()
