"""Download the large model files picx ships but does not keep in git, verifying sha256.

Usage: uv run python scripts/fetch_models.py [--dest engine/models]
"""

import argparse
import hashlib
import sys
import urllib.request
from pathlib import Path

MODELS = {
    "clip_vision_q.onnx": (
        "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx",
        "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299",
    ),
    "clip_text_q.onnx": (
        "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/text_model_quantized.onnx",
        "73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a",
    ),
    "clip_tokenizer.json": (
        "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/tokenizer.json",
        "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd",
    ),
    "sface.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx",
        "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    ),
    "yunet.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    ),
}

# Stored at half precision after download (half the size, same answers): the checksum of the result.
HALVED = {"sface.onnx": "719ca5c8494b945edd7a3cab1865fa5f858a595b3351bbf28f44129f9aca798c"}


def halve(src: Path, dst: Path) -> None:
    """Store a model's weights as 16-bit floats; they become 32-bit again when it loads."""
    import numpy as np
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    m = onnx.load(src)
    g = m.graph
    names = {t.name for t in g.initializer}
    weights, casts = [], []
    for t in g.initializer:
        if t.data_type == TensorProto.FLOAT and np.prod(t.dims) > 1000:
            weights.append(numpy_helper.from_array(numpy_helper.to_array(t).astype(np.float16), f"{t.name}_half"))
            casts.append(helper.make_node("Cast", [f"{t.name}_half"], [t.name], to=TensorProto.FLOAT))
        else:
            weights.append(t)
    nodes, inputs = [*casts, *g.node], [i for i in g.input if i.name not in names]
    for field, value in ((g.node, nodes), (g.initializer, weights), (g.input, inputs)):
        kept = [type(v).FromString(v.SerializeToString()) for v in value]
        del field[:]
        field.extend(kept)
    dst.write_bytes(m.SerializeToString(deterministic=True))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dest", default=str(Path(__file__).resolve().parent.parent / "models"))
    dest = Path(ap.parse_args().dest)
    dest.mkdir(parents=True, exist_ok=True)
    for name, (url, digest) in MODELS.items():
        out = dest / name
        final = HALVED.get(name, digest)
        if out.exists() and sha256(out) == final:
            print(f"ok      {name}")
            continue
        print(f"fetch   {name}")
        tmp = out.with_suffix(".part")
        req = urllib.request.Request(url, headers={"User-Agent": "picx-build"})
        with urllib.request.urlopen(req) as r, tmp.open("wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        if sha256(tmp) != digest:
            tmp.unlink()
            print(f"error   {name}: checksum mismatch", file=sys.stderr)
            return 1
        if name in HALVED:
            full, tmp = tmp, out.with_suffix(".half.part")
            halve(full, tmp)
            full.unlink()
            if sha256(tmp) != final:
                print(f"error   {name}: halved checksum is {sha256(tmp)}", file=sys.stderr)
                tmp.unlink()
                return 1
        tmp.replace(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
