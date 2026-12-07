"""Dev-only: embed the CLIP text prompts used for the aesthetic score into data/prompts.npz.

    uv run python scripts/build_prompts.py
"""

from pathlib import Path

import numpy as np

from picx_engine.text import TextEncoder

PROMPTS = {
    "aesthetic_pos": [
        "a beautiful, well composed photograph",
        "a sharp, high quality photo",
        "a stunning professional photo",
    ],
    "aesthetic_neg": [
        "a blurry, low quality photo",
        "a badly composed, poorly lit snapshot",
        "an accidental photo of nothing",
    ],
}


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    enc = TextEncoder(str(root / "models"))
    dest = root / "src" / "picx_engine" / "data" / "prompts.npz"
    np.savez(dest, **{key: enc.embed(prompts) for key, prompts in PROMPTS.items()})
    print("wrote", dest)


if __name__ == "__main__":
    main()
