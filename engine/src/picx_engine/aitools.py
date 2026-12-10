"""AI photo tools: find parts of a photo (masks), colour black-and-white photos, erase things, enlarge pictures.

Each follows the catalog's recipe for its model, like restyling (stylize.py), and writes a PNG.
"""

import os
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from .stylize import _fit, _from_output, _load, _session, _to_input

MASK_MAX_SIDE = 4096  # masks are drawn as textures: no need to be sharper than this


def _save(im: Image.Image, out: str) -> None:
    tmp = Path(f"{out}.tmp")
    im.save(tmp, format="PNG")
    os.replace(tmp, out)


def _run(sess, im: Image.Image, recipe: dict) -> np.ndarray:
    """The model's first output for this picture, as height × width × channels."""
    inp = sess.get_inputs()[0]
    y = np.asarray(sess.run([sess.get_outputs()[0].name], {inp.name: _to_input(im, recipe, inp.type)})[0], np.float32)
    while y.ndim > 3:
        y = y[0]
    if y.ndim == 2:
        return y[..., None]
    return y.transpose(1, 2, 0) if recipe["layout"] == "nchw" else y


def make_mask(photo: str, model: str, recipe: dict, parts: list[list[int]], out: str) -> dict:
    """Write where the parts are (white) as an 8-bit grey PNG, the photo's upright size (at most MASK_MAX_SIDE).

    `parts` lists, for each part, the classes that make it. For a one-channel ('alpha') model, class 1 is the channel
    and class 0 its opposite."""
    sess = _session(model)
    im = _load(photo)
    (_, _), (rw, rh) = _fit(im.width, im.height, recipe)
    y = _run(sess, im.resize((rw, rh), Image.Resampling.BILINEAR), recipe)
    classes = sorted({int(c) for p in parts for c in p})
    if recipe.get("output") == "alpha":
        a = y[..., 0]
        a = np.clip(1.0 / (1.0 + np.exp(-np.clip(a, -60, 60))) if recipe.get("sigmoid") else a, 0.0, 1.0)
        m = np.zeros_like(a)
        if 1 in classes:
            m = np.maximum(m, a)
        if 0 in classes:
            m = np.maximum(m, 1.0 - a)
    else:
        best = np.argmax(y, axis=2)
        m = np.isin(best, classes).astype(np.float32)
    small = Image.fromarray(np.clip(np.rint(m * 255), 0, 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(1))
    s = min(1.0, MASK_MAX_SIDE / max(im.width, im.height))
    w, h = max(1, round(im.width * s)), max(1, round(im.height * s))
    _save(small.resize((w, h), Image.Resampling.BILINEAR), out)
    return {"width": w, "height": h}


# --- Lab (sRGB, D65) -----------------------------------------------------------------------------------------------
_M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
_WHITE = np.array([0.95047, 1.0, 1.08883])


def rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    xyz = lin @ _M.T / _WHITE
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def lab_to_rgb(lab: np.ndarray) -> np.ndarray:
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], -1)
    xyz = np.where(f > 6 / 29, f**3, 3 * (6 / 29) ** 2 * (f - 4 / 29)) * _WHITE
    lin = np.clip(xyz @ np.linalg.inv(_M).T, 0, 1)
    c = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
    return np.clip(np.rint(c * 255), 0, 255).astype(np.uint8)


def colorize(photo: str, model: str, recipe: dict, out: str) -> dict:
    """Write the photo in colour: the model's colours (Lab a and b, at its own size) on the photo's own lightness."""
    sess = _session(model)
    im = _load(photo)
    (_, _), (rw, rh) = _fit(im.width, im.height, recipe)
    grey = im.convert("L").convert("RGB")
    ab = _run(sess, grey.resize((rw, rh), Image.Resampling.BICUBIC), recipe)[..., :2]
    big = np.stack(
        [np.asarray(Image.fromarray(ab[..., i].astype(np.float32), "F").resize(im.size, Image.Resampling.BICUBIC)) for i in (0, 1)],
        -1,
    )
    lab = rgb_to_lab(np.asarray(grey))
    lab[..., 1:] = big
    _save(Image.fromarray(lab_to_rgb(lab)), out)
    return {"width": im.width, "height": im.height}


# --- erase -----------------------------------------------------------------------------------------------------------
ERASE_MIN = 64  # px: the smallest crop around what is erased
ERASE_GROW = 4  # px: the patch covers this much beyond the brush
ERASE_SOFT = 3  # blur radius of the patch's edge


def _brushed(size: tuple[int, int], strokes: list[dict]) -> Image.Image:
    """Where the strokes went, white on black, at this size. Strokes are in 0–1 of the photo; r of its long side."""
    w, h = size
    m = Image.new("L", size, 0)
    d = ImageDraw.Draw(m)
    for k in strokes:
        r = max(1.0, float(k["r"]) * max(w, h))
        pts = [(float(x) * w, float(y) * h) for x, y in k["pts"]]
        if len(pts) > 1:
            d.line(pts, fill=255, width=max(1, round(2 * r)))
        for x, y in pts:
            d.ellipse((x - r, y - r, x + r, y + r), fill=255)
    return m


def erase(photo: str, model: str, recipe: dict, strokes: list[dict], out: str) -> dict:
    """Fill in what the strokes cover from its surroundings. Writes the patch (RGBA: its alpha says where it goes,
    with a soft edge) and returns its place on the photo, 0–1."""
    sess = _session(model)
    im = _load(photo)
    hole = _brushed(im.size, strokes)
    bb = hole.getbbox()
    if not bb:
        raise ValueError("nothing to erase")
    # a square around it, twice its size, inside the photo
    side = min(max(2 * max(bb[2] - bb[0], bb[3] - bb[1]), ERASE_MIN), im.width, im.height)
    cx, cy = (bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2
    x0 = int(min(max(0, round(cx - side / 2)), im.width - side))
    y0 = int(min(max(0, round(cy - side / 2)), im.height - side))
    box = (x0, y0, x0 + side, y0 + side)
    size = tuple(int(v) for v in recipe["fixed"]) if recipe.get("fixed") else (512, 512)
    crop, mask = im.crop(box), hole.crop(box)
    small_mask = mask.resize(size, Image.Resampling.NEAREST)
    inputs = sess.get_inputs()
    m = (np.asarray(small_mask, np.float32) > 127).astype(np.float32)[None, None]
    if inputs[1].type == "tensor(float16)":
        m = m.astype(np.float16)
    feed = {inputs[0].name: _to_input(crop.resize(size, Image.Resampling.BICUBIC), recipe, inputs[0].type), inputs[1].name: m}
    y = sess.run([sess.get_outputs()[0].name], feed)[0]
    filled = _from_output(y, recipe).resize(crop.size, Image.Resampling.BICUBIC)
    alpha = mask.filter(ImageFilter.MaxFilter(2 * ERASE_GROW + 1)).filter(ImageFilter.GaussianBlur(ERASE_SOFT))
    filled.putalpha(alpha)
    _save(filled, out)
    return {"x": x0 / im.width, "y": y0 / im.height, "w": side / im.width, "h": side / im.height}


# --- enlarge ---------------------------------------------------------------------------------------------------------
TILE = 512
MARGIN = 16  # px of picture around each tile, so the model sees past its edges


def upscale(png: str, model: str, recipe: dict, scale: int, out: str, tile: int = TILE) -> dict:
    """Write the picture enlarged `scale` times (2 or 4) by the model, a tile at a time. Transparency is enlarged
    plainly."""
    sess = _session(model)
    with Image.open(png) as src:
        src.load()
        alpha = src.getchannel("A") if src.mode in ("RGBA", "LA") else None
        im = src.convert("RGB")
    k = int(recipe.get("scale") or 4)
    w, h = im.size
    big = np.zeros((h * k, w * k, 3), np.uint8)
    for ty in range(0, h, tile):
        for tx in range(0, w, tile):
            l, t = max(0, tx - MARGIN), max(0, ty - MARGIN)
            r, b = min(w, tx + tile + MARGIN), min(h, ty + tile + MARGIN)
            part = _from_output(
                sess.run([sess.get_outputs()[0].name], {sess.get_inputs()[0].name: _to_input(im.crop((l, t, r, b)), recipe, sess.get_inputs()[0].type)})[0],
                recipe,
            )
            a = np.asarray(part)
            cw, ch = min(tile, w - tx), min(tile, h - ty)
            ox, oy = (tx - l) * k, (ty - t) * k
            big[ty * k : (ty + ch) * k, tx * k : (tx + cw) * k] = a[oy : oy + ch * k, ox : ox + cw * k]
    result = Image.fromarray(big)
    tw, th = w * scale, h * scale
    if (tw, th) != result.size:
        result = result.resize((tw, th), Image.Resampling.LANCZOS)
    if alpha is not None:
        result.putalpha(alpha.resize((tw, th), Image.Resampling.LANCZOS))
    _save(result, out)
    return {"width": tw, "height": th}
