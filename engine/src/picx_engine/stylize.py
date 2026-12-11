"""Restyle a photo with a downloaded model (cartoon, anime, painting…), following the catalog's recipe for that model."""

import os
import threading
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

_sessions: dict[str, ort.InferenceSession] = {}
IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)
_lock = threading.Lock()


def _session(model: str) -> ort.InferenceSession:
    with _lock:
        s = _sessions.get(model)
        if s is None:
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)
            try:
                s = ort.InferenceSession(model, sess_options=opts, providers=["CPUExecutionProvider"])
            except Exception as e:  # noqa: BLE001 — any load failure means the file is not a usable model
                raise ValueError(f"the model could not be loaded: {e}") from e
            _sessions[model] = s
        return s


def _load(path: str) -> Image.Image:
    with Image.open(path) as im:
        return ImageOps.exif_transpose(im).convert("RGB")


def _to_input(im: Image.Image, r: dict, dtype: str) -> np.ndarray:
    a = np.asarray(im).astype(np.float32)
    if r["channels"] == "bgr":
        a = a[..., ::-1]
    rng = r["range"]
    if rng == "0..1":
        a = a / 255.0
    elif rng == "-1..1":
        a = a / 127.5 - 1.0
    if r.get("norm") == "imagenet":
        mean, std = np.array(IMAGENET_MEAN, np.float32), np.array(IMAGENET_STD, np.float32)
        if r["channels"] == "bgr":
            mean, std = mean[::-1], std[::-1]
        a = (a - mean) / std
    elif r.get("norm") == "center":
        a = a - 0.5
    if r["layout"] == "nchw":
        a = a.transpose(2, 0, 1)
    a = np.ascontiguousarray(a[None] if r.get("batch", True) else a)
    return a.astype(np.float16) if dtype == "tensor(float16)" else a


def _from_output(y: np.ndarray, r: dict) -> Image.Image:
    y = np.asarray(y, np.float32)
    while y.ndim > 3:
        y = y[0]
    if y.ndim == 2:
        y = y[..., None]
    elif r["layout"] == "nchw":
        y = y.transpose(1, 2, 0)
    if y.shape[2] == 1:
        y = np.repeat(y, 3, axis=2)
    y = y[..., :3]
    rng = r.get("outRange") or r["range"]
    if rng == "0..1":
        y = y * 255.0
    elif rng == "-1..1":
        y = (y + 1.0) * 127.5
    if r["channels"] == "bgr":
        y = y[..., ::-1]
    if r.get("invert"):
        y = 255.0 - y
    return Image.fromarray(np.clip(np.rint(y), 0, 255).astype(np.uint8))


def _fit(w: int, h: int, r: dict) -> tuple[tuple[int, int], tuple[int, int]]:
    """The finished size (the photo's aspect, inside maxSide) and the size the model runs at."""
    s = min(1.0, r["maxSide"] / max(w, h))
    fw, fh = max(1, round(w * s)), max(1, round(h * s))
    if r.get("fixed"):
        return (fw, fh), (int(r["fixed"][0]), int(r["fixed"][1]))
    m = int(r["multiple"])
    return (fw, fh), (max(m, round(fw / m) * m), max(m, round(fh / m) * m))


def stylize(photo: str, model: str, recipe: dict, out: str, style_image: str | None = None) -> dict:
    """Write the photo, restyled, as a PNG at `out`. Returns its size."""
    sess = _session(model)
    inputs = sess.get_inputs()
    if recipe.get("styleImage") and not style_image:
        raise ValueError("this style needs a style picture")
    im = _load(photo)
    (fw, fh), (rw, rh) = _fit(im.width, im.height, recipe)
    feed = {inputs[0].name: _to_input(im.resize((rw, rh), Image.Resampling.LANCZOS), recipe, inputs[0].type)}
    if recipe.get("styleImage"):
        n = int(recipe["styleImage"]["size"])
        st = ImageOps.fit(_load(style_image), (n, n), Image.Resampling.LANCZOS)
        feed[inputs[1].name] = _to_input(st, recipe, inputs[1].type)
    y = sess.run([sess.get_outputs()[0].name], feed)[0]
    result = _from_output(y, recipe).resize((fw, fh), Image.Resampling.LANCZOS)
    tmp = Path(f"{out}.tmp")
    result.save(tmp, format="PNG")
    os.replace(tmp, out)
    return {"width": fw, "height": fh}
