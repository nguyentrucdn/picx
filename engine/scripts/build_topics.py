"""Dev-only: embed the ready-made topics (data/topics.json) into data/topics.npz.

    uv run python scripts/build_topics.py
"""

from pathlib import Path

import numpy as np

from picx_engine.matching import topic_list
from picx_engine.text import TextEncoder

# Everyday subjects that are not topics, so photos of them don't end up in the nearest topic.
RIVALS = [
    "a person", "a portrait of a woman", "a portrait of a man", "a child playing", "a crowd of people", "people talking",
    "people dancing", "clothes", "shoes", "a hand", "a face up close", "a wall", "the floor", "an empty sky", "clouds",
    "grass", "rocks", "a tree", "a house", "a street", "a road", "a sign with text", "a shop", "a restaurant", "an office",
    "a classroom", "a desk with a computer", "a mobile phone", "electronics", "a machine", "tools", "furniture", "a bed",
    "a kitchen", "a bathroom", "a book", "toys", "a musical instrument", "a statue", "a church", "a motorcycle", "a truck",
    "a city skyline", "a painting", "a selfie", "a concert", "a horse", "an insect", "fruit", "vegetables", "a farm", "a night scene", "something blurry", "an abstract pattern",
]

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    enc = TextEncoder(str(ROOT / "models"))
    out = {}
    for t in topic_list():
        v = enc.embed(t["prompts"]).mean(0)
        out[t["key"]] = v / np.linalg.norm(v)
    out["_rivals"] = enc.embed([f"a photo of {r}" for r in RIVALS])
    dest = ROOT / "src" / "picx_engine" / "data" / "topics.npz"
    np.savez(dest, **out)
    print("wrote", dest, len(out) - 1)


if __name__ == "__main__":
    main()
