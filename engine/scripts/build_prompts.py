"""Dev-only: embed the CLIP text prompts used for the aesthetic score into data/prompts.npz.

    uv run python scripts/build_prompts.py [--cache DIR]

Downloads the CLIP text encoder + tokenizer (MIT) to DIR; they are not shipped with the app.
"""

import argparse
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

BASE = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/"
FILES = {"text_model_quantized.onnx": "onnx/text_model_quantized.onnx", "tokenizer.json": "tokenizer.json"}
EOT = 49407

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
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default="/tmp/picx-clip-text")
    cache = Path(ap.parse_args().cache)
    cache.mkdir(parents=True, exist_ok=True)
    for name, rel in FILES.items():
        if not (cache / name).exists():
            urllib.request.urlretrieve(BASE + rel, cache / name)
    tok = Tokenizer.from_file(str(cache / "tokenizer.json"))
    sess = ort.InferenceSession(str(cache / "text_model_quantized.onnx"), providers=["CPUExecutionProvider"])
    out = {}
    for key, prompts in PROMPTS.items():
        ids = np.full((len(prompts), 77), EOT, dtype=np.int64)
        for i, p in enumerate(prompts):
            t = tok.encode(p).ids[:77]
            ids[i, : len(t)] = t
        emb = sess.run(None, {"input_ids": ids})[0]
        out[key] = (emb / np.linalg.norm(emb, axis=1, keepdims=True)).astype(np.float32)
    dest = Path(__file__).resolve().parent.parent / "src" / "picx_engine" / "data" / "prompts.npz"
    np.savez(dest, **out)
    print("wrote", dest)


if __name__ == "__main__":
    main()
